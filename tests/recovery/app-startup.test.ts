import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startDevNight } from "../../src/app.js";
import { loadWorkflowCheckpoint } from "../../src/omega/checkpoint.js";
import { loadScheduleState } from "../../src/scheduler/nightly-runner.js";
import {
  FIXTURE_GITHUB_TOKEN,
  FIXTURE_LLM_KEY,
  fixtureEnv,
  fixtureFetch,
  fixtureOctokit,
  readEffects,
} from "./app-fixture.js";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const fixturePath = fileURLToPath(new URL("./app-fixture.ts", import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(condition: () => boolean, what: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${what}`);
    await sleep(25);
  }
}

function readAll(dir: string): string {
  let out = "";
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    out += entry.isDirectory() ? readAll(full) : readFileSync(full, "utf8");
  }
  return out;
}

function serviceEvents(dir: string): Array<{ event: string; data?: Record<string, unknown> }> {
  const p = join(dir, "runs", "devnight-service.jsonl");
  return existsSync(p)
    ? readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
    : [];
}

describe("Application startup and readiness", () => {
  it("initializes every service, runs a slot through the real Anthropic provider, and writes the morning report", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-app-"));
    try {
      const app = startDevNight({
        env: fixtureEnv(dir),
        octokit: fixtureOctokit(dir),
        fetch: fixtureFetch(dir),
      });
      await waitFor(() => loadScheduleState(join(dir, "data")).history.length >= 1, "first slot");
      await app.stop();

      const state = loadScheduleState(join(dir, "data"));
      assert.equal(state.history[0].status, "succeeded", state.history[0].error);
      const runId = state.history[0].epoch;

      // Omega checkpoint + durable tool journal + run log + morning report all exist for the slot.
      assert.equal(loadWorkflowCheckpoint(join(dir, "data", "checkpoints"), runId)?.checkpoint.phase, "finished");
      assert.ok(readFileSync(join(dir, "data", "tool-journal.jsonl"), "utf8").trim().length > 0);
      assert.ok(existsSync(join(dir, "runs", `${runId}.jsonl`)));
      const report = readFileSync(join(dir, "runs", "reports", `${runId}-morning-report.md`), "utf8");
      assert.match(report, /DevNight AI Morning Report/);
      assert.match(report, /Dry-Run/);

      // The real provider called the Anthropic Messages API with the configured key and default model.
      const llmCalls = readEffects(dir).filter((e) => e.startsWith("llm."));
      assert.equal(llmCalls.length, 2);
      for (const call of llmCalls) {
        assert.match(call, /url=https:\/\/api\.anthropic\.com\/v1\/messages model=claude-opus-5-5 key=ok/);
      }
      assert.ok(!readEffects(dir).includes("github.addLabels"), "dry-run must not mutate GitHub");

      const events = serviceEvents(dir);
      const start = events.find((e) => e.event === "service.start");
      assert.equal(start?.data?.model, "anthropic:claude-opus-5-5");
      assert.equal(start?.data?.dryRun, true);
      assert.ok(events.some((e) => e.event === "schedule.tick" && (e.data?.health as { rssBytes?: number })?.rssBytes));
      assert.ok(events.some((e) => e.event === "service.stop"));

      // No secret reaches any file the app wrote.
      const written = readAll(dir);
      assert.ok(!written.includes(FIXTURE_GITHUB_TOKEN));
      assert.ok(!written.includes(FIXTURE_LLM_KEY));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("recovers a run interrupted by forced termination at startup without repeating completed steps", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-app-crash-"));
    let child: ChildProcess | undefined;
    let exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | undefined;
    try {
      child = spawn(process.execPath, ["--import", "tsx", fixturePath, "--app-crash-child", dir], {
        cwd: projectRoot,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr?.on("data", (c) => (stderr += String(c)));
      exited = new Promise((resolve) => child!.once("exit", (code, signal) => resolve({ code, signal })));

      // Kill only once the child is inside the Guardian call AND the checkpoint records discovery + analysis.
      await waitFor(() => {
        if (child!.exitCode !== null) throw new Error(`child exited early: ${stderr}`);
        if (!readEffects(dir).some((e) => e.startsWith("llm.guardian"))) return false;
        const state = loadScheduleState(join(dir, "data"));
        if (!state.activeRunId || !state.activeRunEpoch) return false;
        try {
          const cp = loadWorkflowCheckpoint(join(dir, "data", "checkpoints"), state.activeRunEpoch);
          return Boolean(cp?.checkpoint.completedNodeIds.includes("issue_analyst"));
        } catch {
          return false;
        }
      }, "child to checkpoint the analyst and enter the guardian call");

      const crashedEpoch = loadScheduleState(join(dir, "data")).activeRunEpoch!;
      child.kill("SIGKILL"); // POSIX: real SIGKILL. Windows: TerminateProcess (forced termination).
      const exit = await exited;
      if (process.platform === "win32") {
        assert.ok(exit.code !== 0 || exit.signal !== null);
      } else {
        assert.equal(exit.signal, "SIGKILL");
      }
      const beforeRestart = readEffects(dir);
      assert.equal(beforeRestart.filter((e) => e === "github.listForRepo").length, 1);
      assert.equal(beforeRestart.filter((e) => e.startsWith("llm.analyst")).length, 1);

      // Restart the real app. It must detect, then resume, the interrupted slot under the same epoch.
      const app = startDevNight({ env: fixtureEnv(dir), octokit: fixtureOctokit(dir), fetch: fixtureFetch(dir) });
      await waitFor(
        () => loadScheduleState(join(dir, "data")).history.some((h) => h.status === "succeeded"),
        "recovered slot to succeed"
      );
      await app.stop();

      const state = loadScheduleState(join(dir, "data"));
      assert.deepEqual(
        state.history.map((h) => [h.status, h.epoch]),
        [
          ["interrupted", crashedEpoch],
          ["succeeded", crashedEpoch],
        ]
      );
      // Both processes share the service log: the child's startup event comes first, the restart's last.
      const detections = serviceEvents(dir).filter((e) => e.event === "recovery.detected");
      assert.equal(detections.length, 2);
      assert.deepEqual(detections[0].data?.interruptedRunIds, []);
      assert.deepEqual(detections[1].data?.interruptedRunIds, [crashedEpoch]);

      const effects = readEffects(dir);
      assert.equal(effects.filter((e) => e === "github.listForRepo").length, 1, "discovery must not repeat");
      assert.equal(effects.filter((e) => e.startsWith("llm.analyst")).length, 1, "analyst must not repeat");
      assert.equal(effects.filter((e) => e.startsWith("llm.guardian")).length, 2, "guardian: crashed + resumed");
      assert.ok(existsSync(join(dir, "runs", "reports", `${crashedEpoch}-morning-report.md`)));
      const runLog = readFileSync(join(dir, "runs", `${crashedEpoch}.jsonl`), "utf8");
      assert.match(runLog, /"event":"recovery.resumed"/);
    } finally {
      if (child && child.exitCode === null && exited) {
        child.kill("SIGKILL");
        await exited.catch(() => undefined);
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("never overlaps executions when two app instances share the same state", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-app-overlap-"));
    try {
      const slowFetch: typeof fetch = async (url, init) => {
        await sleep(150);
        return fixtureFetch(dir)(url, init);
      };
      const a = startDevNight({ env: fixtureEnv(dir), octokit: fixtureOctokit(dir), fetch: slowFetch });
      const b = startDevNight({ env: fixtureEnv(dir), octokit: fixtureOctokit(dir), fetch: slowFetch });
      await waitFor(() => loadScheduleState(join(dir, "data")).history.length >= 1, "a slot to finish");
      await sleep(200);
      await Promise.all([a.stop(), b.stop()]);

      const state = loadScheduleState(join(dir, "data"));
      assert.equal(state.history.length, 1);
      assert.equal(readEffects(dir).filter((e) => e === "github.listForRepo").length, 1);
      assert.equal(readEffects(dir).filter((e) => e.startsWith("llm.")).length, 2);
      assert.ok(
        serviceEvents(dir).some((e) => e.event === "schedule.tick" && e.data?.reason === "already_running"),
        "the second instance must observe already_running"
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("graceful shutdown waits for the in-flight run and leaves no active slot", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-app-stop-"));
    try {
      const slowFetch: typeof fetch = async (url, init) => {
        await sleep(300);
        return fixtureFetch(dir)(url, init);
      };
      const app = startDevNight({ env: fixtureEnv(dir), octokit: fixtureOctokit(dir), fetch: slowFetch });
      await waitFor(() => loadScheduleState(join(dir, "data")).activeRunId !== null, "a run to start");
      await app.stop();
      await app.stop(); // idempotent

      const state = loadScheduleState(join(dir, "data"));
      assert.equal(state.activeRunId, null);
      assert.equal(state.history.length, 1);
      assert.equal(state.history[0].status, "succeeded");
      const events = serviceEvents(dir).map((e) => e.event);
      assert.equal(events.filter((e) => e === "service.stop").length, 1);
      assert.equal(events[events.length - 1], "service.stop");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("production entrypoint exits non-zero with a clear message and no secret when credentials are missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-main-"));
    try {
      const env = { ...process.env, ...fixtureEnv(dir), DEVNIGHT_ENV_FILE: "" } as Record<
        string,
        string | undefined
      >;
      delete env.LLM_API_KEY;
      const result = spawnSync(
        process.execPath,
        ["--import", "tsx", join(projectRoot, "src", "main.ts")],
        { cwd: projectRoot, env, encoding: "utf8", timeout: 60_000 }
      );
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /failed to start: LLM_API_KEY is not set/);
      assert.ok(!`${result.stdout}${result.stderr}`.includes(FIXTURE_GITHUB_TOKEN));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
