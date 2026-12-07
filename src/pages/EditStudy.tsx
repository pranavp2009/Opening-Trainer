import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, type StudyFull } from "../lib/api";
import { parsePgn } from "../../shared/pgn";
import { PageHeader } from "../components/Layout";
import { PgnInput, PgnPreview, readFileText, usePgnParse } from "../components/PgnImporter";
import { Alert, Button, Card, Field, FullPageSpinner, Icon, Input, useToast } from "../components/ui";
import { plural } from "../lib/util";

export default function EditStudy() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [study, setStudy] = useState<StudyFull | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [pgn, setPgn] = useState("");
  const [name, setName] = useState("");
  const [allowPartial, setAllowPartial] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const appendRef = useRef<HTMLInputElement>(null);
  const { result, parsing } = usePgnParse(pgn);

  useEffect(() => {
    api
      .get<{ study: StudyFull }>(`/api/studies/${id}`)
      .then((r) => {
        setStudy(r.study);
        setPgn(r.study.pgn);
        setName(r.study.name);
      })
      .catch((e) => setLoadErr(e.message));
  }, [id]);

  const oldKeys = useMemo(() => (study ? new Set(parsePgn(study.pgn).lines.map((l) => l.key)) : new Set<string>()), [study]);
  const diff = useMemo(() => {
    if (!result) return null;
    const newKeys = new Set(result.lines.map((l) => l.key));
    const kept = [...newKeys].filter((k) => oldKeys.has(k)).length;
    const keptWithProgress = [...newKeys].filter((k) => oldKeys.has(k) && study?.lineProgress[k]).length;
    return { kept, added: newKeys.size - kept, removed: [...oldKeys].filter((k) => !newKeys.has(k)).length, keptWithProgress };
  }, [result, oldKeys, study]);

  if (loadErr) return <Alert title="Couldn't open this study">{loadErr}</Alert>;
  if (!study) return <FullPageSpinner label="Loading study…" />;

  const changed = pgn !== study.pgn || name.trim() !== study.name;
  const canSave = changed && !!result && result.lines.length > 0 && (result.errors.length === 0 || allowPartial) && !parsing && !!name.trim();

  const save = async () => {
    setError("");
    setBusy(true);
    try {
      await api.patch(`/api/studies/${study.id}`, { name, pgn, allowPartial });
      toast("Study saved");
      nav(`/studies/${study.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const appendFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const texts = await Promise.all(Array.from(files).map(readFileText));
    setPgn((p) => `${p.trim()}\n\n${texts.map((t) => t.trim()).join("\n\n")}\n`);
    toast(`Appended ${plural(files.length, "file")}`, "info");
  };

  return (
    <div>
      <PageHeader title="Edit study" subtitle="Change the moves, add new games or fix variations. Progress is kept for every line that stays the same." back={{ to: `/studies/${study.id}`, label: study.name }} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Card className="p-5 sm:p-6">
            <Field label="Study name">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
            </Field>
          </Card>
          <Card className="p-5 sm:p-6">
            <PgnInput pgn={pgn} onChange={(v) => { setPgn(v); setAllowPartial(false); }} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button variant="subtle" size="sm" icon="plus" onClick={() => appendRef.current?.click()}>
                Append PGN file
              </Button>
              <input ref={appendRef} type="file" accept=".pgn,.txt" multiple className="hidden" onChange={(e) => { appendFiles(e.target.files); e.target.value = ""; }} />
              {pgn !== study.pgn && (
                <Button variant="ghost" size="sm" icon="reset" onClick={() => setPgn(study.pgn)}>
                  Revert changes
                </Button>
              )}
            </div>
          </Card>
          {diff && pgn !== study.pgn && (
            <Alert tone="info" title="What will change">
              {plural(diff.kept, "line")} unchanged{diff.keptWithProgress ? ` (progress kept on ${diff.keptWithProgress})` : ""}, {plural(diff.added, "new line")}
              {diff.removed > 0 ? `, ${plural(diff.removed, "line")} removed or changed — progress on those is no longer counted` : ""}.
            </Alert>
          )}
          {result && result.errors.length > 0 && result.lines.length > 0 && (
            <label className="flex items-start gap-3 rounded-lg border border-gold/30 bg-gold-soft/40 p-3 text-sm text-amber-100">
              <input type="checkbox" checked={allowPartial} onChange={(e) => setAllowPartial(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#3fb67a]" />
              <span>Save anyway and leave out the games with errors.</span>
            </label>
          )}
          {error && <Alert>{error}</Alert>}
          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={() => nav(`/studies/${study.id}`)}>
              Cancel
            </Button>
            <Button variant="primary" size="lg" icon="check" onClick={save} loading={busy} disabled={!canSave}>
              Save changes
            </Button>
          </div>
        </div>
        <Card className="p-5 lg:sticky lg:top-24 lg:self-start">
          <h2 className="mb-4 flex items-center gap-2 font-semibold text-mist-100">
            <Icon name="file" /> Preview
          </h2>
          <PgnPreview result={result} parsing={parsing} orientation={study.color === "black" ? "black" : "white"} />
        </Card>
      </div>
    </div>
  );
}
