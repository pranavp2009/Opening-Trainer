import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { promisify } from "node:util";
import { db } from "./db.ts";
import { parsePgn, summarize } from "../shared/pgn.ts";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const PORT = Number(process.env.PORT ?? 3001);
const IS_PROD = process.env.NODE_ENV === "production";
const COOKIE = "ot_session";
const SESSION_DAYS = 30;
const MAX_PGN_BYTES = 5 * 1024 * 1024;

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "6mb" }));
app.use(cookieParser());

// ------------------------------------------------------------------ helpers

class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

type Handler = (req: Request, res: Response) => unknown | Promise<unknown>;
const h = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res)).catch(next);
};

const iso = (s: unknown) => (typeof s === "string" && s ? s.replace(" ", "T") + "Z" : null);
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

async function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}
async function verifyPassword(pw: string, stored: string) {
  const [alg, saltHex, keyHex] = stored.split("$");
  if (alg !== "scrypt" || !saltHex || !keyHex) return false;
  const key = await scrypt(pw, Buffer.from(saltHex, "hex"), 64);
  const expected = Buffer.from(keyHex, "hex");
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}

function str(v: unknown, field: string, { min = 0, max = 200, optional = false } = {}): string | undefined {
  if (v === undefined || v === null) {
    if (optional) return undefined;
    throw new HttpError(400, `${field} is required.`);
  }
  if (typeof v !== "string") throw new HttpError(400, `${field} must be text.`);
  const t = v.trim();
  if (t.length < min) throw new HttpError(400, min <= 1 ? `${field} is required.` : `${field} must be at least ${min} characters.`);
  if (t.length > max) throw new HttpError(400, `${field} must be at most ${max} characters.`);
  return t;
}

// Basic in-memory rate limiting for auth endpoints.
const attempts = new Map<string, { count: number; reset: number }>();
function rateLimit(key: string, max = 10, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const e = attempts.get(key);
  if (!e || e.reset < now) {
    attempts.set(key, { count: 1, reset: now + windowMs });
    return;
  }
  e.count++;
  if (e.count > max) throw new HttpError(429, "Too many attempts. Please wait a few minutes and try again.");
}

// CSRF protection: state-changing requests must come from our own fetch client
// (custom header can't be sent cross-site without a CORS preflight we never allow).
app.use("/api", (req, _res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.get("X-OT-Client") !== "1") {
    return next(new HttpError(403, "Request blocked."));
  }
  next();
});

// ------------------------------------------------------------------- auth

interface UserRow {
  id: number;
  email: string;
  display_name: string;
  password_hash: string;
  created_at: string;
}
declare module "express-serve-static-core" {
  interface Request {
    user?: UserRow;
  }
}

app.use((req, _res, next) => {
  const token = req.cookies?.[COOKIE];
  if (typeof token === "string" && token.length > 20) {
    const row = db
      .prepare(
        `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > datetime('now')`
      )
      .get(sha256(token)) as UserRow | undefined;
    if (row) req.user = row;
  }
  next();
});

function requireUser(req: Request): UserRow {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  return req.user;
}

function startSession(res: Response, userId: number) {
  const token = crypto.randomBytes(32).toString("base64url");
  db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))`).run(
    sha256(token),
    userId,
    `+${SESSION_DAYS} days`
  );
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: IS_PROD && process.env.COOKIE_SECURE !== "false",
    maxAge: SESSION_DAYS * 24 * 3600 * 1000,
    path: "/",
  });
}

const publicUser = (u: UserRow) => ({ id: u.id, email: u.email, displayName: u.display_name, createdAt: iso(u.created_at) });

app.post(
  "/api/auth/signup",
  h(async (req, res) => {
    rateLimit(`signup:${req.ip}`, 20);
    const email = str(req.body?.email, "Email", { min: 3, max: 254 })!.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Please enter a valid email address.");
    const displayName = str(req.body?.displayName, "Name", { min: 1, max: 60 })!;
    const password = req.body?.password;
    if (typeof password !== "string" || password.length < 8) throw new HttpError(400, "Password must be at least 8 characters.");
    if (password.length > 200) throw new HttpError(400, "Password is too long.");
    const exists = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email);
    if (exists) throw new HttpError(409, "An account with this email already exists. Try logging in.");
    const hash = await hashPassword(password);
    const info = db.prepare(`INSERT INTO users (email, display_name, password_hash) VALUES (?, ?, ?)`).run(email, displayName, hash);
    const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(info.lastInsertRowid) as unknown as UserRow;
    startSession(res, user.id);
    res.status(201).json({ user: publicUser(user) });
  })
);

app.post(
  "/api/auth/login",
  h(async (req, res) => {
    const email = str(req.body?.email, "Email", { min: 1, max: 254 })!.toLowerCase();
    rateLimit(`login:${req.ip}:${email}`, 10);
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email) as UserRow | undefined;
    const ok = user ? await verifyPassword(password, user.password_hash) : (await hashPassword(password), false);
    if (!user || !ok) throw new HttpError(401, "Incorrect email or password.");
    startSession(res, user.id);
    res.json({ user: publicUser(user) });
  })
);

app.post(
  "/api/auth/logout",
  h((req, res) => {
    const token = req.cookies?.[COOKIE];
    if (typeof token === "string") db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(sha256(token));
    res.clearCookie(COOKIE, { path: "/" });
    res.json({ ok: true });
  })
);

app.get(
  "/api/auth/me",
  h((req, res) => {
    res.json({ user: req.user ? publicUser(req.user) : null });
  })
);

app.patch(
  "/api/me",
  h((req, res) => {
    const user = requireUser(req);
    const displayName = str(req.body?.displayName, "Name", { min: 1, max: 60 })!;
    db.prepare(`UPDATE users SET display_name = ? WHERE id = ?`).run(displayName, user.id);
    res.json({ user: publicUser({ ...user, display_name: displayName }) });
  })
);

app.post(
  "/api/me/password",
  h(async (req, res) => {
    const user = requireUser(req);
    rateLimit(`pw:${user.id}`, 10);
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== "string" || !(await verifyPassword(currentPassword, user.password_hash)))
      throw new HttpError(400, "Your current password is incorrect.");
    if (typeof newPassword !== "string" || newPassword.length < 8) throw new HttpError(400, "New password must be at least 8 characters.");
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(await hashPassword(newPassword), user.id);
    // sign out other devices, keep this one
    const token = req.cookies?.[COOKIE];
    db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token_hash != ?`).run(user.id, sha256(String(token)));
    res.json({ ok: true });
  })
);

app.delete(
  "/api/me",
  h(async (req, res) => {
    const user = requireUser(req);
    if (typeof req.body?.password !== "string" || !(await verifyPassword(req.body.password, user.password_hash)))
      throw new HttpError(400, "Password is incorrect.");
    db.prepare(`DELETE FROM users WHERE id = ?`).run(user.id);
    res.clearCookie(COOKIE, { path: "/" });
    res.json({ ok: true });
  })
);

// ----------------------------------------------------------------- studies

interface StudyRow {
  id: number;
  user_id: number;
  name: string;
  description: string;
  folder: string;
  color: string;
  pgn: string;
  game_count: number;
  line_count: number;
  move_count: number;
  line_keys: string;
  created_at: string;
  updated_at: string;
  last_trained_at: string | null;
}
interface ProgressRow {
  study_id: number;
  line_key: string;
  attempts: number;
  completions: number;
  perfect_completions: number;
  total_mistakes: number;
  last_mistakes: number;
  moves_practiced: number;
  last_trained_at: string | null;
}

function getOwnedStudy(req: Request): StudyRow {
  const user = requireUser(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new HttpError(404, "Study not found.");
  const row = db.prepare(`SELECT * FROM studies WHERE id = ? AND user_id = ?`).get(id, user.id) as StudyRow | undefined;
  if (!row) throw new HttpError(404, "Study not found.");
  return row;
}

function progressFor(study: StudyRow) {
  const keys = new Set<string>(JSON.parse(study.line_keys));
  const rows = (db.prepare(`SELECT * FROM line_progress WHERE study_id = ?`).all(study.id) as unknown as ProgressRow[]).filter((r) =>
    keys.has(r.line_key)
  );
  let completed = 0,
    mistakeLines = 0,
    totalMistakes = 0,
    movesPracticed = 0,
    attempts = 0,
    perfect = 0;
  for (const r of rows) {
    if (r.completions > 0) completed++;
    if (r.last_mistakes > 0) mistakeLines++;
    if (r.perfect_completions > 0) perfect++;
    totalMistakes += r.total_mistakes;
    movesPracticed += r.moves_practiced;
    attempts += r.attempts;
  }
  const total = study.line_count;
  return {
    rows,
    summary: {
      totalLines: total,
      completedLines: completed,
      remainingLines: Math.max(0, total - completed),
      perfectLines: perfect,
      mistakeLines,
      totalMistakes,
      movesPracticed,
      attempts,
      completionPct: total ? Math.round((completed / total) * 100) : 0,
    },
  };
}

function studyDto(s: StudyRow, withPgn = false) {
  const { rows, summary } = progressFor(s);
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    folder: s.folder,
    color: s.color,
    gameCount: s.game_count,
    lineCount: s.line_count,
    moveCount: s.move_count,
    createdAt: iso(s.created_at),
    updatedAt: iso(s.updated_at),
    lastTrainedAt: iso(s.last_trained_at),
    progress: summary,
    ...(withPgn
      ? {
          pgn: s.pgn,
          lineProgress: Object.fromEntries(
            rows.map((r) => [
              r.line_key,
              {
                attempts: r.attempts,
                completions: r.completions,
                perfectCompletions: r.perfect_completions,
                totalMistakes: r.total_mistakes,
                lastMistakes: r.last_mistakes,
                movesPracticed: r.moves_practiced,
                lastTrainedAt: iso(r.last_trained_at),
              },
            ])
          ),
        }
      : {}),
  };
}

function analyzePgn(pgn: unknown, allowPartial: boolean) {
  if (typeof pgn !== "string" || !pgn.trim()) throw new HttpError(400, "Please paste or upload a PGN.");
  if (Buffer.byteLength(pgn) > MAX_PGN_BYTES) throw new HttpError(413, "This PGN is larger than 5 MB.");
  const parsed = parsePgn(pgn);
  const sum = summarize(parsed);
  if (sum.lineCount === 0) throw new HttpError(400, "No playable opening lines were found in this PGN.", { errors: parsed.errors });
  if (parsed.errors.length && !allowPartial)
    throw new HttpError(422, "Some games in this PGN could not be read. Fix them, or confirm that you want to import only the valid games.", {
      errors: parsed.errors,
    });
  return sum;
}

const COLORS = ["white", "black", "both"];

app.get(
  "/api/studies",
  h((req, res) => {
    const user = requireUser(req);
    const rows = db.prepare(`SELECT * FROM studies WHERE user_id = ? ORDER BY COALESCE(last_trained_at, updated_at) DESC`).all(user.id) as unknown as StudyRow[];
    res.json({ studies: rows.map((r) => studyDto(r)) });
  })
);

app.post(
  "/api/studies",
  h((req, res) => {
    const user = requireUser(req);
    const name = str(req.body?.name, "Study name", { min: 1, max: 100 })!;
    const description = str(req.body?.description, "Description", { max: 1000, optional: true }) ?? "";
    const folder = str(req.body?.folder, "Folder", { max: 60, optional: true }) ?? "";
    const color = COLORS.includes(req.body?.color) ? req.body.color : "white";
    const sum = analyzePgn(req.body?.pgn, !!req.body?.allowPartial);
    const info = db
      .prepare(
        `INSERT INTO studies (user_id, name, description, folder, color, pgn, game_count, line_count, move_count, line_keys)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(user.id, name, description, folder, color, req.body.pgn, sum.gameCount, sum.lineCount, sum.moveCount, JSON.stringify(sum.lineKeys));
    const row = db.prepare(`SELECT * FROM studies WHERE id = ?`).get(info.lastInsertRowid) as unknown as StudyRow;
    res.status(201).json({ study: studyDto(row, true) });
  })
);

app.get(
  "/api/studies/:id",
  h((req, res) => {
    res.json({ study: studyDto(getOwnedStudy(req), true) });
  })
);

app.patch(
  "/api/studies/:id",
  h((req, res) => {
    const s = getOwnedStudy(req);
    const b = req.body ?? {};
    const name = b.name !== undefined ? str(b.name, "Study name", { min: 1, max: 100 })! : s.name;
    const description = b.description !== undefined ? str(b.description, "Description", { max: 1000 })! : s.description;
    const folder = b.folder !== undefined ? str(b.folder, "Folder", { max: 60 })! : s.folder;
    const color = b.color !== undefined ? (COLORS.includes(b.color) ? b.color : s.color) : s.color;
    let pgn = s.pgn,
      gameCount = s.game_count,
      lineCount = s.line_count,
      moveCount = s.move_count,
      lineKeys = s.line_keys;
    if (b.pgn !== undefined && b.pgn !== s.pgn) {
      const sum = analyzePgn(b.pgn, !!b.allowPartial);
      pgn = b.pgn;
      gameCount = sum.gameCount;
      lineCount = sum.lineCount;
      moveCount = sum.moveCount;
      lineKeys = JSON.stringify(sum.lineKeys);
    }
    db.prepare(
      `UPDATE studies SET name=?, description=?, folder=?, color=?, pgn=?, game_count=?, line_count=?, move_count=?, line_keys=?, updated_at=datetime('now')
       WHERE id = ?`
    ).run(name, description, folder, color, pgn, gameCount, lineCount, moveCount, lineKeys, s.id);
    const row = db.prepare(`SELECT * FROM studies WHERE id = ?`).get(s.id) as unknown as StudyRow;
    res.json({ study: studyDto(row, true) });
  })
);

app.delete(
  "/api/studies/:id",
  h((req, res) => {
    const s = getOwnedStudy(req);
    db.prepare(`DELETE FROM studies WHERE id = ?`).run(s.id);
    res.json({ ok: true });
  })
);

app.post(
  "/api/studies/:id/duplicate",
  h((req, res) => {
    const s = getOwnedStudy(req);
    const info = db
      .prepare(
        `INSERT INTO studies (user_id, name, description, folder, color, pgn, game_count, line_count, move_count, line_keys)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(s.user_id, `${s.name} (copy)`.slice(0, 100), s.description, s.folder, s.color, s.pgn, s.game_count, s.line_count, s.move_count, s.line_keys);
    const row = db.prepare(`SELECT * FROM studies WHERE id = ?`).get(info.lastInsertRowid) as unknown as StudyRow;
    res.status(201).json({ study: studyDto(row) });
  })
);

// ---------------------------------------------------------------- training

app.post(
  "/api/studies/:id/sessions",
  h((req, res) => {
    const s = getOwnedStudy(req);
    const mode = typeof req.body?.mode === "string" ? req.body.mode.slice(0, 80) : "";
    const info = db.prepare(`INSERT INTO training_sessions (user_id, study_id, mode) VALUES (?, ?, ?)`).run(s.user_id, s.id, mode);
    db.prepare(`UPDATE studies SET last_trained_at = datetime('now') WHERE id = ?`).run(s.id);
    res.status(201).json({ sessionId: Number(info.lastInsertRowid) });
  })
);

app.post(
  "/api/studies/:id/progress",
  h((req, res) => {
    const s = getOwnedStudy(req);
    const b = req.body ?? {};
    const lineKey = typeof b.lineKey === "string" ? b.lineKey : "";
    const keys: string[] = JSON.parse(s.line_keys);
    if (!keys.includes(lineKey)) throw new HttpError(400, "This line is no longer part of the study.");
    const clampInt = (v: unknown, max = 10000) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
    const movesPlayed = clampInt(b.movesPlayed, 2000);
    const mistakes = clampInt(b.mistakes, 2000);
    const completed = !!b.completed;
    // Only record attempts where something actually happened.
    if (!completed && movesPlayed === 0 && mistakes === 0) return res.json({ ok: true, skipped: true });

    db.prepare(
      `INSERT INTO line_progress (study_id, line_key, attempts, completions, perfect_completions, total_mistakes, last_mistakes, moves_practiced, last_trained_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(study_id, line_key) DO UPDATE SET
         attempts = attempts + 1,
         completions = completions + excluded.completions,
         perfect_completions = perfect_completions + excluded.perfect_completions,
         total_mistakes = total_mistakes + excluded.total_mistakes,
         last_mistakes = CASE WHEN excluded.completions = 1 OR excluded.last_mistakes > 0 THEN excluded.last_mistakes ELSE last_mistakes END,
         moves_practiced = moves_practiced + excluded.moves_practiced,
         last_trained_at = excluded.last_trained_at`
    ).run(s.id, lineKey, completed ? 1 : 0, completed && mistakes === 0 ? 1 : 0, mistakes, mistakes, movesPlayed);

    const sessionId = Number(b.sessionId);
    if (Number.isInteger(sessionId)) {
      db.prepare(
        `UPDATE training_sessions SET lines_completed = lines_completed + ?, mistakes = mistakes + ?, moves = moves + ?, ended_at = datetime('now')
         WHERE id = ? AND user_id = ? AND study_id = ?`
      ).run(completed ? 1 : 0, mistakes, movesPlayed, sessionId, s.user_id, s.id);
    }
    db.prepare(`UPDATE studies SET last_trained_at = datetime('now') WHERE id = ?`).run(s.id);
    const row = db.prepare(`SELECT * FROM studies WHERE id = ?`).get(s.id) as unknown as StudyRow;
    const lp = db.prepare(`SELECT * FROM line_progress WHERE study_id = ? AND line_key = ?`).get(s.id, lineKey) as unknown as ProgressRow;
    res.json({
      ok: true,
      progress: progressFor(row).summary,
      line: {
        attempts: lp.attempts,
        completions: lp.completions,
        perfectCompletions: lp.perfect_completions,
        totalMistakes: lp.total_mistakes,
        lastMistakes: lp.last_mistakes,
        movesPracticed: lp.moves_practiced,
        lastTrainedAt: iso(lp.last_trained_at),
      },
    });
  })
);

app.delete(
  "/api/studies/:id/progress",
  h((req, res) => {
    const s = getOwnedStudy(req);
    db.prepare(`DELETE FROM line_progress WHERE study_id = ?`).run(s.id);
    db.prepare(`DELETE FROM training_sessions WHERE study_id = ?`).run(s.id);
    db.prepare(`UPDATE studies SET last_trained_at = NULL WHERE id = ?`).run(s.id);
    res.json({ ok: true });
  })
);

app.get(
  "/api/me/stats",
  h((req, res) => {
    const user = requireUser(req);
    const studies = db.prepare(`SELECT * FROM studies WHERE user_id = ? ORDER BY name COLLATE NOCASE`).all(user.id) as unknown as StudyRow[];
    const dtos = studies.map((s) => studyDto(s));
    const totals = dtos.reduce(
      (acc, s) => {
        acc.studies++;
        acc.lines += s.progress.totalLines;
        acc.completedLines += s.progress.completedLines;
        acc.perfectLines += s.progress.perfectLines;
        acc.mistakes += s.progress.totalMistakes;
        acc.movesPracticed += s.progress.movesPracticed;
        acc.attempts += s.progress.attempts;
        return acc;
      },
      { studies: 0, lines: 0, completedLines: 0, perfectLines: 0, mistakes: 0, movesPracticed: 0, attempts: 0 }
    );
    const sessions = db
      .prepare(
        `SELECT t.*, s.name AS study_name FROM training_sessions t JOIN studies s ON s.id = t.study_id
         WHERE t.user_id = ? AND (t.moves > 0 OR t.mistakes > 0) ORDER BY t.started_at DESC LIMIT 15`
      )
      .all(user.id) as any[];
    const daily = db
      .prepare(
        `SELECT date(started_at) AS day, SUM(moves) AS moves, SUM(lines_completed) AS lines, SUM(mistakes) AS mistakes
         FROM training_sessions WHERE user_id = ? AND started_at >= datetime('now', '-29 days') GROUP BY day ORDER BY day`
      )
      .all(user.id) as any[];
    const sessionCount = (db.prepare(`SELECT COUNT(*) AS c FROM training_sessions WHERE user_id = ? AND (moves > 0 OR mistakes > 0)`).get(user.id) as any).c;
    res.json({
      totals: { ...totals, sessions: sessionCount },
      studies: dtos,
      recentSessions: sessions.map((t) => ({
        id: t.id,
        studyId: t.study_id,
        studyName: t.study_name,
        mode: t.mode,
        startedAt: iso(t.started_at),
        endedAt: iso(t.ended_at),
        linesCompleted: t.lines_completed,
        mistakes: t.mistakes,
        moves: t.moves,
      })),
      daily: daily.map((d) => ({ day: d.day, moves: d.moves ?? 0, lines: d.lines ?? 0, mistakes: d.mistakes ?? 0 })),
    });
  })
);

// ------------------------------------------------------- study insights
// The Python service (insights/) does the game search and analysis. It only
// listens on localhost and requires a shared key; ownership of the study is
// checked here before anything is forwarded.

const INSIGHTS_URL = process.env.INSIGHTS_URL ?? `http://127.0.0.1:${process.env.INSIGHTS_PORT ?? 8001}`;
const INSIGHTS_ACTIONS = new Set(["overview", "position", "external", "engine", "plans", "games", "game", "search", "job", "live"]);
const insightsKeyFile = path.join(process.env.DATA_DIR ?? path.resolve(process.cwd(), "data"), "insights.key");

function insightsKey(): string {
  if (process.env.INSIGHTS_KEY) return process.env.INSIGHTS_KEY;
  if (!fs.existsSync(insightsKeyFile)) {
    fs.mkdirSync(path.dirname(insightsKeyFile), { recursive: true });
    fs.writeFileSync(insightsKeyFile, crypto.randomBytes(32).toString("hex"));
  }
  return fs.readFileSync(insightsKeyFile, "utf8").trim();
}

if (process.env.INSIGHTS_AUTOSTART === "1") {
  insightsKey(); // make sure both processes share the same key file
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [path.resolve(process.cwd(), "scripts", "insights.mjs"), "run"], { stdio: "inherit", env: process.env });
  const stop = () => child.kill();
  process.on("exit", stop);
  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
}

app.post(
  "/api/studies/:id/insights/:action",
  h(async (req, res) => {
    const action = String(req.params.action);
    if (!INSIGHTS_ACTIONS.has(action)) throw new HttpError(404, "Not found.");
    const s = getOwnedStudy(req);
    const allowed = ["sources", "fen", "line", "statuses", "page", "page_size", "game_id", "masters", "broadcasts", "chesscom", "lichess", "months", "lichessMax", "mastersGames", "broadcastRounds", "job_id", "enable"];
    const body: Record<string, unknown> = { user_id: s.user_id, study_id: s.id, pgn: s.pgn };
    for (const k of allowed) if (req.body?.[k] !== undefined) body[k] = req.body[k];
    let r: globalThis.Response;
    try {
      r = await fetch(`${INSIGHTS_URL}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Insights-Key": insightsKey() },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(action === "search" ? 15000 : 90000),
      });
    } catch {
      throw new HttpError(503, "The Study Insights service isn't running. Start it with “npm run dev” (or “npm run dev:insights”).");
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const detail = (data as { detail?: unknown }).detail;
      throw new HttpError(r.status === 403 ? 503 : r.status, typeof detail === "string" ? detail : r.status === 403 ? "Study Insights is misconfigured (key mismatch)." : "Study Insights request failed.");
    }
    res.json(data);
  })
);

app.use("/api", (_req, _res, next) => next(new HttpError(404, "Not found.")));

// ------------------------------------------------------------ static (prod)

const dist = path.resolve(process.cwd(), "dist");
if (IS_PROD && fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

// ------------------------------------------------------------------ errors

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
  }
  const e = err as { type?: string; status?: number };
  if (e?.type === "entity.too.large") return res.status(413).json({ error: "That upload is too large (max 5 MB)." });
  if (e?.type === "entity.parse.failed") return res.status(400).json({ error: "Malformed request." });
  console.error(err);
  res.status(500).json({ error: "Something went wrong on the server. Please try again." });
});

app.listen(PORT, () => {
  console.log(`Opening Trainer API listening on http://localhost:${PORT}${IS_PROD ? " (production)" : ""}`);
});
