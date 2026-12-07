"""Polite HTTP client: per-host rate limits, retries, 429 back-off and a SQLite cache."""
from __future__ import annotations

import os
import threading
import time
from urllib.parse import urlparse

import httpx

from . import db

USER_AGENT = os.environ.get("INSIGHTS_USER_AGENT", "Repertory-OpeningTrainer/1.0 (self-hosted opening study tool)")
LICHESS_TOKEN = os.environ.get("LICHESS_TOKEN", "").strip()

# Minimum seconds between requests per host (Lichess asks for one request at a time).
MIN_INTERVAL = {
    "explorer.lichess.ovh": 1.0,
    "lichess.org": 1.0,
    "api.chess.com": 0.5,
}

_host_locks: dict[str, threading.Lock] = {}
_host_last: dict[str, float] = {}
_host_blocked_until: dict[str, float] = {}
_guard = threading.Lock()
_NOT_FOUND_MAX_AGE_SECONDS = 86400
CACHE_RETENTION_DAYS = 30
_client = httpx.Client(timeout=httpx.Timeout(30.0, connect=10.0), headers={"User-Agent": USER_AGENT}, follow_redirects=True)


class FetchError(Exception):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


def _lock_for(host: str) -> threading.Lock:
    with _guard:
        if host not in _host_locks:
            _host_locks[host] = threading.Lock()
        return _host_locks[host]


def get(url: str, *, accept: str = "application/json", ttl: float | None = None, retries: int = 3, timeout: float | None = None) -> tuple[int, str]:
    """GET with cache. ttl=None → no cache; ttl=0 → cache forever. Returns (status, text).

    404 responses are returned (and cached) rather than raised, because they are a
    meaningful answer for some endpoints (e.g. no cloud evaluation for a position).
    """
    if ttl is not None:
        row = db.conn().execute("SELECT status, body, fetched_at FROM http_cache WHERE url = ?", (url,)).fetchone()
        if row:
            age = time.time() - row["fetched_at"]
            # A "not found" can be temporary (e.g. a game not exported yet), so it
            # never stays cached for more than a day, even where ttl=0 means "forever".
            limit = ttl if row["status"] != 404 else min(ttl or _NOT_FOUND_MAX_AGE_SECONDS, _NOT_FOUND_MAX_AGE_SECONDS)
            if limit == 0 or age < limit:
                return row["status"], row["body"]

    host = urlparse(url).hostname or ""
    headers = {"Accept": accept}
    if LICHESS_TOKEN and host.endswith("lichess.ovh") or (LICHESS_TOKEN and host == "lichess.org"):
        headers["Authorization"] = f"Bearer {LICHESS_TOKEN}"

    last_err: Exception | None = None
    for attempt in range(retries):
        lock = _lock_for(host)
        with lock:
            wait = max(_host_blocked_until.get(host, 0) - time.time(), _host_last.get(host, 0) + MIN_INTERVAL.get(host, 0.3) - time.time())
            if wait > 0:
                if wait > 90:
                    raise FetchError(f"{host} asked us to slow down; try again in a minute.", 429)
                time.sleep(wait)
            try:
                r = _client.get(url, headers=headers, timeout=timeout)
            except httpx.HTTPError as e:
                last_err = FetchError(f"Couldn't reach {host}: {e.__class__.__name__}")
                _host_last[host] = time.time()
                time.sleep(1.5 * (attempt + 1))
                continue
            finally:
                _host_last[host] = time.time()
        if r.status_code == 429:
            # Lichess: wait a full minute after a 429.
            _host_blocked_until[host] = time.time() + 61
            last_err = FetchError(f"{host} rate limit reached", 429)
            if attempt + 1 < retries:
                time.sleep(61)
            continue
        if r.status_code >= 500:
            last_err = FetchError(f"{host} returned {r.status_code}", r.status_code)
            time.sleep(2 * (attempt + 1))
            continue
        if r.status_code in (200, 404):
            if ttl is not None:
                with db.write() as c:
                    c.execute(
                        "INSERT OR REPLACE INTO http_cache (url, status, body, fetched_at) VALUES (?, ?, ?, ?)",
                        (url, r.status_code, r.text, time.time()),
                    )
            return r.status_code, r.text
        if r.status_code in (401, 403):
            raise FetchError(f"{host} requires authorization for this data", r.status_code)
        raise FetchError(f"{host} returned {r.status_code}", r.status_code)
    raise last_err or FetchError(f"Request to {host} failed")


def stream_lines(url: str, *, accept: str, max_lines: int | None = None):
    """Stream a large text response (e.g. Lichess game export) line by line."""
    host = urlparse(url).hostname or ""
    headers = {"Accept": accept}
    if LICHESS_TOKEN and host == "lichess.org":
        headers["Authorization"] = f"Bearer {LICHESS_TOKEN}"
    # Long downloads use their own lock so they don't hold up quick calls to the
    # same host (engine evaluations, live broadcast polling) for minutes.
    lock = _lock_for(host + ":stream")
    with lock:
        wait = max(_host_blocked_until.get(host, 0), _host_last.get(host, 0) + MIN_INTERVAL.get(host, 0.3)) - time.time()
        if wait > 0:
            time.sleep(min(wait, 90))
        _host_last[host] = time.time()
        try:
            with _client.stream("GET", url, headers=headers, timeout=httpx.Timeout(120.0, connect=10.0)) as r:
                if r.status_code == 404:
                    raise FetchError("Not found", 404)
                if r.status_code == 429:
                    _host_blocked_until[host] = time.time() + 61
                    raise FetchError(f"{host} rate limit reached", 429)
                if r.status_code != 200:
                    raise FetchError(f"{host} returned {r.status_code}", r.status_code)
                n = 0
                for line in r.iter_lines():
                    yield line
                    n += 1
                    if max_lines and n >= max_lines:
                        break
        except httpx.HTTPError as e:
            raise FetchError(f"Couldn't reach {host}: {e.__class__.__name__}")
        finally:
            _host_last[host] = time.time()


def cleanup_cache() -> int:
    """Drop cached responses older than CACHE_RETENTION_DAYS (they are re-fetched when needed)."""
    with db.write() as c:
        cur = c.execute("DELETE FROM http_cache WHERE fetched_at < ?", (time.time() - CACHE_RETENTION_DAYS * 86400,))
        return cur.rowcount
