import path from "node:path";
import { loadEnv } from "./env.ts";

loadEnv(); // before importing anything that reads process.env (e.g. DATA_DIR)

const { app, insightsKey, flushInsightsPurges } = await import("./app.ts");

const PORT = Number(process.env.PORT ?? 3001);
const IS_PROD = process.env.NODE_ENV === "production";

if (process.env.INSIGHTS_AUTOSTART === "1") {
  insightsKey(); // make sure both processes share the same key file
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [path.resolve(process.cwd(), "scripts", "insights.mjs"), "run"], { stdio: "inherit", env: process.env });
  const stop = () => child.kill();
  process.on("exit", stop);
  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
}

// Retry queued Study Insights purges (account/study deletions) every minute.
setInterval(() => void flushInsightsPurges(), 60_000).unref();
setTimeout(() => void flushInsightsPurges(), 5_000).unref();

app.listen(PORT, () => {
  console.log(`Opening Trainer API listening on http://localhost:${PORT}${IS_PROD ? " (production)" : ""}`);
});
