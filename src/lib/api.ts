export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: { errors?: string[] }) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown, opts: { keepalive?: boolean } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: "same-origin",
      keepalive: opts.keepalive,
      headers: { "Content-Type": "application/json", "X-OT-Client": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    throw new ApiError(res.status, data?.error ?? `Request failed (${res.status}).`, data?.details);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T>(url: string, body?: unknown, opts?: { keepalive?: boolean }) => request<T>("POST", url, body ?? {}, opts),
  patch: <T>(url: string, body: unknown) => request<T>("PATCH", url, body),
  del: <T>(url: string, body?: unknown) => request<T>("DELETE", url, body),
};

// ---------------------------------------------------------------- types

export interface User {
  id: number;
  email: string;
  displayName: string;
  createdAt: string;
}

export interface ProgressSummary {
  totalLines: number;
  completedLines: number;
  remainingLines: number;
  perfectLines: number;
  mistakeLines: number;
  totalMistakes: number;
  movesPracticed: number;
  attempts: number;
  completionPct: number;
}

export interface LineProgress {
  attempts: number;
  completions: number;
  perfectCompletions: number;
  totalMistakes: number;
  lastMistakes: number;
  movesPracticed: number;
  lastTrainedAt: string | null;
}

export type RepColor = "white" | "black" | "both";

export interface StudySummary {
  id: number;
  name: string;
  description: string;
  folder: string;
  color: RepColor;
  gameCount: number;
  lineCount: number;
  moveCount: number;
  createdAt: string;
  updatedAt: string;
  lastTrainedAt: string | null;
  progress: ProgressSummary;
  quiz: QuizSummary;
}

export interface QuizSummary {
  sessions: number;
  accuracy: number | null;
  best: { correct: number; total: number } | null;
  last: { correct: number; total: number } | null;
  lastAt: string | null;
}

export interface StudyFull extends StudySummary {
  pgn: string;
  lineProgress: Record<string, LineProgress>;
}
