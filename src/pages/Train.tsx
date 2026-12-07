import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Chess } from "chess.js";
import { api, type LineProgress, type ProgressSummary, type RepColor, type StudyFull } from "../lib/api";
import { moveLabel, nagSymbol, parsePgn, positionKey, type Line, type ParseResult, type TreeNode } from "../../shared/pgn";
import { Board, type BoardArrow, type SquareStyles } from "../components/Board";
import { Alert, Button, FullPageSpinner, Icon, IconButton, Logo, ProgressBar } from "../components/ui";
import { cx, getPref, plural, setPref, shuffle as shuffleArr } from "../lib/util";
import { sounds } from "../lib/sound";

type Mode = "all" | "remaining" | "mistakes" | "line";
type Status = "playing" | "lineDone" | "sessionDone";
type Feedback = { kind: "correct" | "wrong" | "alt" | "info" | "hint" | "done"; text: string; sub?: string } | null;

interface LineResult {
  key: string;
  mistakes: number;
  completed: boolean;
}

const OPPONENT_DELAY = 450;

function userPlays(color: RepColor, moveColor: "w" | "b") {
  return color === "both" || color[0] === moveColor;
}

function buildQueue(lines: Line[], lp: Record<string, LineProgress>, mode: Mode, color: RepColor, order: string, lineKey: string | null) {
  let q = lines.filter((l) => l.moves.some((m) => userPlays(color, m.color)));
  if (mode === "line" && lineKey) {
    const i = q.findIndex((l) => l.key === lineKey);
    // Single line first, followed by the rest so "Next line" still works.
    if (i >= 0) return [q[i], ...q.slice(i + 1), ...q.slice(0, i)];
    return [];
  }
  if (mode === "remaining") q = q.filter((l) => !(lp[l.key]?.completions > 0));
  if (mode === "mistakes") q = q.filter((l) => (lp[l.key]?.lastMistakes ?? 0) > 0);
  if (order === "random") q = shuffleArr(q);
  return q;
}

function nodeIndex(parsed: ParseResult) {
  const map = new Map<number, TreeNode>();
  const walk = (n: TreeNode) => {
    map.set(n.id, n);
    n.children.forEach(walk);
  };
  parsed.roots.forEach((r) => r.children.forEach(walk));
  return map;
}

export default function TrainPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const mode = (params.get("mode") as Mode) || "all";
  const color = (["white", "black", "both"].includes(params.get("color") ?? "") ? params.get("color") : null) as RepColor | null;
  const order = params.get("order") || "tree";
  const lineParam = params.get("line");

  const [study, setStudy] = useState<StudyFull | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [lineProgress, setLineProgress] = useState<Record<string, LineProgress>>({});
  const [summary, setSummary] = useState<ProgressSummary | null>(null);
  const [queue, setQueue] = useState<Line[] | null>(null);
  const [qi, setQi] = useState(0);
  const [ply, setPly] = useState(0);
  const [status, setStatus] = useState<Status>("playing");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [lineMistakes, setLineMistakes] = useState(0);
  const [lineMoves, setLineMoves] = useState(0);
  const [plyMistakes, setPlyMistakes] = useState(0);
  const [hint, setHint] = useState(false);
  const [wrongFen, setWrongFen] = useState<string | null>(null);
  const [wrongSquares, setWrongSquares] = useState<[string, string] | null>(null);
  const boardBoxRef = useRef<HTMLDivElement>(null);
  const [flipped, setFlipped] = useState(false);
  const [sound, setSound] = useState<boolean>(() => getPref("sound", true));
  const [results, setResults] = useState<LineResult[]>([]);
  const [saveErr, setSaveErr] = useState("");
  const [sessionMoves, setSessionMoves] = useState(0);
  const sessionIdRef = useRef<number | null>(null);
  const sessionStarted = useRef(false);
  const savedRef = useRef(false);
  const live = useRef({ lineMistakes: 0, lineMoves: 0, key: "", status: "playing" as Status });

  const trainColor: RepColor = color ?? study?.color ?? "white";

  // ------------------------------------------------------------ load data
  useEffect(() => {
    api
      .get<{ study: StudyFull }>(`/api/studies/${id}`)
      .then((r) => {
        setStudy(r.study);
        setLineProgress(r.study.lineProgress);
        setSummary(r.study.progress);
      })
      .catch((e) => setLoadErr(e.message));
  }, [id]);

  const parsed = useMemo(() => (study ? parsePgn(study.pgn) : null), [study?.pgn]); // eslint-disable-line react-hooks/exhaustive-deps
  const nodes = useMemo(() => (parsed ? nodeIndex(parsed) : new Map<number, TreeNode>()), [parsed]);

  useEffect(() => {
    if (!parsed || !study || queue) return;
    setQueue(buildQueue(parsed.lines, study.lineProgress, mode, trainColor, order, lineParam));
  }, [parsed, study]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!study || sessionStarted.current) return;
    sessionStarted.current = true;
    const label = mode === "line" ? "Single line" : mode === "mistakes" ? "Mistakes" : mode === "remaining" ? "New lines" : "All lines";
    api
      .post<{ sessionId: number }>(`/api/studies/${study.id}/sessions`, { mode: `${label} · ${trainColor}${order === "random" ? " · random" : ""}` })
      .then((r) => (sessionIdRef.current = r.sessionId))
      .catch(() => {});
  }, [study]); // eslint-disable-line react-hooks/exhaustive-deps

  const line = queue?.[qi] ?? null;
  const currentFen = line ? (ply === 0 ? line.startFen : line.moves[ply - 1].fenAfter) : "";
  const expected = line && ply < line.moves.length ? line.moves[ply] : null;
  const userTurn = !!expected && userPlays(trainColor, expected.color);
  const userMoveCount = line ? line.moves.filter((m) => userPlays(trainColor, m.color)).length : 0;

  useEffect(() => {
    live.current = { lineMistakes, lineMoves, key: line?.key ?? "", status };
  }, [lineMistakes, lineMoves, line, status]);

  const play = useCallback((s: keyof typeof sounds) => sound && sounds[s](), [sound]);

  // --------------------------------------------------------- persistence
  const saveAttempt = useCallback(
    async (key: string, moves: number, mistakes: number, completed: boolean, keepalive = false) => {
      if (!study || savedRef.current) return;
      if (!completed && moves === 0 && mistakes === 0) return;
      savedRef.current = true;
      try {
        const r = await api.post<{ progress: ProgressSummary; line: LineProgress }>(
          `/api/studies/${study.id}/progress`,
          { lineKey: key, movesPlayed: moves, mistakes, completed, sessionId: sessionIdRef.current },
          { keepalive }
        );
        setSaveErr("");
        setSummary(r.progress);
        setLineProgress((lp) => ({ ...lp, [key]: r.line }));
      } catch (e) {
        if (!keepalive) setSaveErr((e as Error).message);
      }
    },
    [study]
  );

  /** Persist an unfinished attempt (used when skipping, restarting or leaving). */
  const savePartial = useCallback(
    (keepalive = false) => {
      const l = live.current;
      if (l.key && l.status === "playing") saveAttempt(l.key, l.lineMoves, l.lineMistakes, false, keepalive);
    },
    [saveAttempt]
  );

  useEffect(() => {
    const onUnload = () => savePartial(true);
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("pagehide", onUnload);
      savePartial(true);
    };
  }, [savePartial]);

  // ------------------------------------------------------ line lifecycle
  const startLine = useCallback((index: number) => {
    savedRef.current = false;
    setQi(index);
    setPly(0);
    setLineMistakes(0);
    setLineMoves(0);
    setPlyMistakes(0);
    setHint(false);
    setWrongFen(null);
    setWrongSquares(null);
    setStatus("playing");
    setFeedback(null);
  }, []);

  const completeLine = useCallback(() => {
    if (!line) return;
    setStatus("lineDone");
    play("complete");
    setResults((r) => [...r, { key: line.key, mistakes: lineMistakes, completed: true }]);
    setFeedback({
      kind: "done",
      text: lineMistakes === 0 ? "Perfect! Line completed without mistakes." : `Line completed with ${plural(lineMistakes, "mistake")}.`,
    });
    saveAttempt(line.key, lineMoves, lineMistakes, true);
  }, [line, lineMistakes, lineMoves, play, saveAttempt]);

  // Opponent auto-play and line completion.
  useEffect(() => {
    if (!line || status !== "playing" || wrongFen) return;
    if (ply >= line.moves.length) {
      completeLine();
      return;
    }
    if (!userTurn) {
      const t = setTimeout(() => {
        const m = line.moves[ply];
        setPly((p) => p + 1);
        play("move");
        const node = nodes.get(m.nodeId);
        const parent = node?.parent;
        const siblings = parent ? parent.children.length : parsed?.roots.find((r) => r.fen === line.startFen)?.children.length ?? 1;
        if (siblings > 1) {
          setFeedback({ kind: "info", text: `Opponent played ${moveLabel(m, true)}`, sub: `One of ${siblings} replies in your repertoire at this point.` });
        }
      }, ply === 0 ? 650 : OPPONENT_DELAY);
      return () => clearTimeout(t);
    }
  }, [line, ply, status, userTurn, wrongFen, completeLine, play, nodes, parsed]);

  const nextLine = useCallback(() => {
    if (!queue) return;
    savePartial();
    if (qi + 1 >= queue.length) {
      setStatus("sessionDone");
      return;
    }
    startLine(qi + 1);
  }, [queue, qi, startLine, savePartial]);

  const restartLine = useCallback(() => {
    savePartial();
    startLine(qi);
  }, [qi, startLine, savePartial]);

  // ------------------------------------------------------------ user move
  const onMove = useCallback(
    (from: string, to: string, promo?: string) => {
      if (!line || !expected || status !== "playing" || !userTurn || wrongFen) return false;
      const chess = new Chess(currentFen);
      let mv;
      try {
        mv = chess.move({ from, to, promotion: promo }); // the piece the player chose
      } catch {
        return false; // illegal: just snap back
      }
      if (mv.san === expected.san) {
        setPly((p) => p + 1);
        setLineMoves((n) => n + 1);
        setSessionMoves((n) => n + 1);
        setPlyMistakes(0);
        setHint(false);
        play("correct");
        setFeedback({ kind: "correct", text: `${moveLabel(expected, true)} — correct!` });
        return true;
      }
      // Is it another move the repertoire plays in this exact position (incl. transpositions)?
      const pk = positionKey(currentFen);
      const alts = new Set<string>();
      for (const n of parsed?.positions.get(pk) ?? []) n.children.forEach((c) => alts.add(c.san));
      for (const r of parsed?.roots ?? []) if (positionKey(r.fen) === pk) r.children.forEach((c) => alts.add(c.san));
      if (alts.has(mv.san)) {
        setFeedback({ kind: "alt", text: `${mv.san} is in your repertoire, but not in this line.`, sub: "This line continues with a different move — try again." });
        play("wrong");
        return false;
      }
      // Mistake.
      const n = plyMistakes + 1;
      setLineMistakes((m) => m + 1);
      setPlyMistakes(n);
      setFeedback({ kind: "wrong", text: `${mv.san} isn't your repertoire move.`, sub: n >= 3 ? "The correct move is shown with an arrow." : "Try again." });
      if (n >= 3) setHint(true);
      play("wrong");
      boardBoxRef.current?.animate(
        [{ transform: "translateX(0)" }, { transform: "translateX(-7px)" }, { transform: "translateX(7px)" }, { transform: "translateX(-4px)" }, { transform: "translateX(0)" }],
        { duration: 320, easing: "ease-in-out" }
      );
      setWrongFen(chess.fen());
      setWrongSquares([from, to]);
      setTimeout(() => {
        setWrongFen(null);
        setWrongSquares(null);
      }, 650);
      return true;
    },
    [line, expected, status, userTurn, wrongFen, currentFen, parsed, plyMistakes, play]
  );

  const showHint = useCallback(() => {
    if (!expected || !userTurn || hint) return;
    setHint(true);
    if (plyMistakes === 0) setLineMistakes((m) => m + 1);
    setPlyMistakes((n) => Math.max(n, 1));
    setFeedback({ kind: "hint", text: `Hint: play ${moveLabel(expected, true)}`, sub: "Hints count as a mistake for this line." });
  }, [expected, userTurn, hint, plyMistakes]);

  // ----------------------------------------------------------- keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "f") setFlipped((f) => !f);
      else if (e.key === "h") showHint();
      else if (e.key === "r") restartLine();
      else if (e.key === "n" || (e.key === "Enter" && status === "lineDone") || (e.key === "ArrowRight" && status === "lineDone")) nextLine();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showHint, restartLine, nextLine, status]);

  // ----------------------------------------------------------- rendering
  if (loadErr)
    return (
      <div className="mx-auto max-w-lg p-8">
        <Alert title="Couldn't load this study">{loadErr}</Alert>
        <Link to="/dashboard" className="mt-4 inline-block text-good-bright">
          ← Back to studies
        </Link>
      </div>
    );
  if (!study || !queue) return <FullPageSpinner label="Preparing your lines…" />;

  const baseOrientation: "white" | "black" = trainColor === "black" ? "black" : "white";
  const orientation = flipped ? (baseOrientation === "white" ? "black" : "white") : baseOrientation;

  if (queue.length === 0) {
    return (
      <TrainShell study={study} onExit={() => nav(`/studies/${study.id}`)}>
        <div className="mx-auto mt-16 max-w-md px-4 text-center">
          <h2 className="font-display text-2xl text-mist-100">Nothing to train here</h2>
          <p className="mt-2 text-mist-300">
            {mode === "mistakes"
              ? "You have no lines with recent mistakes. 🎉"
              : mode === "line" && lineParam && !parsed?.lines.some((l) => l.key === lineParam)
              ? "This line is no longer in the study — the PGN may have been edited since the link was made."
              : mode === "remaining"
              ? "You've completed every line in this study. Train all lines to repeat them."
              : `None of these lines contain moves for ${trainColor}. Try training as the other side.`}
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Button variant="primary" onClick={() => nav(`/studies/${study.id}/train?mode=all&color=${trainColor}&order=${order}`)}>
              Train all lines
            </Button>
            <Button onClick={() => nav(`/studies/${study.id}`)}>Back to study</Button>
          </div>
        </div>
      </TrainShell>
    );
  }

  if (status === "sessionDone") {
    const done = results.filter((r) => r.completed);
    const perfect = done.filter((r) => r.mistakes === 0).length;
    const missed = [...new Set(done.filter((r) => r.mistakes > 0).map((r) => r.key))];
    const totalMistakes = done.reduce((a, r) => a + r.mistakes, 0);
    return (
      <TrainShell study={study} onExit={() => nav(`/studies/${study.id}`)}>
        <div className="mx-auto mt-10 max-w-xl animate-pop px-4">
          <div className="rounded-2xl border border-white/10 bg-ink-850 p-8 text-center shadow-card">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-good text-ink-950">
              <Icon name="check" className="h-8 w-8" />
            </div>
            <h2 className="mt-5 font-display text-3xl text-mist-100">Session complete</h2>
            <p className="mt-2 text-mist-300">Your progress has been saved.</p>
            <div className="mt-8 grid grid-cols-3 gap-3">
              <SumStat label="Lines" value={done.length} />
              <SumStat label="Perfect" value={perfect} tone="good" />
              <SumStat label="Mistakes" value={totalMistakes} tone={totalMistakes ? "bad" : undefined} />
            </div>
            {summary && (
              <div className="mt-6 text-left">
                <div className="mb-1.5 flex justify-between text-sm text-mist-300">
                  <span>Study completion</span>
                  <span className="font-semibold text-mist-100">{summary.completionPct}%</span>
                </div>
                <ProgressBar value={summary.completionPct} />
              </div>
            )}
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              {missed.length > 0 && (
                <Button
                  variant="primary"
                  icon="target"
                  onClick={() => {
                    const keys = new Set(missed);
                    setQueue(queue.filter((l) => keys.has(l.key)));
                    setResults([]);
                    startLine(0);
                  }}
                >
                  Repeat {plural(missed.length, "missed line")}
                </Button>
              )}
              <Button
                variant={missed.length ? "secondary" : "primary"}
                icon="repeat"
                onClick={() => {
                  setQueue(order === "random" ? shuffleArr(queue) : queue);
                  setResults([]);
                  startLine(0);
                }}
              >
                Train again
              </Button>
              <Button variant="ghost" onClick={() => nav(`/studies/${study.id}`)}>
                Back to study
              </Button>
            </div>
          </div>
        </div>
      </TrainShell>
    );
  }

  if (!line) return null;

  // Square highlights
  const styles: SquareStyles = {};
  const last = ply > 0 ? line.moves[ply - 1] : null;
  if (last) {
    const userMoved = userPlays(trainColor, last.color) && feedback?.kind === "correct";
    const c = userMoved ? "rgba(63,182,122,0.55)" : "rgba(255, 214, 102, 0.42)";
    styles[last.from] = { background: c };
    styles[last.to] = { background: c };
    for (const h of last.highlights) styles[h.square] = { ...(styles[h.square] ?? {}), boxShadow: `inset 0 0 0 4px ${h.color}` };
  }
  if (wrongSquares) {
    styles[wrongSquares[0]] = { background: "rgba(226,85,91,0.45)" };
    styles[wrongSquares[1]] = { background: "rgba(226,85,91,0.65)" };
  }
  const arrows: BoardArrow[] = [];
  if (hint && expected) arrows.push([expected.from, expected.to, "rgba(63,182,122,0.9)"]);
  if (last && status !== "playing") for (const a of last.arrows) arrows.push([a.from, a.to, a.color === "red" ? "rgba(226,85,91,.8)" : a.color === "yellow" ? "rgba(217,178,106,.85)" : a.color === "blue" ? "rgba(90,150,230,.8)" : "rgba(63,182,122,.8)"]);

  const lp = lineProgress[line.key];
  const userDone = line.moves.slice(0, ply).filter((m) => userPlays(trainColor, m.color)).length;

  // Move list: pairs of moves played so far, plus hidden placeholders for what's left.
  const shown = line.moves.slice(0, status === "lineDone" ? line.moves.length : ply);
  const lastComment = [...shown].reverse().find((m) => m.comment);

  return (
    <TrainShell
      study={study}
      onExit={() => {
        savePartial();
        nav(`/studies/${study.id}`);
      }}
      right={
        <div className="flex items-center gap-1">
          <IconButton
            icon={sound ? "volume" : "mute"}
            label={sound ? "Mute sounds" : "Unmute sounds"}
            onClick={() => {
              setSound(!sound);
              setPref("sound", !sound);
            }}
          />
          <IconButton icon="flip" label="Flip board (F)" onClick={() => setFlipped((f) => !f)} />
        </div>
      }
    >
      <div className="mx-auto grid max-w-[1280px] gap-5 px-3 pb-8 pt-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:pt-6">
        <div className="flex justify-center">
          <div ref={boardBoxRef} className="w-full" style={{ maxWidth: "min(100%, calc(100vh - 150px), 780px)" }}>
            <Board
              id="train"
              fen={wrongFen ?? currentFen}
              orientation={orientation}
              onMove={onMove}
              interactive={status === "playing" && userTurn && !wrongFen}
              squareStyles={styles}
              arrows={arrows}
              animationMs={200}
            />
          </div>
        </div>

        <aside className="flex min-w-0 flex-col gap-4">
          <div className="rounded-2xl border border-white/[0.06] bg-ink-850 p-4">
            <div className="flex items-center justify-between text-xs uppercase tracking-wider text-mist-400">
              <span>
                Line {qi + 1} of {queue.length}
              </span>
              <span>{mode === "line" && qi === 0 ? "Selected line" : mode === "mistakes" ? "Mistake review" : mode === "remaining" ? "New lines" : order === "random" ? "Random order" : "All lines"}</span>
            </div>
            <h2 className="mt-2 truncate font-semibold text-mist-100" title={line.title}>
              {line.title}
            </h2>
            <p className="truncate font-mono text-sm text-mist-300" title={line.label}>
              {line.label}
            </p>
            <div className="mt-3 flex items-center gap-3">
              <ProgressBar value={(userDone / Math.max(1, userMoveCount)) * 100} className="flex-1" />
              <span className="text-xs tabular-nums text-mist-400">
                {userDone}/{userMoveCount}
              </span>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-mist-400">
              <span>
                Playing <span className="text-mist-200">{trainColor === "both" ? "both sides" : trainColor}</span>
              </span>
              <span>
                Mistakes <span className={lineMistakes ? "text-bad" : "text-mist-200"}>{lineMistakes}</span>
              </span>
              {lp && <span>{plural(lp.completions, "completion")} before</span>}
            </div>
          </div>

          <FeedbackPanel feedback={feedback} status={status} userTurn={userTurn} />

          {status === "lineDone" && (
            <div className="grid grid-cols-2 gap-2">
              <Button icon="repeat" onClick={() => startLine(qi)}>
                Repeat line
              </Button>
              <Button variant="primary" icon="next" onClick={nextLine} autoFocus>
                {qi + 1 >= queue.length ? "Finish" : "Next line"}
              </Button>
            </div>
          )}

          <div className="rounded-2xl border border-white/[0.06] bg-ink-850 p-4">
            <p className="mb-2 text-xs uppercase tracking-wider text-mist-400">Moves</p>
            <MoveList moves={line.moves} shownCount={shown.length} trainColor={trainColor} />
            {lastComment?.comment && (
              <p className="mt-3 rounded-lg bg-ink-900/70 px-3 py-2 text-sm italic leading-relaxed text-mist-200">
                <span className="not-italic text-mist-400">{moveLabel(lastComment, true)}: </span>
                {lastComment.comment}
              </p>
            )}
          </div>

          {status === "playing" && (
            <div className="grid grid-cols-3 gap-2">
              <Button variant="subtle" size="sm" icon="bulb" onClick={showHint} disabled={!userTurn || hint}>
                Hint
              </Button>
              <Button variant="subtle" size="sm" icon="repeat" onClick={restartLine}>
                Restart
              </Button>
              <Button variant="subtle" size="sm" icon="next" onClick={nextLine}>
                Skip
              </Button>
            </div>
          )}
          {saveErr && <Alert>Progress couldn't be saved: {saveErr}</Alert>}
          <p className="hidden text-center text-xs text-mist-400 lg:block">
            Shortcuts: <kbd className="text-mist-300">H</kbd> hint · <kbd className="text-mist-300">R</kbd> restart · <kbd className="text-mist-300">N</kbd> next · <kbd className="text-mist-300">F</kbd> flip
          </p>
          <p className="text-center text-xs text-mist-400">{sessionMoves > 0 && `${plural(sessionMoves, "move")} practiced this session`}</p>
        </aside>
      </div>
    </TrainShell>
  );
}

function TrainShell({ study, children, onExit, right }: { study: StudyFull; children: React.ReactNode; onExit: () => void; right?: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="flex h-14 items-center gap-3 border-b border-white/[0.05] bg-ink-950/80 px-3 backdrop-blur sm:px-6">
        <button onClick={onExit} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-mist-300 hover:bg-white/5 hover:text-mist-100">
          <Icon name="back" /> <span className="hidden sm:inline">Exit training</span>
        </button>
        <div className="hidden sm:block">
          <Logo className="scale-90" />
        </div>
        <p className="min-w-0 flex-1 truncate text-center text-sm font-medium text-mist-200 sm:text-left">{study.name}</p>
        {right}
      </header>
      {children}
    </div>
  );
}

function FeedbackPanel({ feedback, status, userTurn }: { feedback: Feedback; status: Status; userTurn: boolean }) {
  const f =
    feedback ??
    (status === "playing"
      ? userTurn
        ? { kind: "info" as const, text: "Your move", sub: "Play the move from your repertoire." }
        : { kind: "info" as const, text: "Opponent is moving…" }
      : null);
  if (!f) return null;
  // While it's the user's turn after an opponent info message, keep a clear call to action.
  const tone = {
    correct: "border-good/40 bg-good-soft/70 text-good-bright",
    done: "border-good/40 bg-good-soft/70 text-good-bright",
    wrong: "border-bad/40 bg-bad-soft/70 text-red-200",
    alt: "border-gold/40 bg-gold-soft/60 text-amber-100",
    hint: "border-gold/40 bg-gold-soft/60 text-amber-100",
    info: "border-white/[0.06] bg-ink-850 text-mist-100",
  }[f.kind];
  const icon = { correct: "check", done: "check", wrong: "x", alt: "info", hint: "bulb", info: userTurn ? "target" : "info" }[f.kind];
  return (
    <div key={f.text + f.kind} className={cx("flex animate-pop items-start gap-3 rounded-2xl border p-4", tone)} role="status" aria-live="polite">
      <span
        className={cx(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
          f.kind === "correct" || f.kind === "done" ? "bg-good text-ink-950" : f.kind === "wrong" ? "bg-bad text-white" : "bg-white/10"
        )}
      >
        <Icon name={icon} className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <p className={cx("font-semibold", f.kind === "done" && "text-lg")}>{f.text}</p>
        {f.sub && <p className="mt-0.5 text-sm opacity-80">{f.sub}</p>}
        {f.kind === "correct" && userTurn && status === "playing" && <p className="mt-0.5 text-sm text-mist-300">Your move again.</p>}
        {f.kind === "info" && f.sub?.startsWith("One of") && userTurn && <p className="mt-0.5 text-sm text-mist-100">Your move.</p>}
      </div>
    </div>
  );
}

function MoveList({ moves, shownCount, trainColor }: { moves: Line["moves"]; shownCount: number; trainColor: RepColor }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("[data-current]")?.scrollIntoView({ block: "nearest" });
  }, [shownCount]);
  const rows: { num: number; w?: { m: Line["moves"][number]; i: number }; b?: { m: Line["moves"][number]; i: number } }[] = [];
  moves.forEach((m, i) => {
    if (m.color === "w" || rows.length === 0) rows.push({ num: m.moveNumber });
    const r = rows[rows.length - 1];
    if (m.color === "w") r.w = { m, i };
    else r.b = { m, i };
  });
  const cell = (c?: { m: Line["moves"][number]; i: number }) => {
    if (!c) return <span className="px-2 text-mist-400">…</span>;
    const visible = c.i < shownCount;
    const current = c.i === shownCount - 1;
    const isUser = userPlays(trainColor, c.m.color);
    return (
      <span
        data-current={current || undefined}
        className={cx(
          "rounded px-2 py-0.5",
          !visible && "select-none text-mist-400/40",
          visible && current && "bg-white/10 text-mist-100",
          visible && !current && (isUser ? "text-mist-100" : "text-mist-300")
        )}
      >
        {visible ? c.m.san + c.m.nags.map(nagSymbol).filter((s) => s.length <= 2).join("") : "•••"}
      </span>
    );
  };
  return (
    <div ref={ref} className="max-h-[220px] overflow-y-auto pr-1 font-mono text-sm lg:max-h-[260px]">
      <div className="grid grid-cols-[2.5rem_1fr_1fr] gap-y-0.5">
        {rows.map((r) => (
          <div key={r.num + (r.w ? "w" : "b")} className="contents">
            <span className="py-0.5 text-right text-mist-400 tabular-nums">{r.num}.</span>
            <span className="pl-2">{cell(r.w)}</span>
            <span>{cell(r.b)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SumStat({ label, value, tone }: { label: string; value: number; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-xl bg-ink-900/70 py-3">
      <p className={cx("text-2xl font-semibold tabular-nums", tone === "good" ? "text-good-bright" : tone === "bad" ? "text-bad" : "text-mist-100")}>{value}</p>
      <p className="text-xs uppercase tracking-wider text-mist-400">{label}</p>
    </div>
  );
}
