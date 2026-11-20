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
        if row and (ttl == 0 or time.time() - row["fetched_at"] < ttl):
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
    lock = _lock_for(host)
    with lock:
        wait = _host_last.get(host, 0) + MIN_INTERVAL.get(host, 0.3) - time.time()
        if wait > 0:
            time.sleep(wait)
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
