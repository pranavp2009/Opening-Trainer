import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type StudySummary } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PageHeader } from "../components/Layout";
import { Alert, Button, ColorBadge, EmptyState, Icon, IconButton, Input, Menu, ProgressBar, Spinner, useToast } from "../components/ui";
import { DeleteStudyDialog, StudyDetailsModal } from "../components/StudyModals";
import { cx, plural, timeAgo } from "../lib/util";

type Sort = "recent" | "name" | "progress" | "created";

export default function Dashboard() {
  const { user } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [studies, setStudies] = useState<StudySummary[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [folder, setFolder] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>("recent");
  const [editing, setEditing] = useState<StudySummary | null>(null);
  const [deleting, setDeleting] = useState<StudySummary | null>(null);

  const load = () => {
    setError("");
    api
      .get<{ studies: StudySummary[] }>("/api/studies")
      .then((r) => setStudies(r.studies))
      .catch((e) => setError(e.message));
  };
  useEffect(load, []);

  const folders = useMemo(() => [...new Set((studies ?? []).map((s) => s.folder).filter(Boolean))].sort(), [studies]);

  const visible = useMemo(() => {
    let list = (studies ?? []).filter((s) => (folder === null ? true : folder === "" ? !s.folder : s.folder === folder));
    if (q.trim()) {
      const t = q.toLowerCase();
      list = list.filter((s) => s.name.toLowerCase().includes(t) || s.folder.toLowerCase().includes(t) || s.description.toLowerCase().includes(t));
    }
    const by: Record<Sort, (a: StudySummary, b: StudySummary) => number> = {
      recent: (a, b) => (b.lastTrainedAt ?? b.updatedAt).localeCompare(a.lastTrainedAt ?? a.updatedAt),
      name: (a, b) => a.name.localeCompare(b.name),
      progress: (a, b) => b.progress.completionPct - a.progress.completionPct,
      created: (a, b) => b.createdAt.localeCompare(a.createdAt),
    };
    return [...list].sort(by[sort]);
  }, [studies, q, folder, sort]);

  const continueStudy = useMemo(() => {
    const trained = (studies ?? []).filter((s) => s.lastTrainedAt && s.progress.completionPct < 100);
    return trained.sort((a, b) => b.lastTrainedAt!.localeCompare(a.lastTrainedAt!))[0];
  }, [studies]);

  const duplicate = async (s: StudySummary) => {
    try {
      const r = await api.post<{ study: StudySummary }>(`/api/studies/${s.id}/duplicate`);
      setStudies((list) => [r.study, ...(list ?? [])]);
      toast(`Created “${r.study.name}”`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <div>
      <PageHeader
        title="Your studies"
        subtitle={`Welcome back, ${user?.displayName}. Pick a repertoire and keep it sharp.`}
        actions={
          <Button variant="primary" icon="plus" onClick={() => nav("/studies/new")}>
            New study
          </Button>
        }
      />

      {error && (
        <div className="mb-6">
          <Alert title="Couldn't load your studies">
            {error}{" "}
            <button className="underline" onClick={load}>
              Retry
            </button>
          </Alert>
        </div>
      )}

      {studies === null && !error && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-48 animate-pulse rounded-2xl border border-white/5 bg-ink-850" />
          ))}
        </div>
      )}

      {studies && studies.length === 0 && (
        <EmptyState
          title="No studies yet"
          action={
            <Button variant="primary" icon="plus" size="lg" onClick={() => nav("/studies/new")}>
              Create your first study
            </Button>
          }
        >
          A study is one opening repertoire — like “Sicilian Najdorf” or “London System”. Import it from a PGN file or paste the moves, then start training.
        </EmptyState>
      )}

      {studies && studies.length > 0 && (
        <>
          {continueStudy && (
            <Link
              to={`/studies/${continueStudy.id}/train?mode=remaining`}
              className="group mb-8 flex items-center gap-4 rounded-2xl border border-good/20 bg-gradient-to-r from-good-soft/60 to-ink-850 p-5 transition hover:border-good/40"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-good text-ink-950">
                <Icon name="play" className="ml-0.5 h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs uppercase tracking-wider text-good-bright">Continue training</span>
                <span className="block truncate font-semibold text-mist-100">{continueStudy.name}</span>
                <span className="block text-sm text-mist-300">
                  {plural(continueStudy.progress.remainingLines, "line")} left · last trained {timeAgo(continueStudy.lastTrainedAt).toLowerCase()}
                </span>
              </span>
              <Icon name="chevron" className="h-5 w-5 text-mist-300 transition group-hover:translate-x-1" />
            </Link>
          )}

          <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center">
            <div className="relative md:w-72">
              <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mist-400" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search studies" className="pl-9" aria-label="Search studies" />
            </div>
            <div className="flex flex-1 flex-wrap items-center gap-2">
              {folders.length > 0 && (
                <>
                  <Chip active={folder === null} onClick={() => setFolder(null)}>
                    All
                  </Chip>
                  {folders.map((f) => (
                    <Chip key={f} active={folder === f} onClick={() => setFolder(f)}>
                      <Icon name="folder" className="h-3.5 w-3.5" /> {f}
                    </Chip>
                  ))}
                  {studies.some((s) => !s.folder) && (
                    <Chip active={folder === ""} onClick={() => setFolder("")}>
                      Unfiled
                    </Chip>
                  )}
                </>
              )}
            </div>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
              className="h-10 rounded-lg border border-white/10 bg-ink-900 px-3 text-sm text-mist-200 focus:outline-none focus:ring-2 focus:ring-good/30"
              aria-label="Sort studies"
            >
              <option value="recent">Recently active</option>
              <option value="name">Name</option>
              <option value="progress">Progress</option>
              <option value="created">Newest</option>
            </select>
          </div>

          {visible.length === 0 ? (
            <p className="py-12 text-center text-mist-400">No studies match your filters.</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {visible.map((s) => (
                <StudyCard
                  key={s.id}
                  s={s}
                  onRename={() => setEditing(s)}
                  onDelete={() => setDeleting(s)}
                  onDuplicate={() => duplicate(s)}
                  onEditPgn={() => nav(`/studies/${s.id}/edit`)}
                  onTrain={() => nav(`/studies/${s.id}/train`)}
                  onPositions={() => nav(`/studies/${s.id}/positions`)}
                  onInsights={() => nav(`/studies/${s.id}/insights`)}
                  onOpen={() => nav(`/studies/${s.id}`)}
                />
              ))}
              <button
                onClick={() => nav("/studies/new")}
                className="flex min-h-[190px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/10 text-mist-400 transition hover:border-good/40 hover:text-good-bright"
              >
                <Icon name="plus" className="h-6 w-6" />
                <span className="text-sm font-medium">New study</span>
              </button>
            </div>
          )}
        </>
      )}

      <StudyDetailsModal
        open={!!editing}
        study={editing}
        folders={folders}
        onClose={() => setEditing(null)}
        onSaved={(u) => {
          setStudies((list) => list?.map((x) => (x.id === u.id ? { ...x, ...u } : x)) ?? null);
          toast("Study updated");
        }}
      />
      <DeleteStudyDialog
        open={!!deleting}
        study={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => {
          setStudies((list) => list?.filter((x) => x.id !== deleting?.id) ?? null);
          toast("Study deleted");
        }}
      />
      {studies === null && !error && (
        <div className="sr-only">
          <Spinner />
        </div>
      )}
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={cx(
        "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition",
        active ? "border-good/40 bg-good-soft/60 text-good-bright" : "border-white/10 text-mist-300 hover:text-mist-100"
      )}
    >
      {children}
    </button>
  );
}

function StudyCard({
  s,
  onOpen,
  onTrain,
  onRename,
  onDelete,
  onDuplicate,
  onEditPgn,
  onPositions,
  onInsights,
}: {
  s: StudySummary;
  onOpen: () => void;
  onTrain: () => void;
  onRename: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onEditPgn: () => void;
  onPositions: () => void;
  onInsights: () => void;
}) {
  const p = s.progress;
  return (
    <div
      className="group relative flex cursor-pointer flex-col rounded-2xl border border-white/[0.06] bg-ink-850 p-5 shadow-card transition hover:-translate-y-0.5 hover:border-white/15"
      onClick={onOpen}
      role="link"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {s.folder && (
            <p className="mb-1 flex items-center gap-1 text-xs text-mist-400">
              <Icon name="folder" className="h-3 w-3" /> {s.folder}
            </p>
          )}
          <h3 className="truncate text-lg font-semibold text-mist-100">{s.name}</h3>
        </div>
        <div onClick={(e) => e.stopPropagation()}>
          <Menu
            trigger={(t) => <IconButton icon="dots" label={`Actions for ${s.name}`} onClick={t} />}
            items={[
              { label: "Open", icon: "book", onClick: onOpen },
              { label: "Start training", icon: "play", onClick: onTrain },
              { label: "Random positions", icon: "target", onClick: onPositions },
              { label: "Study Insights", icon: "search", onClick: onInsights },
              { label: "Rename & details", icon: "edit", onClick: onRename },
              { label: "Edit PGN", icon: "file", onClick: onEditPgn },
              { label: "Duplicate", icon: "copy", onClick: onDuplicate },
              { label: "Delete", icon: "trash", onClick: onDelete, danger: true },
            ]}
          />
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-mist-400">
        <ColorBadge color={s.color} />
        <span>{plural(s.lineCount, "line")}</span>
        <span>·</span>
        <span>{plural(s.moveCount, "move")}</span>
      </div>
      <div className="mt-auto pt-6">
        <div className="mb-2 flex items-baseline justify-between text-sm">
          <span className="text-mist-300">
            <span className="font-semibold text-mist-100">{p.completedLines}</span>/{p.totalLines} lines
          </span>
          <span className={cx("font-semibold tabular-nums", p.completionPct === 100 ? "text-good-bright" : "text-mist-200")}>{p.completionPct}%</span>
        </div>
        <ProgressBar value={p.completionPct} />
        <div className="mt-4 flex items-center justify-between">
          <span className="text-xs text-mist-400">{s.lastTrainedAt ? `Trained ${timeAgo(s.lastTrainedAt).toLowerCase()}` : "Not trained yet"}</span>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onTrain();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-good/10 px-3 py-1.5 text-sm font-medium text-good-bright transition hover:bg-good hover:text-ink-950"
          >
            <Icon name="play" className="h-3.5 w-3.5" /> Train
          </button>
        </div>
      </div>
    </div>
  );
}
