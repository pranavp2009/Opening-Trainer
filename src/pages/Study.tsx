import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, type LineProgress, type RepColor, type StudyFull } from "../lib/api";
import { collectPositions, parsePgn, type Line } from "../../shared/pgn";
import { PageHeader } from "../components/Layout";
import { MiniBoard } from "../components/Board";
import { DeleteStudyDialog, StudyDetailsModal } from "../components/StudyModals";
import {
  Alert,
  Button,
  Card,
  ColorBadge,
  ConfirmDialog,
  EmptyState,
  FullPageSpinner,
  Icon,
  IconButton,
  Input,
  Menu,
  ProgressRing,
  Segmented,
  Stat,
  Toggle,
  useToast,
} from "../components/ui";
import { cx, downloadText, formatDate, getPref, plural, setPref, timeAgo } from "../lib/util";

type Filter = "all" | "remaining" | "completed" | "mistakes";
type Scope = "all" | "remaining" | "mistakes";

export function lineStatus(p?: LineProgress): "new" | "done" | "perfect" | "mistakes" {
  if (!p) return "new";
  if (p.lastMistakes > 0) return "mistakes";
  if (p.perfectCompletions > 0 && p.completions > 0) return "perfect";
  if (p.completions > 0) return "done";
  return "new";
}

export default function StudyPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [study, setStudy] = useState<StudyFull | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Line | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [side, setSide] = useState<RepColor>("white");
  const [scope, setScope] = useState<Scope>("all");
  const [shuffle, setShuffle] = useState<boolean>(() => getPref("shuffle", false));

  const [folders, setFolders] = useState<string[]>([]);
  useEffect(() => {
    if (!detailsOpen) return;
    api
      .get<{ studies: { folder: string }[] }>("/api/studies")
      .then((r) => setFolders([...new Set(r.studies.map((x) => x.folder).filter(Boolean))].sort()))
      .catch(() => {});
  }, [detailsOpen]);

  const load = () =>
    api
      .get<{ study: StudyFull }>(`/api/studies/${id}`)
      .then((r) => {
        setStudy(r.study);
        setSide(r.study.color);
      })
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const parsed = useMemo(() => (study ? parsePgn(study.pgn) : null), [study?.pgn]); // eslint-disable-line react-hooks/exhaustive-deps
  const lines = parsed?.lines ?? [];
  useEffect(() => {
    if (lines.length && !selected) setSelected(lines[0]);
  }, [lines]); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = useMemo(() => {
    if (!study) return [];
    return lines.filter((l) => {
      const st = lineStatus(study.lineProgress[l.key]);
      const done = (study.lineProgress[l.key]?.completions ?? 0) > 0;
      if (filter === "remaining" && done) return false;
      if (filter === "completed" && !done) return false;
      if (filter === "mistakes" && st !== "mistakes") return false;
      if (q.trim()) {
        const t = q.toLowerCase().replace(/\s+/g, " ");
        return l.notation.toLowerCase().includes(t) || l.title.toLowerCase().includes(t) || l.label.toLowerCase().includes(t);
      }
      return true;
    });
  }, [lines, study, filter, q]);

  if (error) return <Alert title="Couldn't open this study">{error}</Alert>;
  if (!study || !parsed) return <FullPageSpinner label="Loading study…" />;

  const p = study.progress;
  const mistakesCount = lines.filter((l) => lineStatus(study.lineProgress[l.key]) === "mistakes").length;
  const remainingCount = lines.filter((l) => !(study.lineProgress[l.key]?.completions ?? 0)).length;
  const scopeCount = scope === "all" ? lines.length : scope === "remaining" ? remainingCount : mistakesCount;
  const groupByTitle = new Set(lines.map((l) => l.title)).size > 1;

  const positionCount = collectPositions(parsed, side).length;

  const trainUrl = (extra: Record<string, string> = {}) => {
    const params = new URLSearchParams({ color: side, order: shuffle ? "random" : "tree", mode: scope, ...extra });
    return `/studies/${study.id}/train?${params}`;
  };

  const exportPgn = () => {
    downloadText(`${study.name.replace(/[^\w\- ]+/g, "").trim() || "study"}.pgn`, study.pgn);
  };

  const duplicate = async () => {
    try {
      const r = await api.post<{ study: { id: number; name: string } }>(`/api/studies/${study.id}/duplicate`);
      toast(`Created “${r.study.name}”`);
      nav(`/studies/${r.study.id}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const orientation = side === "black" ? "black" : "white";
  const sel = selected && lines.find((l) => l.key === selected.key);
  const selLast = sel?.moves[sel.moves.length - 1];
  const selProgress = sel ? study.lineProgress[sel.key] : undefined;

  return (
    <div>
      <PageHeader
        back={{ to: "/dashboard", label: "Studies" }}
        title={study.name}
        subtitle={
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <ColorBadge color={study.color} />
            {study.folder && (
              <span className="inline-flex items-center gap-1 text-mist-400">
                <Icon name="folder" className="h-3.5 w-3.5" /> {study.folder}
              </span>
            )}
            <span className="text-mist-400">
              {plural(study.gameCount, "game")} · {plural(study.lineCount, "line")} · {plural(study.moveCount, "move")}
            </span>
            {study.description && <p className="mt-1 w-full text-mist-300">{study.description}</p>}
          </div>
        }
        actions={
          <>
            <Button variant="subtle" icon="edit" onClick={() => setDetailsOpen(true)}>
              Rename
            </Button>
            <Button variant="subtle" icon="file" onClick={() => nav(`/studies/${study.id}/edit`)}>
              Edit PGN
            </Button>
            <Menu
              trigger={(t) => <IconButton icon="dots" label="More actions" onClick={t} className="h-10 w-10 border border-white/5 bg-white/[0.04]" />}
              items={[
                { label: "Export PGN", icon: "download", onClick: exportPgn },
                { label: "Duplicate", icon: "copy", onClick: duplicate },
                { label: "Reset progress", icon: "reset", onClick: () => setResetOpen(true) },
                { label: "Delete study", icon: "trash", onClick: () => setDeleteOpen(true), danger: true },
              ]}
            />
          </>
        }
      />

      <div className="mb-8 grid gap-4 lg:grid-cols-[auto_minmax(0,1fr)]">
        <Card className="flex items-center gap-5 p-5">
          <div className="relative">
            <ProgressRing value={p.completionPct} size={88} />
            <span className="absolute inset-0 flex items-center justify-center text-xl font-semibold tabular-nums text-mist-100">{p.completionPct}%</span>
          </div>
          <div>
            <p className="text-sm text-mist-400">Completion</p>
            <p className="text-lg font-semibold text-mist-100">
              {p.completedLines} of {p.totalLines} lines
            </p>
            <p className="text-xs text-mist-400">Last session: {study.lastTrainedAt ? <span title={formatDate(study.lastTrainedAt)}>{timeAgo(study.lastTrainedAt)}</span> : "never"}</p>
          </div>
        </Card>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Stat label="Total lines" value={p.totalLines} />
          <Stat label="Completed" value={p.completedLines} tone="good" sub={p.perfectLines ? `${p.perfectLines} without mistakes` : undefined} />
          <Stat label="Not yet" value={p.remainingLines} />
          <Stat label="Moves practiced" value={p.movesPracticed.toLocaleString()} />
          <Stat label="Mistakes" value={p.totalMistakes.toLocaleString()} tone={p.totalMistakes ? "bad" : undefined} sub={mistakesCount ? `${plural(mistakesCount, "line")} to review` : undefined} />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Card className="p-5 sm:p-6">
            <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
              <div className="grid flex-1 gap-4 sm:grid-cols-2">
                <div>
                  <p className="mb-1.5 text-sm font-medium text-mist-200">Play as</p>
                  <Segmented<RepColor>
                    value={side}
                    onChange={setSide}
                    className="w-full"
                    options={[
                      { value: "white", label: "White" },
                      { value: "black", label: "Black" },
                      { value: "both", label: "Both" },
                    ]}
                  />
                </div>
                <div>
                  <p className="mb-1.5 text-sm font-medium text-mist-200">Lines</p>
                  <Segmented<Scope>
                    value={scope}
                    onChange={setScope}
                    className="w-full"
                    options={[
                      { value: "all", label: "All" },
                      { value: "remaining", label: `New (${remainingCount})` },
                      { value: "mistakes", label: `Mistakes (${mistakesCount})` },
                    ]}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Toggle
                    checked={shuffle}
                    onChange={(v) => {
                      setShuffle(v);
                      setPref("shuffle", v);
                    }}
                    label="Random order"
                    description="Shuffle lines instead of following the move tree."
                  />
                </div>
              </div>
              <Button variant="primary" size="lg" icon="play" disabled={scopeCount === 0} onClick={() => nav(trainUrl())} className="md:min-w-[200px]">
                {scopeCount === 0 ? (scope === "mistakes" ? "No mistakes to review" : "All lines done") : `Start training · ${scopeCount}`}
              </Button>
            </div>
            {scope === "remaining" && remainingCount === 0 && (
              <p className="mt-3 text-sm text-mist-400">You've completed every line. Choose “All” to repeat completed lines.</p>
            )}
          </Card>

          <Card className="flex flex-col gap-4 border-gold/20 bg-gradient-to-r from-gold-soft/40 to-ink-850 p-5 sm:flex-row sm:items-center sm:p-6">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gold/15 text-gold">
              <Icon name="shuffle" className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold text-mist-100">Random Position Training</h2>
              <p className="mt-0.5 text-sm text-mist-300">
                {positionCount === 0
                  ? `No positions with ${side === "black" ? "Black" : "White"} to move in this study. Switch “Play as” above.`
                  : `Test yourself on ${Math.min(10, positionCount)} random positions from this study — no line shown, just find your move. ${positionCount} positions available.`}
              </p>
              {study.quiz.sessions > 0 && study.quiz.last && (
                <p className="mt-1 text-xs text-mist-400">
                  Last score {study.quiz.last.correct}/{study.quiz.last.total}
                  {study.quiz.best ? ` · best ${study.quiz.best.correct}/${study.quiz.best.total}` : ""} · {plural(study.quiz.sessions, "session")}, {study.quiz.accuracy}% overall
                </p>
              )}
            </div>
            <Button
              variant="secondary"
              size="lg"
              icon="target"
              disabled={positionCount === 0}
              onClick={() => nav(`/studies/${study.id}/positions?color=${side}`)}
              className="shrink-0 border-gold/30 hover:border-gold/60"
            >
              Random Position Training
            </Button>
          </Card>

          <Card className="flex flex-col gap-4 border-sky-400/20 bg-gradient-to-r from-sky-900/25 to-ink-850 p-5 sm:flex-row sm:items-center sm:p-6">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-400/10 text-sky-300">
              <Icon name="search" className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold text-mist-100">Study Insights</h2>
              <p className="mt-0.5 text-sm text-mist-300">
                See how real players handle your lines: games from tournament databases, broadcasts, Chess.com and Lichess, move statistics, typical plans and engine analysis.
              </p>
            </div>
            <Button variant="secondary" size="lg" icon="search" onClick={() => nav(`/studies/${study.id}/insights`)} className="shrink-0 border-sky-400/30 hover:border-sky-400/60">
              Open Study Insights
            </Button>
          </Card>

          <div>
            <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="font-display text-xl text-mist-100">Lines</h2>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative">
                  <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mist-400" />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a move, e.g. Bg5" className="h-9 pl-9 sm:w-56" aria-label="Search lines" />
                </div>
                <Segmented<Filter>
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: "all", label: "All" },
                    { value: "remaining", label: "New" },
                    { value: "completed", label: "Done" },
                    { value: "mistakes", label: "Mistakes" },
                  ]}
                />
              </div>
            </div>
            {visible.length === 0 ? (
              <EmptyState icon="search" title="No lines here">
                {filter === "mistakes" ? "No lines with recent mistakes. Nice work." : filter === "completed" ? "You haven't completed any lines yet." : "Nothing matches your search."}
              </EmptyState>
            ) : (
              <ul className="divide-y divide-white/[0.04] overflow-hidden rounded-2xl border border-white/[0.06] bg-ink-850">
                {visible.map((l, i) => {
                  const lp = study.lineProgress[l.key];
                  const st = lineStatus(lp);
                  const showHeader = groupByTitle && (i === 0 || visible[i - 1].title !== l.title);
                  return (
                    <li key={l.key}>
                      {showHeader && <p className="bg-ink-900/70 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-mist-400">{l.title}</p>}
                      <div
                        className={cx("flex cursor-pointer items-center gap-3 px-4 py-3 transition", sel?.key === l.key ? "bg-white/[0.04]" : "hover:bg-white/[0.02]")}
                        onClick={() => setSelected(l)}
                      >
                        <StatusDot status={st} />
                        <div className="min-w-0 flex-1">
                          <p className="flex items-baseline gap-2 text-sm">
                            <span className="text-mist-400 tabular-nums">{l.index + 1}.</span>
                            <span className="truncate font-medium text-mist-100">{l.label}</span>
                          </p>
                          <p className="truncate font-mono text-xs text-mist-400" title={l.notation}>
                            {l.notation}
                          </p>
                        </div>
                        <div className="hidden shrink-0 text-right text-xs text-mist-400 sm:block">
                          {lp ? (
                            <>
                              <p>
                                {plural(lp.completions, "completion")}
                                {lp.totalMistakes > 0 && <span className="text-bad"> · {plural(lp.totalMistakes, "mistake")}</span>}
                              </p>
                              <p>{timeAgo(lp.lastTrainedAt)}</p>
                            </>
                          ) : (
                            <p>Not trained</p>
                          )}
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            nav(trainUrl({ mode: "line", line: l.key }));
                          }}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-good/10 text-good-bright transition hover:bg-good hover:text-ink-950"
                          aria-label={`Train line ${l.index + 1}`}
                          title="Train this line"
                        >
                          <Icon name="play" className="ml-0.5 h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div>
          {sel && selLast && (
            <Card className="p-4 lg:sticky lg:top-24">
              <MiniBoard fen={selLast.fenAfter} orientation={orientation} lastMove={[selLast.from, selLast.to]} />
              <div className="mt-4">
                <p className="text-xs uppercase tracking-wider text-mist-400">
                  Line {sel.index + 1} · {sel.title}
                </p>
                <p className="mt-1 font-mono text-sm leading-relaxed text-mist-200">{sel.notation}</p>
                {selProgress && (
                  <p className="mt-2 text-xs text-mist-400">
                    {plural(selProgress.attempts, "attempt")} · {plural(selProgress.completions, "completion")} · {plural(selProgress.totalMistakes, "mistake")}
                  </p>
                )}
                <Button variant="primary" icon="play" className="mt-4 w-full" onClick={() => nav(trainUrl({ mode: "line", line: sel.key }))}>
                  Train this line
                </Button>
              </div>
            </Card>
          )}
        </div>
      </div>

      <StudyDetailsModal
        open={detailsOpen}
        study={study}
        folders={folders}
        onClose={() => setDetailsOpen(false)}
        onSaved={(u) => {
          setStudy((s) => (s ? { ...s, ...u } : s));
          setSide(u.color);
          toast("Study updated");
        }}
      />
      <DeleteStudyDialog
        open={deleteOpen}
        study={study}
        onClose={() => setDeleteOpen(false)}
        onDeleted={() => {
          toast("Study deleted");
          nav("/dashboard");
        }}
      />
      <ConfirmDialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        danger
        title="Reset progress?"
        confirmLabel="Reset progress"
        body={<p>All completions, mistakes and session history for this study will be cleared. Your PGN and lines stay untouched.</p>}
        onConfirm={async () => {
          await api.del(`/api/studies/${study.id}/progress`);
          await load();
          toast("Progress reset");
        }}
      />
    </div>
  );
}

function StatusDot({ status }: { status: ReturnType<typeof lineStatus> }) {
  const map = {
    new: { cls: "border-white/15 text-transparent", icon: "", label: "Not completed" },
    done: { cls: "border-good/40 bg-good-soft text-good-bright", icon: "check", label: "Completed" },
    perfect: { cls: "border-good bg-good text-ink-950", icon: "check", label: "Completed without mistakes" },
    mistakes: { cls: "border-bad/50 bg-bad-soft text-bad", icon: "x", label: "Mistakes last time" },
  }[status];
  return (
    <span className={cx("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border", map.cls)} title={map.label} aria-label={map.label}>
      {map.icon && <Icon name={map.icon} className="h-3.5 w-3.5" />}
    </span>
  );
}
