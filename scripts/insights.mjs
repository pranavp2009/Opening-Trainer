// Set up or run the Python Study Insights service.
//   node scripts/insights.mjs setup   -> create .venv and install requirements
//   node scripts/insights.mjs run     -> start the service on 127.0.0.1:8001
//   node scripts/insights.mjs test    -> run the Python tests
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const venvPython = process.platform === "win32" ? path.join(root, ".venv", "Scripts", "python.exe") : path.join(root, ".venv", "bin", "python");
const cmd = process.argv[2] ?? "run";

// Same .env file the Node server reads (real environment variables win).
const envFile = path.join(root, ".env");
if (existsSync(envFile)) {
  for (const raw of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.indexOf("=") < 1) continue;
    const key = line.slice(0, line.indexOf("=")).trim().replace(/^export\s+/, "");
    let value = line.slice(line.indexOf("=") + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && process.env[key] === undefined) process.env[key] = value;
  }
}

if (cmd === "setup") {
  if (!existsSync(venvPython)) {
    const py = process.platform === "win32" ? "python" : "python3";
    const r = spawnSync(py, ["-m", "venv", path.join(root, ".venv")], { stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
  const r = spawnSync(venvPython, ["-m", "pip", "install", "-r", path.join(root, "insights", "requirements.txt")], { stdio: "inherit" });
  process.exit(r.status ?? 0);
}

if (cmd === "test") {
  if (!existsSync(venvPython)) {
    console.error("[insights] Python environment not found. Run: npm run setup:insights");
    process.exit(1);
  }
  const r = spawnSync(venvPython, ["-m", "unittest", "discover", "-s", "insights/tests", "-t", "."], { cwd: root, stdio: "inherit" });
  process.exit(r.status ?? 1);
}

if (!existsSync(venvPython)) {
  // Don't fail: the rest of the app works without Study Insights.
  console.warn("[insights] Study Insights is not set up, so it won't run. To enable it: npm run setup:insights (then restart npm run dev).");
  process.exit(0);
}
const port = process.env.INSIGHTS_PORT ?? "8001";
const args = ["-m", "uvicorn", "insights.app:app", "--host", "127.0.0.1", "--port", port, "--log-level", "warning"];
const child = spawn(venvPython, args, {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
