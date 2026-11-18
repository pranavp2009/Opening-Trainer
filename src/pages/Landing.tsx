import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import { TopBar } from "../components/Layout";
import { MiniBoard } from "../components/Board";
import { Icon } from "../components/ui";
import { useAuth } from "../lib/auth";
import { Chess } from "chess.js";

// Animated demo board: plays a short line, loops. Purely decorative.
const DEMO = ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6"];
function useDemoFen() {
  const [ply, setPly] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setPly((p) => (p >= DEMO.length + 2 ? 0 : p + 1)), 1100);
    return () => clearInterval(t);
  }, []);
  const c = new Chess();
  let last: [string, string] | undefined;
  for (let i = 0; i < Math.min(ply, DEMO.length); i++) {
    const m = c.move(DEMO[i]);
    last = [m.from, m.to];
  }
  return { fen: c.fen(), last };
}

const FEATURES = [
  { icon: "upload", title: "Bring your own PGN", body: "Paste or upload any repertoire — Lichess studies, ChessBase exports, hand-written files. Comments, NAGs and every nested variation are kept." },
  { icon: "target", title: "Move-by-move drills", body: "Play your side on a full-size board. The trainer answers with the opponent's moves and stops you the moment you leave your repertoire." },
  { icon: "repeat", title: "Built on the move tree", body: "Shared moves are merged, variations branch where they really branch, and transpositions are recognised — not just a list of games." },
  { icon: "shuffle", title: "Train your way", body: "All lines or one, White, Black or both, shuffled order, only unfinished lines, or just the lines you keep getting wrong." },
  { icon: "check", title: "Progress that sticks", body: "Every line remembers attempts, mistakes and completions, saved automatically to your account and available on any device." },
  { icon: "folder", title: "Organised studies", body: "Keep the Najdorf apart from the London. Rename, edit, duplicate, group into folders and export your studies at any time." },
];

export default function Landing() {
  const { user } = useAuth();
  const demo = useDemoFen();
  return (
    <div className="min-h-screen overflow-x-clip">
      <TopBar />
      <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-20 pt-14 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pt-24">
        <div>
          <span className="inline-flex items-center gap-2 rounded-full border border-good/20 bg-good-soft/40 px-3 py-1 text-xs font-medium text-good-bright">
            <span className="h-1.5 w-1.5 rounded-full bg-good-bright" /> Opening repertoire trainer
          </span>
          <h1 className="mt-6 font-display text-5xl font-semibold leading-[1.05] tracking-tight text-mist-100 sm:text-6xl">
            Know your openings <span className="text-good-bright">by heart.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-mist-300">
            Import your PGN repertoire, then drill it one move at a time until every line is automatic. Repertory plays the opponent, catches every slip and remembers what you need to practise next.
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            {user ? (
              <Link to="/dashboard" className="inline-flex h-12 items-center gap-2 rounded-lg bg-good px-6 font-semibold text-ink-950 hover:bg-good-bright">
                Go to your studies <Icon name="chevron" />
              </Link>
            ) : (
              <>
                <Link to="/signup" className="inline-flex h-12 items-center gap-2 rounded-lg bg-good px-6 font-semibold text-ink-950 shadow-[0_10px_30px_-10px_rgba(63,182,122,.8)] hover:bg-good-bright">
                  Get started — it's free <Icon name="chevron" />
                </Link>
                <Link to="/login" className="inline-flex h-12 items-center rounded-lg border border-white/10 bg-white/[0.03] px-6 font-medium text-mist-100 hover:bg-white/[0.07]">
                  Log in
                </Link>
              </>
            )}
          </div>
          <dl className="mt-12 grid max-w-md grid-cols-3 gap-6 text-sm">
            {[
              ["PGN", "with variations"],
              ["Both", "colours"],
              ["Every", "line tracked"],
            ].map(([a, b]) => (
              <div key={a}>
                <dt className="font-display text-2xl text-mist-100">{a}</dt>
                <dd className="text-mist-400">{b}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="relative mx-auto w-full max-w-[460px]">
          <div className="absolute -inset-6 rounded-[28px] bg-gradient-to-br from-good/15 via-transparent to-sky-500/10 blur-2xl" />
          <div className="relative rounded-2xl border border-white/10 bg-ink-850 p-4 shadow-2xl">
            <MiniBoard fen={demo.fen} lastMove={demo.last} />
            <div className="mt-4 flex items-center justify-between rounded-lg bg-good-soft/50 px-4 py-2.5 text-sm">
              <span className="flex items-center gap-2 text-good-bright">
                <Icon name="check" /> Correct — keep going
              </span>
              <span className="font-mono text-xs text-mist-300">Najdorf · 5...a6</span>
            </div>
          </div>
        </div>
      </section>

      <section className="border-t border-white/[0.05] bg-ink-900/40">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <h2 className="font-display text-3xl font-semibold text-mist-100 sm:text-4xl">Everything you need to drill a repertoire</h2>
          <p className="mt-3 max-w-2xl text-mist-300">No engines, no distractions — just your lines, your board and immediate feedback.</p>
          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-2xl border border-white/[0.06] bg-ink-850 p-6">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-good/10 text-good-bright">
                  <Icon name={f.icon} className="h-5 w-5" />
                </div>
                <h3 className="mt-5 font-semibold text-mist-100">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-mist-300">{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="grid gap-8 md:grid-cols-3">
          {[
            ["1", "Import", "Paste your PGN or drop a .pgn file. Preview every game and variation before you save."],
            ["2", "Train", "Pick all lines, one line, a colour or your mistakes. Play your moves on the board."],
            ["3", "Master", "Lines turn green as you complete them. Repeat until you can play them blindfold."],
          ].map(([n, t, b]) => (
            <div key={n} className="flex gap-4">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-good/30 font-display text-good-bright">{n}</span>
              <div>
                <h3 className="font-semibold text-mist-100">{t}</h3>
                <p className="mt-1 text-sm text-mist-300">{b}</p>
              </div>
            </div>
          ))}
        </div>
        {!user && (
          <div className="mt-16 flex flex-col items-center justify-between gap-6 rounded-2xl border border-white/[0.06] bg-gradient-to-r from-ink-850 to-ink-800 p-8 sm:flex-row">
            <div>
              <h3 className="font-display text-2xl text-mist-100">Ready to stop forgetting your prep?</h3>
              <p className="mt-1 text-mist-300">Create an account and import your first repertoire in under a minute.</p>
            </div>
            <Link to="/signup" className="inline-flex h-12 shrink-0 items-center rounded-lg bg-good px-6 font-semibold text-ink-950 hover:bg-good-bright">
              Get started
            </Link>
          </div>
        )}
      </section>
      <footer className="border-t border-white/[0.05] py-8 text-center text-xs text-mist-400">Repertory — a chess opening trainer.</footer>
    </div>
  );
}
