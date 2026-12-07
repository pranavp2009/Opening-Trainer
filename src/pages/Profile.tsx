import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type StudySummary, type User } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PageHeader } from "../components/Layout";
import { Alert, Button, Card, ColorBadge, EmptyState, Field, FullPageSpinner, Input, Modal, ProgressBar, Stat, useToast } from "../components/ui";
import { BOARD_THEMES, cx, formatDate, getPref, plural, setPref, timeAgo, type BoardTheme } from "../lib/util";
import { RecoveryCodeModal } from "../components/RecoveryCode";

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

interface Stats {
  totals: { studies: number; lines: number; completedLines: number; perfectLines: number; mistakes: number; movesPracticed: number; attempts: number; sessions: number };
  studies: StudySummary[];
  recentSessions: { id: number; studyId: number; studyName: string; mode: string; startedAt: string; endedAt: string; linesCompleted: number; mistakes: number; moves: number }[];
  daily: { day: string; moves: number; lines: number; mistakes: number }[];
  quiz: { sessions: number; accuracy: number | null };
}

export default function Profile() {
  const { user, setUser, logout } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [stats, setStats] = useState<Stats | null>(null);
  const [err, setErr] = useState("");
  const [name, setName] = useState(user?.displayName ?? "");
  const [savingName, setSavingName] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [delOpen, setDelOpen] = useState(false);
  const [recOpen, setRecOpen] = useState(false);
  const [theme, setTheme] = useState<BoardTheme>(() => getPref("boardTheme", "slate"));

  useEffect(() => {
    // Send the browser's UTC offset so daily activity uses local days.
    api.get<Stats>(`/api/me/stats?tz=${-new Date().getTimezoneOffset()}`).then(setStats).catch((e) => setErr(e.message));
  }, []);

  const days = useMemo(() => {
    const out: { day: string; moves: number; lines: number; mistakes: number }[] = [];
    const byDay = new Map((stats?.daily ?? []).map((d) => [d.day, d]));
    for (let i = 29; i >= 0; i--) {
      const dt = new Date();
      dt.setDate(dt.getDate() - i);
      const d = localDay(dt);
      out.push(byDay.get(d) ?? { day: d, moves: 0, lines: 0, mistakes: 0 });
    }
    return out;
  }, [stats]);
  const maxMoves = Math.max(1, ...days.map((d) => d.moves));

  if (!user) return null;
  if (err) return <Alert title="Couldn't load your profile">{err}</Alert>;
  if (!stats) return <FullPageSpinner label="Loading profile…" />;

  const t = stats.totals;
  const pct = t.lines ? Math.round((t.completedLines / t.lines) * 100) : 0;
  const accuracy = t.movesPracticed + t.mistakes ? Math.round((t.movesPracticed / (t.movesPracticed + t.mistakes)) * 100) : null;

  const saveName = async () => {
    setSavingName(true);
    try {
      const r = await api.patch<{ user: User }>("/api/me", { displayName: name });
      setUser(r.user);
      toast("Name updated");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSavingName(false);
    }
  };

  return (
    <div>
      <PageHeader title="Profile" subtitle={`Member since ${new Date(user.createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" })}`} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Studies" value={t.studies} />
            <Stat label="Lines completed" value={`${t.completedLines}/${t.lines}`} tone="good" sub={`${pct}% overall`} />
            <Stat label="Moves practiced" value={t.movesPracticed.toLocaleString()} sub={plural(t.sessions, "session")} />
            <Stat label="Accuracy" value={accuracy === null ? "—" : `${accuracy}%`} sub={plural(t.mistakes, "mistake")} tone={accuracy !== null && accuracy >= 90 ? "good" : undefined} />
          </div>
          {stats.quiz.sessions > 0 && (
            <p className="-mt-3 text-sm text-mist-300">
              Random Position Training: {plural(stats.quiz.sessions, "session")}, {stats.quiz.accuracy}% of positions found on the first try.
            </p>
          )}

          <Card className="p-5">
            <div className="mb-4 flex items-baseline justify-between">
              <h2 className="font-semibold text-mist-100">Last 30 days</h2>
              <span className="text-xs text-mist-400">moves practiced per day</span>
            </div>
            <div className="flex h-28 items-end gap-[3px]" role="img" aria-label="Moves practiced per day over the last 30 days">
              {days.map((d) => (
                <div key={d.day} className="group relative flex h-full flex-1 items-end">
                  <div
                    className={cx("w-full rounded-sm transition-colors", d.moves ? "bg-good/70 group-hover:bg-good-bright" : "bg-white/[0.05]")}
                    style={{ height: d.moves ? `${Math.max(6, (d.moves / maxMoves) * 100)}%` : "4px" }}
                  />
                  <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-ink-700 px-2 py-1 text-xs text-mist-100 shadow-lg group-hover:block">
                    {new Date(d.day + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })}: {d.moves} moves · {d.lines} lines
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="mb-4 font-semibold text-mist-100">Your studies</h2>
            {stats.studies.length === 0 ? (
              <EmptyState title="No studies yet" action={<Button variant="primary" icon="plus" onClick={() => nav("/studies/new")}>Create a study</Button>} />
            ) : (
              <ul className="space-y-3">
                {stats.studies.map((s) => (
                  <li key={s.id}>
                    <Link to={`/studies/${s.id}`} className="block rounded-xl border border-white/[0.05] bg-ink-900/50 p-4 transition hover:border-white/15">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-mist-100">{s.name}</p>
                          <p className="mt-0.5 flex items-center gap-2 text-xs text-mist-400">
                            <ColorBadge color={s.color} /> {plural(s.lineCount, "line")} · {s.lastTrainedAt ? `trained ${timeAgo(s.lastTrainedAt).toLowerCase()}` : "not trained yet"}
                          </p>
                        </div>
                        <span className="text-sm font-semibold tabular-nums text-mist-200">{s.progress.completionPct}%</span>
                      </div>
                      <ProgressBar value={s.progress.completionPct} className="mt-3" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="mb-4 font-semibold text-mist-100">Recent sessions</h2>
            {stats.recentSessions.length === 0 ? (
              <p className="text-sm text-mist-400">No training sessions yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wider text-mist-400">
                      <th className="pb-2 font-medium">Study</th>
                      <th className="pb-2 font-medium">When</th>
                      <th className="pb-2 text-right font-medium">Lines</th>
                      <th className="pb-2 text-right font-medium">Moves</th>
                      <th className="pb-2 text-right font-medium">Mistakes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {stats.recentSessions.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-3">
                          <Link to={`/studies/${r.studyId}`} className="text-mist-100 hover:text-good-bright">
                            {r.studyName}
                          </Link>
                          <p className="text-xs text-mist-400">{r.mode}</p>
                        </td>
                        <td className="py-2.5 text-mist-300" title={formatDate(r.startedAt)}>
                          {timeAgo(r.startedAt)}
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-mist-200">{r.linesCompleted}</td>
                        <td className="py-2.5 text-right tabular-nums text-mist-200">{r.moves}</td>
                        <td className={cx("py-2.5 text-right tabular-nums", r.mistakes ? "text-bad" : "text-mist-200")}>{r.mistakes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="p-5">
            <div className="mb-5 flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-good/20 text-lg font-semibold uppercase text-good-bright">{user.displayName.slice(0, 1)}</span>
              <div className="min-w-0">
                <p className="truncate font-semibold text-mist-100">{user.displayName}</p>
                <p className="truncate text-sm text-mist-400">{user.email}</p>
              </div>
            </div>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                saveName();
              }}
            >
              <Field label="Display name">
                <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
              </Field>
              <Button type="submit" size="sm" loading={savingName} disabled={!name.trim() || name.trim() === user.displayName}>
                Save name
              </Button>
            </form>
          </Card>

          <Card className="p-5">
            <h3 className="mb-3 font-semibold text-mist-100">Board theme</h3>
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(BOARD_THEMES) as BoardTheme[]).map((k) => (
                <button
                  key={k}
                  onClick={() => {
                    setTheme(k);
                    setPref("boardTheme", k);
                    window.dispatchEvent(new Event("ot-board-theme"));
                  }}
                  className={cx("rounded-lg border p-2 text-xs transition", theme === k ? "border-good/60 text-mist-100" : "border-white/10 text-mist-300 hover:border-white/25")}
                >
                  <span className="mb-1.5 grid grid-cols-4 overflow-hidden rounded">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <span key={i} className="aspect-square" style={{ background: (i + Math.floor(i / 4)) % 2 ? BOARD_THEMES[k].dark : BOARD_THEMES[k].light }} />
                    ))}
                  </span>
                  {BOARD_THEMES[k].name}
                </button>
              ))}
            </div>
          </Card>

          <Card className="space-y-3 p-5">
            <h3 className="font-semibold text-mist-100">Account</h3>
            <Button variant="subtle" className="w-full" onClick={() => setPwOpen(true)}>
              Change password
            </Button>
            <Button variant="subtle" className="w-full" onClick={() => setRecOpen(true)}>
              New recovery code
            </Button>
            <Button
              variant="subtle"
              className="w-full"
              icon="logout"
              onClick={async () => {
                await logout();
                nav("/");
              }}
            >
              Log out
            </Button>
            <Button variant="ghost" className="w-full text-bad hover:text-bad" onClick={() => setDelOpen(true)}>
              Delete account
            </Button>
          </Card>
        </div>
      </div>
      <PasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
      <DeleteAccountModal open={delOpen} onClose={() => setDelOpen(false)} />
      <NewRecoveryCodeModal open={recOpen} onClose={() => setRecOpen(false)} />
    </div>
  );
}

function PasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setCur("");
      setNext("");
      setErr("");
    }
  }, [open]);
  const submit = async () => {
    if (next.length < 8) return setErr("New password must be at least 8 characters.");
    setBusy(true);
    setErr("");
    try {
      await api.post("/api/me/password", { currentPassword: cur, newPassword: next });
      toast("Password changed");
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
      title="Change password"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            Update password
          </Button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {err && <Alert>{err}</Alert>}
        <Field label="Current password">
          <Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
        </Field>
        <Field label="New password" hint="At least 8 characters. Other devices will be signed out.">
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

function DeleteAccountModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { logout } = useAuth();
  const nav = useNavigate();
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setPw("");
      setErr("");
    }
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Delete account"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={!pw}
            onClick={async () => {
              setBusy(true);
              setErr("");
              try {
                await api.del("/api/me", { password: pw });
                await logout();
                nav("/");
              } catch (e) {
                setErr((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Delete everything
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm text-mist-200">
        <p>This permanently deletes your account, all studies and all training progress. This can't be undone.</p>
        {err && <Alert>{err}</Alert>}
        <Field label="Confirm with your password">
          <Input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function NewRecoveryCodeModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (open) {
      setPw("");
      setErr("");
      setCode(null);
      setCopied(false);
    }
  }, [open]);
  if (code) return <RecoveryCodeModal code={open ? code : null} onClose={onClose} copied={copied} setCopied={setCopied} />;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New recovery code"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!pw}
            onClick={async () => {
              setBusy(true);
              setErr("");
              try {
                const r = await api.post<{ recoveryCode: string }>("/api/me/recovery-code", { password: pw });
                setCode(r.recoveryCode);
              } catch (e) {
                setErr((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Create new code
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm text-mist-200">
        <p>Your recovery code lets you reset a forgotten password. Creating a new one makes the old code stop working.</p>
        {err && <Alert>{err}</Alert>}
        <Field label="Confirm with your password">
          <Input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
