"""SQLite storage for indexed games, per-position index and HTTP cache."""
from __future__ import annotations

import os
import sqlite3
import threading
from pathlib import Path

DATA_DIR = Path(os.environ.get("DATA_DIR") or Path(__file__).resolve().parent.parent / "data")
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "insights.db"

_local = threading.local()
_write_lock = threading.Lock()

SCHEMA = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- One row per real game, shared across users (public data). dedupe_key collapses
-- the same game arriving from different sources (e.g. a broadcast and Masters DB).
CREATE TABLE IF NOT EXISTS games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,            -- masters | broadcast | chesscom | lichess
  source_id TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  url TEXT,
  white TEXT, black TEXT,
  white_elo INTEGER, black_elo INTEGER,
  event TEXT, site TEXT, round TEXT,
  date TEXT,                       -- YYYY.MM.DD (may contain ??)
  result TEXT NOT NULL,            -- 1-0 | 0-1 | 1/2-1/2 | *
  status TEXT NOT NULL,            -- live | completed | archived
  time_control TEXT,
  pgn TEXT NOT NULL,
  ply_count INTEGER NOT NULL DEFAULT 0,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (source, source_id)
);

-- Position index: zobrist hash of the position BEFORE the move at `ply`.
CREATE TABLE IF NOT EXISTS game_positions (
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  ply INTEGER NOT NULL,
  pos_key INTEGER NOT NULL,
  next_san TEXT,                   -- NULL when the game ends in this position
  next_uci TEXT,
  PRIMARY KEY (game_id, ply)
);
CREATE INDEX IF NOT EXISTS idx_gp_pos ON game_positions(pos_key);

-- Which games each user has collected (search results are per user).
CREATE TABLE IF NOT EXISTS user_games (
  user_id INTEGER NOT NULL,
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, game_id)
);

CREATE TABLE IF NOT EXISTS http_cache (
  url TEXT PRIMARY KEY,
  status INTEGER NOT NULL,
  body TEXT NOT NULL,
  fetched_at REAL NOT NULL
);

-- Per study: when it was last searched and what was covered (shown to the user).
CREATE TABLE IF NOT EXISTS study_searches (
  user_id INTEGER NOT NULL,
  study_id INTEGER NOT NULL,
  searched_at TEXT NOT NULL DEFAULT (datetime('now')),
  summary TEXT NOT NULL,           -- JSON: per-source coverage notes
  PRIMARY KEY (user_id, study_id)
);

CREATE TABLE IF NOT EXISTS live_watches (
  user_id INTEGER NOT NULL,
  study_id INTEGER NOT NULL,
  pos_keys TEXT NOT NULL,          -- JSON list of study position keys
  expires_at REAL NOT NULL,
  last_poll REAL,
  PRIMARY KEY (user_id, study_id)
);

CREATE TABLE IF NOT EXISTS live_hits (
  user_id INTEGER NOT NULL,
  study_id INTEGER NOT NULL,
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  detected_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, study_id, game_id)
);
"""


def conn() -> sqlite3.Connection:
    c = getattr(_local, "conn", None)
    if c is None:
        c = sqlite3.connect(DB_PATH, timeout=30, check_same_thread=False)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys = ON")
        c.execute("PRAGMA busy_timeout = 30000")
        _local.conn = c
    return c


def init() -> None:
    c = conn()
    c.executescript(SCHEMA)
    c.commit()


class write:
    """Serialize writers (SQLite allows one at a time) and commit on exit."""

    def __enter__(self):
        _write_lock.acquire()
        return conn()

    def __exit__(self, exc_type, exc, tb):
        c = conn()
        try:
            if exc_type is None:
                c.commit()
            else:
                c.rollback()
        finally:
            _write_lock.release()
        return False
