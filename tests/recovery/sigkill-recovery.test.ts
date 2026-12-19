import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { liveOrScripted } from "@future-agi/omega-core/testing";
import { RunLogger } from "../../src/logging/run-logger.js";
import { loadWorkflowCheckpoint } from "../../src/omega/checkpoint.js";
import { detectInterruptedRuns, resumeFromCheckpoint } from "../../src/omega/recovery.js";
import { createTriageRunner } from "../../src/omega/runtime.js";
import { ExecutionStore } from "../../src/storage/execution-store.js";
import { buildCrashTestWorkflow, createCrashTestTools } from "./crash-worker-fixture.js";

function readEffects(dir: string): Array<{ step: string; runId: string }> {
  const p = join(dir, "effects.jsonl");
  if (!existsSync(p)) {
    return [];
  }
  return readFileSync(p, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as { step: string; runId: string });
}

describe("Forced-termination crash recovery", () => {
  it("persists checkpoint before crash, survives forced termination, and resumes without repeating completed nodes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-sigkill-"));
    const runId = "run-sigkill-001";
    // Always run the TypeScript fixture source through the installed tsx loader, never a compiled
    // copy from dist/ (which can be stale relative to src/ and silently test old code).
    const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
    const fixtureTsPath = fileURLToPath(new URL("./crash-worker-fixture.ts", import.meta.url));
    const childArgs = ["--import", "tsx", fixtureTsPath, "--hang-child", dir, runId];

    let child: ChildProcess | undefined;
    let exitPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | undefined;

    try {
      child = spawn(process.execPath, childArgs, {
        cwd: projectRoot,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (chunk) => {
        stdout += String(chunk);
      });
      child.stderr?.on("data", (chunk) => {
        stderr += String(chunk);
      });

      exitPromise = new Promise((resolve) =>
        child!.once("exit", (code, signal) => resolve({ code, signal }))
      );

      const checkpointsDir = join(dir, "data", "checkpoints");
      // tsx transpiles the fixture on startup, so allow the longer of the two former deadlines.
      const deadline = Date.now() + 35_000;
      while (true) {
        const reachedStepTwo = readEffects(dir).some((e) => e.step === "step_two_hangs");
        const checkpointReady = (() => {
          try {
            const cp = loadWorkflowCheckpoint(checkpointsDir, runId);
            return Boolean(cp && cp.checkpoint.completedNodeIds.includes("step_one"));
          } catch {
            return false;
          }
        })();

        if (reachedStepTwo && checkpointReady) {
          break;
        }
        if (child.exitCode !== null || Date.now() > deadline) {
          throw new Error(
            `Child process did not reach step_two_hangs with a valid checkpoint in time (exitCode=${child.exitCode}). stdout=${stdout} stderr=${stderr}`
          );
        }
        await new Promise((r) => setTimeout(r, 25));
      }

      // On POSIX (Linux/macOS), sends literal SIGKILL. On Windows, Node calls TerminateProcess (code != 0, signal === null).
      child.kill("SIGKILL");
      const exit = await exitPromise;
      if (process.platform === "win32") {
        assert.ok(exit.code !== 0 || exit.signal !== null);
      } else {
        assert.equal(exit.signal, "SIGKILL");
      }

      const store = new ExecutionStore(join(dir, "data"));
      const interrupted = detectInterruptedRuns(store.checkpointsDir);
      assert.equal(interrupted.length, 1);
      assert.equal(interrupted[0].runId, runId);
      assert.ok(interrupted[0].checkpoint.completedNodeIds.includes("step_one"));

      // Resume in a fresh runner where step_two completes normally
      const model = liveOrScripted({
        scripted: { id: "scripted-crash-model", turns: ["ok"] },
        maxCalls: 1,
      });
      const logger = new RunLogger({ runId, logDir: join(dir, "runs") });
      const runner = createTriageRunner({
        runId,
        model,
        tools: createCrashTestTools(dir, false),
        logger,
        store,
        workflowInput: { runId },
      });

      const resumed = await resumeFromCheckpoint({
        runId,
        checkpointsDir: store.checkpointsDir,
        runner,
        workflow: buildCrashTestWorkflow(),
        logger,
        store,
      });

      assert.equal(resumed.status, "succeeded");
      assert.equal(resumed.output, "step-two-done");

      // step_one ran ONLY once (before forced termination), never repeated on resume
      const effects = readEffects(dir);
      const stepOneCount = effects.filter((e) => e.step === "step_one").length;
      const stepTwoCount = effects.filter((e) => e.step === "step_two_hangs").length;
      assert.equal(stepOneCount, 1);
      assert.equal(stepTwoCount, 2);

      assert.ok(logger.readRecords().some((r) => r.event === "recovery.resumed"));

      // The durable Omega tool journal persisted across the forced termination.
      const journalPath = join(dir, "data", "tool-journal.jsonl");
      assert.ok(existsSync(journalPath), "persistent Omega tool journal must exist");
      assert.ok(readFileSync(journalPath, "utf8").trim().length > 0);
    } finally {
      if (child && child.exitCode === null && exitPromise) {
        child.kill("SIGKILL");
        await exitPromise.catch(() => undefined);
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
