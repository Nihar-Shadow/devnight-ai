import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkpointLockPath, withRunLock } from "../../src/omega/checkpoint.js";
import {
  loadScheduleState,
  runNightlyTick,
  saveScheduleState,
  startNightlyDaemon,
} from "../../src/scheduler/nightly-runner.js";

/** Returns the pid of a process that has already exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""]);
  assert.ok(child.pid);
  return child.pid;
}

function writeDeadOwnerLock(lockPath: string): void {
  const pid = deadPid();
  writeFileSync(
    lockPath,
    JSON.stringify({ pid, token: `${pid}-0-deadbeef`, at: new Date().toISOString() }),
    "utf8"
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Scheduler and lock crash-safety", () => {
  it("executes a scheduled slot exactly once when ticks overlap", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-overlap-"));
    try {
      let runs = 0;
      const tick = () =>
        runNightlyTick({
          dataDir: dir,
          intervalMs: 24 * 60 * 60 * 1000,
          executeRun: async () => {
            runs += 1;
            await sleep(150);
          },
        });
      const results = await Promise.all([tick(), tick(), tick()]);
      assert.equal(runs, 1);
      assert.equal(results.filter((r) => r.executed).length, 1);
      assert.equal(loadScheduleState(dir).history.length, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("clears an activeRunId left by a crashed process and records it as interrupted", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-stale-active-"));
    try {
      saveScheduleState(dir, {
        lastRunAt: null,
        activeRunId: "crashed-run",
        activeRunPid: deadPid(),
        timeZone: "UTC",
        intervalMs: 60_000,
        history: [],
      });
      let runs = 0;
      const result = await runNightlyTick({
        dataDir: dir,
        executeRun: async () => {
          runs += 1;
        },
      });
      assert.equal(result.executed, true);
      assert.equal(runs, 1);
      const state = loadScheduleState(dir);
      assert.equal(state.activeRunId, null);
      assert.ok(state.history.some((h) => h.runId === "crashed-run" && h.status === "interrupted"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps blocking while the activeRunId owner process is still alive", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-live-active-"));
    try {
      saveScheduleState(dir, {
        lastRunAt: null,
        activeRunId: "live-run",
        activeRunPid: process.pid,
        timeZone: "UTC",
        intervalMs: 60_000,
        history: [],
      });
      const result = await runNightlyTick({
        dataDir: dir,
        executeRun: async () => {
          throw new Error("must not run");
        },
      });
      assert.equal(result.executed, false);
      assert.equal(result.evaluation.reason, "already_running");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not let a second process steal a live run lock just because the run is long", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-longlock-"));
    try {
      let release!: () => void;
      const holder = withRunLock(dir, "long-run", () => new Promise<void>((r) => (release = r)), {
        timeoutMs: 1000,
      });
      await sleep(30);
      // Simulate a run that has held the lock for an hour (no heartbeat refreshes it).
      const old = new Date(Date.now() - 60 * 60 * 1000);
      utimesSync(checkpointLockPath(dir, "long-run"), old, old);

      await assert.rejects(
        () => withRunLock(dir, "long-run", async () => "stolen", { timeoutMs: 200 }),
        /lock/i
      );
      release();
      await holder;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reclaims run and schedule locks left behind by a killed process", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-deadlock-"));
    try {
      mkdirSync(dir, { recursive: true });
      writeDeadOwnerLock(checkpointLockPath(dir, "orphan-run"));
      assert.equal(
        await withRunLock(dir, "orphan-run", async () => "acquired", { timeoutMs: 1000 }),
        "acquired"
      );

      writeDeadOwnerLock(join(dir, "schedule.lock"));
      const result = await runNightlyTick({ dataDir: dir, executeRun: async () => {} });
      assert.equal(result.executed, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("backs off after a failed run instead of retrying every poll", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-backoff-"));
    try {
      let clock = new Date("2026-12-18T02:00:00.000Z");
      const retryBackoffMs = 15 * 60 * 1000;
      const failed = await runNightlyTick({
        dataDir: dir,
        now: () => clock,
        retryBackoffMs,
        executeRun: async () => {
          throw new Error("GitHub rate limit or permission error (429)");
        },
      });
      assert.equal(failed.status, "failed");

      clock = new Date("2026-12-18T02:01:00.000Z");
      const tooSoon = await runNightlyTick({
        dataDir: dir,
        now: () => clock,
        retryBackoffMs,
        executeRun: async () => assert.fail("must not retry inside backoff window"),
      });
      assert.equal(tooSoon.executed, false);
      assert.equal(tooSoon.evaluation.reason, "retry_backoff");

      clock = new Date("2026-12-18T02:16:00.000Z");
      const retried = await runNightlyTick({
        dataDir: dir,
        now: () => clock,
        retryBackoffMs,
        executeRun: async () => {},
      });
      assert.equal(retried.status, "succeeded");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("daemon survives tick errors instead of crashing on an unhandled rejection", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-daemon-err-"));
    try {
      writeFileSync(join(dir, "schedule-state.json"), "{corrupt", "utf8");
      const errors: unknown[] = [];
      const daemon = startNightlyDaemon({
        dataDir: dir,
        pollIntervalMs: 10,
        executeRun: async () => assert.fail("must not run with unreadable schedule state"),
        onError: (error) => errors.push(error),
      });
      await sleep(150);
      await daemon.stop();
      assert.ok(errors.length >= 2, "daemon must keep polling after an error");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("graceful stop waits for the in-flight run, persists state, and restarts cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-graceful-"));
    try {
      const sigintBefore = process.listenerCount("SIGINT");
      const sigtermBefore = process.listenerCount("SIGTERM");
      let finished = false;
      const daemon = startNightlyDaemon({
        dataDir: dir,
        pollIntervalMs: 10,
        executeRun: async () => {
          await sleep(200);
          finished = true;
        },
      });
      await sleep(60);
      await daemon.stop();
      assert.equal(finished, true, "stop() must wait for the in-flight run");
      assert.equal(process.listenerCount("SIGINT"), sigintBefore);
      assert.equal(process.listenerCount("SIGTERM"), sigtermBefore);

      const state = loadScheduleState(dir);
      assert.equal(state.activeRunId, null);
      assert.equal(state.history.length, 1);
      assert.equal(state.history[0].status, "succeeded");

      // Restart: the slot is already done, so a new daemon must not repeat it.
      let reruns = 0;
      const restarted = startNightlyDaemon({
        dataDir: dir,
        pollIntervalMs: 10,
        executeRun: async () => {
          reruns += 1;
        },
      });
      await sleep(80);
      await restarted.stop();
      assert.equal(reruns, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
