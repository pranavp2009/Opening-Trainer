import { useEffect, useMemo, useRef, useState } from "react";
import { parsePgn, type Line, type ParseResult } from "../../shared/pgn";
import { Alert, Icon, Segmented, Spinner, Textarea } from "./ui";
import { MiniBoard } from "./Board";
import { cx, plural } from "../lib/util";

const MAX_BYTES = 5 * 1024 * 1024;

export async function readFileText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  let text = new TextDecoder("utf-8").decode(buf);
  // Many older PGN files are Latin-1/Windows-1252 encoded.
  if (text.includes("�")) text = new TextDecoder("windows-1252").decode(buf);
  return text;
}

export function usePgnParse(pgn: string) {
  const [result, setResult] = useState<ParseResult | null>(null);
  const [parsing, setParsing] = useState(false);
  useEffect(() => {
    if (!pgn.trim()) {
      setResult(null);
      return;
    }
    setParsing(true);
    const t = setTimeout(() => {
      try {
        setResult(parsePgn(pgn));
      } catch (e) {
        setResult({ roots: [], games: [], lines: [], nodeCount: 0, errors: [`Unexpected parser error: ${(e as Error).message}`], warnings: [], positions: new Map() });
      }
      setParsing(false);
    }, 250);
    return () => clearTimeout(t);
  }, [pgn]);
  return { result, parsing };
}

export function PgnInput({ pgn, onChange, onFileName }: { pgn: string; onChange: (v: string) => void; onFileName?: (name: string) => void }) {
  const [tab, setTab] = useState<"paste" | "upload">("paste");
  const [drag, setDrag] = useState(false);
  const [fileErr, setFileErr] = useState("");
  const [loaded, setLoaded] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = async (files: FileList | null) => {
    setFileErr("");
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    const bad = list.find((f) => !/\.(pgn|txt)$/i.test(f.name));
    if (bad) return setFileErr(`“${bad.name}” isn't a .pgn file.`);
    const total = list.reduce((a, f) => a + f.size, 0);
    if (total > MAX_BYTES) return setFileErr("Files larger than 5 MB in total can't be imported.");
    try {
      const texts = await Promise.all(list.map(readFileText));
      const combined = texts.map((t) => t.trim()).join("\n\n");
      if (!combined.trim()) return setFileErr("The file is empty.");
      onChange(combined);
      setLoaded(list.map((f) => `${f.name} (${Math.max(1, Math.round(f.size / 1024))} KB)`));
      onFileName?.(list[0].name.replace(/\.(pgn|txt)$/i, "").replace(/[_-]+/g, " ").trim());
    } catch {
      setFileErr("Couldn't read that file.");
    }
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "paste", label: "Paste PGN" },
            { value: "upload", label: "Upload file" },
          ]}
        />
        {pgn && (
          <button className="text-xs text-mist-400 hover:text-bad" onClick={() => { onChange(""); setLoaded([]); }}>
            Clear
          </button>
        )}
      </div>
      {tab === "paste" ? (
        <Textarea
          value={pgn}
          onChange={(e) => onChange(e.target.value)}
          rows={16}
          spellCheck={false}
          placeholder={`[Event "My Najdorf"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6\n  (5... g6 {Dragon} 6. Be3 Bg7)\n6. Bg5 e6 7. f4 *`}
          aria-label="PGN text"
          className="min-h-[320px] resize-y"
        />
      ) : (
        <div>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              handleFiles(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
            className={cx(
              "flex min-h-[320px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 text-center transition",
              drag ? "border-good bg-good-soft/30" : "border-white/10 bg-ink-900 hover:border-white/25"
            )}
          >
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-ink-800 text-good-bright">
              <Icon name="upload" className="h-7 w-7" />
            </div>
            <p className="font-medium text-mist-100">Drop .pgn files here or click to browse</p>
            <p className="mt-1 text-sm text-mist-400">Multiple files are merged into one study · up to 5 MB</p>
            {loaded.length > 0 && (
              <div className="mt-5 space-y-1">
                {loaded.map((l) => (
                  <p key={l} className="flex items-center justify-center gap-1.5 text-sm text-good-bright">
                    <Icon name="check" /> {l}
                  </p>
                ))}
                <p className="text-xs text-mist-400">You can review and edit the text on the “Paste PGN” tab.</p>
              </div>
            )}
          </div>
          <input ref={inputRef} type="file" accept=".pgn,.txt,application/x-chess-pgn" multiple className="hidden" onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }} />
          {fileErr && (
            <div className="mt-3">
              <Alert>{fileErr}</Alert>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function PgnPreview({ result, parsing, orientation }: { result: ParseResult | null; parsing: boolean; orientation: "white" | "black" }) {
  const [selected, setSelected] = useState<Line | null>(null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => setSelected(result?.lines[0] ?? null), [result]);

  const preview = useMemo(() => {
    if (!selected) return null;
    const last = selected.moves[selected.moves.length - 1];
    return { fen: last.fenAfter, lastMove: [last.from, last.to] as [string, string] };
  }, [selected]);

  if (!result) {
    return (
      <div className="flex h-full min-h-[320px] flex-col items-center justify-center rounded-xl border border-white/5 bg-ink-900/60 p-6 text-center text-sm text-mist-400">
        {parsing ? <Spinner className="h-6 w-6 text-good" /> : <Icon name="file" className="mb-3 h-8 w-8 text-mist-400/60" />}
        {parsing ? "Reading PGN…" : "Paste or upload a PGN to preview its games and variations here."}
      </div>
    );
  }

  const validGames = result.games.filter((g) => !g.error);
  const lines = showAll ? result.lines : result.lines.slice(0, 60);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        {[
          ["Games", validGames.length],
          ["Lines", result.lines.length],
          ["Moves", result.nodeCount],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg bg-ink-900/70 px-3 py-2">
            <p className="text-[11px] uppercase tracking-wider text-mist-400">{k}</p>
            <p className="text-lg font-semibold tabular-nums text-mist-100">{Number(v).toLocaleString()}</p>
          </div>
        ))}
      </div>

      {result.errors.length > 0 && (
        <Alert title={`${plural(result.errors.length, "problem")} found`}>
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {result.errors.slice(0, 8).map((e, i) => (
              <li key={i}>{e}</li>
            ))}
            {result.errors.length > 8 && <li>…and {result.errors.length - 8} more.</li>}
          </ul>
          {result.lines.length > 0 && <p className="mt-2">Games with problems won't be imported unless you fix them. Everything else is shown below.</p>}
        </Alert>
      )}
      {result.warnings.length > 0 && (
        <Alert tone="warn" title="Notes">
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {result.warnings.slice(0, 5).map((e, i) => (
              <li key={i}>{e}</li>
            ))}
            {result.warnings.length > 5 && <li>…and {result.warnings.length - 5} more.</li>}
          </ul>
        </Alert>
      )}

      {result.lines.length > 0 && (
        <>
          {preview && (
            <div className="mx-auto w-full max-w-[280px]">
              <MiniBoard fen={preview.fen} lastMove={preview.lastMove} orientation={orientation} />
            </div>
          )}
          {result.games.length > 1 && (
            <details className="rounded-lg border border-white/5 bg-ink-900/50 px-3 py-2 text-sm">
              <summary className="cursor-pointer text-mist-200">{plural(result.games.length, "game")} in file</summary>
              <ul className="mt-2 space-y-1">
                {result.games.map((g) => (
                  <li key={g.index} className="flex items-center justify-between gap-3 text-xs">
                    <span className={cx("truncate", g.error ? "text-bad" : "text-mist-200")}>
                      {g.index}. {g.title}
                    </span>
                    <span className="shrink-0 text-mist-400">{g.error ? "error" : `${g.moveCount} moves · ${g.variationCount} var.`}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div>
            <p className="mb-2 text-xs uppercase tracking-wider text-mist-400">Lines found</p>
            <ul className="max-h-[300px] space-y-1 overflow-y-auto pr-1">
              {lines.map((l) => (
                <li key={l.key}>
                  <button
                    onClick={() => setSelected(l)}
                    className={cx(
                      "w-full rounded-lg px-3 py-2 text-left transition",
                      selected?.key === l.key ? "bg-good-soft/50 ring-1 ring-good/30" : "hover:bg-white/[0.04]"
                    )}
                  >
                    <span className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="truncate font-medium text-mist-100">
                        {l.index + 1}. {l.title}
                      </span>
                      <span className="shrink-0 text-xs text-mist-400">{l.moves.length} ply</span>
                    </span>
                    <span className="block truncate font-mono text-xs text-mist-300">{l.notation}</span>
                  </button>
                </li>
              ))}
            </ul>
            {result.lines.length > 60 && !showAll && (
              <button className="mt-2 text-sm text-good-bright hover:underline" onClick={() => setShowAll(true)}>
                Show all {result.lines.length} lines
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
