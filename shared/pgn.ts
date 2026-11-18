/**
 * PGN parsing into a merged repertoire move tree.
 *
 * - Handles headers, move numbers, comments ({...}, ;, %), NAGs and suffix
 *   annotations, recursive variations, results, 0-0 castling, custom FEN starts.
 * - Every game in the file is merged into one tree per starting position, so
 *   shared opening moves are stored once and variations branch correctly.
 * - Moves are validated with chess.js. A game containing an illegal move is
 *   reported as an error (never silently dropped).
 */
import { Chess } from "chess.js";

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export type Arrow = { from: string; to: string; color: string };

export interface TreeNode {
  id: number;
  san: string;
  from: string;
  to: string;
  promotion?: string;
  color: "w" | "b";
  moveNumber: number;
  fenBefore: string;
  fenAfter: string;
  comment?: string;
  nags: string[];
  arrows: Arrow[];
  highlights: { square: string; color: string }[];
  games: number[];
  children: TreeNode[];
  parent: TreeNode | null;
  depth: number;
}

export interface TreeRoot {
  fen: string;
  comment?: string;
  children: TreeNode[];
}

export interface GameSummary {
  index: number; // 1-based
  title: string;
  headers: Record<string, string>;
  moveCount: number; // moves (incl. variations) in this game
  variationCount: number;
  newMoves: number; // moves not already present from earlier games
  error?: string;
}

export interface LineMove {
  nodeId: number;
  san: string;
  from: string;
  to: string;
  promotion?: string;
  color: "w" | "b";
  moveNumber: number;
  fenBefore: string;
  fenAfter: string;
  comment?: string;
  nags: string[];
  arrows: Arrow[];
  highlights: { square: string; color: string }[];
}

export interface Line {
  key: string;
  index: number; // 0-based order in tree (DFS, mainline first)
  startFen: string;
  moves: LineMove[];
  title: string; // chapter / game title
  label: string; // distinguishing moves, e.g. "6.Bg5 e6 7.f4"
  notation: string; // full move text
}

export interface ParseResult {
  roots: TreeRoot[];
  games: GameSummary[];
  lines: Line[];
  nodeCount: number;
  errors: string[];
  warnings: string[];
  /** position key (FEN without clocks) -> nodes reaching that position */
  positions: Map<string, TreeNode[]>;
}

const NAG_SYMBOLS: Record<string, string> = {
  "1": "!",
  "2": "?",
  "3": "!!",
  "4": "??",
  "5": "!?",
  "6": "?!",
  "7": "□",
  "10": "=",
  "13": "∞",
  "14": "⩲",
  "15": "⩱",
  "16": "±",
  "17": "∓",
  "18": "+−",
  "19": "−+",
  "22": "⨀",
  "32": "⟳",
  "36": "→",
  "40": "↑",
  "132": "⇆",
  "138": "⊕",
  "146": "N",
};
const SUFFIX_TO_NAG: Record<string, string> = { "!": "1", "?": "2", "!!": "3", "??": "4", "!?": "5", "?!": "6" };

export function nagSymbol(nag: string): string {
  return NAG_SYMBOLS[nag] ?? `$${nag}`;
}

export function positionKey(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

/** cyrb53 hash -> stable short string, works in browser and Node. */
export function hashString(str: string): string {
  let h1 = 0xdeadbeef,
    h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// ---------------------------------------------------------------- tokenizer

type Token =
  | { t: "header"; key: string; value: string; line: number }
  | { t: "comment"; text: string; line: number }
  | { t: "move"; text: string; line: number }
  | { t: "nag"; nag: string; line: number }
  | { t: "open"; line: number }
  | { t: "close"; line: number }
  | { t: "result"; text: string; line: number };

const RESULT_RE = /^(1-0|0-1|1\/2-1\/2|½-½|\*)$/;

function tokenize(input: string): Token[] {
  const s = input.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  const n = s.length;
  let atLineStart = true;

  while (i < n) {
    const c = s[i];
    if (c === "\n") {
      line++;
      i++;
      atLineStart = true;
      continue;
    }
    if (c === " " || c === "\t" || c === "\f" || c === "\v") {
      i++;
      continue;
    }
    if (c === "%" && atLineStart) {
      while (i < n && s[i] !== "\n") i++;
      continue;
    }
    atLineStart = false;
    if (c === "[") {
      // header: [Key "value"]
      const startLine = line;
      let j = i + 1;
      while (j < n && /\s/.test(s[j])) j++;
      let key = "";
      while (j < n && /[A-Za-z0-9_]/.test(s[j])) key += s[j++];
      while (j < n && /[ \t]/.test(s[j])) j++;
      let value = "";
      if (s[j] === '"') {
        j++;
        while (j < n && s[j] !== '"') {
          if (s[j] === "\\" && j + 1 < n) {
            value += s[j + 1];
            j += 2;
            continue;
          }
          if (s[j] === "\n") line++;
          value += s[j++];
        }
        j++; // closing quote
      }
      while (j < n && s[j] !== "]" && s[j] !== "\n") j++;
      if (s[j] === "]") j++;
      tokens.push({ t: "header", key, value, line: startLine });
      i = j;
      continue;
    }
    if (c === "{") {
      const startLine = line;
      let j = i + 1;
      let text = "";
      while (j < n && s[j] !== "}") {
        if (s[j] === "\n") line++;
        text += s[j++];
      }
      i = j + 1;
      tokens.push({ t: "comment", text, line: startLine });
      continue;
    }
    if (c === ";") {
      let j = i + 1;
      let text = "";
      while (j < n && s[j] !== "\n") text += s[j++];
      i = j;
      tokens.push({ t: "comment", text, line });
      continue;
    }
    if (c === "(") {
      tokens.push({ t: "open", line });
      i++;
      continue;
    }
    if (c === ")") {
      tokens.push({ t: "close", line });
      i++;
      continue;
    }
    if (c === "$") {
      let j = i + 1;
      let num = "";
      while (j < n && /[0-9]/.test(s[j])) num += s[j++];
      i = j;
      if (num) tokens.push({ t: "nag", nag: num, line });
      continue;
    }
    // generic symbol
    let j = i;
    let word = "";
    while (j < n && !/[\s{}();[\]$]/.test(s[j])) word += s[j++];
    i = j;
    if (!word) {
      i++;
      continue;
    }
    if (RESULT_RE.test(word)) {
      tokens.push({ t: "result", text: word, line });
      continue;
    }
    // Strip move numbers: "1.", "1...", "12.e4", "1...e5"
    const m = word.match(/^(\d+)(\.+|…)(.*)$/);
    if (m) {
      word = m[3];
      if (!word) continue;
    } else if (/^\d+$/.test(word)) {
      // bare move number without dot
      continue;
    }
    // Leading dots e.g. "...e5"
    word = word.replace(/^\.+/, "");
    if (!word) continue;
    // suffix annotations
    const suf = word.match(/^(.*?)(!!|\?\?|!\?|\?!|!|\?)$/);
    if (suf && suf[1]) {
      tokens.push({ t: "move", text: suf[1], line });
      tokens.push({ t: "nag", nag: SUFFIX_TO_NAG[suf[2]], line });
      continue;
    }
    tokens.push({ t: "move", text: word, line });
  }
  return tokens;
}

// ------------------------------------------------------------- comment meta

function parseCommentMeta(raw: string) {
  const arrows: Arrow[] = [];
  const highlights: { square: string; color: string }[] = [];
  const colorMap: Record<string, string> = { G: "green", R: "red", Y: "yellow", B: "blue", O: "orange", C: "cyan" };
  let text = raw.replace(/\[%(\w+)\s+([^\]]*)\]/g, (_all, cmd: string, args: string) => {
    if (cmd === "cal") {
      for (const a of args.split(",")) {
        const mm = a.trim().match(/^([GRYBOC])([a-h][1-8])([a-h][1-8])$/);
        if (mm) arrows.push({ color: colorMap[mm[1]], from: mm[2], to: mm[3] });
      }
    } else if (cmd === "csl") {
      for (const a of args.split(",")) {
        const mm = a.trim().match(/^([GRYBOC])([a-h][1-8])$/);
        if (mm) highlights.push({ color: colorMap[mm[1]], square: mm[2] });
      }
    }
    return ""; // drop %clk, %eval, %emt etc. from visible text
  });
  text = text.replace(/\s+/g, " ").trim();
  return { text, arrows, highlights };
}

// ------------------------------------------------------------------- parser

function gameTitle(headers: Record<string, string>, index: number): string {
  const clean = (v?: string) => (v && v !== "?" && v !== "??" && v.trim() !== "" ? v.trim() : "");
  const event = clean(headers.Event);
  const opening = clean(headers.Opening);
  const variation = clean(headers.Variation);
  const white = clean(headers.White);
  const black = clean(headers.Black);
  // Lichess studies: Event = "Study name: Chapter name"
  if (headers.ChapterName) return headers.ChapterName;
  if (event && /:/.test(event) && headers.Site?.includes("lichess.org/study")) {
    return event.split(":").slice(1).join(":").trim() || event;
  }
  if (opening) return variation ? `${opening}: ${variation}` : opening;
  if (event && !/^(casual|rated|live|online)/i.test(event)) return event;
  if (white && black && !(white === "?" && black === "?")) return `${white} – ${black}`;
  if (event) return event;
  return `Game ${index}`;
}

interface RawGame {
  headers: Record<string, string>;
  body: Token[];
  line: number;
}

function splitGames(tokens: Token[]): RawGame[] {
  const games: RawGame[] = [];
  let cur: RawGame | null = null;
  let seenMoves = false;
  for (const tok of tokens) {
    if (tok.t === "header") {
      if (!cur || seenMoves) {
        cur = { headers: {}, body: [], line: tok.line };
        games.push(cur);
        seenMoves = false;
      }
      cur.headers[tok.key] = tok.value;
      continue;
    }
    if (!cur) {
      cur = { headers: {}, body: [], line: tok.line };
      games.push(cur);
      seenMoves = false;
    }
    if (tok.t === "result") {
      // A result at depth 0 ends the game.
      let depth = 0;
      for (const b of cur.body) {
        if (b.t === "open") depth++;
        else if (b.t === "close") depth--;
      }
      if (depth <= 0) {
        cur.headers.__result = tok.text;
        cur = null;
        seenMoves = false;
        continue;
      }
      continue; // results inside variations are ignored
    }
    if (tok.t === "move") seenMoves = true;
    cur.body.push(tok);
  }
  // drop completely empty pseudo-games (e.g. trailing whitespace/comments only)
  return games.filter((g) => Object.keys(g.headers).some((k) => k !== "__result") || g.body.some((b) => b.t === "move"));
}

function normalizeSan(raw: string): string {
  let san = raw.replace(/0-0-0/g, "O-O-O").replace(/0-0/g, "O-O");
  san = san.replace(/^([KQRBN])x?:/, "$1x").replace(/[+#]+$/, "");
  san = san.replace(/e\.p\.?$/i, "");
  return san;
}

let nodeIdCounter = 0;

export function parsePgn(input: string): ParseResult {
  nodeIdCounter = 0;
  const result: ParseResult = {
    roots: [],
    games: [],
    lines: [],
    nodeCount: 0,
    errors: [],
    warnings: [],
    positions: new Map(),
  };
  if (!input || !input.trim()) {
    result.errors.push("The PGN is empty.");
    return result;
  }
  const tokens = tokenize(input);
  const rawGames = splitGames(tokens);
  if (rawGames.length === 0) {
    result.errors.push("No games or moves were found in this PGN.");
    return result;
  }

  const chess = new Chess();

  rawGames.forEach((g, gi) => {
    const index = gi + 1;
    const headers = { ...g.headers };
    delete headers.__result;
    const summary: GameSummary = {
      index,
      title: gameTitle(headers, index),
      headers,
      moveCount: 0,
      variationCount: 0,
      newMoves: 0,
    };
    result.games.push(summary);

    const variant = headers.Variant?.toLowerCase();
    if (variant && !["standard", "chess", "from position", "normal"].includes(variant)) {
      summary.error = `Game ${index} ("${summary.title}") uses the unsupported variant "${headers.Variant}".`;
      result.errors.push(summary.error);
      return;
    }

    let startFen = START_FEN;
    if (headers.FEN) {
      try {
        chess.load(headers.FEN);
        startFen = chess.fen();
      } catch (e) {
        summary.error = `Game ${index} ("${summary.title}") has an invalid FEN header: ${(e as Error).message}`;
        result.errors.push(summary.error);
        return;
      }
    }

    // Parse into a temporary tree first so a broken game doesn't half-merge.
    type TmpNode = { san: string; comment?: string; nags: string[]; children: TmpNode[]; line: number; preComment?: string };
    const tmpRoot: TmpNode = { san: "", nags: [], children: [], line: g.line };
    let gameComment = "";
    let current: TmpNode = tmpRoot;
    let lastMove: TmpNode | null = null;
    const parentOf = new Map<TmpNode, TmpNode>();
    const stack: { current: TmpNode; lastMove: TmpNode | null }[] = [];
    let pendingComment = "";
    let structuralError = "";

    for (const tok of g.body) {
      if (structuralError) break;
      switch (tok.t) {
        case "move": {
          const node: TmpNode = { san: tok.text, nags: [], children: [], line: tok.line };
          if (pendingComment) {
            node.preComment = pendingComment;
            pendingComment = "";
          }
          current.children.push(node);
          parentOf.set(node, current);
          current = node;
          lastMove = node;
          break;
        }
        case "comment": {
          if (lastMove && current === lastMove && !pendingComment) {
            lastMove.comment = lastMove.comment ? `${lastMove.comment} ${tok.text}` : tok.text;
          } else if (current === tmpRoot && stack.length === 0) {
            gameComment = gameComment ? `${gameComment} ${tok.text}` : tok.text;
          } else {
            pendingComment = pendingComment ? `${pendingComment} ${tok.text}` : tok.text;
          }
          break;
        }
        case "nag": {
          if (lastMove && current === lastMove) lastMove.nags.push(tok.nag);
          break;
        }
        case "open": {
          if (!lastMove) {
            structuralError = `Game ${index}, line ${tok.line}: a variation "(" appears before any move.`;
            break;
          }
          stack.push({ current, lastMove });
          const parent = parentOf.get(lastMove)!;
          current = parent;
          lastMove = null;
          pendingComment = "";
          break;
        }
        case "close": {
          const st = stack.pop();
          if (!st) {
            structuralError = `Game ${index}, line ${tok.line}: unmatched ")".`;
            break;
          }
          if (pendingComment && lastMove) lastMove.comment = (lastMove.comment ? lastMove.comment + " " : "") + pendingComment;
          pendingComment = "";
          current = st.current;
          lastMove = st.lastMove;
          break;
        }
        default:
          break;
      }
    }
    if (!structuralError && stack.length > 0) {
      result.warnings.push(`Game ${index} ("${summary.title}"): ${stack.length} variation(s) were not closed with ")"; they were closed automatically.`);
    }
    if (structuralError) {
      summary.error = structuralError;
      result.errors.push(structuralError);
      return;
    }

    // Validate every move with chess.js (DFS) before merging.
    type Validated = { tmp: TmpNode; san: string; from: string; to: string; promotion?: string; color: "w" | "b"; moveNumber: number; fenBefore: string; fenAfter: string; children: Validated[] };
    let validationError = "";
    let moveCount = 0;
    let variationCount = 0;
    const validate = (tmp: TmpNode, fen: string, path: string[]): Validated[] => {
      const out: Validated[] = [];
      tmp.children.forEach((child, ci) => {
        if (validationError) return;
        if (ci > 0) variationCount++;
        chess.load(fen);
        const raw = child.san;
        if (raw === "--" || raw === "Z0" || raw === "null") {
          validationError = `Game ${index} ("${summary.title}"), line ${child.line}: null moves ("${raw}") are not supported in a training repertoire.`;
          return;
        }
        const san = normalizeSan(raw);
        let mv;
        try {
          mv = chess.move(san, { strict: false });
        } catch {
          mv = null;
        }
        if (!mv) {
          const turn = fen.split(" ")[1] === "w" ? "White" : "Black";
          const num = fen.split(" ")[5];
          const ctx = path.length ? ` after ${path.slice(-6).join(" ")}` : " from the starting position";
          validationError = `Game ${index} ("${summary.title}"), line ${child.line}: illegal or unreadable move "${raw}" for ${turn} on move ${num}${ctx}.`;
          return;
        }
        moveCount++;
        const fenAfter = chess.fen();
        const numStr = mv.color === "w" ? `${fen.split(" ")[5]}.` : path.length === 0 ? `${fen.split(" ")[5]}...` : "";
        const v: Validated = {
          tmp: child,
          san: mv.san,
          from: mv.from,
          to: mv.to,
          promotion: mv.promotion,
          color: mv.color,
          moveNumber: parseInt(fen.split(" ")[5], 10),
          fenBefore: fen,
          fenAfter,
          children: [],
        };
        v.children = validate(child, fenAfter, [...path, `${numStr}${mv.san}`]);
        out.push(v);
      });
      return out;
    };
    const validated = validate(tmpRoot, startFen, []);
    if (validationError) {
      summary.error = validationError;
      result.errors.push(validationError);
      return;
    }
    if (moveCount === 0) {
      summary.error = `Game ${index} ("${summary.title}") contains no moves.`;
      result.warnings.push(summary.error);
      return;
    }
    summary.moveCount = moveCount;
    summary.variationCount = variationCount;

    // Merge into the global tree.
    let root = result.roots.find((r) => r.fen === startFen);
    if (!root) {
      root = { fen: startFen, children: [] };
      result.roots.push(root);
    }
    if (gameComment) {
      const meta = parseCommentMeta(gameComment);
      if (meta.text && !root.comment?.includes(meta.text)) root.comment = root.comment ? `${root.comment}\n${meta.text}` : meta.text;
    }
    const merge = (list: Validated[], targetChildren: TreeNode[], parent: TreeNode | null, depth: number) => {
      for (const v of list) {
        let node = targetChildren.find((c) => c.san === v.san);
        if (!node) {
          node = {
            id: ++nodeIdCounter,
            san: v.san,
            from: v.from,
            to: v.to,
            promotion: v.promotion,
            color: v.color,
            moveNumber: v.moveNumber,
            fenBefore: v.fenBefore,
            fenAfter: v.fenAfter,
            nags: [],
            arrows: [],
            highlights: [],
            games: [],
            children: [],
            parent,
            depth,
          };
          targetChildren.push(node);
          summary.newMoves++;
          result.nodeCount++;
          const pk = positionKey(v.fenAfter);
          const arr = result.positions.get(pk);
          if (arr) arr.push(node);
          else result.positions.set(pk, [node]);
        }
        if (!node.games.includes(index)) node.games.push(index);
        const rawComment = [v.tmp.preComment, v.tmp.comment].filter(Boolean).join(" ");
        if (rawComment) {
          const meta = parseCommentMeta(rawComment);
          if (meta.text && !(node.comment ?? "").includes(meta.text)) node.comment = node.comment ? `${node.comment} ${meta.text}` : meta.text;
          for (const a of meta.arrows) if (!node.arrows.some((x) => x.from === a.from && x.to === a.to)) node.arrows.push(a);
          for (const h of meta.highlights) if (!node.highlights.some((x) => x.square === h.square)) node.highlights.push(h);
        }
        for (const nag of v.tmp.nags) if (!node.nags.includes(nag)) node.nags.push(nag);
        merge(v.children, node.children, node, depth + 1);
      }
    };
    merge(validated, root.children, null, 0);
    if (summary.newMoves === 0) {
      result.warnings.push(`Game ${index} ("${summary.title}") only repeats moves already in the study, so it adds no new lines.`);
    }
  });

  result.lines = extractLines(result);
  if (result.lines.length === 0 && result.errors.length === 0) {
    result.errors.push("No playable moves were found in this PGN.");
  }
  return result;
}

export function moveLabel(m: { color: "w" | "b"; moveNumber: number; san: string }, forceNumber = false): string {
  if (m.color === "w") return `${m.moveNumber}.${m.san}`;
  return forceNumber ? `${m.moveNumber}...${m.san}` : m.san;
}

export function movesToNotation(moves: { color: "w" | "b"; moveNumber: number; san: string }[]): string {
  return moves.map((m, i) => moveLabel(m, i === 0)).join(" ");
}

function toLineMove(n: TreeNode): LineMove {
  return {
    nodeId: n.id,
    san: n.san,
    from: n.from,
    to: n.to,
    promotion: n.promotion,
    color: n.color,
    moveNumber: n.moveNumber,
    fenBefore: n.fenBefore,
    fenAfter: n.fenAfter,
    comment: n.comment,
    nags: n.nags,
    arrows: n.arrows,
    highlights: n.highlights,
  };
}

function extractLines(res: ParseResult): Line[] {
  const lines: Line[] = [];
  const titleFor = (gameIdx: number) => res.games.find((g) => g.index === gameIdx)?.title ?? `Game ${gameIdx}`;
  for (const root of res.roots) {
    const walk = (node: TreeNode, path: TreeNode[]) => {
      const p = [...path, node];
      if (node.children.length === 0) {
        // label: moves from the deepest point where this line leaves the main branch
        let branchIdx = -1;
        for (let i = p.length - 1; i >= 0; i--) {
          const siblings = i === 0 ? root.children : p[i - 1].children;
          if (siblings.length > 1 && siblings[0] !== p[i]) {
            branchIdx = i;
            break;
          }
        }
        const labelMoves = branchIdx >= 0 ? p.slice(branchIdx, branchIdx + 4) : [];
        const label = branchIdx >= 0 ? movesToNotation(labelMoves) + (p.length > branchIdx + 4 ? " …" : "") : "Main line";
        const moves = p.map(toLineMove);
        const notation = movesToNotation(moves);
        lines.push({
          key: hashString(root.fen + "|" + p.map((x) => x.san).join(" ")),
          index: lines.length,
          startFen: root.fen,
          moves,
          title: titleFor(node.games[0]),
          label,
          notation,
        });
        return;
      }
      for (const c of node.children) walk(c, p);
    };
    for (const c of root.children) walk(c, []);
  }
  return lines;
}

/** Summary safe to compute on the server and store. */
export function summarize(res: ParseResult) {
  return {
    gameCount: res.games.filter((g) => !g.error).length,
    lineCount: res.lines.length,
    moveCount: res.nodeCount,
    lineKeys: res.lines.map((l) => l.key),
  };
}

export interface QuizMove {
  san: string;
  from: string;
  to: string;
  promotion?: string;
}

export interface QuizPosition {
  key: string; // position key (FEN without clocks) — unique per position
  fen: string;
  turn: "w" | "b";
  moveNumber: number;
  /** Repertoire move(s) from this position; the first is the main choice. */
  moves: QuizMove[];
}

/**
 * Every distinct position in the study where the given side is to move,
 * with the repertoire's move(s) from it. Transpositions are merged, so a
 * position reached by different move orders appears only once.
 */
export function collectPositions(res: ParseResult, color: "white" | "black" | "both"): QuizPosition[] {
  const byKey = new Map<string, QuizPosition>();
  const add = (fen: string, child: TreeNode) => {
    if (color !== "both" && child.color !== color[0]) return;
    const key = positionKey(fen);
    let p = byKey.get(key);
    if (!p) {
      p = { key, fen, turn: child.color, moveNumber: child.moveNumber, moves: [] };
      byKey.set(key, p);
    }
    if (!p.moves.some((m) => m.san === child.san)) p.moves.push({ san: child.san, from: child.from, to: child.to, promotion: child.promotion });
  };
  const walk = (fen: string, children: TreeNode[]) => {
    for (const c of children) {
      add(fen, c);
      walk(c.fenAfter, c.children);
    }
  };
  res.roots.forEach((r) => walk(r.fen, r.children));
  return [...byKey.values()];
}

/** Pick up to `count` distinct positions at random (Fisher–Yates on a copy). */
export function samplePositions(positions: QuizPosition[], count: number, rand: () => number = Math.random): QuizPosition[] {
  const a = [...positions];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, count);
}

/** Guess which side the repertoire is for, from how the tree branches. */
export function guessColor(res: ParseResult): "white" | "black" | "both" {
  // In a White repertoire Black's moves branch (many replies), White's don't.
  let wBranch = 0,
    bBranch = 0;
  const visit = (children: TreeNode[]) => {
    if (children.length > 1) {
      if (children[0].color === "w") wBranch += children.length - 1;
      else bBranch += children.length - 1;
    }
    children.forEach((c) => visit(c.children));
  };
  res.roots.forEach((r) => visit(r.children));
  // The side that branches more is usually the opponent (you prepare replies to their options).
  if (wBranch > bBranch) return "black";
  return "white";
}
