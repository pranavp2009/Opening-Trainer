"""Study + game processing with python-chess: position keys, study trees, game indexing."""
from __future__ import annotations

import hashlib
import io
import re
from dataclasses import dataclass, field
from functools import cached_property

import chess
import chess.pgn
import chess.polyglot

INDEX_PLIES = 60  # opening research: index the first 30 moves of every game


def pos_key(board: chess.Board) -> int:
    """Signed 64-bit Zobrist hash: transposition-aware (same position = same key)."""
    h = chess.polyglot.zobrist_hash(board)
    return h - (1 << 64) if h >= (1 << 63) else h


def short_fen(board: chess.Board) -> str:
    return " ".join(board.fen().split(" ")[:4])


def san_label(board: chess.Board, move: chess.Move) -> str:
    num = board.fullmove_number
    san = board.san(move)
    return f"{num}.{san}" if board.turn == chess.WHITE else f"{num}...{san}"


# ------------------------------------------------------------------ study


@dataclass
class StudyPosition:
    key: int
    fen: str
    ply: int
    path: list[str]                     # SAN moves from the start position
    repertoire: list[str] = field(default_factory=list)  # study moves from here (SAN)
    lines: list[int] = field(default_factory=list)       # indices of lines through here


@dataclass
class StudyLine:
    index: int
    title: str
    sans: list[str]
    notation: str
    keys: list[int]                     # position keys along the line (before each move + final)
    start_fen: str


MIN_MATCH_PLY = 3  # a game must reach a study position at least this deep (e.g. 1.e4 c5 2.Nf3)


@dataclass
class Study:
    positions: dict[int, StudyPosition]
    lines: list[StudyLine]
    errors: list[str]

    @cached_property
    def fingerprint(self) -> str:
        """Stable id for the study's set of positions (used in cache keys)."""
        return hashlib.sha1(",".join(map(str, sorted(self.positions))).encode()).hexdigest()[:16]

    @property
    def match_keys(self) -> set[int]:
        """Positions that make a game relevant to this study. Very early positions
        (like the one after 1.e4) are shared by countless openings, so a game must
        reach a position at least MIN_MATCH_PLY plies deep (or the study's deepest
        position, for very short studies)."""
        if not self.positions:
            return set()
        deepest = max(p.ply for p in self.positions.values())
        threshold = max(1, min(MIN_MATCH_PLY, deepest))
        return {k for k, p in self.positions.items() if p.ply >= threshold}


def _game_title(headers: chess.pgn.Headers, i: int) -> str:
    def ok(v):
        return v and v not in ("?", "??", "")

    if ok(headers.get("ChapterName")):
        return headers["ChapterName"]
    ev = headers.get("Event", "")
    if ok(headers.get("Opening")):
        return headers["Opening"] + (f": {headers['Variation']}" if ok(headers.get("Variation")) else "")
    if ok(ev):
        return ev.split(":", 1)[1].strip() if "lichess.org/study" in headers.get("Site", "") and ":" in ev else ev
    return f"Game {i}"


def parse_study(pgn_text: str) -> Study:
    """Merge every game and variation of a study PGN into positions + root-to-leaf lines."""
    positions: dict[int, StudyPosition] = {}
    lines: list[StudyLine] = []
    errors: list[str] = []
    seen_line_keys: set[tuple] = set()
    stream = io.StringIO(pgn_text)
    gi = 0
    while True:
        try:
            game = chess.pgn.read_game(stream)
        except Exception as e:  # pragma: no cover - defensive
            errors.append(f"Game {gi + 1}: {e}")
            break
        if game is None:
            break
        gi += 1
        if game.errors:
            errors.append(f"Game {gi}: {game.errors[0]}")
            continue
        title = _game_title(game.headers, gi)
        start = game.board()
        start_fen = start.fen()

        def walk(node: chess.pgn.GameNode, board: chess.Board, path: list[str], keys: list[int]):
            k = pos_key(board)
            sp = positions.get(k)
            if sp is None:
                sp = positions[k] = StudyPosition(key=k, fen=board.fen(), ply=len(path), path=list(path))
            if not node.variations:
                sig = (start_fen, tuple(path))
                if path and sig not in seen_line_keys:
                    seen_line_keys.add(sig)
                    idx = len(lines)
                    b = chess.Board(start_fen)
                    labels = []
                    for s in path:
                        mv = b.parse_san(s)
                        labels.append(san_label(b, mv) if (b.turn == chess.WHITE or not labels) else b.san(mv))
                        b.push(mv)
                    lines.append(StudyLine(idx, title, list(path), " ".join(labels), keys + [k], start_fen))
                return
            for var in node.variations:
                mv = var.move
                san = board.san(mv)
                if san not in sp.repertoire:
                    sp.repertoire.append(san)
                board.push(mv)
                walk(var, board, path + [san], keys + [k])
                board.pop()

        walk(game, start, [], [])

    for line in lines:
        for k in line.keys:
            if k in positions and line.index not in positions[k].lines:
                positions[k].lines.append(line.index)
    return Study(positions, lines, errors)


# ------------------------------------------------------------------ games

_RESULTS = {"1-0", "0-1", "1/2-1/2", "*"}


def _surname(name: str) -> str:
    n = (name or "").strip().lower()
    n = n.split(",")[0] if "," in n else (n.split()[-1] if n.split() else n)
    return re.sub(r"[^a-z0-9]", "", n)


@dataclass
class ParsedGame:
    headers: dict[str, str]
    sans: list[str]
    ucis: list[str]
    keys: list[int]                     # key before each ply, plus final position
    result: str
    pgn: str

    @property
    def ply_count(self) -> int:
        return len(self.sans)


def parse_game(pgn_text: str) -> ParsedGame | None:
    """Parse one PGN game; returns None for unreadable/non-standard games."""
    try:
        game = chess.pgn.read_game(io.StringIO(pgn_text))
    except Exception:
        return None
    if game is None:
        return None
    variant = game.headers.get("Variant", "Standard").lower()
    if variant not in ("standard", "chess", "from position", "normal"):
        return None
    board = game.board()
    sans, ucis, keys = [], [], []
    try:
        for mv in game.mainline_moves():
            keys.append(pos_key(board))
            sans.append(board.san(mv))
            ucis.append(mv.uci())
            board.push(mv)
    except Exception:
        return None
    if game.errors and not sans:
        return None
    keys.append(pos_key(board))
    result = game.headers.get("Result", "*")
    if result not in _RESULTS:
        result = "*"
    exporter = chess.pgn.StringExporter(headers=True, variations=False, comments=False)
    return ParsedGame(dict(game.headers), sans, ucis, keys, result, game.accept(exporter))


def dedupe_key(pg: ParsedGame) -> str:
    """Same players (by surname) + same date + same moves ⇒ same game, whatever the source."""
    h = pg.headers
    date = (h.get("Date") or h.get("UTCDate") or "").replace("?", "")[:10]
    sig = "|".join([_surname(h.get("White", "")), _surname(h.get("Black", "")), date, " ".join(pg.sans[:80])])
    return hashlib.sha1(sig.encode()).hexdigest()


def split_pgn(text: str) -> list[str]:
    """Split a multi-game PGN into individual game strings."""
    games, cur, in_moves = [], [], False
    for line in text.splitlines():
        if line.startswith("[") and in_moves:
            games.append("\n".join(cur))
            cur, in_moves = [], False
        if line.strip() and not line.startswith("["):
            in_moves = True
        cur.append(line)
    if any(l.strip() for l in cur):
        games.append("\n".join(cur))
    return [g for g in games if g.strip()]
