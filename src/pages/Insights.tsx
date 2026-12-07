import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Chess } from "chess.js";
import { api, type StudyFull, type StudySummary } from "../lib/api";
import { parsePgn, positionKey, START_FEN } from "../../shared/pgn";
import {
  SOURCES,
  insightsApi,
  type EngineResult,
  type External,
  type GameInfo,
  type Job,
  type Overview,
  type Plans,
  type PositionStats,
  type SourceId,
} from "../lib/insights";
import { PageHeader } from "../components/Layout";
import { Board, type BoardArrow } from "../components/Board";
import { Alert, Button, Card, FullPageSpinner, Icon, IconButton, useToast } from "../components/ui";
import { EnginePanel, MovesPanel, PlansPanel } from "../components/insights/Panels";
import { GameViewer, GamesPanel, JobProgress, LivePanel, SearchModal } from "../components/insights/Games";
import { cx, formatDate, getPref, plural, setPref } from "../lib/util";

type Tab = "moves" | "engine" | "plans" | "games" | "live";
const ARROW_STUDY = "rgba(63,182,122,0.85)";
const ARROW_OTHER = "rgba(90,150,230,0.8)";
const ARROW_ENGINE = "rgba(217,178,106,0.9)";

export default function InsightsPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const studyId = Number(id);
  const iapi = useMemo(() => insightsApi(studyId), [studyId]);

  const [study, setStudy] = useState<StudyFull | null>(null);
  const [studies, setStudies] = useState<StudySummary[]>([]);
  const [loadErr, setLoadErr] = useState("");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [overviewErr, setOverviewErr] = useState("");
  const [sources, setSources] = useState<SourceId[]>(() => getPref<SourceId[]>("insightSources", SOURCES.map((s) => s.id)));
  const [line, setLine] = useState<number | null>(null);
  const [path, setPath] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>("moves");
  const [stats, setStats] = useState<PositionStats | null>(null);
  const [external, setExternal] = useState<External | null>(null);
  const [engine, setEngine] = useState<EngineResult | null>(null);
  const [plans, setPlans] = useState<Plans | null>(null);
  const [loadingPos, setLoadingPos] = useState(false);
  const [posErr, setPosErr] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [viewing, setViewing] = useState<GameInfo | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [flipped, setFlipped] = useState(false);

  // ------------------------------------------------------------ loading
  useEffect(() => {
    setStudy(null);
    setOverview(null);
    setLine(null);
    setPath([]);
    api
      .get<{ study: StudyFull }>(`/api/studies/${studyId}`)
      .then((r) => setStudy(r.study))
      .catch((e) => setLoadErr(e.message));
    api
      .get<{ studies: StudySummary[] }>("/api/studies")
      .then((r) => setStudies(r.studies))
      .catch(() => {});
  }, [studyId]);

  const loadOverview = useCallback(() => {
    iapi
      .overview(sources)
      .then((o) => {
        setOverview(o);
        setOverviewErr("");
        if (o.job) setJob(o.job);
      })
      .catch((e) => setOverviewErr(e.message));
  }, [iapi, sources]);
  useEffect(() => {
    if (study) loadOverview();
  }, [study, loadOverview]);

  // Poll a running search.
  useEffect(() => {
    if (!job || job.state !== "running") return;
    const t = setInterval(() => {
      iapi
        .job(job.id)
        .then((j) => {
          setJob(j);
          if (j.state !== "running") {
            loadOverview();
            setRefreshKey((k) => k + 1);
            toast(
              j.state === "done" ? `Search finished — ${plural(j.stats.matched, "matching game")}` : j.state === "cancelled" ? "Search stopped" : "Search failed",
              j.state === "failed" ? "error" : j.state === "cancelled" ? "info" : "success"
            );
          }
        })
        .catch(() => {});
    }, 1500);
    return () => clearInterval(t);
  }, [job, iapi, loadOverview, toast]);

  // ------------------------------------------------------- study & board
  const tree = useMemo(() => (study ? parsePgn(study.pgn) : null), [study]);
  const selectedLine = line !== null ? overview?.lines[line] ?? null : null;
  const startFen = selectedLine?.startFen ?? overview?.lines[0]?.startFen ?? tree?.roots[0]?.fen ?? START_FEN;

  const board = useMemo(() => {
    const c = new Chess(startFen);
    const applied: { san: string; from: string; to: string }[] = [];
    for (const s of path) {
      try {
        const m = c.move(s);
        applied.push({ san: m.san, from: m.from, to: m.to });
      } catch {
        break;
      }
    }
    return { fen: c.fen(), applied, turn: c.turn() as "w" | "b", moveNumber: Number(c.fen().split(" ")[5]) };
  }, [startFen, path]);

  // Study moves available from the current position (transposition-aware).
  const studyHere = useMemo(() => {
    if (!tree) return { inStudy: false, moves: [] as string[] };
    const pk = positionKey(board.fen);
    const moves = new Set<string>();
    let inStudy = false;
    for (const r of tree.roots) if (positionKey(r.fen) === pk) { inStudy = true; r.children.forEach((c) => moves.add(c.san)); }
    for (const n of tree.positions.get(pk) ?? []) { inStudy = true; n.children.forEach((c) => moves.add(c.san)); }
    return { inStudy, moves: [...moves] };
  }, [tree, board.fen]);

  // Where the explored path first left the study.
  const leftStudyAt = useMemo(() => {
    if (!tree) return null;
    const c = new Chess(startFen);
    for (let i = 0; i < board.applied.length; i++) {
      c.move(board.applied[i].san);
      const pk = positionKey(c.fen());
      const known = tree.positions.has(pk) || tree.roots.some((r) => positionKey(r.fen) === pk);
      if (!known) return i;
    }
    return null;
  }, [tree, startFen, board.applied]);

  // ------------------------------------------------------ position data
  const fenRef = useRef(board.fen);
  fenRef.current = board.fen;
  useEffect(() => {
    if (!study) return;
    const fen = board.fen;
    setLoadingPos(true);
    setPosErr("");
    setExternal(null);
    setEngine(null);
    setPlans(null);
    const t = setTimeout(() => {
      iapi
        .position(fen, sources)
        .then((s) => fenRef.current === fen && setStats(s))
        .catch((e) => fenRef.current === fen && setPosErr(e.message))
        .finally(() => fenRef.current === fen && setLoadingPos(false));
      iapi.engine(fen).then((e) => fenRef.current === fen && setEngine(e)).catch(() => fenRef.current === fen && setEngine({ available: false, source: null, lines: [], error: "Engine analysis is unavailable right now." }));
      iapi.external(fen).then((x) => fenRef.current === fen && setExternal(x)).catch((e) => fenRef.current === fen && setExternal({ masters: { error: e.message } }));
    }, 200);
    return () => clearTimeout(t);
  }, [board.fen, sources, iapi, study, refreshKey]);

  useEffect(() => {
    if (!study || tab !== "plans") return;
    const fen = board.fen;
    setPlans(null);
    iapi.plans(fen, sources).then((p) => fenRef.current === fen && setPlans(p)).catch(() => {});
  }, [tab, board.fen, sources, iapi, study, refreshKey]);

  // ---------------------------------------------------------- navigation
  const play = useCallback(
    (sans: string[]) => {
      const c = new Chess(board.fen);
      const ok: string[] = [];
      for (const s of sans) {
        try {
          ok.push(c.move(s).san);
        } catch {
          break;
        }
      }
      if (ok.length) setPath((p) => [...p.slice(0, board.applied.length), ...ok]);
    },
    [board]
  );
  const onBoardMove = (from: string, to: string, promotion?: string) => {
    const c = new Chess(board.fen);
    try {
      const m = c.move({ from, to, promotion });
      setPath((p) => [...p.slice(0, board.applied.length), m.san]);
      return true;
    } catch {
      return false;
    }
  };
  const back = () => setPath((p) => p.slice(0, -1));
  const lineNext = selectedLine && path.length < selectedLine.sans.length && path.every((s, i) => selectedLine.sans[i] === s) ? selectedLine.sans[path.length] : null;
  const forward = () => {
    if (lineNext) play([lineNext]);
    else if (studyHere.moves[0]) play([studyHere.moves[0]]);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (document.querySelector("[role=dialog]")) return;
      if (e.key === "ArrowLeft") back();
      if (e.key === "ArrowRight") forward();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const toggleSource = (s: SourceId) => {
    setSources((cur) => {
      const next = cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s];
      const final = next.length ? next : cur;
      setPref("insightSources", final);
      return final;
    });
  };

  // Keep live monitoring alive while this page is open, whichever tab is showing.
  useEffect(() => {
    if (!study) return;
    const t = setInterval(() => {
      iapi
        .live()
        .then((s) => (s.watching ? iapi.live(true) : null))
        .catch(() => {});
    }, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, [study, iapi]);

  const cancelSearch = async () => {
    if (!job) return;
    try {
      setJob(await iapi.cancel(job.id));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const startSearch = async (opts: Record<string, unknown>) => {
    const j = await iapi.search(opts);
    setJob(j);
  };

  // ------------------------------------------------------------- render
  if (loadErr) return <Alert title="Couldn't open this study">{loadErr}</Alert>;
  if (!study) return <FullPageSpinner label="Loading study…" />;

  const orientationBase: "white" | "black" = study.color === "black" ? "black" : "white";
  const orientation = flipped ? (orientationBase === "white" ? "black" : "white") : orientationBase;

  const arrows: BoardArrow[] = [];
  if (tab === "engine" && engine?.available) {
    engine.lines.slice(0, 3).forEach((l) => l.uci[0] && arrows.push([l.uci[0].slice(0, 2), l.uci[0].slice(2, 4), ARROW_ENGINE]));
  } else if (stats) {
    const c = new Chess(board.fen);
    for (const m of stats.moves.slice(0, 3)) {
      try {
        const mv = c.move(m.san);
        c.undo();
        arrows.push([mv.from, mv.to, m.inStudy || studyHere.moves.includes(m.san) ? ARROW_STUDY : ARROW_OTHER]);
      } catch {
        /* ignore */
      }
    }
  }
  const last = board.applied[board.applied.length - 1];
  const squareStyles: Record<string, React.CSSProperties> = last ? { [last.from]: { background: "rgba(255,214,102,.35)" }, [last.to]: { background: "rgba(255,214,102,.5)" } } : {};

  const counts = overview?.counts;
  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: "moves", label: "Statistics" },
    { id: "engine", label: "Engine" },
    { id: "plans", label: "Plans" },
    { id: "games", label: "Games", badge: stats?.gamesReached },
    { id: "live", label: "Live", badge: counts?.byStatus.live },
  ];

  return (
    <div>
      <PageHeader
        back={{ to: `/studies/${study.id}`, label: study.name }}
        title="Study Insights"
        subtitle="How real players handle the positions in your study — from game databases, tournament broadcasts and engine analysis."
        actions={
          <Button variant="primary" icon="search" onClick={() => setSearchOpen(true)} disabled={job?.state === "running"}>
            {job?.state === "running" ? "Searching…" : "Search for games"}
          </Button>
        }
      />

      {/* Controls */}
      <Card className="mb-6 space-y-4 p-4 sm:p-5">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-wider text-mist-400">Study</span>
            <select
              value={study.id}
              onChange={(e) => nav(`/studies/${e.target.value}/insights`)}
              className="h-10 w-full rounded-lg border border-white/10 bg-ink-900 px-3 text-sm text-mist-100 focus:outline-none focus:ring-2 focus:ring-good/30"
            >
              {(studies.length ? studies : [study]).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-wider text-mist-400">Variation</span>
            <select
              value={line ?? ""}
              onChange={(e) => {
                const v = e.target.value === "" ? null : Number(e.target.value);
                setLine(v);
                setPath([]);
              }}
              className="h-10 w-full rounded-lg border border-white/10 bg-ink-900 px-3 text-sm text-mist-100 focus:outline-none focus:ring-2 focus:ring-good/30"
            >
              <option value="">Entire study ({plural(overview?.lines.length ?? 0, "line")})</option>
              {overview?.lines.map((l) => (
                <option key={l.index} value={l.index}>
                  {l.index + 1}. {l.title} — {l.notation.length > 70 ? "…" + l.notation.slice(-68) : l.notation}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs uppercase tracking-wider text-mist-400">Sources</span>
          {SOURCES.map((s) => (
            <button
              key={s.id}
              onClick={() => toggleSource(s.id)}
              title={s.description}
              className={cx(
                "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition",
                sources.includes(s.id) ? "border-good/40 bg-good-soft/50 text-good-bright" : "border-white/10 text-mist-400 hover:text-mist-100"
              )}
            >
              {sources.includes(s.id) && <Icon name="check" className="h-3.5 w-3.5" />}
              {s.short}
              {counts?.bySource[s.id] ? <span className="text-xs opacity-75">{counts.bySource[s.id]}</span> : null}
            </button>
          ))}
          <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-semibold text-mist-100">{plural(counts?.total ?? 0, "matching game")}</span>
            {counts && counts.total > 0 && (
              <span className="text-xs text-mist-400">
                {counts.byStatus.live ? <span className="text-red-200">{counts.byStatus.live} live · </span> : null}
                {counts.byStatus.completed ?? 0} completed · {counts.byStatus.archived ?? 0} archived
                {counts.byStatus.unfinished ? ` · ${counts.byStatus.unfinished} unfinished` : ""}
              </span>
            )}
          </div>
        </div>
        {overviewErr && <Alert title="Study Insights unavailable">{overviewErr}</Alert>}
        {job && (job.state === "running" || Date.now() / 1000 - (job.finishedAt ?? 0) < 120) && <JobProgress job={job} onCancel={cancelSearch} />}
        {overview && (
          <details className="text-xs text-mist-400">
            <summary className="cursor-pointer select-none">
              {overview.lastSearch ? `Last searched ${formatDate(overview.lastSearch.at.replace(" ", "T") + "Z")} — what was searched` : "No searches yet for this study"}
            </summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {overview.lastSearch?.coverage.map((c) => (
                <li key={c.text}>{c.text}</li>
              ))}
              {overview.lastSearch?.errors.map((e) => (
                <li key={e} className="text-amber-200">
                  {e}
                </li>
              ))}
              <li>Only games actually retrieved are counted; no source was searched in full. Statistics use completed and archived games only — live games are shown separately.</li>
              {!overview.config.lichessToken && <li>Lichess online-games statistics are off (no LICHESS_TOKEN configured).</li>}
            </ul>
          </details>
        )}
      </Card>

      {overview && counts?.total === 0 && job?.state !== "running" && (
        <div className="mb-6 flex flex-col items-start gap-3 rounded-2xl border border-good/20 bg-good-soft/30 p-5 sm:flex-row sm:items-center">
          <Icon name="search" className="h-6 w-6 shrink-0 text-good-bright" />
          <p className="flex-1 text-sm text-mist-200">
            No real games are indexed for this study yet. Search tournament databases and broadcasts to see how your lines are played. Masters statistics and engine analysis below work right away.
          </p>
          <Button variant="primary" icon="search" onClick={() => setSearchOpen(true)}>
            Search for games
          </Button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        {/* Explorer */}
        <div className="space-y-4">
          <Card className="p-4 lg:sticky lg:top-24">
            <Board id="insights" fen={board.fen} orientation={orientation} onMove={onBoardMove} arrows={arrows} squareStyles={squareStyles} />
            <div className="mt-3 flex items-center gap-1">
              <IconButton icon="reset" label="Back to start" onClick={() => setPath([])} disabled={!path.length} />
              <IconButton icon="back" label="Previous move (←)" onClick={back} disabled={!path.length} />
              <IconButton icon="chevron" label="Next study move (→)" onClick={forward} disabled={!lineNext && !studyHere.moves.length} />
              <IconButton icon="flip" label="Flip board" onClick={() => setFlipped((f) => !f)} />
              <span className="ml-auto text-xs text-mist-400">
                {board.turn === "w" ? "White" : "Black"} to move
              </span>
            </div>
            <div className="mt-3 min-h-[48px] rounded-lg bg-ink-900/60 px-3 py-2 font-mono text-sm leading-7">
              {board.applied.length === 0 ? (
                <span className="font-sans text-xs text-mist-400">Starting position — click moves in the tables or play on the board.</span>
              ) : (
                board.applied.map((m, i) => {
                  const startTurnBlack = startFen.split(" ")[1] === "b";
                  const ply = i + (startTurnBlack ? 1 : 0);
                  const num = Number(startFen.split(" ")[5]) + Math.floor(ply / 2);
                  const off = leftStudyAt !== null && i >= leftStudyAt;
                  return (
                    <span key={i}>
                      {ply % 2 === 0 ? <span className="text-mist-400">{num}.</span> : i === 0 ? <span className="text-mist-400">{num}...</span> : null}
                      <button onClick={() => setPath(path.slice(0, i + 1))} className={cx("rounded px-1", i === board.applied.length - 1 ? "bg-white/10 text-mist-100" : off ? "text-sky-300" : "text-good-bright")}>
                        {m.san}
                      </button>{" "}
                    </span>
                  );
                })
              )}
            </div>
            {leftStudyAt !== null ? (
              <p className="mt-2 text-xs text-sky-300">
                Exploring beyond your study (left it at move {leftStudyAt + 1} of this path). <button className="underline" onClick={() => setPath(path.slice(0, leftStudyAt))}>Return to study</button>
              </p>
            ) : studyHere.moves.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-mist-400">Your study plays:</span>
                {studyHere.moves.map((m) => (
                  <button key={m} onClick={() => play([m])} className={cx("rounded-md border px-2 py-0.5 font-mono", m === lineNext ? "border-good/60 bg-good-soft text-good-bright" : "border-white/10 text-mist-200 hover:border-good/40")}>
                    {m}
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-xs text-mist-400">End of your study line.</p>
            )}
            <p className="mt-3 flex flex-wrap gap-x-3 text-[11px] text-mist-400">
              <span><span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: ARROW_STUDY }} />in your study</span>
              <span><span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: ARROW_OTHER }} />popular, not in study</span>
              <span><span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: ARROW_ENGINE }} />engine</span>
            </p>
          </Card>

          {overview && overview.hotspots.length > 0 && (
            <Card className="p-4">
              <h3 className="text-sm font-semibold text-mist-100">Where games leave your study</h3>
              <p className="mb-3 text-xs text-mist-400">Study positions where real games most often play a move you haven't prepared.</p>
              <ul className="space-y-1">
                {overview.hotspots.map((hs) => {
                  const num = Math.floor(hs.ply / 2) + 1;
                  const mv = hs.ply % 2 === 0 ? `${num}.${hs.topDeviation.san}` : `${num}...${hs.topDeviation.san}`;
                  return (
                    <li key={hs.key}>
                      <button
                        onClick={() => {
                          setLine(null);
                          setPath(hs.path);
                          setTab("moves");
                        }}
                        className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-white/[0.04]"
                      >
                        <span className="w-12 shrink-0 text-right font-semibold tabular-nums text-gold">{hs.pct}%</span>
                        <span className="min-w-0 flex-1 truncate text-mist-200">
                          <span className="font-mono">{mv}</span>
                          <span className="text-mist-400"> instead of {hs.repertoire.join("/")}</span>
                        </span>
                        <span className="shrink-0 text-xs text-mist-400">{hs.games} games</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>

        {/* Analysis */}
        <Card className="min-w-0 p-4 sm:p-5">
          <div className="-mx-1 mb-5 flex gap-1 overflow-x-auto border-b border-white/[0.06] pb-px" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cx("-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition", tab === t.id ? "border-good text-mist-100" : "border-transparent text-mist-400 hover:text-mist-100")}
              >
                {t.label}
                {t.badge ? <span className={cx("rounded-full px-1.5 text-[10px] font-semibold", t.id === "live" ? "bg-bad/20 text-red-200" : "bg-white/[0.06] text-mist-300")}>{t.badge}</span> : null}
              </button>
            ))}
          </div>
          {posErr && tab !== "live" && <Alert>{posErr}</Alert>}
          {tab === "moves" && <MovesPanel stats={stats} external={external} engine={engine} loading={loadingPos} moveNumber={board.moveNumber} onPlay={play} />}
          {tab === "engine" && <EnginePanel engine={engine} turn={board.turn} moveNumber={board.moveNumber} onPlay={play} />}
          {tab === "plans" && <PlansPanel plans={plans} loading={!plans} />}
          {tab === "games" && <GamesPanel studyId={studyId} fen={board.fen} line={line} sources={sources} onOpen={setViewing} refreshKey={refreshKey} />}
          {tab === "live" && <LivePanel studyId={studyId} sources={sources} onOpen={setViewing} />}
        </Card>
      </div>

      <SearchModal open={searchOpen} onClose={() => setSearchOpen(false)} onStart={startSearch} />
      <GameViewer studyId={studyId} game={viewing} onClose={() => setViewing(null)} orientation={orientationBase} />
    </div>
  );
}
