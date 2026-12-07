"""Tests for study scoping, unfinished games, purge, cancel, cache expiry and LRU bounds."""
import os
import tempfile
import time
import unittest
from unittest import mock

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="insights-test-"))

import chess  # noqa: E402

from insights import analysis, db, http, jobs  # noqa: E402
from insights.chesscore import parse_game, parse_study, pos_key  # noqa: E402
from insights.indexer import link_user, store_game  # noqa: E402

db.init()

SICILIAN = '[Event "S"]\n\n1. e4 c5 2. Nf3 d6 3. d4 *\n'
OPEN_GAME = '[Event "E"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *\n'


def game(moves, white, result="1-0"):
    return f'[Event "T"]\n[Date "2025.02.02"]\n[White "{white}"]\n[Black "Opp"]\n[Result "{result}"]\n\n{moves} {result}\n'


class ScopingTests(unittest.TestCase):
    USER = 2

    @classmethod
    def setUpClass(cls):
        cls.sic = parse_study(SICILIAN)
        cls.eg = parse_study(OPEN_GAME)
        ids = []
        for moves, w, res, status in [
            ("1. e4 c5 2. Nf3 d6 3. d4", "Sic1", "1-0", "completed"),
            ("1. e4 c5 2. Nf3 Nc6 3. d4", "Sic2", "0-1", "completed"),
            ("1. e4 e5 2. Nf3 Nc6 3. Bb5", "Eg1", "1-0", "completed"),
            ("1. e4 e5 2. Nf3 Nc6 3. Bc4", "Eg2", "1/2-1/2", "completed"),
            ("1. e4 c5 2. Nf3 d6 3. Bb5+", "Unf", "*", "unfinished"),
        ]:
            r = store_game(parse_game(game(moves, w, res)), source="broadcast", source_id=f"scope-{w}", url=None, status=status)
            ids.append(r.game_id)
        link_user(cls.USER, ids)

    def _after_e4(self):
        b = chess.Board()
        b.push_san("e4")
        return b.fen()

    def test_stats_only_count_games_relevant_to_the_study(self):
        # After 1.e4 the user's collection holds Sicilian AND Open Game games;
        # the Sicilian study must only see its own.
        st = analysis.position_stats(self.USER, self.sic, self._after_e4(), list(analysis.ALL_SOURCES))
        self.assertEqual({m["san"] for m in st["moves"]}, {"c5"})
        st2 = analysis.position_stats(self.USER, self.eg, self._after_e4(), list(analysis.ALL_SOURCES))
        self.assertEqual({m["san"] for m in st2["moves"]}, {"e5"})

    def test_unfinished_games_count_as_reached_but_are_not_scored(self):
        b = chess.Board()
        for m in ["e4", "c5", "Nf3", "d6"]:
            b.push_san(m)
        st = analysis.position_stats(self.USER, self.sic, b.fen(), list(analysis.ALL_SOURCES))
        bb5 = next(m for m in st["moves"] if m["san"] == "Bb5+")
        self.assertEqual(bb5["games"], 1)
        self.assertIsNone(bb5["score"])  # no result → no score
        self.assertEqual(st["liveGames"], 0)

    def test_purge_removes_a_users_links(self):
        uid = 77
        r = store_game(parse_game(game("1. e4 c5 2. Nf3 d6", "PurgeMe")), source="broadcast", source_id="purge-1", url=None, status="completed")
        link_user(uid, [r.game_id])
        jobs.watch(uid, 5, self.sic, True)
        out = jobs.purge(uid, None)
        self.assertGreaterEqual(out["removed"], 2)
        left = db.conn().execute("SELECT COUNT(*) FROM user_games WHERE user_id = ?", (uid,)).fetchone()[0]
        self.assertEqual(left, 0)


class JobAndCacheTests(unittest.TestCase):
    def test_cancel_stops_a_search(self):
        study = parse_study(SICILIAN)

        def slow_masters(fens, max_games, already, progress):
            for i in range(1000):
                progress(f"step {i}")
                time.sleep(0.01)
                yield from ()

        with mock.patch.object(jobs, "masters_games", slow_masters):
            job = jobs.start_search(9, 9, study, {"masters": True, "broadcasts": False})
            time.sleep(0.1)
            jobs.cancel_job(job.id, 9)
            for _ in range(100):
                if job.state != "running":
                    break
                time.sleep(0.05)
        self.assertEqual(job.state, "cancelled")
        self.assertIsNone(jobs.cancel_job(job.id, 123))  # other users can't touch it

    def test_not_found_is_not_cached_forever(self):
        url = "https://example.invalid/missing"
        with db.write() as c:
            c.execute("INSERT OR REPLACE INTO http_cache (url, status, body, fetched_at) VALUES (?, 404, '', ?)", (url, time.time() - 2 * 86400))
        fake = mock.Mock(status_code=200, text="found now")
        with mock.patch.object(http._client, "get", return_value=fake) as g:
            status, body = http.get(url, ttl=0)
        self.assertEqual((status, body), (200, "found now"))
        g.assert_called_once()

    def test_old_cache_entries_are_cleaned_up(self):
        with db.write() as c:
            c.execute("INSERT OR REPLACE INTO http_cache (url, status, body, fetched_at) VALUES ('https://old.invalid', 200, 'x', ?)", (time.time() - 40 * 86400,))
        self.assertGreaterEqual(http.cleanup_cache(), 1)

    def test_lru_is_bounded(self):
        c = analysis.LRU(3)
        for i in range(10):
            c.put(i, i)
        self.assertEqual(list(c.keys()), [7, 8, 9])
        self.assertEqual(c.get_item(8), 8)
        self.assertIsNone(c.get_item(1))


if __name__ == "__main__":
    unittest.main()
