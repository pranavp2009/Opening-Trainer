"""Statistics, divergence detection, engine lookups and data-derived strategic plans.

Everything here is computed from games actually stored in the index (or from
clearly labelled external aggregates). Nothing is invented: every number comes
with the count of games it was derived from.
"""
from __future__ import annotations

import io
import os
import threading
from collections import Counter, OrderedDict, defaultdict

import chess
import chess.engine
import chess.pgn

from . import db
from .chesscore import Study, pos_key
from .http import LICHESS_TOKEN, FetchError
from .sources import cloud_eval, lichess_db_position, masters_position

ALL_SOURCES = ("masters", "broadcast", "chesscom", "lichess")
RATING_BANDS = [("< 1800", 0, 1799), ("1800–2199", 1800, 2199), ("2200–2499", 2200, 2499), ("2500+", 2500, 9999)]
MIN_SAMPLE_SUCCESS = 5   # minimum games before a move can be called "most successful"
MIN_PLAN_GAMES = 8       # minimum games before we describe plans

class LRU(OrderedDict):
    """Small bounded cache so long-running services don't grow without limit."""

    def __init__(self, maxsize: int):
        super().__init__()
        self.maxsize = maxsize

    def get_item(self, key):
        if key in self:
            self.move_to_end(key)
            return self[key]
        return None

    def put(self, key, value):
        self[key] = value
        self.move_to_end(key)
        while len(self) > self.maxsize:
            self.popitem(last=False)


_plan_cache = LRU(300)
_engine_cache = LRU(2000)
_cache_lock = threading.Lock()


def _src_clause(sources: list[str]) -> tuple[str, list]:
    srcs = [s for s in sources if s in ALL_SOURCES] or list(ALL_SOURCES)
    return f"g.source IN ({','.join('?' * len(srcs))})", srcs


def collection_version(user_id: int) -> tuple:
    r = db.conn().execute(
        "SELECT COUNT(*) AS n, MAX(g.updated_at) AS u FROM user_games ug JOIN games g ON g.id = ug.game_id WHERE ug.user_id = ?", (user_id,)
    ).fetchone()
    return (r["n"], r["u"])


def score_for(result: str, turn: bool) -> float | None:
    if result == "1-0":
        return 1.0 if turn == chess.WHITE else 0.0
    if result == "0-1":
        return 0.0 if turn == chess.WHITE else 1.0
    if result == "1/2-1/2":
        return 0.5
    return None


def _avg_elo(w, b):
    vals = [v for v in (w, b) if v]
    return sum(vals) / len(vals) if vals else None


def _band(elo):
    if elo is None:
        return None
    for name, lo, hi in RATING_BANDS:
        if lo <= elo <= hi:
            return name
    return None


# ------------------------------------------------------------- positions


def games_at(user_id: int, key: int, sources: list[str]) -> list:
    clause, params = _src_clause(sources)
    rows = db.conn().execute(
        f"""SELECT g.id, g.result, g.status, g.white_elo, g.black_elo, g.source, MIN(gp.ply) AS ply, gp.next_san
            FROM game_positions gp
            JOIN games g ON g.id = gp.game_id
            JOIN user_games ug ON ug.game_id = g.id AND ug.user_id = ?
            WHERE gp.pos_key = ? AND {clause}
            GROUP BY g.id""",
        [user_id, key, *params],
    ).fetchall()
    return rows


def position_stats(user_id: int, study: Study, fen: str, sources: list[str]) -> dict:
    board = chess.Board(fen)
    key = pos_key(board)
    turn = board.turn
    sp = study.positions.get(key)
    repertoire = sp.repertoire if sp else []
    # Only games relevant to THIS study (not games collected for the user's other studies).
    relevant = set(study_game_ids(user_id, study, sources))
    rows = [r for r in games_at(user_id, key, sources) if r["id"] in relevant]
    completed = [r for r in rows if r["status"] != "live"]
    live = [r for r in rows if r["status"] == "live"]

    moves: dict[str, dict] = {}
    ended_here = 0
    for r in completed:
        if r["next_san"] is None:
            ended_here += 1
            continue
        m = moves.setdefault(r["next_san"], {"san": r["next_san"], "games": 0, "white": 0, "draws": 0, "black": 0, "scoreSum": 0.0, "scored": 0, "eloSum": 0.0, "eloN": 0, "bands": Counter()})
        m["games"] += 1
        if r["result"] == "1-0":
            m["white"] += 1
        elif r["result"] == "0-1":
            m["black"] += 1
        elif r["result"] == "1/2-1/2":
            m["draws"] += 1
        s = score_for(r["result"], turn)
        if s is not None:
            m["scoreSum"] += s
            m["scored"] += 1
        e = _avg_elo(r["white_elo"], r["black_elo"])
        if e:
            m["eloSum"] += e
            m["eloN"] += 1
            m["bands"][_band(e)] += 1

    with_next = sum(m["games"] for m in moves.values())
    table = []
    for m in sorted(moves.values(), key=lambda x: -x["games"]):
        table.append(
            {
                "san": m["san"],
                "games": m["games"],
                "pct": round(100 * m["games"] / with_next, 1) if with_next else 0,
                "white": m["white"],
                "draws": m["draws"],
                "black": m["black"],
                "score": round(100 * m["scoreSum"] / m["scored"], 1) if m["scored"] else None,
                "avgElo": round(m["eloSum"] / m["eloN"]) if m["eloN"] else None,
                "inStudy": m["san"] in repertoire,
                "bands": dict(m["bands"]),
            }
        )

    successful = [t for t in table if t["score"] is not None and t["games"] >= MIN_SAMPLE_SUCCESS]
    successful.sort(key=lambda t: (-t["score"], -t["games"]))

    # Rating-band breakdown: top moves per band (only bands with data).
    bands = []
    for name, _, _ in RATING_BANDS:
        counts = [(t["san"], t["bands"].get(name, 0)) for t in table if t["bands"].get(name)]
        total = sum(c for _, c in counts)
        if total:
            counts.sort(key=lambda x: -x[1])
            bands.append({"band": name, "games": total, "moves": [{"san": s, "games": c, "pct": round(100 * c / total, 1)} for s, c in counts[:4]]})

    deviating = sum(t["games"] for t in table if repertoire and not t["inStudy"])

    return {
        "fen": board.fen(),
        "key": str(key),
        "turn": "w" if turn == chess.WHITE else "b",
        "inStudy": sp is not None,
        "repertoire": repertoire,
        "gamesReached": len(completed),
        "gamesWithNextMove": with_next,
        "gamesEndedHere": ended_here,
        "liveGames": len(live),
        "moves": table,
        "mostSuccessful": successful[:3],
        "minSampleSuccess": MIN_SAMPLE_SUCCESS,
        "ratingBands": bands,
        "deviation": {"games": deviating, "pct": round(100 * deviating / with_next, 1) if with_next and repertoire else None},
        "sequences": sequences(user_id, key, sources, relevant),
    }


def sequences(user_id: int, key: int, sources: list[str], relevant: set[int] | None = None, length: int = 4) -> list[dict]:
    """Most common move sequences (next `length` plies) among completed games from this position."""
    clause, params = _src_clause(sources)
    rows = db.conn().execute(
        f"""WITH hits AS (
              SELECT gp.game_id, MIN(gp.ply) AS ply FROM game_positions gp
              JOIN games g ON g.id = gp.game_id AND g.status != 'live'
              JOIN user_games ug ON ug.game_id = g.id AND ug.user_id = ?
              WHERE gp.pos_key = ? AND {clause} GROUP BY gp.game_id)
            SELECT h.game_id, p.ply - h.ply AS off, p.next_san FROM hits h
            JOIN game_positions p ON p.game_id = h.game_id AND p.ply >= h.ply AND p.ply < h.ply + ?
            ORDER BY h.game_id, p.ply""",
        [user_id, key, *params, length],
    ).fetchall()
    seqs: dict[int, list[str]] = defaultdict(list)
    for r in rows:
        if relevant is not None and r["game_id"] not in relevant:
            continue
        if r["next_san"]:
            seqs[r["game_id"]].append(r["next_san"])
    full = [tuple(s) for s in seqs.values() if len(s) == length]
    c = Counter(full)
    total = len(full)
    return [{"sans": list(s), "games": n, "pct": round(100 * n / total, 1)} for s, n in c.most_common(5) if n >= 2] if total else []


def deviation_hotspots(user_id: int, study: Study, sources: list[str], limit: int = 8) -> list[dict]:
    """Study positions where real games most often leave the repertoire."""
    clause, params = _src_clause(sources)
    keys = [k for k, p in study.positions.items() if p.repertoire and p.ply > 0]
    if not keys:
        return []
    relevant = set(study_game_ids(user_id, study, sources))
    if not relevant:
        return []
    out = []
    c = db.conn()
    for i in range(0, len(keys), 400):
        chunk = keys[i : i + 400]
        rows = c.execute(
            f"""SELECT DISTINCT gp.pos_key, gp.next_san, g.id AS game_id FROM game_positions gp
                JOIN games g ON g.id = gp.game_id AND g.status != 'live'
                JOIN user_games ug ON ug.game_id = g.id AND ug.user_id = ?
                WHERE gp.pos_key IN ({','.join('?' * len(chunk))}) AND gp.next_san IS NOT NULL AND {clause}""",
            [user_id, *chunk, *params],
        ).fetchall()
        agg: dict[int, Counter] = defaultdict(Counter)
        for r in rows:
            if r["game_id"] in relevant:
                agg[r["pos_key"]][r["next_san"]] += 1
        for k, cnt in agg.items():
            sp = study.positions[k]
            total = sum(cnt.values())
            off = sum(n for s, n in cnt.items() if s not in sp.repertoire)
            if total >= 3 and off:
                top_off = max(((s, n) for s, n in cnt.items() if s not in sp.repertoire), key=lambda x: x[1])
                out.append({"key": str(k), "fen": sp.fen, "path": sp.path, "ply": sp.ply, "games": total, "deviations": off, "pct": round(100 * off / total, 1), "topDeviation": {"san": top_off[0], "games": top_off[1]}, "repertoire": sp.repertoire})
    out.sort(key=lambda x: (-x["pct"], -x["games"]))
    return out[:limit]


# ----------------------------------------------------------------- games


def study_game_ids(user_id: int, study: Study, sources: list[str], key: int | None = None, statuses: list[str] | None = None) -> list[int]:
    clause, params = _src_clause(sources)
    st = [s for s in (statuses or []) if s in ("live", "completed", "archived", "unfinished")]
    st_clause = f" AND g.status IN ({','.join('?' * len(st))})" if st else ""
    c = db.conn()
    keys = [key] if key is not None else list(study.match_keys)
    ids: set[int] = set()
    for i in range(0, len(keys), 400):
        chunk = keys[i : i + 400]
        rows = c.execute(
            f"""SELECT DISTINCT g.id FROM game_positions gp JOIN games g ON g.id = gp.game_id
                JOIN user_games ug ON ug.game_id = g.id AND ug.user_id = ?
                WHERE gp.pos_key IN ({','.join('?' * len(chunk))}) AND {clause}{st_clause}""",
            [user_id, *chunk, *params, *st],
        ).fetchall()
        ids.update(r[0] for r in rows)
    return list(ids)


def divergence(study: Study, game_id: int) -> dict:
    """Where a game left the study: the deepest study position it reached and the move played there."""
    rows = db.conn().execute("SELECT ply, pos_key, next_san FROM game_positions WHERE game_id = ? ORDER BY ply", (game_id,)).fetchall()
    deepest = None
    for r in rows:
        if r["pos_key"] in study.positions:
            deepest = r
    if deepest is None:
        return {"followedPlies": 0}
    sp = study.positions[deepest["pos_key"]]
    line_idx = sp.lines[0] if sp.lines else None
    nxt = deepest["next_san"]
    if nxt is None:
        kind = "ended"
    elif nxt in sp.repertoire:
        kind = "beyondIndex"
    elif not sp.repertoire:
        kind = "studyEnded"   # game kept going after the study's line ended
    else:
        kind = "deviated"
    return {
        "followedPlies": deepest["ply"],
        "ply": deepest["ply"],
        "move": nxt,
        "moveNumber": deepest["ply"] // 2 + 1,
        "color": "w" if deepest["ply"] % 2 == 0 else "b",
        "expected": sp.repertoire,
        "kind": kind,
        "line": line_idx,
        "lineTitle": study.lines[line_idx].title if line_idx is not None else None,
        "lineNotation": study.lines[line_idx].notation if line_idx is not None else None,
    }


def game_row(r, study: Study | None) -> dict:
    d = {
        "id": r["id"],
        "source": r["source"],
        "url": r["url"],
        "white": r["white"],
        "black": r["black"],
        "whiteElo": r["white_elo"],
        "blackElo": r["black_elo"],
        "event": r["event"],
        "site": r["site"],
        "round": r["round"],
        "date": r["date"],
        "result": r["result"],
        "status": r["status"],
        "timeControl": r["time_control"],
        "plies": r["ply_count"],
        "updatedAt": r["updated_at"],
    }
    if study is not None:
        d["divergence"] = divergence(study, r["id"])
    return d


# ---------------------------------------------------------------- engine


def engine_eval(fen: str) -> dict:
    """Engine analysis: local Stockfish if configured (STOCKFISH_PATH), else Lichess cloud eval."""
    cache_key = " ".join(fen.split(" ")[:4])  # move counters don't change the evaluation
    with _cache_lock:
        hit = _engine_cache.get_item(cache_key)
        if hit is not None:
            return hit
    board = chess.Board(fen)
    result: dict = {"available": False, "source": None, "lines": []}
    sf = os.environ.get("STOCKFISH_PATH", "").strip()
    if sf and os.path.exists(sf):
        try:
            with chess.engine.SimpleEngine.popen_uci(sf) as eng:
                infos = eng.analyse(board, chess.engine.Limit(depth=20, time=3), multipv=3)
            lines = []
            for info in infos:
                pv = info.get("pv", [])[:10]
                sc = info["score"].white()
                lines.append(_line(board, pv, sc.score(), sc.mate()))
            result = {"available": True, "source": f"Local Stockfish (depth {infos[0].get('depth', '?')})", "depth": infos[0].get("depth"), "lines": lines}
        except Exception as e:  # engine missing/crashed → fall back to cloud
            result = {"available": False, "source": None, "lines": [], "error": f"Local engine failed: {e}"}
    if not result["available"]:
        ce = cloud_eval(fen, 3)
        if ce:
            lines = []
            for pv in ce.get("pvs", []):
                moves = [chess.Move.from_uci(u) for u in pv.get("moves", "").split()[:10]]
                lines.append(_line(board, moves, pv.get("cp"), pv.get("mate")))
            result = {"available": True, "source": f"Lichess cloud evaluation (Stockfish, depth {ce.get('depth')})", "depth": ce.get("depth"), "lines": lines}
        elif "error" not in result:
            result = {"available": False, "source": None, "lines": [], "error": "No engine evaluation is available for this position. Lichess only stores cloud evaluations for commonly analysed positions; set STOCKFISH_PATH to use a local engine."}
    with _cache_lock:
        _engine_cache.put(cache_key, result)
    return result


def _line(board: chess.Board, moves: list[chess.Move], cp, mate) -> dict:
    b = board.copy()
    sans = []
    for m in moves:
        if m not in b.legal_moves:
            break
        sans.append(b.san(m))
        b.push(m)
    return {"sans": sans, "uci": [m.uci() for m in moves[: len(sans)]], "cp": cp, "mate": mate}


# --------------------------------------------------------- external aggregates


def external_aggregates(fen: str) -> dict:
    out: dict = {}
    try:
        m = masters_position(fen)
        if m:
            total = m["white"] + m["draws"] + m["black"]
            out["masters"] = {
                "label": "Lichess Masters database (over-the-board games, all players rated 2200+)",
                "games": total,
                "moves": [
                    {
                        "san": x["san"],
                        "games": x["white"] + x["draws"] + x["black"],
                        "pct": round(100 * (x["white"] + x["draws"] + x["black"]) / total, 1) if total else 0,
                        "white": x["white"],
                        "draws": x["draws"],
                        "black": x["black"],
                        "avgElo": x.get("averageRating"),
                    }
                    for x in m.get("moves", [])
                ],
            }
        else:
            out["masters"] = {"label": "Lichess Masters database", "games": 0, "moves": []}
    except FetchError as e:
        out["masters"] = {"error": str(e)}
    if LICHESS_TOKEN:
        bands = []
        for label, ratings in (("1600–1999", "1600,1800"), ("2000–2399", "2000,2200"), ("2500+", "2500")):
            try:
                d = lichess_db_position(fen, ratings)
            except FetchError as e:
                bands = [{"error": str(e)}]
                break
            if d:
                total = d["white"] + d["draws"] + d["black"]
                bands.append({"band": label, "games": total, "moves": [{"san": x["san"], "games": x["white"] + x["draws"] + x["black"], "pct": round(100 * (x["white"] + x["draws"] + x["black"]) / total, 1) if total else 0} for x in d.get("moves", [])[:5]]})
        out["lichessBands"] = {"label": "Lichess online games (blitz, rapid, classical) by rating", "bands": bands}
    else:
        out["lichessBands"] = {"unavailable": "The Lichess online-games explorer needs a Lichess API token (set LICHESS_TOKEN on the server)."}
    return out


# ------------------------------------------------------------------ plans

PIECE_NAMES = {chess.KNIGHT: "knight", chess.BISHOP: "bishop", chess.ROOK: "rook", chess.QUEEN: "queen", chess.KING: "king"}
SIDE = {chess.WHITE: "White", chess.BLACK: "Black"}
PLAN_PLIES = 24  # look 12 moves ahead


def plans(user_id: int, study: Study, fen: str, sources: list[str]) -> dict:
    board0 = chess.Board(fen)
    key = pos_key(board0)
    cache_key = (user_id, study.fingerprint, key, tuple(sorted(sources)), collection_version(user_id))
    with _cache_lock:
        hit = _plan_cache.get_item(cache_key)
        if hit is not None:
            return hit

    clause, params = _src_clause(sources)
    rows = db.conn().execute(
        f"""SELECT g.id, g.pgn, g.result, MIN(gp.ply) AS ply, gp.next_san FROM game_positions gp
            JOIN games g ON g.id = gp.game_id AND g.status != 'live'
            JOIN user_games ug ON ug.game_id = g.id AND ug.user_id = ?
            WHERE gp.pos_key = ? AND {clause} GROUP BY g.id ORDER BY g.id DESC LIMIT 400""",
        [user_id, key, *params],
    ).fetchall()
    relevant = set(study_game_ids(user_id, study, sources))
    rows = [r for r in rows if r["id"] in relevant]
    n = len(rows)
    if n < MIN_PLAN_GAMES:
        res = {"games": n, "enough": False, "minGames": MIN_PLAN_GAMES, "sections": []}
        with _cache_lock:
            _plan_cache.put(cache_key, res)
        return res

    top_move = Counter(r["next_san"] for r in rows if r["next_san"]).most_common(1)
    top_san = top_move[0][0] if top_move else None

    all_games = []
    for r in rows:
        g = _game_after(r["pgn"], r["ply"])
        if g is not None:
            all_games.append((r, g))
    n = len(all_games)
    if n < MIN_PLAN_GAMES:
        res = {"games": n, "enough": False, "minGames": MIN_PLAN_GAMES, "sections": []}
        with _cache_lock:
            _plan_cache.put(cache_key, res)
        return res

    sections = []
    feats = _features([g for _, g in all_games], board0)
    sections.append(_side_section(chess.WHITE, feats, n))
    sections.append(_side_section(chess.BLACK, feats, n))
    sections.append(_structure_section(feats, n))
    sections.append(_tactics_section(feats, [r for r, _ in all_games], n, board0))

    if top_san:
        sub = [g for r, g in all_games if r["next_san"] == top_san]
        if len(sub) >= MIN_PLAN_GAMES:
            f2 = _features(sub, board0)
            items = []
            for color in (chess.WHITE, chess.BLACK):
                items += _break_items(color, f2, len(sub))[:2]
                items += _placement_items(color, f2, len(sub))[:1]
            num = board0.fullmove_number
            label = f"{num}.{top_san}" if board0.turn == chess.WHITE else f"{num}...{top_san}"
            sections.append({"title": f"After the most popular move {label}", "games": len(sub), "items": items})

    res = {"games": n, "enough": True, "minGames": MIN_PLAN_GAMES, "sections": [s for s in sections if s["items"]]}
    with _cache_lock:
        _plan_cache.put(cache_key, res)
    return res


def _game_after(pgn: str, ply: int):
    try:
        game = chess.pgn.read_game(io.StringIO(pgn))
    except Exception:
        return None
    if game is None:
        return None
    board = game.board()
    moves = list(game.mainline_moves())
    for m in moves[:ply]:
        board.push(m)
    return (board, moves[ply : ply + PLAN_PLIES], len(moves), game.headers.get("Result", "*"))


def _features(games, board0: chess.Board) -> dict:
    breaks = {chess.WHITE: Counter(), chess.BLACK: Counter()}
    placements = {chess.WHITE: Counter(), chess.BLACK: Counter()}
    castle = {chess.WHITE: Counter(), chess.BLACK: Counter()}
    structures: Counter = Counter()
    holes = {chess.WHITE: Counter(), chess.BLACK: Counter()}
    occupied_holes = {chess.WHITE: Counter(), chess.BLACK: Counter()}
    captures = Counter()
    checks_games = 0
    early_decisive = Counter()
    for board, moves, total_plies, result in games:
        b = board.copy()
        seen_breaks = {chess.WHITE: set(), chess.BLACK: set()}
        castled = {c: ("already" if _has_castled(board, c) else None) for c in (chess.WHITE, chess.BLACK)}
        had_check = False
        for m in moves:
            color = b.turn
            piece = b.piece_at(m.from_square)
            if piece is None:
                break
            san = b.san(m)
            if piece.piece_type == chess.PAWN:
                is_capture = b.is_capture(m)
                b.push(m)
                attacks_pawn = any(
                    (p := b.piece_at(sq)) and p.piece_type == chess.PAWN and p.color != color for sq in b.attacks(m.to_square)
                )
                b.pop()
                if is_capture or attacks_pawn:
                    seen_breaks[color].add(san.rstrip("+#"))
            if b.is_castling(m) and castled[color] is None:
                castled[color] = "kingside" if b.is_kingside_castling(m) else "queenside"
            if b.is_capture(m):
                captures[san] += 1
            b.push(m)
            if b.is_check():
                had_check = True
        for c in (chess.WHITE, chess.BLACK):
            for s in seen_breaks[c]:
                breaks[c][s] += 1
            castle[c][castled[c] or "not castled"] += 1
            for sq, p in b.piece_map().items():
                if p.color == c and p.piece_type in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN):
                    start = board0.piece_at(sq)
                    if start and start.piece_type == p.piece_type and start.color == c:
                        continue  # never moved from where it stood in the study position
                    placements[c][(p.piece_type, sq)] += 1
            for sq in _holes(b, c):
                holes[c][sq] += 1
                occ = b.piece_at(sq)
                if occ and occ.color != c and occ.piece_type != chess.PAWN:
                    occupied_holes[c][sq] += 1
        for s in _structure_tags(b):
            structures[s] += 1
        if had_check:
            checks_games += 1
        if result in ("1-0", "0-1") and total_plies <= 60:
            early_decisive[result] += 1
    return {
        "breaks": breaks,
        "placements": placements,
        "castle": castle,
        "structures": structures,
        "holes": holes,
        "occupiedHoles": occupied_holes,
        "captures": captures,
        "checksGames": checks_games,
        "earlyDecisive": early_decisive,
    }


def _has_castled(board: chess.Board, color: bool) -> bool:
    k = board.king(color)
    if k is None:
        return False
    home = chess.E1 if color == chess.WHITE else chess.E8
    return k != home and not board.has_castling_rights(color) and chess.square_file(k) in (1, 2, 6)


def _holes(b: chess.Board, color: bool) -> list[int]:
    """Central squares on `color`'s 4th rank (White) / 5th rank (Black) that its pawns can
    never defend again — the classic outpost squares (e.g. d5 for Black in the Sicilian)."""
    ranks = (3,) if color == chess.WHITE else (4,)
    out = []
    pawns = b.pieces(chess.PAWN, color)
    for f in (2, 3, 4, 5):  # c..f files
        for r in ranks:
            sq = chess.square(f, r)
            defendable = False
            for af in (f - 1, f + 1):
                if not 0 <= af <= 7:
                    continue
                for p in pawns:
                    if chess.square_file(p) == af and ((color == chess.WHITE and chess.square_rank(p) < r) or (color == chess.BLACK and chess.square_rank(p) > r)):
                        defendable = True
            if not defendable:
                out.append(sq)
    return out


def _structure_tags(b: chess.Board) -> list[str]:
    tags = []
    for color in (chess.WHITE, chess.BLACK):
        side = SIDE[color]
        pawns = b.pieces(chess.PAWN, color)
        files = [chess.square_file(p) for p in pawns]
        fc = Counter(files)
        if 3 in fc and fc[3] == 1 and 2 not in fc and 4 not in fc:
            tags.append(f"Isolated d-pawn (IQP) for {side}")
        if any(v > 1 for v in fc.values()):
            tags.append(f"{side} has doubled pawns")
    wp = b.pieces(chess.PAWN, chess.WHITE)
    bp = b.pieces(chess.PAWN, chess.BLACK)
    wf = {chess.square_file(p) for p in wp}
    bf = {chess.square_file(p) for p in bp}
    if chess.C4 in wp and chess.E4 in wp and 2 not in bf:
        tags.append("Maroczy-bind structure (White pawns on c4 and e4)")
    if chess.C5 in bp and chess.E5 in bp and 2 not in wf:
        tags.append("Reversed Maroczy bind (Black pawns on c5 and e5)")
    if (chess.E4 in wp and chess.E5 in bp) or (chess.D4 in wp and chess.D5 in bp):
        tags.append("Locked centre (blocked central pawns)")
    for f, name in ((2, "c"), (3, "d"), (4, "e"), (5, "f")):
        if f not in wf and f not in bf:
            tags.append(f"Open {name}-file")
        elif f not in wf:
            tags.append(f"Half-open {name}-file for White")
        elif f not in bf:
            tags.append(f"Half-open {name}-file for Black")
    return tags


def _pct(k: int, n: int) -> int:
    return round(100 * k / n) if n else 0


def _break_items(color: bool, f: dict, n: int) -> list[dict]:
    items = []
    for label, k in f["breaks"][color].most_common(3):
        if _pct(k, n) < 15:
            continue
        move = label if color == chess.WHITE else f"...{label}"
        what = "a pawn exchange that opens lines" if "x" in label else "a pawn break that challenges the opponent's pawns"
        items.append({"kind": "pawn-break", "text": f"{SIDE[color]} plays {move} in {_pct(k, n)}% of games — {what}.", "games": k, "pct": _pct(k, n)})
    return items


def _placement_items(color: bool, f: dict, n: int) -> list[dict]:
    items = []
    for (pt, sq), k in f["placements"][color].most_common(4):
        if _pct(k, n) < 20:
            continue
        items.append({"kind": "piece", "text": f"A {SIDE[color]} {PIECE_NAMES[pt]} stands on {chess.square_name(sq)} about 12 moves later in {_pct(k, n)}% of games.", "games": k, "pct": _pct(k, n)})
    return items


def _side_section(color: bool, f: dict, n: int) -> dict:
    items = _break_items(color, f, n) + _placement_items(color, f, n)
    cs = f["castle"][color]
    if cs:
        (where, k), = cs.most_common(1)
        if where == "already":
            pass
        elif where == "not castled":
            if _pct(k, n) >= 40:
                items.append({"kind": "king", "text": f"{SIDE[color]} often delays castling — the king is still uncastled after 12 moves in {_pct(k, n)}% of games.", "games": k, "pct": _pct(k, n)})
        else:
            other = cs.get("queenside" if where == "kingside" else "kingside", 0)
            txt = f"{SIDE[color]} castles {where} in {_pct(k, n)}% of games"
            if other and _pct(other, n) >= 10:
                txt += f" ({'queenside' if where == 'kingside' else 'kingside'} in {_pct(other, n)}% — watch for opposite-side castling and pawn storms)"
            items.append({"kind": "king", "text": txt + ".", "games": k, "pct": _pct(k, n)})
    return {"title": f"{SIDE[color]}'s typical plans", "games": n, "items": items}


def _structure_section(f: dict, n: int) -> dict:
    items = []
    for tag, k in f["structures"].most_common(6):
        if _pct(k, n) >= 25:
            items.append({"kind": "structure", "text": f"{tag} — seen in {_pct(k, n)}% of games about 12 moves later.", "games": k, "pct": _pct(k, n)})
    for color in (chess.WHITE, chess.BLACK):
        for sq, k in f["holes"][color].most_common(3):
            occ = f["occupiedHoles"][color][sq]
            # Only report holes the opponent actually uses — that's what makes them weaknesses.
            if _pct(k, n) >= 30 and occ and _pct(occ, n) >= 10:
                name = chess.square_name(sq)
                txt = (
                    f"{name} is a weak square for {SIDE[color]} — no {SIDE[color]} pawn can defend it in {_pct(k, n)}% of games, "
                    f"and {SIDE[not color]} puts a piece on {name} in {_pct(occ, n)}% of games (an outpost)."
                )
                items.append({"kind": "square", "text": txt, "games": occ, "pct": _pct(occ, n)})
    return {"title": "Pawn structure & key squares", "games": n, "items": items}


def _tactics_section(f: dict, rows, n: int, board0: chess.Board) -> dict:
    items = []
    if f["checksGames"]:
        items.append({"kind": "tactic", "text": f"Checks occur within the next 12 moves in {_pct(f['checksGames'], n)}% of games.", "games": f["checksGames"], "pct": _pct(f["checksGames"], n)})
    caps = f["captures"].most_common(3)
    if caps:
        items.append({"kind": "tactic", "text": "Most frequent captures shortly after this position: " + ", ".join(f"{s} ({k})" for s, k in caps) + ".", "games": sum(k for _, k in caps), "pct": None})
    ed = f["earlyDecisive"]
    total_ed = ed["1-0"] + ed["0-1"]
    if total_ed and _pct(total_ed, n) >= 15:
        items.append({"kind": "tactic", "text": f"Sharp position: {_pct(total_ed, n)}% of games were decided within 30 moves (White won {ed['1-0']}, Black won {ed['0-1']}).", "games": total_ed, "pct": _pct(total_ed, n)})
    return {"title": "Attacking & tactical patterns", "games": n, "items": items}
