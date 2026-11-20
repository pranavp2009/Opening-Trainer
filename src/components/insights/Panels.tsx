import type { EngineResult, External, MoveRow, Plans, PositionStats } from "../../lib/insights";
import { formatEval } from "../../lib/insights";
import { Alert, Icon, Spinner } from "../ui";
import { cx, plural } from "../../lib/util";

export function ResultBar({ white, draws, black, className }: { white: number; draws: number; black: number; className?: string }) {
  const t = white + draws + black;
  if (!t) return <div className={cx("h-2 rounded-full bg-white/[0.06]", className)} />;
  const w = (100 * white) / t;
  const d = (100 * draws) / t;
  return (
    <div className={cx("flex h-2 overflow-hidden rounded-full", className)} title={`White ${white} · Draw ${draws} · Black ${black}`}>
      <span className="bg-[#e8ecf4]" style={{ width: `${w}%` }} />
      <span className="bg-[#717e98]" style={{ width: `${d}%` }} />
      <span className="bg-[#0b0f17] ring-1 ring-inset ring-white/20" style={{ width: `${100 - w - d}%` }} />
    </div>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 py-8 text-sm text-mist-400">
      <Spinner className="h-4 w-4 text-good" /> {label}
    </div>
  );
}

function SectionTitle({ children, note }: { children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="text-sm font-semibold text-mist-100">{children}</h3>
      {note && <span className="text-xs text-mist-400">{note}</span>}
    </div>
  );
}

const moveLabel = (turn: "w" | "b", moveNumber: number, san: string) => (turn === "w" ? `${moveNumber}.${san}` : `${moveNumber}...${san}`);

// ---------------------------------------------------------------- moves

export function MovesPanel({
  stats,
  external,
  engine,
  loading,
  moveNumber,
  onPlay,
}: {
  stats: PositionStats | null;
  external: External | null;
  engine: EngineResult | null;
  loading: boolean;
  moveNumber: number;
  onPlay: (sans: string[]) => void;
}) {
  if (loading && !stats) return <Loading label="Counting games that reached this position…" />;
  if (!stats) return null;
  const side = stats.turn === "w" ? "White" : "Black";
  const top = stats.moves[0];
  const best = stats.mostSuccessful[0];
  const eng = engine?.available ? engine.lines[0] : null;

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <Highlight
          title="Most played"
          tone="neutral"
          value={top ? moveLabel(stats.turn, moveNumber, top.san) : "—"}
          sub={top ? `${top.pct}% of ${plural(stats.gamesWithNextMove, "game")}` : "No indexed games yet"}
          onClick={top ? () => onPlay([top.san]) : undefined}
        />
        <Highlight
          title="Most successful"
          tone="good"
          value={best ? moveLabel(stats.turn, moveNumber, best.san) : "—"}
          sub={best ? `${side} scored ${best.score}% in ${plural(best.games, "game")}` : `Needs ≥ ${stats.minSampleSuccess} games per move`}
          onClick={best ? () => onPlay([best.san]) : undefined}
        />
        <Highlight
          title="Engine's choice"
          tone="gold"
          value={eng?.sans[0] ? moveLabel(stats.turn, moveNumber, eng.sans[0]) : "—"}
          sub={eng ? `${formatEval(eng.cp, eng.mate)} · ${engine?.source?.replace(/ \(.*\)/, "")}` : engine === null ? "Loading…" : "No evaluation available"}
          onClick={eng?.sans[0] ? () => onPlay([eng.sans[0]]) : undefined}
        />
      </div>
      <p className="-mt-3 text-xs text-mist-400">
        Popularity isn't proof a move is best: “most played” and “most successful” come from game records, “engine's choice” from Stockfish analysis.
      </p>

      <div>
        <SectionTitle
          note={
            <>
              {plural(stats.gamesReached, "completed game")} reached this position
              {stats.liveGames ? ` · ${stats.liveGames} live (not counted)` : ""}
              {stats.gamesEndedHere ? ` · ${stats.gamesEndedHere} ended here` : ""}
            </>
          }
        >
          {side}'s moves in your indexed games
        </SectionTitle>
        {stats.moves.length === 0 ? (
          <p className="rounded-lg bg-ink-900/60 px-3 py-4 text-sm text-mist-400">No indexed games continue from this position. Search for games, widen the source filters, or explore an earlier position.</p>
        ) : (
          <MoveTable rows={stats.moves} turn={stats.turn} moveNumber={moveNumber} engine={engine} onPlay={onPlay} showStudy={stats.inStudy} />
        )}
        {stats.deviation.pct !== null && stats.deviation.games > 0 && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-gold">
            <Icon name="alert" className="h-3.5 w-3.5" /> {stats.deviation.pct}% of games here ({stats.deviation.games}) left your study with a move you haven't prepared.
          </p>
        )}
      </div>

      {stats.sequences.length > 0 && (
        <div>
          <SectionTitle note="next 4 moves, completed games">Common continuations</SectionTitle>
          <ul className="space-y-1">
            {stats.sequences.map((s) => (
              <li key={s.sans.join(" ")}>
                <button onClick={() => onPlay(s.sans)} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-white/[0.04]">
                  <span className="min-w-0 flex-1 truncate font-mono text-mist-100">{s.sans.map((x, i) => (i === 0 ? moveLabel(stats.turn, moveNumber, x) : x)).join(" ")}</span>
                  <span className="shrink-0 text-xs text-mist-400">
                    {s.pct}% · {s.games}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {stats.ratingBands.length > 0 && (
        <div>
          <SectionTitle note="average rating of both players">By rating range</SectionTitle>
          <div className="grid gap-2 sm:grid-cols-2">
            {stats.ratingBands.map((b) => (
              <div key={b.band} className="rounded-lg bg-ink-900/60 px-3 py-2">
                <p className="text-xs text-mist-400">
                  {b.band} · {plural(b.games, "game")}
                </p>
                <p className="mt-1 font-mono text-sm text-mist-100">{b.moves.map((m) => `${m.san} ${m.pct}%`).join(" · ")}</p>
              </div>
            ))}
          </div>
          {stats.ratingBands.length === 1 && <p className="mt-1 text-xs text-mist-400">Only one rating range has games — add Chess.com or Lichess players to compare levels.</p>}
        </div>
      )}

      <ExternalTables external={external} turn={stats.turn} moveNumber={moveNumber} onPlay={onPlay} />
    </div>
  );
}

function Highlight({ title, value, sub, tone, onClick }: { title: string; value: string; sub: string; tone: "neutral" | "good" | "gold"; onClick?: () => void }) {
  const tones = { neutral: "border-white/[0.07]", good: "border-good/25", gold: "border-gold/25" };
  const text = { neutral: "text-mist-100", good: "text-good-bright", gold: "text-gold" };
  return (
    <button
      onClick={onClick}
      disabled={!onClick}
      className={cx("rounded-xl border bg-ink-900/60 px-3 py-2.5 text-left transition enabled:hover:bg-ink-800 disabled:cursor-default", tones[tone])}
    >
      <p className="text-[11px] uppercase tracking-wider text-mist-400">{title}</p>
      <p className={cx("mt-0.5 font-mono text-lg font-semibold", text[tone])}>{value}</p>
      <p className="truncate text-xs text-mist-400">{sub}</p>
    </button>
  );
}

function MoveTable({ rows, turn, moveNumber, engine, onPlay, showStudy }: { rows: MoveRow[]; turn: "w" | "b"; moveNumber: number; engine: EngineResult | null; onPlay: (s: string[]) => void; showStudy: boolean }) {
  const engineBySan = new Map<string, { cp: number | null; mate: number | null }>();
  engine?.lines.forEach((l) => l.sans[0] && engineBySan.set(l.sans[0], { cp: l.cp, mate: l.mate }));
  return (
    <div className="overflow-x-auto rounded-xl border border-white/[0.05]">
      <table className="w-full min-w-[520px] text-sm">
        <thead className="bg-ink-900/70 text-left text-[11px] uppercase tracking-wider text-mist-400">
          <tr>
            <th className="px-3 py-2 font-medium">Move</th>
            <th className="px-3 py-2 font-medium">Games</th>
            <th className="w-[28%] px-3 py-2 font-medium">White / Draw / Black</th>
            <th className="px-3 py-2 text-right font-medium">Score</th>
            <th className="px-3 py-2 text-right font-medium">Avg Elo</th>
            <th className="px-3 py-2 text-right font-medium" title="Only shown when the move is one of the engine's top lines">Engine</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.04]">
          {rows.map((m) => {
            const e = engineBySan.get(m.san);
            return (
              <tr key={m.san} className="cursor-pointer hover:bg-white/[0.03]" onClick={() => onPlay([m.san])}>
                <td className="px-3 py-2">
                  <span className="font-mono font-semibold text-mist-100">{moveLabel(turn, moveNumber, m.san)}</span>
                  {showStudy && (m.inStudy ? <span className="ml-2 rounded bg-good-soft px-1.5 py-0.5 text-[10px] font-semibold text-good-bright">STUDY</span> : <span className="ml-2 rounded bg-gold-soft px-1.5 py-0.5 text-[10px] font-semibold text-gold">NEW</span>)}
                </td>
                <td className="px-3 py-2 tabular-nums text-mist-200">
                  {m.games} <span className="text-mist-400">({m.pct}%)</span>
                </td>
                <td className="px-3 py-2">
                  <ResultBar white={m.white} draws={m.draws} black={m.black} />
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-mist-200">{m.score === null ? "—" : `${m.score}%`}</td>
                <td className="px-3 py-2 text-right tabular-nums text-mist-300">{m.avgElo ?? "—"}</td>
                <td className="px-3 py-2 text-right font-mono tabular-nums text-gold">{e ? formatEval(e.cp, e.mate) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ExternalTables({ external, turn, moveNumber, onPlay }: { external: External | null; turn: "w" | "b"; moveNumber: number; onPlay: (s: string[]) => void }) {
  if (!external) return <Loading label="Loading Lichess Masters statistics…" />;
  const m = external.masters;
  return (
    <div className="space-y-5">
      <div>
        <SectionTitle note={m?.games ? `${m.games.toLocaleString()} games in the whole database` : undefined}>Lichess Masters database</SectionTitle>
        {m?.error ? (
          <Alert tone="warn">{m.error}</Alert>
        ) : !m?.moves?.length ? (
          <p className="text-sm text-mist-400">No Masters games reached this exact position.</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-mist-400">{m.label}. Live aggregate from Lichess — independent of your indexed games.</p>
            <div className="overflow-x-auto rounded-xl border border-white/[0.05]">
              <table className="w-full min-w-[420px] text-sm">
                <tbody className="divide-y divide-white/[0.04]">
                  {m.moves.slice(0, 8).map((x) => (
                    <tr key={x.san} className="cursor-pointer hover:bg-white/[0.03]" onClick={() => onPlay([x.san])}>
                      <td className="px-3 py-2 font-mono font-semibold text-mist-100">{moveLabel(turn, moveNumber, x.san)}</td>
                      <td className="px-3 py-2 tabular-nums text-mist-200">
                        {x.games.toLocaleString()} <span className="text-mist-400">({x.pct}%)</span>
                      </td>
                      <td className="w-[35%] px-3 py-2">
                        <ResultBar white={x.white} draws={x.draws} black={x.black} />
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-mist-300">{x.avgElo ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <div>
        <SectionTitle>Lichess online games by rating</SectionTitle>
        {external.lichessBands?.unavailable ? (
          <p className="text-sm text-mist-400">{external.lichessBands.unavailable}</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-3">
            {external.lichessBands?.bands?.map((b, i) =>
              b.error ? (
                <Alert key={i} tone="warn">
                  {b.error}
                </Alert>
              ) : (
                <div key={b.band} className="rounded-lg bg-ink-900/60 px-3 py-2">
                  <p className="text-xs text-mist-400">
                    {b.band} · {(b.games ?? 0).toLocaleString()} games
                  </p>
                  <p className="mt-1 font-mono text-sm text-mist-100">{b.moves?.map((x) => `${x.san} ${x.pct}%`).join(" · ") || "—"}</p>
                </div>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- plans

export function PlansPanel({ plans, loading }: { plans: Plans | null; loading: boolean }) {
  if (loading && !plans) return <Loading label="Studying what players did next…" />;
  if (!plans) return null;
  if (!plans.enough) {
    return (
      <div className="rounded-xl bg-ink-900/60 px-4 py-6 text-sm text-mist-300">
        <p className="font-medium text-mist-100">Not enough games for plans yet</p>
        <p className="mt-1">
          Plans are derived from what real players did in the 12 moves after this position. {plans.games} indexed game{plans.games === 1 ? "" : "s"} reached it; at least {plans.minGames} are needed. Search more sources or
          pick an earlier position.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <p className="text-xs text-mist-400">
        Derived from {plural(plans.games, "completed game")} that reached this position, looking 12 moves ahead. These are patterns from real games — not engine-verified advice.
      </p>
      {plans.sections.map((s) => (
        <div key={s.title}>
          <SectionTitle note={plural(s.games, "game")}>{s.title}</SectionTitle>
          <ul className="space-y-2">
            {s.items.map((it, i) => (
              <li key={i} className="flex gap-3 rounded-lg bg-ink-900/50 px-3 py-2.5">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/[0.05] text-mist-300">
                  <Icon name={{ "pawn-break": "target", piece: "book", king: "user", structure: "folder", square: "alert", tactic: "bulb" }[it.kind] ?? "info"} className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-relaxed text-mist-100">{it.text}</p>
                  {it.pct !== null && (
                    <div className="mt-1.5 h-1 w-full max-w-[220px] overflow-hidden rounded-full bg-white/[0.06]">
                      <div className="h-full rounded-full bg-good/70" style={{ width: `${Math.min(100, it.pct)}%` }} />
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

// --------------------------------------------------------------- engine

export function EnginePanel({ engine, turn, moveNumber, onPlay }: { engine: EngineResult | null; turn: "w" | "b"; moveNumber: number; onPlay: (s: string[]) => void }) {
  if (!engine) return <Loading label="Asking the engine…" />;
  if (!engine.available) return <Alert tone="info">{engine.error ?? "No engine evaluation is available for this position."}</Alert>;
  return (
    <div className="space-y-3">
      <p className="text-xs text-mist-400">
        {engine.source}. Evaluations are from White's point of view (+ favours White). This is objective strength — compare it with what players actually choose on the Statistics tab.
      </p>
      <ul className="space-y-2">
        {engine.lines.map((l, i) => (
          <li key={i}>
            <button onClick={() => onPlay(l.sans)} className="flex w-full items-start gap-3 rounded-xl bg-ink-900/60 px-3 py-2.5 text-left transition hover:bg-ink-800">
              <span className="w-16 shrink-0 rounded-md bg-gold-soft px-2 py-1 text-center font-mono text-sm font-semibold text-gold">{formatEval(l.cp, l.mate)}</span>
              <span className="min-w-0 flex-1 font-mono text-sm leading-relaxed text-mist-100">
                {l.sans.map((s, j) => {
                  const ply = (turn === "w" ? 0 : 1) + j;
                  const num = moveNumber + Math.floor(ply / 2);
                  return (
                    <span key={j} className={j === 0 ? "font-semibold" : "text-mist-300"}>
                      {ply % 2 === 0 ? `${num}.` : j === 0 ? `${num}...` : ""}
                      {s}{" "}
                    </span>
                  );
                })}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
