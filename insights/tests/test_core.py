"""Offline tests for study parsing, indexing, dedupe, statistics and divergence."""
import os
import tempfile
import unittest

_tmp = tempfile.mkdtemp(prefix="insights-test-")
os.environ["DATA_DIR"] = _tmp

import chess  # noqa: E402

from insights import analysis, db  # noqa: E402
from insights.chesscore import dedupe_key, parse_game, parse_study, pos_key, split_pgn  # noqa: E402
from insights.indexer import game_reaches, link_user, store_game  # noqa: E402

db.init()

STUDY = """[Event "QGD"]

1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 (4. cxd5 exd5) Be7 *
"""


def game(moves: str, white="Alpha, A.", black="Beta, B.", result="1-0", date="2024.01.01", event="Test Open") -> str:
    return f'[Event "{event}"]\n[Date "{date}"]\n[White "{white}"]\n[Black "{black}"]\n[WhiteElo "2500"]\n[BlackElo "2450"]\n[Result "{result}"]\n\n{moves} {result}\n'


class CoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.study = parse_study(STUDY)
        cls.keys = cls.study.match_keys
        games = [
            # follows study then deviates with 5.e3 instead of the line ending
            (game("1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O"), "1"),
            # transposition: different move order reaching the study position after 3...Nf6
            (game("1. c4 e6 2. Nc3 d5 3. d4 Nf6 4. Bg5 h6", result="0-1", white="Gamma, G."), "2"),
            # deviates at move 3 (Nf3 instead of Nc3)
            (game("1. d4 d5 2. c4 e6 3. Nf3 Nf6", result="1/2-1/2", white="Delta, D."), "3"),
            # unrelated game (never reaches the study after move 1... except 1.e4 isn't in it)
            (game("1. e4 e5 2. Nf3 Nc6", white="Eps, E."), "4"),
            # live game in the study
            (game("1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. cxd5", result="*", white="Zeta, Z."), "5"),
        ]
        cls.ids = {}
        for pgn, sid in games:
            pg = parse_game(pgn)
            status = "live" if pg.result == "*" else "completed"
            if game_reaches(pg, cls.keys):
                r = store_game(pg, source="broadcast", source_id=sid, url=None, status=status)
                cls.ids[sid] = r.game_id
        link_user(1, list(cls.ids.values()))

    def test_study_parsing(self):
        self.assertEqual(len(self.study.lines), 2)
        self.assertEqual(self.study.lines[0].notation, "1.d4 d5 2.c4 e6 3.Nc3 Nf6 4.Bg5 Be7")
        start = self.study.positions[pos_key(chess.Board())]
        self.assertEqual(start.repertoire, ["d4"])

    def test_only_relevant_games_stored(self):
        self.assertNotIn("4", self.ids)
        self.assertEqual(len(self.ids), 4)

    def test_transposition_detected(self):
        b = chess.Board()
        for m in ["d4", "d5", "c4", "e6", "Nc3", "Nf6"]:
            b.push_san(m)
        rows = analysis.games_at(1, pos_key(b), list(analysis.ALL_SOURCES))
        ids = {r["id"] for r in rows}
        self.assertIn(self.ids["2"], ids)  # reached via 1.c4 move order

    def test_stats_count_only_games_reaching_position_and_exclude_live(self):
        b = chess.Board()
        for m in ["d4", "d5", "c4", "e6", "Nc3", "Nf6"]:
            b.push_san(m)
        st = analysis.position_stats(1, self.study, b.fen(), list(analysis.ALL_SOURCES))
        self.assertEqual(st["gamesReached"], 2)  # games 1 and 2 (game 3 left earlier, game 5 is live)
        self.assertEqual(st["liveGames"], 1)
        self.assertEqual([m["san"] for m in st["moves"]], ["Bg5"])
        self.assertEqual(st["moves"][0]["games"], 2)
        self.assertTrue(st["moves"][0]["inStudy"])
        # White scores 50% (1-0 and 0-1)
        self.assertEqual(st["moves"][0]["score"], 50.0)

    def test_deviation_detected(self):
        b = chess.Board()
        for m in ["d4", "d5", "c4", "e6"]:
            b.push_san(m)
        st = analysis.position_stats(1, self.study, b.fen(), list(analysis.ALL_SOURCES))
        nf3 = next(m for m in st["moves"] if m["san"] == "Nf3")
        self.assertFalse(nf3["inStudy"])
        self.assertEqual(st["deviation"]["games"], 1)

    def test_divergence(self):
        d = analysis.divergence(self.study, self.ids["3"])
        self.assertEqual(d["kind"], "deviated")
        self.assertEqual(d["move"], "Nf3")
        self.assertEqual(d["moveNumber"], 3)
        self.assertEqual(d["expected"], ["Nc3"])
        d1 = analysis.divergence(self.study, self.ids["1"])
        self.assertEqual(d1["kind"], "studyEnded")
        self.assertEqual(d1["move"], "e3")

    def test_dedupe_across_sources(self):
        pgn = game("1. d4 d5 2. c4 e6 3. Nf3 Nf6", result="1/2-1/2", white="Delta, Dan")  # same surname/date/moves
        pg = parse_game(pgn)
        self.assertEqual(dedupe_key(pg), dedupe_key(parse_game(game("1. d4 d5 2. c4 e6 3. Nf3 Nf6", result="1/2-1/2", white="Delta, D."))))
        r = store_game(pg, source="masters", source_id="xyz", url=None, status="archived")
        self.assertFalse(r.new)
        self.assertEqual(r.game_id, self.ids["3"])

    def test_live_game_update(self):
        pg = parse_game(game("1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. cxd5 exd5 5. Bg5", result="*", white="Zeta, Z."))
        r = store_game(pg, source="broadcast", source_id="5", url=None, status="live")
        self.assertTrue(r.updated)
        self.assertEqual(r.game_id, self.ids["5"])
        n = db.conn().execute("SELECT COUNT(*) FROM game_positions WHERE game_id = ?", (r.game_id,)).fetchone()[0]
        self.assertEqual(n, 10)  # 9 plies + final position

    def test_shallow_positions_do_not_match(self):
        # 1.d4 Nf6 shares only the position after 1.d4 with the study -> not relevant
        pg = parse_game(game("1. d4 Nf6 2. c4 g6 3. Nc3 Bg7", white="Kid, K."))
        self.assertFalse(game_reaches(pg, self.study.match_keys))
        self.assertTrue(all(self.study.positions[k].ply >= 3 for k in self.study.match_keys))

    def test_split_pgn(self):
        text = game("1. d4 d5") + "\n" + game("1. e4 e5", white="X")
        self.assertEqual(len(split_pgn(text)), 2)


if __name__ == "__main__":
    unittest.main()
