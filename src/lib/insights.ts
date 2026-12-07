import { api } from "./api";

export type SourceId = "masters" | "broadcast" | "chesscom" | "lichess";
export type GameStatus = "live" | "completed" | "archived" | "unfinished";

export const SOURCES: { id: SourceId; label: string; short: string; description: string }[] = [
  { id: "masters", label: "Lichess Masters", short: "Masters", description: "Over-the-board tournament games, players rated 2200+" },
  { id: "broadcast", label: "Tournament broadcasts", short: "Broadcasts", description: "Official events relayed on Lichess, including FIDE tournaments" },
  { id: "chesscom", label: "Chess.com", short: "Chess.com", description: "Public game archives of players you choose" },
  { id: "lichess", label: "Lichess players", short: "Lichess", description: "Public games of Lichess players you choose" },
];

export const sourceLabel = (s: string) => SOURCES.find((x) => x.id === s)?.short ?? s;

export interface Divergence {
  followedPlies: number;
  ply?: number;
  move?: string | null;
  moveNumber?: number;
  color?: "w" | "b";
  expected?: string[];
  kind?: "deviated" | "ended" | "studyEnded" | "beyondIndex";
  line?: number | null;
  lineTitle?: string | null;
  lineNotation?: string | null;
}

export interface GameInfo {
  id: number;
  source: SourceId;
  url: string | null;
  white: string | null;
  black: string | null;
  whiteElo: number | null;
  blackElo: number | null;
  event: string | null;
  site: string | null;
  round: string | null;
  date: string | null;
  result: string;
  status: GameStatus;
  timeControl: string | null;
  plies: number;
  updatedAt: string;
  divergence?: Divergence;
  detectedAt?: string | null;
  pgn?: string;
}

export interface Coverage {
  source: SourceId;
  text: string;
}

export interface Job {
  id: string;
  state: "running" | "done" | "failed" | "cancelled";
  step: string;
  startedAt: number;
  finishedAt: number | null;
  stats: { scanned: number; stored: number; matched: number; linked: number };
  coverage: Coverage[];
  errors: string[];
}

export interface Overview {
  lines: { index: number; title: string; sans: string[]; notation: string; startFen: string }[];
  positionCount: number;
  studyErrors: string[];
  counts: { total: number; byStatus: Partial<Record<GameStatus, number>>; bySource: Partial<Record<SourceId, number>> };
  lastSearch: { at: string; coverage: Coverage[]; errors: string[]; stats: Job["stats"] } | null;
  job: Job | null;
  live: { watching: boolean; lastPoll: number | null; pollSeconds: number };
  hotspots: {
    key: string;
    fen: string;
    path: string[];
    ply: number;
    games: number;
    deviations: number;
    pct: number;
    topDeviation: { san: string; games: number };
    repertoire: string[];
  }[];
  config: { lichessToken: boolean; localEngine: boolean };
}

export interface MoveRow {
  san: string;
  games: number;
  pct: number;
  white: number;
  draws: number;
  black: number;
  score: number | null;
  avgElo: number | null;
  inStudy: boolean;
}

export interface PositionStats {
  fen: string;
  turn: "w" | "b";
  inStudy: boolean;
  repertoire: string[];
  gamesReached: number;
  gamesWithNextMove: number;
  gamesEndedHere: number;
  liveGames: number;
  moves: MoveRow[];
  mostSuccessful: MoveRow[];
  minSampleSuccess: number;
  ratingBands: { band: string; games: number; moves: { san: string; games: number; pct: number }[] }[];
  deviation: { games: number; pct: number | null };
  sequences: { sans: string[]; games: number; pct: number }[];
}

export interface External {
  masters?: { label?: string; games?: number; moves?: (Omit<MoveRow, "score" | "inStudy">)[]; error?: string };
  lichessBands?: { label?: string; bands?: { band?: string; games?: number; moves?: { san: string; games: number; pct: number }[]; error?: string }[]; unavailable?: string };
}

export interface EngineResult {
  available: boolean;
  source: string | null;
  depth?: number;
  lines: { sans: string[]; uci: string[]; cp: number | null; mate: number | null }[];
  error?: string;
}

export interface Plans {
  games: number;
  enough: boolean;
  minGames: number;
  sections: { title: string; games: number; items: { kind: string; text: string; games: number; pct: number | null }[] }[];
}

export interface LiveState {
  watching: boolean;
  lastPoll: number | null;
  pollSeconds: number;
  errors: string[];
  games: GameInfo[];
}

export function insightsApi(studyId: number | string) {
  const call = <T,>(action: string, body: Record<string, unknown> = {}) => api.post<T>(`/api/studies/${studyId}/insights/${action}`, body);
  return {
    overview: (sources: SourceId[]) => call<Overview>("overview", { sources }),
    position: (fen: string, sources: SourceId[]) => call<PositionStats>("position", { fen, sources }),
    external: (fen: string) => call<External>("external", { fen }),
    engine: (fen: string) => call<EngineResult>("engine", { fen }),
    plans: (fen: string, sources: SourceId[]) => call<Plans>("plans", { fen, sources }),
    games: (opts: { fen?: string; line?: number; sources: SourceId[]; statuses: GameStatus[]; page: number }) =>
      call<{ total: number; page: number; pageSize: number; games: GameInfo[] }>("games", { ...opts, page_size: 20 }),
    game: (gameId: number) => call<GameInfo>("game", { game_id: gameId }),
    search: (opts: Record<string, unknown>) => call<Job>("search", opts),
    job: (jobId: string) => call<Job>("job", { job_id: jobId }),
    cancel: (jobId: string) => call<Job>("cancel", { job_id: jobId }),
    live: (enable?: boolean) => call<LiveState>("live", enable === undefined ? {} : { enable }),
  };
}

export function formatEval(cp: number | null, mate: number | null): string {
  if (mate !== null && mate !== undefined) return `#${mate}`;
  if (cp === null || cp === undefined) return "—";
  const v = cp / 100;
  return `${v > 0 ? "+" : ""}${v.toFixed(2)}`;
}

/** "2026.03.04" → "4 Mar 2026"; tolerates "????.??.??". */
export function formatGameDate(d: string | null): string {
  if (!d) return "—";
  const [y, m, day] = d.split(".");
  if (!y || y.includes("?")) return "—";
  if (!m || m.includes("?")) return y;
  const dt = new Date(Number(y), Number(m) - 1, day && !day.includes("?") ? Number(day) : 1);
  return dt.toLocaleDateString(undefined, day && !day.includes("?") ? { day: "numeric", month: "short", year: "numeric" } : { month: "short", year: "numeric" });
}

export function plyLabel(ply: number, san: string, forceNumber = true): string {
  const num = Math.floor(ply / 2) + 1;
  return ply % 2 === 0 ? `${num}.${san}` : forceNumber ? `${num}...${san}` : san;
}
