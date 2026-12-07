import { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import type { GameInfo, GameStatus, Job, LiveState, SourceId } from "../../lib/insights";
import { SOURCES, formatGameDate, insightsApi, sourceLabel } from "../../lib/insights";
import { Alert, Button, Field, Icon, IconButton, Input, Modal, Spinner, Toggle } from "../ui";
import { MiniBoard } from "../Board";
import { cx, formatDate, plural } from "../../lib/util";

export function StatusBadge({ status }: { status: GameStatus }) {
  const map = {
    live: "border-bad/40 bg-bad-soft text-red-200",
    completed: "border-good/30 bg-good-soft text-good-bright",
    archived: "border-white/10 bg-white/[0.04] text-mist-300",
    unfinished: "border-gold/30 bg-gold-soft text-gold",
  };
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider", map[status])}>
      {status === "live" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-bad" />}
      {status}
    </span>
  );
}

function players(g: GameInfo) {
  const p = (name: string | null, elo: number | null) => (
    <>
      <span className="text-mist-100">{name || "Unknown"}</span>
      {elo ? <span className="text-mist-400"> ({elo})</span> : null}
    </>
  );
  return (
    <>
      {p(g.white, g.whiteElo)} <span className="text-mist-400">–</span> {p(g.black, g.blackElo)}
    </>
  );
}

export function DivergenceText({ g }: { g: GameInfo }) {
  const d = g.divergence;
  if (!d || !d.followedPlies) return <span className="text-mist-400">Reached the study by transposition</span>;
  const label = d.move ? `${d.moveNumber}${d.color === "w" ? "." : "..."}${d.move}` : "";
  if (d.kind === "deviated")
    return (
      <span>
        Left your study at <span className="font-mono text-gold">{label}</span>
        {d.expected?.length ? (
          <span className="text-mist-400">
            {" "}
            (study: <span className="font-mono">{d.expected.join(", ")}</span>)
          </span>
        ) : null}
      </span>
    );
  if (d.kind === "studyEnded")
    return (
      <span>
        Followed your line to its end, then <span className="font-mono text-mist-200">{label}</span>
      </span>
    );
  if (d.kind === "ended") return <span>Game ended inside your study</span>;
  return <span>Follows your study beyond the indexed opening moves</span>;
}

export function GamesPanel({
  studyId,
  fen,
  line,
  sources,
  onOpen,
  refreshKey,
}: {
  studyId: number;
  fen: string;
  line: number | null;
  sources: SourceId[];
  onOpen: (g: GameInfo) => void;
  refreshKey: number;
}) {
  const [scope, setScope] = useState<"position" | "all">("position");
  const [statuses, setStatuses] = useState<GameStatus[]>([]);
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ total: number; games: GameInfo[]; pageSize: number } | null>(null);
  const [error, setError] = useState("");
  const api = useMemo(() => insightsApi(studyId), [studyId]);

  useEffect(() => setPage(0), [fen, scope, statuses, sources, line]);
  useEffect(() => {
    let cancelled = false;
    setError("");
    api
      .games({ ...(scope === "position" ? { fen } : line !== null ? { line } : {}), sources, statuses, page })
      .then((d) => !cancelled && setData(d))
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [api, fen, scope, statuses, sources, line, page, refreshKey]);

  const toggleStatus = (s: GameStatus) => setStatuses((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-white/5 bg-ink-900 p-1 text-sm">
          {(["position", "all"] as const).map((s) => (
            <button key={s} onClick={() => setScope(s)} className={cx("rounded-md px-3 py-1", scope === s ? "bg-ink-700 text-mist-100" : "text-mist-300 hover:text-mist-100")}>
              {s === "position" ? "Reached this position" : line !== null ? "Whole variation" : "Whole study"}
            </button>
          ))}
        </div>
        {(["live", "completed", "archived", "unfinished"] as GameStatus[]).map((s) => (
          <button
            key={s}
            onClick={() => toggleStatus(s)}
            className={cx("rounded-full border px-2.5 py-1 text-xs capitalize", statuses.includes(s) ? "border-good/40 bg-good-soft/50 text-good-bright" : "border-white/10 text-mist-300 hover:text-mist-100")}
          >
            {s}
          </button>
        ))}
        <span className="ml-auto text-xs text-mist-400">{data ? plural(data.total, "matching game") : ""}</span>
      </div>
      {error && <Alert>{error}</Alert>}
      {!data && !error && (
        <div className="flex items-center gap-2 py-6 text-sm text-mist-400">
          <Spinner className="h-4 w-4 text-good" /> Loading games…
        </div>
      )}
      {data && data.games.length === 0 && <p className="rounded-lg bg-ink-900/60 px-3 py-6 text-center text-sm text-mist-400">No matching games {scope === "position" ? "reached this position" : "yet"}.</p>}
      {data && data.games.length > 0 && (
        <ul className="divide-y divide-white/[0.04] overflow-hidden rounded-xl border border-white/[0.05]">
          {data.games.map((g) => (
            <li key={g.id}>
              <button onClick={() => onOpen(g)} className="block w-full px-3 py-2.5 text-left transition hover:bg-white/[0.03]">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <StatusBadge status={g.status} />
                  <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-mist-300">{sourceLabel(g.source)}</span>
                  <span className="min-w-0 truncate">{players(g)}</span>
                  <span className={cx("ml-auto font-mono text-sm", g.result === "*" ? (g.status === "live" ? "text-bad" : "text-gold") : "text-mist-100")}>
                    {g.result === "*" ? (g.status === "live" ? "in progress" : "no result") : g.result.replace("1/2", "½")}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-mist-400">
                  {g.event && <span className="truncate">{g.event}</span>}
                  <span>{formatGameDate(g.date)}</span>
                  <span className="text-mist-300">
                    <DivergenceText g={g} />
                  </span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data && pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <Button size="sm" variant="subtle" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="text-mist-400">
            Page {page + 1} of {pages}
          </span>
          <Button size="sm" variant="subtle" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------- game viewer

export function GameViewer({ studyId, game, onClose, orientation }: { studyId: number; game: GameInfo | null; onClose: () => void; orientation: "white" | "black" }) {
  const [full, setFull] = useState<GameInfo | null>(null);
  const [error, setError] = useState("");
  const [ply, setPly] = useState(0);
  const api = useMemo(() => insightsApi(studyId), [studyId]);

  useEffect(() => {
    if (!game) return;
    setFull(null);
    setError("");
    api
      .game(game.id)
      .then((g) => {
        setFull(g);
        setPly(Math.min((g.divergence?.ply ?? 0) + 1, g.plies));
      })
      .catch((e) => setError(e.message));
  }, [game, api]);

  const moves = useMemo(() => {
    if (!full?.pgn) return null;
    const c = new Chess();
    try {
      c.loadPgn(full.pgn);
    } catch {
      return null;
    }
    const hist = c.history({ verbose: true });
    return hist.map((m) => ({ san: m.san, from: m.from, to: m.to, after: m.after }));
  }, [full]);
  const startFen = useMemo(() => {
    if (!full?.pgn) return new Chess().fen();
    const m = full.pgn.match(/\[FEN "([^"]+)"\]/);
    return m ? m[1] : new Chess().fen();
  }, [full]);

  useEffect(() => {
    if (!game) return;
    const onKey = (e: KeyboardEvent) => {
      if (!moves) return;
      if (e.key === "ArrowRight") setPly((p) => Math.min(moves.length, p + 1));
      if (e.key === "ArrowLeft") setPly((p) => Math.max(0, p - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [game, moves]);

  const div = full?.divergence;
  const fen = moves && ply > 0 ? moves[ply - 1].after : startFen;
  const last = moves && ply > 0 ? moves[ply - 1] : null;

  return (
    <Modal open={!!game} onClose={onClose} title={game ? `${game.white ?? "?"} – ${game.black ?? "?"}` : "Game"} size="lg">
      {error && <Alert>{error}</Alert>}
      {!full && !error && (
        <div className="flex items-center gap-2 py-10 text-sm text-mist-400">
          <Spinner className="h-4 w-4 text-good" /> Loading game…
        </div>
      )}
      {full && (
        <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <MiniBoard fen={fen} orientation={orientation} lastMove={last ? [last.from, last.to] : undefined} />
            <div className="mt-3 flex items-center justify-center gap-1">
              <IconButton icon="back" label="Start" onClick={() => setPly(0)} />
              <IconButton icon="chevron" label="Previous move" className="rotate-180" onClick={() => setPly((p) => Math.max(0, p - 1))} />
              <span className="w-20 text-center text-xs tabular-nums text-mist-400">
                {ply}/{moves?.length ?? 0}
              </span>
              <IconButton icon="chevron" label="Next move" onClick={() => setPly((p) => Math.min(moves?.length ?? 0, p + 1))} />
              <IconButton icon="next" label="End" onClick={() => setPly(moves?.length ?? 0)} />
            </div>
          </div>
          <div className="min-w-0 space-y-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={full.status} />
              <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-mist-300">{sourceLabel(full.source)}</span>
              <span className="font-mono text-mist-100">{full.result === "*" ? (full.status === "live" ? "in progress" : "no result recorded") : full.result}</span>
            </div>
            <p className="text-mist-200">{players(full)}</p>
            <p className="text-xs text-mist-400">
              {[full.event, full.round && `Round ${full.round}`, formatGameDate(full.date), full.timeControl && `TC ${full.timeControl}`].filter(Boolean).join(" · ")}
            </p>
            <p className="rounded-lg bg-ink-900/60 px-3 py-2 text-xs text-mist-300">
              <DivergenceText g={full} />
              {div?.lineTitle && <span className="block text-mist-400">Matching line: {div.lineTitle}</span>}
            </p>
            {moves ? (
              <div className="max-h-[260px] overflow-y-auto rounded-lg border border-white/[0.05] p-2 font-mono text-sm leading-7">
                {moves.map((m, i) => {
                  const isDiv = div?.ply !== undefined && i === div.ply && div.kind !== "beyondIndex";
                  const inStudy = div?.followedPlies !== undefined && i < div.followedPlies;
                  return (
                    <span key={i}>
                      {i % 2 === 0 && <span className="text-mist-400">{i / 2 + 1}. </span>}
                      <button
                        onClick={() => setPly(i + 1)}
                        className={cx(
                          "rounded px-1",
                          ply === i + 1 ? "bg-white/15 text-mist-100" : inStudy ? "text-good-bright" : "text-mist-200",
                          isDiv && "ring-1 ring-gold text-gold"
                        )}
                        title={isDiv ? "Left your study here" : inStudy ? "Still in your study" : undefined}
                      >
                        {m.san}
                      </button>{" "}
                    </span>
                  );
                })}
              </div>
            ) : (
              <Alert tone="warn">This game's moves couldn't be displayed.</Alert>
            )}
            <p className="text-xs text-mist-400">
              <span className="text-good-bright">Green</span> moves follow your study; the <span className="text-gold">gold</span> move is where the game left it.
            </p>
            {full.url && (
              <a href={full.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-sm text-good-bright hover:underline">
                View on {sourceLabel(full.source) === "Masters" || full.source === "broadcast" ? "Lichess" : sourceLabel(full.source)} <Icon name="chevron" className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

// --------------------------------------------------------- search modal

export function SearchModal({ open, onClose, onStart }: { open: boolean; onClose: () => void; onStart: (opts: Record<string, unknown>) => Promise<void> }) {
  const [masters, setMasters] = useState(true);
  const [broadcasts, setBroadcasts] = useState(true);
  const [chesscom, setChesscom] = useState("");
  const [lichess, setLichess] = useState("");
  const [months, setMonths] = useState(3);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const names = (s: string) => s.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
  const valid = (s: string) => names(s).every((n) => /^[A-Za-z0-9_-]{2,30}$/.test(n));

  const submit = async () => {
    setErr("");
    if (!valid(chesscom) || !valid(lichess)) return setErr("Usernames can only contain letters, numbers, - and _.");
    if (!masters && !broadcasts && !names(chesscom).length && !names(lichess).length) return setErr("Choose at least one source.");
    setBusy(true);
    try {
      await onStart({ masters, broadcasts, chesscom: names(chesscom).slice(0, 5), lichess: names(lichess).slice(0, 5), months });
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Search for real games"
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon="search" loading={busy} onClick={submit}>
            Start search
          </Button>
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <p className="text-mist-300">
          Games are matched by position, so transpositions count. Only games that reach at least one position in your study are kept. Searches run in the background and respect each site's rate limits, so large searches can take a few minutes.
        </p>
        {err && <Alert>{err}</Alert>}
        <div className="space-y-3 rounded-xl border border-white/[0.06] p-4">
          <Toggle checked={masters} onChange={setMasters} label={SOURCES[0].label} description={`${SOURCES[0].description}. Top games for each study position.`} />
          <Toggle checked={broadcasts} onChange={setBroadcasts} label={SOURCES[1].label} description={`${SOURCES[1].description}. Recent and ongoing rounds; live games are labelled.`} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Chess.com players" hint="Up to 5 usernames, separated by commas.">
            <Input value={chesscom} onChange={(e) => setChesscom(e.target.value)} placeholder="e.g. hikaru, magnuscarlsen" />
          </Field>
          <Field label="Lichess players" hint="Up to 5 usernames; latest 300 games each.">
            <Input value={lichess} onChange={(e) => setLichess(e.target.value)} placeholder="e.g. DrNykterstein" />
          </Field>
        </div>
        <Field label="Chess.com months to scan">
          <select
            value={months}
            onChange={(e) => setMonths(Number(e.target.value))}
            className="h-10 w-full rounded-lg border border-white/10 bg-ink-900 px-3 text-sm text-mist-100 focus:outline-none focus:ring-2 focus:ring-good/30"
          >
            {[1, 3, 6, 12].map((m) => (
              <option key={m} value={m}>
                Last {m} month{m > 1 ? "s" : ""}
              </option>
            ))}
          </select>
        </Field>
        <p className="text-xs text-mist-400">
          Chess.com and Lichess don't offer search by position across their whole sites, so they're searched through the players you name. Lichess's full online-games database needs an API token on the server (LICHESS_TOKEN).
          There's no public FIDE game database; official FIDE events are covered through Lichess broadcasts.
        </p>
      </div>
    </Modal>
  );
}

export function JobProgress({ job, onCancel }: { job: Job; onCancel?: () => void }) {
  return (
    <div className={cx("rounded-xl border p-4 text-sm", job.state === "failed" ? "border-bad/30 bg-bad-soft/40" : job.state === "done" ? "border-good/30 bg-good-soft/40" : "border-white/10 bg-ink-900/60")}>
      <div className="flex items-center gap-2">
        {job.state === "running" ? <Spinner className="h-4 w-4 text-good" /> : <Icon name={job.state === "done" ? "check" : "alert"} className={cx("h-4 w-4 shrink-0", job.state === "done" ? "text-good-bright" : "text-bad")} />}
        <span className="font-medium text-mist-100">
          {job.state === "running" ? job.step : job.state === "done" ? "Search finished" : job.state === "cancelled" ? "Search stopped — games found so far were kept" : "Search failed"}
        </span>
        <span className="ml-auto text-xs text-mist-400">
          {job.stats.scanned} scanned · {job.stats.matched} matched{job.state !== "running" ? ` · ${job.stats.linked} new` : ""}
        </span>
        {job.state === "running" && onCancel && (
          <Button size="sm" variant="subtle" icon="x" onClick={onCancel} disabled={job.step === "Stopping…"}>
            Stop
          </Button>
        )}
      </div>
      {job.errors.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-amber-100">
          {job.errors.slice(0, 5).map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------- live

export function LivePanel({ studyId, sources, onOpen }: { studyId: number; sources: SourceId[]; onOpen: (g: GameInfo) => void }) {
  const api = useMemo(() => insightsApi(studyId), [studyId]);
  const [state, setState] = useState<LiveState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = (enable?: boolean) =>
    api
      .live(enable)
      .then((s) => {
        setState(s);
        setError("");
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    refresh();
    const t = setInterval(() => refresh(), 20000);
    return () => clearInterval(t);
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps


  const games = (state?.games ?? []).filter((g) => sources.includes(g.source));

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-white/[0.06] bg-ink-900/50 p-4 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-mist-100">Monitor live tournament broadcasts</p>
          <p className="text-xs text-mist-400">
            Checks ongoing Lichess broadcasts every {state?.pollSeconds ?? 60}s while Study Insights is open (on any tab, and for up to 15 minutes after you leave) and adds games that reach your study. Live games are never counted in the statistics until they finish.
          </p>
        </div>
        <Button
          variant={state?.watching ? "secondary" : "primary"}
          icon={state?.watching ? "x" : "play"}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            await refresh(!state?.watching);
            setBusy(false);
          }}
        >
          {state?.watching ? "Stop monitoring" : "Start monitoring"}
        </Button>
      </div>
      <p className="text-xs text-mist-400">
        Last updated: {state?.lastPoll ? formatDate(new Date(state.lastPoll * 1000).toISOString()) : "not yet"}
        {state?.watching && " · monitoring"}
      </p>
      {error && <Alert>{error}</Alert>}
      {state?.errors.length ? <Alert tone="warn">Live data is temporarily unavailable: {state.errors[0]}</Alert> : null}
      {games.length === 0 ? (
        <p className="rounded-lg bg-ink-900/60 px-3 py-6 text-center text-sm text-mist-400">
          No live games in your study right now. {state?.watching ? "New matches will appear here automatically." : "Start monitoring, or run a search with broadcasts enabled."}
        </p>
      ) : (
        <ul className="divide-y divide-white/[0.04] overflow-hidden rounded-xl border border-white/[0.05]">
          {games.map((g) => (
            <li key={g.id}>
              <button onClick={() => onOpen(g)} className="block w-full px-3 py-2.5 text-left hover:bg-white/[0.03]">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <StatusBadge status={g.status} />
                  <span className="min-w-0 truncate">{players(g)}</span>
                  <span className="ml-auto text-xs text-mist-400">{g.plies} plies so far</span>
                </div>
                <p className="mt-1 text-xs text-mist-400">
                  {g.event} · <DivergenceText g={g} />
                </p>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
