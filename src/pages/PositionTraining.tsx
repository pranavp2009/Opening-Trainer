import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Chess } from "chess.js";
import { api, type RepColor, type StudyFull } from "../lib/api";
import { collectPositions, parsePgn, samplePositions, type QuizMove, type QuizPosition } from "../../shared/pgn";
import { Board, MiniBoard, type BoardArrow, type SquareStyles } from "../components/Board";
import { Alert, Button, FullPageSpinner, Icon, IconButton, Logo } from "../components/ui";
import { cx, getPref, plural, setPref } from "../lib/util";
import { sounds } from "../lib/sound";

const SESSION_SIZE = 10;
const GREEN = "rgba(63,182,122,0.9)";
const RED = "rgba(226,85,91,0.85)";

interface Answer {
  position: QuizPosition;
  /** The first move the user played — this is what's scored. */
  firstMove: QuizMove | null;
  correct: boolean;
  skipped?: boolean;
}

type Phase = "ask" | "correct" | "wrong";

function label(p: QuizPosition, san: string) {
  return p.turn === "w" ? `${p.moveNumber}.${san}` : `${p.moveNumber}...${san}`;
}

export default function PositionTraining() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const colorParam = params.get("color");

  const [study, setStudy] = useState<StudyFull | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [items, setItems] = useState<QuizPosition[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>("ask");
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [wrong, setWrong] = useState<QuizMove | null>(null);
  const [showSolution, setShowSolution] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [played, setPlayed] = useState<{ fen: string; move: QuizMove } | null>(null);
  const [sound, setSound] = useState<boolean>(() => getPref("sound", true));
  const advanceTimer = useRef<number>();

  useEffect(() => {
    api
      .get<{ study: StudyFull }>(`/api/studies/${id}`)
      .then((r) => setStudy(r.study))
      .catch((e) => setLoadErr(e.message));
  }, [id]);

  const color: RepColor = (["white", "black", "both"].includes(colorParam ?? "") ? colorParam : study?.color ?? "white") as RepColor;
  const pool = useMemo(() => (study ? collectPositions(parsePgn(study.pgn), color) : null), [study, color]);

  const newSession = useCallback(() => {
    if (!pool) return;
    window.clearTimeout(advanceTimer.current);
    setItems(samplePositions(pool, SESSION_SIZE));
    setIdx(0);
    setAnswers([]);
    setPhase("ask");
    setWrong(null);
    setShowSolution(false);
    setRetrying(false);
    setPlayed(null);
  }, [pool]);

  // Fresh random session whenever the study or the chosen side changes.
  useEffect(() => {
    if (pool) newSession();
  }, [newSession]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);

  const pos = items?.[idx] ?? null;
  const done = !!items && answers.length === items.length && idx >= items.length;

  // Save each finished session once (shown on the study page and profile).
  const savedFor = useRef<QuizPosition[] | null>(null);
  const [saveErr, setSaveErr] = useState("");
  useEffect(() => {
    if (!done || !study || !items || savedFor.current === items) return;
    savedFor.current = items;
    setSaveErr("");
    api
      .post(`/api/studies/${study.id}/quiz`, { correct: answers.filter((a) => a.correct).length, total: answers.length, color })
      .catch((e) => setSaveErr((e as Error).message));
  }, [done, study, items, answers, color]);

  const goNext = useCallback(() => {
    window.clearTimeout(advanceTimer.current);
    setIdx((i) => i + 1);
    setPhase("ask");
    setWrong(null);
    setShowSolution(false);
    setRetrying(false);
    setPlayed(null);
  }, []);

  const record = useCallback((a: Answer) => setAnswers((list) => (list.some((x) => x.position.key === a.position.key) ? list : [...list, a])), []);

  const onMove = useCallback(
    (from: string, to: string, promo?: string) => {
      if (!pos || phase === "correct" || (phase === "wrong" && !retrying)) return false;
      const chess = new Chess(pos.fen);
      let mv;
      try {
        mv = chess.move({ from, to, promotion: promo }); // the piece the player chose
      } catch {
        return false; // illegal move: snap back, no penalty
      }
      const userMove: QuizMove = { san: mv.san, from: mv.from, to: mv.to, promotion: mv.promotion };
      const isCorrect = pos.moves.some((m) => m.san === mv.san);
      if (isCorrect) {
        // Only a first-attempt answer scores; a retry after a miss stays incorrect.
        if (!retrying) record({ position: pos, firstMove: userMove, correct: true });
        setPhase("correct");
        setPlayed({ fen: chess.fen(), move: userMove });
        setWrong(null);
        if (sound) sounds.correct();
        advanceTimer.current = window.setTimeout(goNext, retrying ? 1400 : 1100);
        return true;
      }
      if (!retrying) record({ position: pos, firstMove: userMove, correct: false });
      setWrong(userMove);
      setPhase("wrong");
      setShowSolution(true);
      setRetrying(false);
      if (sound) sounds.wrong();
      return false; // keep the original position on the board
    },
    [pos, phase, retrying, record, sound, goNext]
  );

  const tryAgain = () => {
    setRetrying(true);
    setShowSolution(false);
  };
  const continueOn = () => {
    if (pos && !answers.some((a) => a.position.key === pos.key)) record({ position: pos, firstMove: null, correct: false, skipped: true });
    goNext();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (phase === "correct" && (e.key === "Enter" || e.key === "ArrowRight")) goNext();
      else if (phase === "wrong" && !retrying) {
        if (e.key === "Enter" || e.key === "ArrowRight") continueOn();
        else if (e.key === "r") tryAgain();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ------------------------------------------------------------- render

  if (loadErr)
    return (
      <div className="mx-auto max-w-lg p-8">
        <Alert title="Couldn't load this study">{loadErr}</Alert>
        <Link to="/dashboard" className="mt-4 inline-block text-good-bright">
          ← Back to studies
        </Link>
      </div>
    );
  if (!study || !pool || !items) return <FullPageSpinner label="Picking positions…" />;

  const exit = () => nav(`/studies/${study.id}`);
  const sideName = (c: RepColor) => (c === "both" ? "either side" : c === "white" ? "White" : "Black");

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen">
      <header className="flex h-14 items-center gap-3 border-b border-white/[0.05] bg-ink-950/80 px-3 backdrop-blur sm:px-6">
        <button onClick={exit} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-mist-300 hover:bg-white/5 hover:text-mist-100">
          <Icon name="back" /> <span className="hidden sm:inline">Back to study</span>
        </button>
        <div className="hidden sm:block">
          <Logo className="scale-90" />
        </div>
        <p className="min-w-0 flex-1 truncate text-center text-sm font-medium text-mist-200 sm:text-left">
          Random positions · {study.name}
        </p>
        <IconButton
          icon={sound ? "volume" : "mute"}
          label={sound ? "Mute sounds" : "Unmute sounds"}
          onClick={() => {
            setSound(!sound);
            setPref("sound", !sound);
          }}
        />
      </header>
      {children}
    </div>
  );

  if (pool.length === 0) {
    return shell(
      <div className="mx-auto mt-16 max-w-md px-4 text-center">
        <h2 className="font-display text-2xl text-mist-100">No positions to test</h2>
        <p className="mt-2 text-mist-300">This study has no positions where {sideName(color)} is to move. Try the other side.</p>
        <div className="mt-6 flex justify-center gap-3">
          {color !== "both" && (
            <Button variant="primary" onClick={() => nav(`/studies/${study.id}/positions?color=${color === "white" ? "black" : "white"}`, { replace: true })}>
              Play as {color === "white" ? "Black" : "White"}
            </Button>
          )}
          <Button onClick={exit}>Back to study</Button>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------------- results
  if (done) {
    const correct = answers.filter((a) => a.correct).length;
    const total = answers.length;
    const pct = Math.round((correct / total) * 100);
    return shell(
      <div className="mx-auto max-w-5xl animate-pop px-4 pb-16 pt-8 sm:px-6">
        <div className="rounded-2xl border border-white/10 bg-ink-850 p-6 text-center shadow-card sm:p-8">
          <p className="text-xs uppercase tracking-wider text-mist-400">Random Position Training</p>
          <h1 className="mt-2 font-display text-3xl text-mist-100 sm:text-4xl">
            {pct === 100 ? "Flawless!" : pct >= 80 ? "Great recall" : pct >= 50 ? "Solid effort" : "Keep practising"}
          </h1>
          <div className="mx-auto mt-8 grid max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4">
            <ResultStat label="Score" value={`${correct}/${total}`} />
            <ResultStat label="Accuracy" value={`${pct}%`} tone={pct >= 80 ? "good" : pct < 50 ? "bad" : undefined} />
            <ResultStat label="Correct" value={correct} tone="good" />
            <ResultStat label="Incorrect" value={total - correct} tone={total - correct ? "bad" : undefined} />
          </div>
          {saveErr && <p className="mt-4 text-sm text-bad">This result couldn't be saved: {saveErr}</p>}
          {total < SESSION_SIZE && (
            <p className="mt-4 text-sm text-mist-400">
              This study has {plural(pool.length, "position")} for {sideName(color)}, so the session had {total} instead of {SESSION_SIZE}.
            </p>
          )}
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button variant="primary" icon="shuffle" onClick={newSession}>
              New random session
            </Button>
            <Button onClick={exit}>Back to study</Button>
          </div>
        </div>

        <h2 className="mb-4 mt-10 font-display text-2xl text-mist-100">Review</h2>
        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {answers.map((a, i) => {
            const best = a.position.moves[0];
            const arrows: BoardArrow[] = [[best.from, best.to, GREEN]];
            if (a.firstMove && !a.correct) arrows.push([a.firstMove.from, a.firstMove.to, RED]);
            return (
              <li key={a.position.key} className="rounded-2xl border border-white/[0.06] bg-ink-850 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-medium text-mist-200">Position {i + 1}</span>
                  <span
                    className={cx(
                      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold",
                      a.correct ? "bg-good-soft text-good-bright" : "bg-bad-soft text-bad"
                    )}
                  >
                    <Icon name={a.correct ? "check" : "x"} className="h-3 w-3" />
                    {a.correct ? "Correct" : a.skipped ? "Skipped" : "Incorrect"}
                  </span>
                </div>
                <MiniBoard fen={a.position.fen} orientation={a.position.turn === "w" ? "white" : "black"} arrows={arrows} />
                <dl className="mt-3 space-y-1 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-mist-400">Your move</dt>
                    <dd className={cx("font-mono", a.correct ? "text-good-bright" : "text-bad")}>{a.firstMove ? label(a.position, a.firstMove.san) : "—"}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-mist-400">Correct move</dt>
                    <dd className="text-right font-mono text-mist-100">{a.position.moves.map((m) => label(a.position, m.san)).join(" / ")}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ol>
      </div>
    );
  }

  if (!pos) return null;

  // ----------------------------------------------------------- question
  const orientation = pos.turn === "w" ? "white" : "black";
  const styles: SquareStyles = {};
  const arrows: BoardArrow[] = [];
  if (phase === "correct" && played) {
    styles[played.move.from] = { background: "rgba(63,182,122,0.55)" };
    styles[played.move.to] = { background: "rgba(63,182,122,0.55)" };
  }
  if (phase === "wrong" && wrong) {
    styles[wrong.from] = { background: "rgba(226,85,91,0.45)" };
    styles[wrong.to] = { background: "rgba(226,85,91,0.65)" };
    if (showSolution) for (const m of pos.moves) arrows.push([m.from, m.to, GREEN]);
  }
  const best = pos.moves[0];
  const alsoText = pos.moves.length > 1 ? ` (your repertoire also plays ${pos.moves.slice(1).map((m) => m.san).join(", ")})` : "";
  const answeredWrong = answers.some((a) => a.position.key === pos.key && !a.correct);

  return shell(
    <div className="mx-auto grid max-w-[1280px] gap-5 px-3 pb-8 pt-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:pt-6">
      <div className="flex justify-center">
        <div className="w-full" style={{ maxWidth: "min(100%, calc(100vh - 150px), 780px)" }}>
          <Board
            key={pos.key}
            id="positions"
            fen={phase === "correct" && played ? played.fen : pos.fen}
            orientation={orientation}
            onMove={onMove}
            interactive={phase === "ask" || (phase === "wrong" && retrying)}
            squareStyles={styles}
            arrows={arrows}
          />
        </div>
      </div>

      <aside className="flex min-w-0 flex-col gap-4">
        <div className="rounded-2xl border border-white/[0.06] bg-ink-850 p-4">
          <div className="flex items-center justify-between text-xs uppercase tracking-wider text-mist-400">
            <span>
              Position {idx + 1} of {items.length}
            </span>
            <span>
              Score {answers.filter((a) => a.correct).length}/{answers.length}
            </span>
          </div>
          <div className="mt-3 flex gap-1.5" aria-hidden>
            {items.map((p, i) => {
              const a = answers.find((x) => x.position.key === p.key);
              return (
                <span
                  key={p.key}
                  className={cx(
                    "h-1.5 flex-1 rounded-full",
                    a ? (a.correct ? "bg-good" : "bg-bad") : i === idx ? "bg-mist-300" : "bg-white/[0.08]"
                  )}
                />
              );
            })}
          </div>
          <div className="mt-4 flex items-center gap-3">
            <span className={cx("h-6 w-6 shrink-0 rounded-full border border-white/40", pos.turn === "w" ? "bg-white" : "bg-black")} />
            <div>
              <p className="font-semibold text-mist-100">{pos.turn === "w" ? "White" : "Black"} to move</p>
              <p className="text-sm text-mist-400">Move {pos.moveNumber} · find your repertoire move</p>
            </div>
          </div>
        </div>

        {phase === "ask" && !retrying && (
          <div className="flex items-start gap-3 rounded-2xl border border-white/[0.06] bg-ink-850 p-4" role="status">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10">
              <Icon name="target" />
            </span>
            <div>
              <p className="font-semibold text-mist-100">What do you play here?</p>
              <p className="mt-0.5 text-sm text-mist-300">Make the move on the board.</p>
            </div>
          </div>
        )}

        {phase === "correct" && played && (
          <div className="flex animate-pop items-start gap-3 rounded-2xl border border-good/40 bg-good-soft/70 p-4 text-good-bright" role="status" aria-live="polite">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-good text-ink-950">
              <Icon name="check" />
            </span>
            <div className="min-w-0">
              <p className="font-semibold">
                {label(pos, played.move.san)} — {answeredWrong ? "that's the one." : "correct!"}
              </p>
              <p className="mt-0.5 text-sm text-mist-200">{answeredWrong ? "Counted as incorrect because the first try missed." : "Moving to the next position…"}</p>
            </div>
          </div>
        )}

        {phase === "wrong" && wrong && (
          <div className="animate-pop rounded-2xl border border-bad/40 bg-bad-soft/70 p-4 text-red-100" role="status" aria-live="polite">
            <div className="flex items-start gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-bad text-white">
                <Icon name="x" />
              </span>
              <div className="min-w-0">
                <p className="font-semibold">{retrying ? "Try again" : `${label(pos, wrong.san)} isn't your repertoire move.`}</p>
                {showSolution ? (
                  <p className="mt-0.5 text-sm text-mist-100">
                    The correct move is <span className="font-mono font-semibold text-good-bright">{label(pos, best.san)}</span>
                    {alsoText}.
                  </p>
                ) : (
                  <p className="mt-0.5 text-sm text-mist-200">Play the move you think is right.</p>
                )}
              </div>
            </div>
            {!retrying && (
              <div className="mt-4 grid grid-cols-2 gap-2">
                <Button icon="repeat" onClick={tryAgain}>
                  Try again
                </Button>
                <Button variant="primary" icon="next" onClick={continueOn} autoFocus>
                  {idx + 1 >= items.length ? "See results" : "Continue"}
                </Button>
              </div>
            )}
          </div>
        )}

        {phase === "wrong" && retrying && (
          <div className="flex gap-2">
            <Button variant="subtle" size="sm" icon="bulb" onClick={() => setShowSolution(true)} disabled={showSolution}>
              Show answer
            </Button>
            <Button variant="subtle" size="sm" icon="next" onClick={continueOn} className="ml-auto">
              {idx + 1 >= items.length ? "See results" : "Continue"}
            </Button>
          </div>
        )}

        {phase === "correct" && (
          <Button variant="primary" icon="next" onClick={goNext}>
            {idx + 1 >= items.length ? "See results" : "Next position"}
          </Button>
        )}

        <p className="text-center text-xs text-mist-400">
          {plural(pool.length, "position")} for {sideName(color)} in this study · only your first try counts
        </p>
      </aside>
    </div>
  );
}

function ResultStat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-xl bg-ink-900/70 py-4">
      <p className={cx("text-3xl font-semibold tabular-nums", tone === "good" ? "text-good-bright" : tone === "bad" ? "text-bad" : "text-mist-100")}>{value}</p>
      <p className="mt-1 text-xs uppercase tracking-wider text-mist-400">{label}</p>
    </div>
  );
}
