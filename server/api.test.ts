// API tests: run the real Express app against a throwaway database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ot-api-test-"));
process.env.DATA_DIR = dir;
process.env.INSIGHTS_URL = "http://127.0.0.1:9"; // nothing listens here: purges must queue
delete process.env.TRUST_PROXY;
delete process.env.COOKIE_SECURE;

const { app } = await import("./app.ts");
const { db } = await import("./db.ts");

let base = "";
let server: ReturnType<typeof app.listen>;
before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const PGN = "1. e4 c5 2. Nf3 d6 3. d4 cxd4 (3... Nf6) 4. Nxd4 *";

class Client {
  cookie = "";
  lastSetCookie = "";
  async req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(base + url, {
      method,
      headers: { "Content-Type": "application/json", "X-OT-Client": "1", ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.get("set-cookie");
    if (sc) {
      this.lastSetCookie = sc;
      const m = sc.match(/ot_session=([^;]*)/);
      if (m) this.cookie = m[1] ? `ot_session=${m[1]}` : "";
    }
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data: data as any };
  }
}

let counter = 0;
async function newUser() {
  const c = new Client();
  const email = `u${++counter}-${Date.now()}@test.local`;
  const r = await c.req("POST", "/api/auth/signup", { displayName: "Tester", email, password: "password123" });
  assert.equal(r.status, 201);
  return { c, email, recoveryCode: r.data.recoveryCode as string, user: r.data.user };
}

test("state-changing requests without the client header are blocked (CSRF)", async () => {
  const res = await fetch(base + "/api/auth/logout", { method: "POST" });
  assert.equal(res.status, 403);
});

test("signup issues a session and a one-time recovery code", async () => {
  const { c, recoveryCode } = await newUser();
  assert.match(recoveryCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const me = await c.req("GET", "/api/auth/me");
  assert.ok(me.data.user);
  // Plain HTTP: the cookie must not be marked Secure (or the browser would drop it).
  assert.ok(!/;\s*secure/i.test(c.lastSetCookie));
});

test("login rate limit can't be bypassed by faking X-Forwarded-For", async () => {
  const { email } = await newUser();
  const c = new Client();
  let last = 0;
  for (let i = 0; i < 12; i++) {
    const r = await c.req("POST", "/api/auth/login", { email, password: "wrong-password" }, { "X-Forwarded-For": `10.0.0.${i}` });
    last = r.status;
  }
  assert.equal(last, 429);
});

test("password reset with the recovery code rotates the code and signs out other devices", async () => {
  const { c, email, recoveryCode } = await newUser();
  const other = new Client();
  const bad = await other.req("POST", "/api/auth/reset", { email, recoveryCode: "AAAA-BBBB-CCCC-DDDD", newPassword: "newpassword1" });
  assert.equal(bad.status, 400);
  const ok = await other.req("POST", "/api/auth/reset", { email, recoveryCode: recoveryCode.toLowerCase().replace(/-/g, " "), newPassword: "newpassword1" });
  assert.equal(ok.status, 200);
  assert.notEqual(ok.data.recoveryCode, recoveryCode);
  // old session gone, old code single-use, new password works
  assert.equal((await c.req("GET", "/api/auth/me")).data.user, null);
  assert.equal((await new Client().req("POST", "/api/auth/reset", { email, recoveryCode, newPassword: "another-pass" })).status, 400);
  assert.equal((await new Client().req("POST", "/api/auth/login", { email, password: "newpassword1" })).status, 200);
});

test("a new recovery code needs the password", async () => {
  const { c } = await newUser();
  assert.equal((await c.req("POST", "/api/me/recovery-code", { password: "nope" })).status, 400);
  const r = await c.req("POST", "/api/me/recovery-code", { password: "password123" });
  assert.equal(r.status, 200);
  assert.ok(r.data.recoveryCode);
});

test("studies are private to their owner", async () => {
  const a = await newUser();
  const b = await newUser();
  const created = await a.c.req("POST", "/api/studies", { name: "Sicilian", pgn: PGN, color: "black" });
  assert.equal(created.status, 201);
  assert.equal(created.data.study.lineCount, 2);
  const id = created.data.study.id;
  assert.equal((await b.c.req("GET", `/api/studies/${id}`)).status, 404);
  assert.equal((await b.c.req("DELETE", `/api/studies/${id}`)).status, 404);
  assert.equal((await b.c.req("GET", "/api/studies")).data.studies.length, 0);
  assert.equal((await new Client().req("GET", "/api/studies")).status, 401);
});

test("invalid PGN is rejected with details unless partial import is confirmed", async () => {
  const { c } = await newUser();
  const bad = await c.req("POST", "/api/studies", { name: "X", pgn: "1. e4 e5 2. Ke3 *\n\n1. d4 d5 *" });
  assert.equal(bad.status, 422);
  assert.match(bad.data.details.errors[0], /Ke3/);
  const ok = await c.req("POST", "/api/studies", { name: "X", pgn: "1. e4 e5 2. Ke3 *\n\n1. d4 d5 *", allowPartial: true });
  assert.equal(ok.status, 201);
});

test("progress only accepts lines that belong to the study", async () => {
  const { c } = await newUser();
  const s = (await c.req("POST", "/api/studies", { name: "S", pgn: PGN })).data.study;
  assert.equal((await c.req("POST", `/api/studies/${s.id}/progress`, { lineKey: "nope", movesPlayed: 3, mistakes: 0, completed: true })).status, 400);
  const full = (await c.req("GET", `/api/studies/${s.id}`)).data.study;
  const key = Object.keys(full.lineProgress)[0] ?? JSON.parse((db.prepare("SELECT line_keys FROM studies WHERE id = ?").get(s.id) as any).line_keys)[0];
  const r = await c.req("POST", `/api/studies/${s.id}/progress`, { lineKey: key, movesPlayed: 4, mistakes: 1, completed: true });
  assert.equal(r.status, 200);
  assert.equal(r.data.progress.completedLines, 1);
  assert.equal(r.data.progress.totalMistakes, 1);
});

test("Random Position Training results are validated and summarised", async () => {
  const { c } = await newUser();
  const s = (await c.req("POST", "/api/studies", { name: "S", pgn: PGN })).data.study;
  assert.equal((await c.req("POST", `/api/studies/${s.id}/quiz`, { correct: 11, total: 10 })).status, 400);
  await c.req("POST", `/api/studies/${s.id}/quiz`, { correct: 6, total: 10 });
  const r = await c.req("POST", `/api/studies/${s.id}/quiz`, { correct: 9, total: 10 });
  assert.equal(r.status, 201);
  assert.deepEqual(r.data.quiz.best, { correct: 9, total: 10 });
  assert.equal(r.data.quiz.accuracy, 75);
  const stats = await c.req("GET", "/api/me/stats");
  assert.equal(stats.data.quiz.sessions, 2);
});

test("daily activity uses the viewer's time zone", async () => {
  const { c } = await newUser();
  const s = (await c.req("POST", "/api/studies", { name: "S", pgn: PGN })).data.study;
  db.prepare(`INSERT INTO training_sessions (user_id, study_id, started_at, moves) VALUES (?, ?, datetime('now', 'start of day', '+20 hours'), 5)`).run(
    (db.prepare("SELECT user_id FROM studies WHERE id = ?").get(s.id) as any).user_id,
    s.id
  );
  const utc = (await c.req("GET", "/api/me/stats?tz=0")).data.daily.map((d: any) => d.day);
  const ist = (await c.req("GET", "/api/me/stats?tz=330")).data.daily.map((d: any) => d.day);
  // 20:00 UTC is 01:30 the next day in UTC+5:30
  assert.equal(utc.length, 1);
  assert.equal(ist.length, 1);
  assert.notEqual(utc[0], ist[0]);
});

test("deleting a study or account queues removal of Study Insights data", async () => {
  const { c, user } = await newUser();
  const s = (await c.req("POST", "/api/studies", { name: "S", pgn: PGN })).data.study;
  await c.req("DELETE", `/api/studies/${s.id}`);
  await c.req("DELETE", "/api/me", { password: "password123" });
  await new Promise((r) => setTimeout(r, 200));
  const rows = db.prepare("SELECT study_id FROM insights_purge_queue WHERE user_id = ? ORDER BY id").all(user.id) as any[];
  assert.deepEqual(
    rows.map((r) => r.study_id),
    [s.id, null]
  );
});

test("insights requests explain how to start the service when it's down", async () => {
  const { c } = await newUser();
  const s = (await c.req("POST", "/api/studies", { name: "S", pgn: PGN })).data.study;
  const r = await c.req("POST", `/api/studies/${s.id}/insights/overview`, { sources: ["masters"] });
  assert.equal(r.status, 503);
  assert.match(r.data.error, /setup:insights/);
});
