"""Fetchers for permitted public game sources.

- Lichess Masters database (explorer.lichess.ovh/masters): over-the-board games
  from strong tournaments; queried per study position, PGNs fetched by id.
- Lichess broadcasts (lichess.org/api/broadcast): official tournament
  broadcasts, including FIDE events; includes ongoing (live) games.
- Chess.com published-data API: monthly archives of specific players.
- Lichess game export: games of specific players.

None of these allow searching a whole platform by position, so every result is
labelled with exactly what was searched.
"""
from __future__ import annotations

import json
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable, Iterator
from urllib.parse import quote

from .chesscore import split_pgn
from .http import FetchError, get, stream_lines


@dataclass
class RawGame:
    pgn: str
    source: str
    source_id: str
    url: str | None
    status: str  # live | completed | archived


Progress = Callable[[str], None]


# ---------------------------------------------------------- Lichess Masters


def masters_url(fen: str, moves: int = 12, top_games: int = 15) -> str:
    return f"https://explorer.lichess.ovh/masters?fen={quote(fen)}&moves={moves}&topGames={top_games}"


def masters_position(fen: str) -> dict | None:
    """Aggregate move statistics for a position from the Lichess Masters DB (cached 7 days)."""
    status, body = get(masters_url(fen), ttl=7 * 86400)
    if status != 200:
        return None
    return json.loads(body)


def masters_games(fens: list[str], max_games: int, already: Callable[[list[str]], set[str]], progress: Progress) -> Iterator[RawGame]:
    """Top games for each study position, with the download budget spread across
    positions (deepest first) so specific variations get games, not only the
    generic early positions."""
    per_pos: list[list[str]] = []
    for i, fen in enumerate(fens):
        progress(f"Lichess Masters: position {i + 1}/{len(fens)}")
        data = masters_position(fen)
        ids = [g["id"] for g in (data or {}).get("topGames", []) + (data or {}).get("recentGames", []) if g.get("id")]
        per_pos.append(ids)
    all_ids = list(dict.fromkeys(i for ids in per_pos for i in ids))
    known = already(all_ids)
    chosen: list[str] = []
    seen: set[str] = set()
    # Round-robin over positions: 1st new game of each position, then 2nd, ...
    depth = 0
    while len(chosen) < max_games and any(depth < len(ids) for ids in per_pos):
        for ids in per_pos:
            if depth < len(ids):
                gid = ids[depth]
                if gid not in seen and gid not in known:
                    seen.add(gid)
                    chosen.append(gid)
                    if len(chosen) >= max_games:
                        break
        depth += 1
    for n, gid in enumerate(chosen):
        progress(f"Lichess Masters: downloading game {n + 1}/{len(chosen)}")
        try:
            status, body = get(f"https://explorer.lichess.ovh/masters/pgn/{gid}", accept="application/x-chess-pgn", ttl=0)
        except FetchError:
            continue
        if status == 200 and body.strip():
            yield RawGame(body, "masters", gid, f"https://lichess.org/{gid}", "archived")
    # Games we already have are still relevant matches for this study.
    for gid in known:
        yield RawGame("", "masters", gid, None, "archived")


# ------------------------------------------------------- Lichess broadcasts


def _round_status(rnd: dict) -> str:
    if rnd.get("ongoing"):
        return "live"
    return "completed"


def broadcast_rounds(max_rounds: int, progress: Progress) -> list[dict]:
    """Recent and ongoing rounds of official broadcasts, newest first."""
    progress("Lichess broadcasts: listing tournaments")
    _, body = get("https://lichess.org/api/broadcast/top?page=1", ttl=300)
    data = json.loads(body)
    tours = []
    for entry in data.get("active", []):
        tours.append(entry["tour"]["id"])
    past = data.get("past", {})
    for entry in (past.get("currentPageResults") if isinstance(past, dict) else past) or []:
        tours.append(entry["tour"]["id"])
    now_ms = time.time() * 1000
    rounds: list[dict] = []
    for i, tid in enumerate(dict.fromkeys(tours)):
        if len(rounds) >= max_rounds * 3:
            break
        progress(f"Lichess broadcasts: reading tournament {i + 1}")
        try:
            _, tb = get(f"https://lichess.org/api/broadcast/{tid}", ttl=300)
        except FetchError:
            continue
        t = json.loads(tb)
        for r in t.get("rounds", []):
            started = r.get("startsAt") and r["startsAt"] <= now_ms
            if r.get("ongoing") or r.get("finished") or started:
                rounds.append({"id": r["id"], "name": r.get("name"), "tour": t["tour"]["name"], "ongoing": bool(r.get("ongoing")), "finished": bool(r.get("finished")), "startsAt": r.get("startsAt") or 0})
    rounds.sort(key=lambda r: (not r["ongoing"], -r["startsAt"]))
    return rounds[:max_rounds]


def broadcast_round_games(rnd: dict) -> Iterator[RawGame]:
    # Finished rounds never change → cache forever; ongoing rounds → 20 s.
    ttl = 0 if rnd.get("finished") else 20
    status, body = get(f"https://lichess.org/api/broadcast/round/{rnd['id']}.pgn", accept="application/x-chess-pgn", ttl=ttl)
    if status != 200:
        return
    for i, g in enumerate(split_pgn(body)):
        url = None
        for line in g.splitlines():
            if line.startswith("[GameURL "):
                url = line.split('"')[1]
        sid = url or f"{rnd['id']}:{i}"
        no_result = '[Result "*"]' in g
        if rnd.get("ongoing") and no_result:
            status = "live"
        elif no_result:
            status = "unfinished"  # the round is over but the game never got a result
        else:
            status = "completed"
        yield RawGame(g, "broadcast", sid, url, status)


# --------------------------------------------------------------- Chess.com


def chesscom_games(username: str, months: int, progress: Progress) -> Iterator[RawGame]:
    u = username.strip().lower()
    status, body = get(f"https://api.chess.com/pub/player/{quote(u)}/games/archives", ttl=3600)
    if status == 404:
        raise FetchError(f"Chess.com player “{username}” was not found", 404)
    archives = json.loads(body).get("archives", [])[-months:]
    now = datetime.now(timezone.utc)
    current = f"{now.year}/{now.month:02d}"
    for i, url in enumerate(reversed(archives)):
        progress(f"Chess.com {username}: month {i + 1}/{len(archives)}")
        is_current = url.endswith(current)
        s, b = get(url, ttl=3600 if is_current else 0)  # past months never change
        if s != 200:
            continue
        for g in json.loads(b).get("games", []):
            if g.get("rules", "chess") != "chess" or not g.get("pgn"):
                continue
            yield RawGame(g["pgn"], "chesscom", g.get("url") or g.get("uuid") or g["pgn"][:80], g.get("url"), "completed" if is_current else "archived")
    # Ongoing daily games, when the player has any.
    try:
        s, b = get(f"https://api.chess.com/pub/player/{quote(u)}/games", ttl=120)
        if s == 200:
            for g in json.loads(b).get("games", []):
                if g.get("pgn"):
                    yield RawGame(g["pgn"], "chesscom", g.get("url") or g["pgn"][:80], g.get("url"), "live")
    except FetchError:
        pass


# ----------------------------------------------------- Lichess player export


def lichess_user_games(username: str, max_games: int, progress: Progress) -> Iterator[RawGame]:
    u = quote(username.strip())
    url = f"https://lichess.org/api/games/user/{u}?max={max_games}&ongoing=true&clocks=false&evals=false&opening=false&literate=false"
    progress(f"Lichess {username}: downloading up to {max_games} games")
    buf: list[str] = []
    month_ago = time.time() - 30 * 86400

    def flush():
        text = "\n".join(buf).strip()
        if not text:
            return None
        site = next((l.split('"')[1] for l in text.splitlines() if l.startswith("[Site ")), None)
        result = next((l.split('"')[1] for l in text.splitlines() if l.startswith("[Result ")), "*")
        date = next((l.split('"')[1] for l in text.splitlines() if l.startswith("[UTCDate ") or l.startswith("[Date ")), "")
        try:
            ts = datetime.strptime(date, "%Y.%m.%d").replace(tzinfo=timezone.utc).timestamp()
        except ValueError:
            ts = 0
        status = "live" if result == "*" else ("completed" if ts >= month_ago else "archived")
        return RawGame(text, "lichess", site or text[:80], site, status)

    try:
        for line in stream_lines(url, accept="application/x-chess-pgn"):
            if line.startswith("[Event ") and any(l.strip() and not l.startswith("[") for l in buf):
                g = flush()
                buf = []
                if g:
                    yield g
            buf.append(line)
    except FetchError as e:
        if e.status == 404:
            raise FetchError(f"Lichess player “{username}” was not found", 404)
        raise
    g = flush()
    if g:
        yield g


# ------------------------------------------------------------- Engine


def cloud_eval(fen: str, multipv: int = 3) -> dict | None:
    """Lichess cloud evaluation (cached deep Stockfish analysis). None if unavailable."""
    try:
        status, body = get(f"https://lichess.org/api/cloud-eval?fen={quote(fen)}&multiPv={multipv}", ttl=14 * 86400)
    except FetchError:
        return None
    if status != 200:
        return None
    return json.loads(body)


def lichess_db_position(fen: str, ratings: str) -> dict | None:
    """Lichess (online games) explorer — requires LICHESS_TOKEN. Cached 1 day."""
    url = f"https://explorer.lichess.ovh/lichess?fen={quote(fen)}&moves=8&topGames=0&recentGames=0&ratings={ratings}&speeds=blitz,rapid,classical"
    status, body = get(url, ttl=86400)
    if status != 200:
        return None
    return json.loads(body)
