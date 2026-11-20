"""Store games once, index their opening positions, and link matches to users."""
from __future__ import annotations

from dataclasses import dataclass

from . import db
from .chesscore import INDEX_PLIES, ParsedGame, dedupe_key


@dataclass
class IndexResult:
    game_id: int
    new: bool          # first time this game was stored
    updated: bool      # an existing (live) game got new moves/result


def _int(v):
    try:
        return int(str(v).strip())
    except (TypeError, ValueError):
        return None


def existing_source_ids(source: str, ids: list[str]) -> set[str]:
    if not ids:
        return set()
    out: set[str] = set()
    c = db.conn()
    for i in range(0, len(ids), 500):
        chunk = ids[i : i + 500]
        q = f"SELECT source_id FROM games WHERE source = ? AND source_id IN ({','.join('?' * len(chunk))})"
        out.update(r[0] for r in c.execute(q, [source, *chunk]))
    return out


def store_game(pg: ParsedGame, *, source: str, source_id: str, url: str | None, status: str) -> IndexResult:
    h = pg.headers
    dk = dedupe_key(pg)
    with db.write() as c:
        row = c.execute("SELECT id, ply_count, result, status FROM games WHERE source = ? AND source_id = ?", (source, source_id)).fetchone()
        if row is None:
            row = c.execute("SELECT id, ply_count, result, status FROM games WHERE dedupe_key = ?", (dk,)).fetchone()
            if row is not None:
                # Same game from another source: keep one copy (avoid double counting).
                return IndexResult(row["id"], False, False)
        if row is not None:
            changed = row["ply_count"] != pg.ply_count or row["result"] != pg.result or row["status"] != status
            if not changed:
                return IndexResult(row["id"], False, False)
            gid = row["id"]
            c.execute(
                "UPDATE games SET pgn=?, result=?, status=?, ply_count=?, dedupe_key=?, updated_at=datetime('now') WHERE id=?",
                (pg.pgn, pg.result, status, pg.ply_count, dk, gid),
            )
            c.execute("DELETE FROM game_positions WHERE game_id = ?", (gid,))
            _insert_positions(c, gid, pg)
            return IndexResult(gid, False, True)
        cur = c.execute(
            """INSERT INTO games (source, source_id, dedupe_key, url, white, black, white_elo, black_elo, event, site, round, date,
                                  result, status, time_control, pgn, ply_count)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                source,
                source_id,
                dk,
                url,
                h.get("White"),
                h.get("Black"),
                _int(h.get("WhiteElo")),
                _int(h.get("BlackElo")),
                h.get("Event"),
                h.get("Site"),
                h.get("Round"),
                h.get("Date") or h.get("UTCDate"),
                pg.result,
                status,
                h.get("TimeControl"),
                pg.pgn,
                pg.ply_count,
            ),
        )
        gid = cur.lastrowid
        _insert_positions(c, gid, pg)
        return IndexResult(gid, True, False)


def _insert_positions(c, gid: int, pg: ParsedGame) -> None:
    rows = []
    n = min(len(pg.sans), INDEX_PLIES)
    for ply in range(n):
        rows.append((gid, ply, pg.keys[ply], pg.sans[ply], pg.ucis[ply]))
    if len(pg.sans) <= INDEX_PLIES:
        rows.append((gid, len(pg.sans), pg.keys[len(pg.sans)], None, None))
    c.executemany("INSERT OR REPLACE INTO game_positions (game_id, ply, pos_key, next_san, next_uci) VALUES (?,?,?,?,?)", rows)


def game_reaches(pg: ParsedGame, study_keys: set[int]) -> bool:
    """True if the game passes through any study position after the first move.

    The start position is ignored (every game reaches it), so a game only counts
    once it has actually entered the study's opening.
    """
    return any(k in study_keys for k in pg.keys[1 : INDEX_PLIES + 1])


def link_user(user_id: int, game_ids: list[int]) -> int:
    if not game_ids:
        return 0
    with db.write() as c:
        before = c.total_changes
        c.executemany("INSERT OR IGNORE INTO user_games (user_id, game_id) VALUES (?, ?)", [(user_id, g) for g in game_ids])
        return c.total_changes - before
