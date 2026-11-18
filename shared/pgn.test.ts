import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePgn, guessColor, positionKey, collectPositions, samplePositions } from "./pgn.ts";

const SICILIAN = `[Event "Najdorf repertoire"]
[Site "?"]
[White "?"]
[Black "?"]
[Result "*"]

1. e4 c5 2. Nf3 d6 {Najdorf move order} 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Bg5 (6. Be3 e5 7. Nb3 Be6 (7... Be7 8. f3) 8. f3) (6. Be2!? e5 7. Nb3) 6... e6 7. f4 $1 *

[Event "Alapin"]
[Result "*"]

1.e4 c5 2.c3 d5 3.exd5 Qxd5 4.d4 Nf6 *
`;

test("parses variations and merges games into one tree", () => {
  const r = parsePgn(SICILIAN);
  assert.deepEqual(r.errors, []);
  assert.equal(r.games.length, 2);
  assert.equal(r.roots.length, 1);
  assert.equal(r.roots[0].children.length, 1); // 1.e4 shared
  // lines: 6.Bg5 main, 6.Be3...Be6 8.f3, 6.Be3 ... 7...Be7 8.f3, 6.Be2, Alapin
  assert.equal(r.lines.length, 5);
  assert.equal(r.lines[0].notation, "1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Nxd4 Nf6 5.Nc3 a6 6.Bg5 e6 7.f4");
  assert.ok(r.lines.some((l) => l.notation.endsWith("7.Nb3 Be7 8.f3")));
  const d6 = r.lines[0].moves[3];
  assert.equal(d6.comment, "Najdorf move order");
  assert.deepEqual(r.lines[0].moves.at(-1)!.nags, ["1"]);
  const be2 = r.lines.find((l) => l.notation.includes("6.Be2"))!;
  assert.deepEqual(be2.moves[10].nags, ["5"]);
  assert.equal(guessColor(r), "black"); // White moves branch -> Black repertoire
  // keys are stable & unique
  assert.equal(new Set(r.lines.map((l) => l.key)).size, 5);
  assert.equal(parsePgn(SICILIAN).lines[2].key, r.lines[2].key);
});

test("reports illegal moves with context instead of dropping silently", () => {
  const r = parsePgn(`1. e4 e5 2. Nf3 Nc6 3. Bb6 a6 *`);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /Bb6/);
  assert.equal(r.lines.length, 0);
});

test("handles no headers, 0-0 castling, comments, semicolons and lichess arrows", () => {
  const r = parsePgn(`1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.0-0 ; castle
  Nf6 {[%cal Gd2d4,Rf3g5] Main idea [%clk 0:05:00]} 5.d3 1-0`);
  assert.deepEqual(r.errors, []);
  const line = r.lines[0];
  assert.equal(line.moves[6].san, "O-O");
  assert.equal(line.moves[6].comment, "castle");
  assert.equal(line.moves[7].comment, "Main idea");
  assert.equal(line.moves[7].arrows.length, 2);
});

test("supports FEN starts and transposition lookup", () => {
  const r = parsePgn(`[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"]
[SetUp "1"]

1... c5 2. Nf3 *

1. d4 Nf6 2. c4 e6 (2... g6) 3. Nf3 *
1. Nf3 Nf6 2. c4 e6 3. d4 *`);
  assert.deepEqual(r.errors, []);
  assert.equal(r.roots.length, 2);
  // 1.d4 Nf6 2.c4 e6 3.Nf3 and 1.Nf3 Nf6 2.c4 e6 3.d4 reach the same position
  const l1 = r.lines.find((l) => l.notation === "1.d4 Nf6 2.c4 e6 3.Nf3")!;
  const nodes = r.positions.get(positionKey(l1.moves.at(-1)!.fenAfter))!;
  assert.equal(nodes.length, 2);
});

test("variation comments, nested variations and move numbers glued to moves", () => {
  const r = parsePgn(`1.d4 d5 2.c4 ({London} 2.Bf4 Nf6 (2...c5 3.e3) 3.e3) 2...e6 3.Nc3 *`);
  assert.deepEqual(r.errors, []);
  assert.equal(r.lines.length, 3);
  const london = r.lines.find((l) => l.notation.startsWith("1.d4 d5 2.Bf4 Nf6"))!;
  assert.equal(london.moves[2].comment, "London");
});

test("errors on empty input", () => {
  assert.ok(parsePgn("   ").errors.length > 0);
  assert.ok(parsePgn("[Event \"x\"]\n\n*").errors.length + parsePgn("[Event \"x\"]\n\n*").warnings.length > 0);
});

test("collects unique positions for the chosen side, merging transpositions", () => {
  const r = parsePgn(`1. d4 Nf6 2. c4 e6 3. Nf3 d5 *
1. Nf3 Nf6 2. c4 e6 3. d4 Be7 *`);
  const black = collectPositions(r, "black");
  assert.ok(black.every((p) => p.turn === "b"));
  // Same position after 3.Nf3 / 3.d4 -> one entry with both repertoire replies
  const merged = black.find((p) => p.moves.length === 2)!;
  assert.deepEqual(merged.moves.map((m) => m.san).sort(), ["Be7", "d5"]);
  assert.equal(new Set(black.map((p) => p.key)).size, black.length);
  const white = collectPositions(r, "white");
  assert.ok(white.every((p) => p.turn === "w"));
  assert.equal(white[0].fen.split(" ")[0], "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR");
  // root position has two white choices
  assert.deepEqual(white[0].moves.map((m) => m.san), ["d4", "Nf3"]);
  assert.equal(collectPositions(r, "both").length, white.length + black.length);
});

test("sampling returns distinct positions and varies between sessions", () => {
  const r = parsePgn(SICILIAN);
  const all = collectPositions(r, "both");
  const a = samplePositions(all, 10);
  assert.equal(a.length, 10);
  assert.equal(new Set(a.map((p) => p.key)).size, 10);
  const orders = new Set(Array.from({ length: 20 }, () => samplePositions(all, 10).map((p) => p.key).join()));
  assert.ok(orders.size > 1);
  assert.equal(samplePositions(all.slice(0, 3), 10).length, 3);
});
