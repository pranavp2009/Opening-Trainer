import { useEffect, useMemo, useRef, useState } from "react";
import { Chessboard } from "react-chessboard";
import { Chess, type Square } from "chess.js";
import { BOARD_THEMES, getPref, type BoardTheme } from "../lib/util";

export type SquareStyles = Record<string, React.CSSProperties>;
export type BoardArrow = [string, string, string?];

interface Props {
  fen: string;
  orientation?: "white" | "black";
  /** Called when the user tries a move. Return true to accept it on the board. */
  onMove?: (from: string, to: string, promotion?: string) => boolean;
  interactive?: boolean;
  squareStyles?: SquareStyles;
  arrows?: BoardArrow[];
  animationMs?: number;
  id?: string;
  className?: string;
  showCoordinates?: boolean;
  /** Only allow moving pieces of this colour (defaults to side to move). */
  movableColor?: "w" | "b";
}

export function useBoardTheme() {
  const [theme, setTheme] = useState<BoardTheme>(() => getPref<BoardTheme>("boardTheme", "slate"));
  useEffect(() => {
    const on = () => setTheme(getPref<BoardTheme>("boardTheme", "slate"));
    window.addEventListener("ot-board-theme", on);
    return () => window.removeEventListener("ot-board-theme", on);
  }, []);
  return BOARD_THEMES[theme] ?? BOARD_THEMES.slate;
}

export function Board({ fen, orientation = "white", onMove, interactive = true, squareStyles, arrows, animationMs = 220, id = "board", className, showCoordinates = true, movableColor }: Props) {
  const theme = useBoardTheme();
  const [selected, setSelected] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  // Pawn reaching the last rank: ask which piece (queen, rook, bishop, knight).
  const [promo, setPromo] = useState<{ from: string; to: string; color: "w" | "b" } | null>(null);
  useEffect(() => {
    setSelected(null);
    setPromo(null);
  }, [fen]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    setWidth(Math.floor(el.clientWidth));
    return () => ro.disconnect();
  }, []);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);
  const turn = chess.turn();
  const canMoveColor = movableColor ?? turn;

  const targets = useMemo(() => {
    if (!selected) return [] as { to: string; capture: boolean }[];
    return chess.moves({ square: selected as Square, verbose: true }).map((m) => ({ to: m.to, capture: !!m.captured }));
  }, [selected, chess]);

  const styles: SquareStyles = { ...(squareStyles ?? {}) };
  if (selected) styles[selected] = { ...(styles[selected] ?? {}), background: "rgba(255, 214, 102, 0.45)" };
  for (const t of targets) {
    styles[t.to] = {
      ...(styles[t.to] ?? {}),
      backgroundImage: t.capture
        ? "radial-gradient(circle, transparent 58%, rgba(20,30,50,.35) 60%)"
        : "radial-gradient(circle, rgba(20,30,50,.32) 22%, transparent 24%)",
    };
  }
  if (chess.inCheck()) {
    const board = chess.board();
    for (const row of board)
      for (const p of row)
        if (p && p.type === "k" && p.color === turn)
          styles[p.square] = { ...(styles[p.square] ?? {}), backgroundImage: "radial-gradient(circle, rgba(226,85,91,.85) 0%, rgba(226,85,91,.4) 40%, transparent 70%)" };
  }

  const attempt = (from: string, to: string) => {
    if (!onMove || !interactive) return false;
    const piece = chess.get(from as Square);
    const isPromotion = piece?.type === "p" && ((piece.color === "w" && to[1] === "8") || (piece.color === "b" && to[1] === "1"));
    if (isPromotion) {
      const legal = chess.moves({ square: from as Square, verbose: true }).some((m) => m.to === to);
      setSelected(null);
      if (legal) setPromo({ from, to, color: piece!.color });
      return false; // wait for the piece choice
    }
    const ok = onMove(from, to);
    setSelected(null);
    return ok;
  };

  const choosePromotion = (p: "q" | "r" | "b" | "n") => {
    if (!promo || !onMove) return;
    const { from, to } = promo;
    setPromo(null);
    onMove(from, to, p);
  };

  const onSquareClick = (square: string) => {
    if (!interactive) return;
    const piece = chess.get(square as Square);
    if (selected) {
      if (square === selected) return setSelected(null);
      if (targets.some((t) => t.to === square)) {
        attempt(selected, square);
        return;
      }
      if (piece && piece.color === canMoveColor && piece.color === turn) return setSelected(square);
      return setSelected(null);
    }
    if (piece && piece.color === canMoveColor && piece.color === turn) setSelected(square);
  };

  return (
    <div ref={wrapRef} className={"board-wrap relative w-full " + (className ?? "")}>
      {width > 0 && (
        <Chessboard
          id={id}
          position={fen}
          boardWidth={width}
          boardOrientation={orientation}
          animationDuration={animationMs}
          arePiecesDraggable={interactive}
          isDraggablePiece={({ piece }) => interactive && piece[0] === canMoveColor && piece[0] === turn}
          onPieceDragBegin={(_p, sq) => setSelected(sq)}
          onPieceDragEnd={() => {}}
          onPieceDrop={(from, to) => attempt(from, to)}
          onSquareClick={onSquareClick}
          onPromotionCheck={() => false}
          showBoardNotation={showCoordinates}
          customSquareStyles={styles as any}
          customArrows={(arrows ?? []) as any}
          customArrowColor="rgba(63,182,122,0.85)"
          areArrowsAllowed
          customBoardStyle={{ borderRadius: "6px", boxShadow: "0 20px 50px -20px rgba(0,0,0,.8)" }}
          customLightSquareStyle={{ backgroundColor: theme.light }}
          customDarkSquareStyle={{ backgroundColor: theme.dark }}
          customDropSquareStyle={{ boxShadow: "inset 0 0 0 4px rgba(63,182,122,.75)" }}
          customNotationStyle={{ fontSize: "11px", fontWeight: "600" }}
        />
      )}
      {promo && (
        <div className="absolute inset-0 z-20 flex items-center justify-center rounded-md bg-black/50 backdrop-blur-[1px]" role="dialog" aria-label="Choose a promotion piece">
          <div className="rounded-xl border border-white/10 bg-ink-850 p-3 shadow-2xl">
            <p className="mb-2 text-center text-xs text-mist-300">Promote to</p>
            <div className="flex gap-2">
              {(["q", "r", "b", "n"] as const).map((p) => (
                <button
                  key={p}
                  onClick={() => choosePromotion(p)}
                  aria-label={{ q: "Queen", r: "Rook", b: "Bishop", n: "Knight" }[p]}
                  title={{ q: "Queen", r: "Rook", b: "Bishop", n: "Knight" }[p]}
                  className="flex h-14 w-14 items-center justify-center rounded-lg text-4xl leading-none transition hover:bg-white/10"
                  style={{ background: theme.light, color: promo.color === "w" ? "#fff" : "#111", textShadow: promo.color === "w" ? "0 0 2px #000, 0 0 1px #000" : "none" }}
                >
                  {(promo.color === "w" ? { q: "♕", r: "♖", b: "♗", n: "♘" } : { q: "♛", r: "♜", b: "♝", n: "♞" })[p]}
                </button>
              ))}
            </div>
            <button onClick={() => setPromo(null)} className="mt-2 w-full text-center text-xs text-mist-400 hover:text-mist-100">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function MiniBoard({ fen, orientation = "white", arrows, lastMove }: { fen: string; orientation?: "white" | "black"; arrows?: BoardArrow[]; lastMove?: [string, string] }) {
  const styles: SquareStyles = {};
  if (lastMove) {
    styles[lastMove[0]] = { background: "rgba(255, 214, 102, 0.35)" };
    styles[lastMove[1]] = { background: "rgba(255, 214, 102, 0.5)" };
  }
  return <Board fen={fen} orientation={orientation} interactive={false} arrows={arrows} squareStyles={styles} id="mini" animationMs={150} showCoordinates={false} />;
}
