// Set up or run the Python Study Insights service.
//   node scripts/insights.mjs setup   -> create .venv and install requirements
//   node scripts/insights.mjs run     -> start the service on 127.0.0.1:8001
//   node scripts/insights.mjs test    -> run the Python tests
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const venvPython = process.platform === "win32" ? path.join(root, ".venv", "Scripts", "python.exe") : path.join(root, ".venv", "bin", "python");
const cmd = process.argv[2] ?? "run";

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
  console.error("[insights] Python environment not found. Run: npm run setup:insights");
  process.exit(1);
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
