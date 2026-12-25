/**
 * pnpm start:local — runs Recall on this computer with one command (local-only, zero cost).
 *
 * 1. Checks .env, Docker, Ollama and the configured models, and says how to fix what's missing.
 * 2. Downloads (with visible progress) and starts MongoDB (Atlas Local) and Redis with Docker Compose and waits until they're healthy.
 * 3. Creates the database indexes (safe to repeat).
 * 4. Runs the API, the worker and the web app together. Ctrl+C stops all three; the Docker
 *    services keep running (`docker compose stop` stops them).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { EnvValidationError, loadEnv } from "../config/env";
import { checkOllama, formatChecks, ollamaNeeds, type CheckResult } from "./lib/preflight";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const WINDOWS = process.platform === "win32";

function run(command: string, args: string[]): { ok: boolean; output: string } {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", shell: WINDOWS });
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}`.trim() };
}

async function waitForHealthy(services: string[], timeoutMs = 300_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const ps = run("docker", [
      "compose",
      "ps",
      "--format",
      "{{.Service}} {{.Health}}",
      ...services,
    ]);
    const healthy = ps.output.split("\n").filter((line) => line.endsWith(" healthy")).length;
    if (ps.ok && healthy === services.length) return;
    if (Date.now() > until) throw new Error(`Docker services didn't become healthy: ${ps.output}`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

function start(label: string, script: string): ChildProcess {
  const child = spawn("pnpm", [script], {
    cwd: ROOT,
    shell: WINDOWS,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const prefix = (chunk: Buffer) =>
    chunk
      .toString()
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => `[${label}] ${line}`)
      .join("\n");
  child.stdout.on("data", (chunk: Buffer) => {
    console.log(prefix(chunk));
  });
  child.stderr.on("data", (chunk: Buffer) => {
    console.error(prefix(chunk));
  });
  return child;
}

async function main(): Promise<void> {
  if (!existsSync(path.join(ROOT, ".env"))) {
    console.error(
      "✗ .env: missing\n    → Run `cp .env.example .env` (the defaults work as they are).",
    );
    process.exit(1);
  }
  const env = loadEnv();

  const checks: CheckResult[] = [];
  const docker = run("docker", ["info", "--format", "{{.ServerVersion}}"]);
  checks.push(
    docker.ok
      ? { name: "Docker", ok: true, detail: `running (${docker.output})` }
      : {
          name: "Docker",
          ok: false,
          detail: "not running",
          fix: "Install Docker Desktop (https://www.docker.com/products/docker-desktop/) and start it.",
        },
  );
  const needs = ollamaNeeds(env);
  if (needs) checks.push(...(await checkOllama(needs)));
  console.log(formatChecks(checks));
  if (checks.some((c) => !c.ok)) {
    console.error("\nFix the items marked ✗, then run `pnpm start:local` again.");
    process.exit(1);
  }

  // The first run downloads the database images (about 1 GB); show Docker's own progress.
  console.log("\nDownloading MongoDB and Redis if needed (about 1 GB the first time)…");
  const pull = spawnSync("docker", ["compose", "pull", "mongodb", "redis"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: WINDOWS,
  });
  if (pull.status !== 0) {
    throw new Error("docker compose pull failed. Check your internet connection, then try again.");
  }

  console.log("\nStarting MongoDB and Redis… (the first start can take a couple of minutes)");
  const up = run("docker", ["compose", "up", "-d", "mongodb", "redis"]);
  if (!up.ok) {
    const busy = /address already in use|port is already allocated/i.test(up.output);
    throw new Error(
      busy
        ? "Port 27017 or 6379 is already in use. Stop the MongoDB or Redis already running on this computer, then try again."
        : `docker compose up failed:\n${up.output}`,
    );
  }
  await waitForHealthy(["mongodb", "redis"]);

  console.log("Creating database indexes…");
  const indexes = run("pnpm", ["db:indexes"]);
  if (!indexes.ok) throw new Error(`pnpm db:indexes failed:\n${indexes.output}`);

  console.log("Starting the API, worker and web app. Open http://localhost:5173 — Ctrl+C stops.\n");
  const children = [
    start("api", "dev:server"),
    start("worker", "dev:worker"),
    start("web", "dev:web"),
  ];
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    for (const child of children) child.kill("SIGINT");
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  for (const child of children) {
    child.on("exit", (code) => {
      if (!stopping && code !== 0) {
        console.error(`\nA process exited with code ${String(code)}; stopping the others.`);
        stop();
        process.exitCode = 1;
      }
    });
  }
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError) console.error(err.message);
  else console.error("Couldn't start Recall:", err instanceof Error ? err.message : err);
  process.exit(1);
});
