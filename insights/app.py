"""Study Insights service (internal). Only the Node server talks to it, over localhost,
authenticated with a shared key; Node has already checked that the user owns the study."""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import threading
from collections import OrderedDict
from contextlib import asynccontextmanager

import chess
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from . import analysis, db, jobs
from .chesscore import Study, parse_study, pos_key
from .http import LICHESS_TOKEN

KEY_FILE = db.DATA_DIR / "insights.key"


def _shared_key() -> str:
    env = os.environ.get("INSIGHTS_KEY")
    if env:
        return env
    if not KEY_FILE.exists():
        KEY_FILE.write_text(secrets.token_hex(32))
    return KEY_FILE.read_text().strip()


SHARED_KEY = _shared_key()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init()
    jobs.start_poller()
    yield


app = FastAPI(title="Repertory Study Insights", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


def auth(x_insights_key: str = Header(default="")):
    if not hmac.compare_digest(x_insights_key, SHARED_KEY):
        raise HTTPException(status_code=403, detail="Forbidden")


# ------------------------------------------------------------- study cache

_study_cache: "OrderedDict[str, Study]" = OrderedDict()
_study_lock = threading.Lock()


def study_from(pgn: str) -> Study:
    h = hashlib.sha1(pgn.encode()).hexdigest()
    with _study_lock:
        if h in _study_cache:
            _study_cache.move_to_end(h)
            return _study_cache[h]
    s = parse_study(pgn)
    with _study_lock:
        _study_cache[h] = s
        while len(_study_cache) > 50:
            _study_cache.popitem(last=False)
    return s


class Base(BaseModel):
    user_id: int
    study_id: int
    pgn: str
    sources: list[str] = Field(default_factory=lambda: list(analysis.ALL_SOURCES))


class PositionReq(Base):
    fen: str


class GamesReq(Base):
    fen: str | None = None
    line: int | None = None
    statuses: list[str] = Field(default_factory=list)
    page: int = 0
    page_size: int = 25


class GameReq(Base):
    game_id: int


class SearchReq(Base):
    masters: bool = True
    broadcasts: bool = True
    chesscom: list[str] = Field(default_factory=list)
    lichess: list[str] = Field(default_factory=list)
    months: int = 3
    lichessMax: int = 300
    mastersGames: int = 150
    broadcastRounds: int = 20


class JobReq(BaseModel):
    user_id: int
    job_id: str


class LiveReq(Base):
    enable: bool | None = None


class PurgeReq(BaseModel):
    user_id: int
    study_id: int | None = None


def _board(fen: str) -> chess.Board:
    try:
        return chess.Board(fen)
    except ValueError:
        raise HTTPException(400, "Invalid position.")


# ----------------------------------------------------------------- routes


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/overview", dependencies=[Depends(auth)])
def overview(req: Base):
    s = study_from(req.pgn)
    clause, params = analysis._src_clause(req.sources)
    ids = analysis.study_game_ids(req.user_id, s, req.sources)
    counts = {"total": len(ids), "byStatus": {}, "bySource": {}}
    if ids:
        c = db.conn()
        for i in range(0, len(ids), 500):
            chunk = ids[i : i + 500]
            for r in c.execute(f"SELECT status, source, COUNT(*) AS n FROM games WHERE id IN ({','.join('?' * len(chunk))}) GROUP BY status, source", chunk):
                counts["byStatus"][r["status"]] = counts["byStatus"].get(r["status"], 0) + r["n"]
                counts["bySource"][r["source"]] = counts["bySource"].get(r["source"], 0) + r["n"]
    search = db.conn().execute("SELECT searched_at, summary FROM study_searches WHERE user_id = ? AND study_id = ?", (req.user_id, req.study_id)).fetchone()
    job = jobs.active_job(req.user_id, req.study_id)
    return {
        "lines": [{"index": l.index, "title": l.title, "sans": l.sans, "notation": l.notation, "startFen": l.start_fen} for l in s.lines],
        "positionCount": len(s.positions),
        "studyErrors": s.errors,
        "counts": counts,
        "lastSearch": {"at": search["searched_at"], **json.loads(search["summary"])} if search else None,
        "job": job.public() if job else None,
        "live": jobs.watch_state(req.user_id, req.study_id),
        "hotspots": analysis.deviation_hotspots(req.user_id, s, req.sources),
        "config": {"lichessToken": bool(LICHESS_TOKEN), "localEngine": bool(os.environ.get("STOCKFISH_PATH"))},
    }


@app.post("/position", dependencies=[Depends(auth)])
def position(req: PositionReq):
    s = study_from(req.pgn)
    b = _board(req.fen)
    return analysis.position_stats(req.user_id, s, b.fen(), req.sources)


@app.post("/external", dependencies=[Depends(auth)])
def external(req: PositionReq):
    return analysis.external_aggregates(_board(req.fen).fen())


@app.post("/engine", dependencies=[Depends(auth)])
def engine(req: PositionReq):
    return analysis.engine_eval(_board(req.fen).fen())


@app.post("/plans", dependencies=[Depends(auth)])
def plans(req: PositionReq):
    s = study_from(req.pgn)
    return analysis.plans(req.user_id, s, _board(req.fen).fen(), req.sources)


@app.post("/games", dependencies=[Depends(auth)])
def games(req: GamesReq):
    s = study_from(req.pgn)
    if req.fen:
        ids = analysis.study_game_ids(req.user_id, s, req.sources, key=pos_key(_board(req.fen)), statuses=req.statuses)
    elif req.line is not None and 0 <= req.line < len(s.lines):
        line = s.lines[req.line]
        ids_set: set[int] = set()
        for k in line.keys[1:]:
            ids_set.update(analysis.study_game_ids(req.user_id, s, req.sources, key=k, statuses=req.statuses))
        ids = list(ids_set)
    else:
        ids = analysis.study_game_ids(req.user_id, s, req.sources, statuses=req.statuses)
    total = len(ids)
    size = max(1, min(100, req.page_size))
    rows = []
    if ids:
        c = db.conn()
        # Live first, then most recent.
        all_rows = []
        for i in range(0, len(ids), 500):
            chunk = ids[i : i + 500]
            all_rows += c.execute(f"SELECT * FROM games WHERE id IN ({','.join('?' * len(chunk))})", chunk).fetchall()
        all_rows.sort(key=lambda r: (r["status"] != "live", -(int((r["date"] or "0").replace(".", "").replace("?", "0")[:8] or 0)), -r["id"]))
        rows = all_rows[req.page * size : (req.page + 1) * size]
    return {"total": total, "page": req.page, "pageSize": size, "games": [analysis.game_row(r, s) for r in rows]}


@app.post("/game", dependencies=[Depends(auth)])
def game(req: GameReq):
    s = study_from(req.pgn)
    r = db.conn().execute(
        "SELECT g.* FROM games g JOIN user_games ug ON ug.game_id = g.id AND ug.user_id = ? WHERE g.id = ?", (req.user_id, req.game_id)
    ).fetchone()
    if not r:
        raise HTTPException(404, "Game not found.")
    d = analysis.game_row(r, s)
    d["pgn"] = r["pgn"]
    return d


@app.post("/search", dependencies=[Depends(auth)])
def search(req: SearchReq):
    s = study_from(req.pgn)
    if not s.positions:
        raise HTTPException(400, "This study has no positions to search for.")
    if not (req.masters or req.broadcasts or any(req.chesscom) or any(req.lichess)):
        raise HTTPException(400, "Choose at least one source to search.")
    job = jobs.start_search(req.user_id, req.study_id, s, req.model_dump())
    return job.public()


@app.post("/job", dependencies=[Depends(auth)])
def job(req: JobReq):
    j = jobs.get_job(req.job_id, req.user_id)
    if not j:
        raise HTTPException(404, "Search not found.")
    return j.public()


@app.post("/cancel", dependencies=[Depends(auth)])
def cancel(req: JobReq):
    j = jobs.cancel_job(req.job_id, req.user_id)
    if not j:
        raise HTTPException(404, "Search not found.")
    return j.public()


@app.post("/purge", dependencies=[Depends(auth)])
def purge(req: PurgeReq):
    return jobs.purge(req.user_id, req.study_id)


@app.post("/live", dependencies=[Depends(auth)])
def live(req: LiveReq):
    s = study_from(req.pgn)
    if req.enable is not None:
        jobs.watch(req.user_id, req.study_id, s, req.enable)
    ids = analysis.study_game_ids(req.user_id, s, req.sources, statuses=["live"])
    rows = []
    if ids:
        rows = db.conn().execute(f"SELECT * FROM games WHERE id IN ({','.join('?' * len(ids))}) ORDER BY updated_at DESC", ids).fetchall()
    hits = {
        r["game_id"]: r["detected_at"]
        for r in db.conn().execute("SELECT game_id, detected_at FROM live_hits WHERE user_id = ? AND study_id = ?", (req.user_id, req.study_id))
    }
    out = []
    for r in rows:
        g = analysis.game_row(r, s)
        g["detectedAt"] = hits.get(r["id"])
        out.append(g)
    return {**jobs.watch_state(req.user_id, req.study_id), "errors": jobs.poll_errors(), "games": out}
