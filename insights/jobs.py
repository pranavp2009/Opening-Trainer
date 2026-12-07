"""Background search jobs and live broadcast monitoring."""
from __future__ import annotations

import json
import threading
import time
import traceback
import uuid
from dataclasses import dataclass, field

from . import db
from .chesscore import Study, parse_game
from .http import FetchError, cleanup_cache
from .indexer import existing_source_ids, game_reaches, link_user, store_game
from .sources import RawGame, broadcast_round_games, broadcast_rounds, chesscom_games, lichess_user_games, masters_games

LIVE_POLL_SECONDS = 60
JOB_RETENTION_SECONDS = 3600  # finished jobs are forgotten after an hour


class JobCancelled(Exception):
    pass
WATCH_TTL_SECONDS = 15 * 60  # the page renews the watch while it's open


@dataclass
class Job:
    id: str
    user_id: int
    study_id: int
    state: str = "running"          # running | done | failed | cancelled
    cancel_requested: bool = False
    step: str = "Starting…"
    started: float = field(default_factory=time.time)
    finished: float | None = None
    stats: dict = field(default_factory=lambda: {"scanned": 0, "stored": 0, "matched": 0, "linked": 0})
    coverage: list = field(default_factory=list)   # what exactly was searched, per source
    errors: list = field(default_factory=list)

    def public(self) -> dict:
        return {
            "id": self.id,
            "state": self.state,
            "step": self.step,
            "startedAt": self.started,
            "finishedAt": self.finished,
            "stats": self.stats,
            "coverage": self.coverage,
            "errors": self.errors,
        }


_jobs: dict[str, Job] = {}
_active: dict[tuple[int, int], str] = {}
_jobs_lock = threading.Lock()


def _prune_jobs() -> None:
    now = time.time()
    for jid in [j.id for j in _jobs.values() if j.finished and now - j.finished > JOB_RETENTION_SECONDS]:
        _jobs.pop(jid, None)
    for key in [k for k, jid in _active.items() if jid not in _jobs]:
        _active.pop(key, None)


def cancel_job(job_id: str, user_id: int) -> Job | None:
    j = get_job(job_id, user_id)
    if j and j.state == "running":
        j.cancel_requested = True
        j.step = "Stopping…"
    return j


def get_job(job_id: str, user_id: int) -> Job | None:
    j = _jobs.get(job_id)
    return j if j and j.user_id == user_id else None


def active_job(user_id: int, study_id: int) -> Job | None:
    jid = _active.get((user_id, study_id))
    return _jobs.get(jid) if jid else None


def start_search(user_id: int, study_id: int, study: Study, opts: dict) -> Job:
    with _jobs_lock:
        _prune_jobs()
        cur = active_job(user_id, study_id)
        if cur and cur.state == "running":
            return cur
        job = Job(id=uuid.uuid4().hex[:12], user_id=user_id, study_id=study_id)
        _jobs[job.id] = job
        _active[(user_id, study_id)] = job.id
    threading.Thread(target=_run, args=(job, study, opts), daemon=True).start()
    return job


def _process(job: Job, study_keys: set[int], raw: RawGame, matched_ids: list[int]) -> None:
    if job.cancel_requested:
        raise JobCancelled()
    job.stats["scanned"] += 1
    if not raw.pgn:  # already stored earlier (e.g. Masters game we fetched before)
        row = db.conn().execute("SELECT id FROM games WHERE source = ? AND source_id = ?", (raw.source, raw.source_id)).fetchone()
        if row:
            matched_ids.append(row["id"])
            job.stats["matched"] += 1
        return
    pg = parse_game(raw.pgn)
    if pg is None or pg.ply_count == 0:
        return
    if not game_reaches(pg, study_keys):
        return  # only games that actually reach a study position are stored
    res = store_game(pg, source=raw.source, source_id=raw.source_id, url=raw.url, status=raw.status)
    if res.new:
        job.stats["stored"] += 1
    matched_ids.append(res.game_id)
    job.stats["matched"] += 1


def _run(job: Job, study: Study, opts: dict) -> None:
    def progress(msg: str):
        if job.cancel_requested:
            raise JobCancelled()
        job.step = msg

    study_keys = study.match_keys
    matched: list[int] = []
    try:
        if opts.get("masters"):
            # Query study positions deepest first (skipping the first, generic moves) so specific lines get games.
            positions = sorted((p for p in study.positions.values() if p.ply >= 2), key=lambda p: -p.ply)
            max_pos = int(opts.get("mastersPositions") or 40)
            if len(positions) > max_pos:
                step = len(positions) / max_pos
                positions = [positions[int(i * step)] for i in range(max_pos)]
            fens = [p.fen for p in positions]
            max_games = int(opts.get("mastersGames") or 150)
            before = job.stats["matched"]
            try:
                for raw in masters_games(fens, max_games, lambda ids: existing_source_ids("masters", ids), progress):
                    _process(job, study_keys, raw, matched)
                job.coverage.append({"source": "masters", "text": f"Lichess Masters database: queried {len(fens)} study positions and downloaded up to {max_games} of the top games listed for them ({job.stats['matched'] - before} matching games). This is a sample of the database, not all of it."})
            except FetchError as e:
                job.errors.append(f"Lichess Masters: {e}")

        if opts.get("broadcasts"):
            max_rounds = int(opts.get("broadcastRounds") or 20)
            before = job.stats["matched"]
            try:
                rounds = broadcast_rounds(max_rounds, progress)
                for i, rnd in enumerate(rounds):
                    progress(f"Lichess broadcasts: round {i + 1}/{len(rounds)} — {rnd['tour']}")
                    try:
                        for raw in broadcast_round_games(rnd):
                            _process(job, study_keys, raw, matched)
                    except FetchError as e:
                        job.errors.append(f"Broadcast round {rnd['tour']}: {e}")
                events = len({r["tour"] for r in rounds})
                job.coverage.append({"source": "broadcast", "text": f"Lichess broadcasts: scanned {len(rounds)} recent or ongoing rounds from {events} official tournaments ({job.stats['matched'] - before} games reached your study)."})
            except FetchError as e:
                job.errors.append(f"Lichess broadcasts: {e}")

        months = max(1, min(24, int(opts.get("months") or 3)))
        for u in [x.strip() for x in opts.get("chesscom", []) if x and x.strip()][:5]:
            before = job.stats["matched"]
            try:
                for raw in chesscom_games(u, months, progress):
                    _process(job, study_keys, raw, matched)
                job.coverage.append({"source": "chesscom", "text": f"Chess.com: games of {u} from the last {months} month(s) of archives ({job.stats['matched'] - before} reached your study)."})
            except FetchError as e:
                job.errors.append(f"Chess.com {u}: {e}")

        max_lichess = max(10, min(2000, int(opts.get("lichessMax") or 300)))
        for u in [x.strip() for x in opts.get("lichess", []) if x and x.strip()][:5]:
            before = job.stats["matched"]
            try:
                for raw in lichess_user_games(u, max_lichess, progress):
                    _process(job, study_keys, raw, matched)
                job.coverage.append({"source": "lichess", "text": f"Lichess: the latest {max_lichess} games of {u} ({job.stats['matched'] - before} reached your study)."})
            except FetchError as e:
                job.errors.append(f"Lichess {u}: {e}")

        job.stats["linked"] = link_user(job.user_id, list(dict.fromkeys(matched)))
        with db.write() as c:
            c.execute(
                "INSERT OR REPLACE INTO study_searches (user_id, study_id, searched_at, summary) VALUES (?, ?, datetime('now'), ?)",
                (job.user_id, job.study_id, json.dumps({"coverage": job.coverage, "errors": job.errors, "stats": job.stats})),
            )
        job.state = "done"
        job.step = "Finished"
    except JobCancelled:
        # Keep what was found before the stop: link those games and record coverage.
        job.stats["linked"] = link_user(job.user_id, list(dict.fromkeys(matched)))
        job.coverage.append({"source": "note", "text": "The search was stopped early; only part of the selected sources was scanned."})
        with db.write() as c:
            c.execute(
                "INSERT OR REPLACE INTO study_searches (user_id, study_id, searched_at, summary) VALUES (?, ?, datetime('now'), ?)",
                (job.user_id, job.study_id, json.dumps({"coverage": job.coverage, "errors": job.errors, "stats": job.stats})),
            )
        job.state = "cancelled"
        job.step = "Stopped"
    except Exception as e:  # unexpected — report instead of crashing the thread
        traceback.print_exc()
        job.errors.append(f"Search failed: {e}")
        job.state = "failed"
        job.step = "Failed"
    finally:
        job.finished = time.time()


# ------------------------------------------------------------------ live


def watch(user_id: int, study_id: int, study: Study, enable: bool) -> None:
    with db.write() as c:
        if enable:
            keys = list(study.match_keys)
            c.execute(
                "INSERT OR REPLACE INTO live_watches (user_id, study_id, pos_keys, expires_at, last_poll) VALUES (?, ?, ?, ?, COALESCE((SELECT last_poll FROM live_watches WHERE user_id=? AND study_id=?), NULL))",
                (user_id, study_id, json.dumps(keys), time.time() + WATCH_TTL_SECONDS, user_id, study_id),
            )
        else:
            c.execute("DELETE FROM live_watches WHERE user_id = ? AND study_id = ?", (user_id, study_id))


def watch_state(user_id: int, study_id: int) -> dict:
    r = db.conn().execute("SELECT expires_at, last_poll FROM live_watches WHERE user_id = ? AND study_id = ?", (user_id, study_id)).fetchone()
    return {"watching": bool(r and r["expires_at"] > time.time()), "lastPoll": r["last_poll"] if r else _last_poll_global, "pollSeconds": LIVE_POLL_SECONDS}


_last_poll_global: float | None = None
_poll_errors: list[str] = []


def poll_errors() -> list[str]:
    return list(_poll_errors[-3:])


def _poll_once() -> None:
    global _last_poll_global
    now = time.time()
    with db.write() as c:
        c.execute("DELETE FROM live_watches WHERE expires_at < ?", (now,))
    watches = db.conn().execute("SELECT user_id, study_id, pos_keys FROM live_watches").fetchall()
    if not watches:
        return
    watch_keys = [(w["user_id"], w["study_id"], set(json.loads(w["pos_keys"]))) for w in watches]
    try:
        rounds = [r for r in broadcast_rounds(30, lambda _m: None) if r["ongoing"]]
    except FetchError as e:
        _poll_errors.append(str(e))
        return
    _poll_errors.clear()
    for rnd in rounds:
        try:
            raws = list(broadcast_round_games(rnd))
        except FetchError as e:
            _poll_errors.append(str(e))
            continue
        for raw in raws:
            pg = parse_game(raw.pgn)
            if pg is None or pg.ply_count == 0:
                continue
            hits = [(uid, sid) for uid, sid, keys in watch_keys if game_reaches(pg, keys)]
            known = db.conn().execute("SELECT id FROM games WHERE source = ? AND source_id = ?", (raw.source, raw.source_id)).fetchone()
            if not hits and not known:
                continue  # unrelated to any watched study
            res = store_game(pg, source=raw.source, source_id=raw.source_id, url=raw.url, status=raw.status)
            for uid, sid in hits:
                link_user(uid, [res.game_id])
                with db.write() as c:
                    c.execute("INSERT OR IGNORE INTO live_hits (user_id, study_id, game_id) VALUES (?, ?, ?)", (uid, sid, res.game_id))
    # Games that were live but whose round has finished: mark completed.
    with db.write() as c:
        ongoing_ids = {r["id"] for r in rounds}
        rows = c.execute("SELECT id, source_id FROM games WHERE status = 'live' AND source = 'broadcast'").fetchall()
        for r in rows:
            rid = r["source_id"].split("/")[-2] if "/" in r["source_id"] else r["source_id"].split(":")[0]
            if rid not in ongoing_ids:
                # Round over: games with a result are completed; games left without one are "unfinished".
                c.execute(
                    "UPDATE games SET status = CASE WHEN result = '*' THEN 'unfinished' ELSE 'completed' END, updated_at = datetime('now') WHERE id = ?",
                    (r["id"],),
                )
        c.execute("UPDATE live_watches SET last_poll = ?", (time.time(),))
    _last_poll_global = time.time()


def _poller() -> None:
    last_cleanup = 0.0
    while True:
        try:
            _poll_once()
        except Exception:
            traceback.print_exc()
        if time.time() - last_cleanup > 86400:
            try:
                cleanup_cache()
                with _jobs_lock:
                    _prune_jobs()
            except Exception:
                traceback.print_exc()
            last_cleanup = time.time()
        time.sleep(LIVE_POLL_SECONDS)


def purge(user_id: int, study_id: int | None) -> dict:
    """Remove a deleted user's (or study's) Study Insights data."""
    with db.write() as c:
        if study_id is None:
            n = sum(
                c.execute(f"DELETE FROM {t} WHERE user_id = ?", (user_id,)).rowcount
                for t in ("user_games", "live_watches", "live_hits", "study_searches")
            )
        else:
            n = sum(
                c.execute(f"DELETE FROM {t} WHERE user_id = ? AND study_id = ?", (user_id, study_id)).rowcount
                for t in ("live_watches", "live_hits", "study_searches")
            )
    with _jobs_lock:
        for j in _jobs.values():
            if j.user_id == user_id and (study_id is None or j.study_id == study_id):
                j.cancel_requested = True
    return {"removed": n}


def start_poller() -> None:
    threading.Thread(target=_poller, daemon=True).start()
