import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type RepColor, type StudyFull, type StudySummary } from "../lib/api";
import { guessColor } from "../../shared/pgn";
import { PageHeader } from "../components/Layout";
import { PgnInput, PgnPreview, usePgnParse } from "../components/PgnImporter";
import { Alert, Button, Card, Field, Input, Segmented, Textarea, useToast } from "../components/ui";
import { plural } from "../lib/util";

export default function CreateStudy() {
  const nav = useNavigate();
  const toast = useToast();
  const [pgn, setPgn] = useState("");
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState<RepColor>("white");
  const [colorTouched, setColorTouched] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);
  const [allowPartial, setAllowPartial] = useState(false);
  const [error, setError] = useState("");
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [folders, setFolders] = useState<string[]>([]);
  const fileNameRef = useRef("");
  const { result, parsing } = usePgnParse(pgn);

  useEffect(() => {
    api
      .get<{ studies: StudySummary[] }>("/api/studies")
      .then((r) => setFolders([...new Set(r.studies.map((s) => s.folder).filter(Boolean))]))
      .catch(() => {});
  }, []);

  // Smart defaults from the parsed PGN, until the user edits the fields.
  useEffect(() => {
    if (!result || result.lines.length === 0) return;
    if (!colorTouched) setColor(guessColor(result));
    if (!nameTouched) {
      const g = result.games.find((x) => !x.error);
      const suggestion = fileNameRef.current || (g && !/^Game \d+$/.test(g.title) ? g.title : "");
      if (suggestion) setName(suggestion.slice(0, 100));
    }
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps

  const badGames = useMemo(() => result?.games.filter((g) => g.error).length ?? 0, [result]);
  const canSave = !!result && result.lines.length > 0 && (result.errors.length === 0 || allowPartial) && !parsing;

  const save = async () => {
    setError("");
    setServerErrors([]);
    if (!name.trim()) return setError("Give your study a name.");
    if (!result || result.lines.length === 0) return setError("Add a PGN with at least one move first.");
    setBusy(true);
    try {
      const r = await api.post<{ study: StudyFull }>("/api/studies", { name, pgn, color, folder, description, allowPartial });
      toast(`Saved “${r.study.name}” with ${plural(r.study.lineCount, "line")}`);
      nav(`/studies/${r.study.id}`);
    } catch (e: any) {
      setError(e.message);
      if (e.details?.errors) setServerErrors(e.details.errors);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title="New study" subtitle="Import an opening repertoire from PGN. All games and variations are merged into one move tree." back={{ to: "/dashboard", label: "Studies" }} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Card className="p-5 sm:p-6">
            <PgnInput
              pgn={pgn}
              onChange={(v) => {
                setPgn(v);
                setAllowPartial(false);
              }}
              onFileName={(n) => {
                fileNameRef.current = n;
                if (!nameTouched) setName(n.slice(0, 100));
              }}
            />
          </Card>
          <Card className="space-y-4 p-5 sm:p-6">
            <Field label="Study name">
              <Input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameTouched(true);
                }}
                placeholder="e.g. Sicilian Najdorf"
                maxLength={100}
              />
            </Field>
            <Field label="I play" hint={result?.lines.length && !colorTouched ? "Guessed from where your PGN branches — change it if needed." : "The side you'll play when training. You can switch at any time."}>
              <Segmented<RepColor>
                value={color}
                onChange={(c) => {
                  setColor(c);
                  setColorTouched(true);
                }}
                className="w-full sm:w-auto"
                options={[
                  { value: "white", label: "White" },
                  { value: "black", label: "Black" },
                  { value: "both", label: "Both sides" },
                ]}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Folder (optional)">
                <Input value={folder} onChange={(e) => setFolder(e.target.value)} list="new-folder-options" placeholder="e.g. Black repertoire" maxLength={60} />
                <datalist id="new-folder-options">
                  {folders.map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
              </Field>
              <Field label="Notes (optional)">
                <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={1} className="min-h-[40px] py-2 font-sans" maxLength={1000} />
              </Field>
            </div>
            {result && result.errors.length > 0 && result.lines.length > 0 && (
              <label className="flex items-start gap-3 rounded-lg border border-gold/30 bg-gold-soft/40 p-3 text-sm text-amber-100">
                <input type="checkbox" checked={allowPartial} onChange={(e) => setAllowPartial(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#3fb67a]" />
                <span>
                  Import only the valid games. {badGames > 0 ? `${plural(badGames, "game")} with errors will be left out` : "Some games have errors and will be left out"} — you can fix and add them later by editing the study.
                </span>
              </label>
            )}
            {error && (
              <Alert title={error}>
                {serverErrors.length > 0 && (
                  <ul className="list-disc pl-4">
                    {serverErrors.slice(0, 5).map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                )}
              </Alert>
            )}
            <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
              <Button variant="ghost" onClick={() => nav("/dashboard")}>
                Cancel
              </Button>
              <Button variant="primary" size="lg" onClick={save} loading={busy} disabled={!canSave}>
                Save study{result?.lines.length ? ` · ${plural(result.lines.length, "line")}` : ""}
              </Button>
            </div>
          </Card>
        </div>
        <div>
          <Card className="p-5 lg:sticky lg:top-24">
            <h2 className="mb-4 font-semibold text-mist-100">Preview</h2>
            <PgnPreview result={result} parsing={parsing} orientation={color === "black" ? "black" : "white"} />
          </Card>
        </div>
      </div>
    </div>
  );
}
