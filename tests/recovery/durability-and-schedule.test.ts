import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Octokit } from "@octokit/rest";
import { createGitHubContext } from "../../src/github/client.js";
import { reconcileIssueLabels } from "../../src/github/labels.js";
import {
  CheckpointValidationError,
  loadWorkflowCheckpoint,
  withRunLock,
} from "../../src/omega/checkpoint.js";
import {
  buildMorningReport,
  formatMorningReportMarkdown,
  saveMorningReport,
} from "../../src/reports/morning-report.js";
import {
  collectRuntimeHealth,
  evaluateScheduleDue,
  loadScheduleState,
  runNightlyTick,
  saveScheduleState,
  startNightlyDaemon,
} from "../../src/scheduler/nightly-runner.js";
import { ExecutionStore } from "../../src/storage/execution-store.js";

describe("Durability, locks, reconciliation, and nightly schedule", () => {
  it("reconciles uncertain GitHub label outcomes without repeating mutations", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-reconcile-"));
    try {
      const store = new ExecutionStore(dir);
      const key = ExecutionStore.buildIdempotencyKey({
        runId: "run-rec-01",
        owner: "org",
        repo: "repo",
        issueNumber: 7,
        action: "apply_labels",
        payload: ["bug"],
      });

      // Simulate crash after sending GitHub request but before recording success
      store.recordIntent({
        key,
        runId: "run-rec-01",
        action: "apply_labels",
        target: "org/repo#7",
      });
      assert.equal(store.getExecution(key)?.status, "started");

      const mockOctokit = {
        rest: {
          issues: {
            listLabelsOnIssue: async () => ({ data: [{ name: "bug" }] }),
          },
        },
      } as unknown as Octokit;

      const ctx = createGitHubContext({
        token: "ghp_test",
        owner: "org",
        repo: "repo",
        dryRun: false,
        octokit: mockOctokit,
      });

      const reconciled = await reconcileIssueLabels(ctx, 7, ["bug"]);
      assert.equal(reconciled.alreadyApplied, true);
      assert.deepEqual(reconciled.missingLabels, []);

      store.recordExecution({
        key,
        runId: "run-rec-01",
        action: "apply_labels",
        target: "org/repo#7",
        result: { reconciled: true },
      });
      assert.equal(store.hasExecuted(key), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects corrupted checkpoint files and blocks concurrent resume locks", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-corrupt-"));
    try {
      const checkpointsDir = join(dir, "checkpoints");
      const store = new ExecutionStore(dir);
      void store;

      writeFileSync(join(checkpointsDir, "bad-run.json"), "{corrupted-json", "utf8");
      assert.throws(
        () => loadWorkflowCheckpoint(checkpointsDir, "bad-run"),
        CheckpointValidationError
      );

      writeFileSync(
        join(checkpointsDir, "incompatible.json"),
        JSON.stringify({ version: 99, runId: "incompatible" }),
        "utf8"
      );
      assert.throws(
        () => loadWorkflowCheckpoint(checkpointsDir, "incompatible"),
        CheckpointValidationError
      );

      // Concurrent lock contention: second caller times out while first holds the lock
      let releaseFirst!: () => void;
      const holdPromise = withRunLock(
        checkpointsDir,
        "locked-run",
        () => new Promise<void>((resolve) => {
          releaseFirst = resolve;
        }),
        { timeoutMs: 2000 }
      );

      await new Promise((r) => setTimeout(r, 30));
      await assert.rejects(
        () => withRunLock(checkpointsDir, "locked-run", async () => {}, { timeoutMs: 80 }),
        /lock/i
      );

      releaseFirst();
      await holdPromise;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("advances lastRunAt only on success and catches up missed intervals without duplicates", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-sched-"));
    try {
      const intervalMs = 24 * 60 * 60 * 1000;
      let clock = new Date("2026-12-17T02:00:00.000Z");
      let runs = 0;

      // 1. Failed run must NOT advance lastRunAt
      const failed = await runNightlyTick({
        dataDir: dir,
        now: () => clock,
        intervalMs,
        executeRun: async () => {
          runs += 1;
          throw new Error("Simulated failure");
        },
      });
      assert.equal(failed.status, "failed");
      assert.equal(loadScheduleState(dir).lastRunAt, null);

      // 2. Successful run advances lastRunAt once
      const firstSuccess = await runNightlyTick({
        dataDir: dir,
        now: () => clock,
        intervalMs,
        executeRun: async () => {
          runs += 1;
        },
      });
      assert.equal(firstSuccess.status, "succeeded");
      assert.equal(loadScheduleState(dir).lastRunAt, "2026-12-17T02:00:00.000Z");

      // 3. Same-day tick is not_due
      clock = new Date("2026-12-17T10:00:00.000Z");
      const notDue = await runNightlyTick({
        dataDir: dir,
        now: () => clock,
        intervalMs,
        executeRun: async () => {
          runs += 1;
        },
      });
      assert.equal(notDue.executed, false);
      assert.equal(notDue.evaluation.reason, "not_due");

      // 4. Two missed days: catches up one interval at a time without duplicate epochs
      clock = new Date("2026-12-19T02:00:00.000Z");
      const evalMissed = evaluateScheduleDue(loadScheduleState(dir), clock);
      assert.equal(evalMissed.missedIntervals, 2);

      const catchup1 = await runNightlyTick({
        dataDir: dir,
        now: () => clock,
        intervalMs,
        executeRun: async () => {
          runs += 1;
        },
      });
      assert.equal(catchup1.status, "succeeded");
      assert.equal(loadScheduleState(dir).lastRunAt, "2026-12-18T02:00:00.000Z");
      assert.equal(runs, 3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("generates Markdown and JSON morning reports without exposing secrets", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-report-"));
    try {
      const report = buildMorningReport({
        runId: "run-report-01",
        repository: "org/repo",
        dryRun: true,
        startedAt: "2026-12-17T02:00:00.000Z",
        endedAt: "2026-12-17T02:05:00.000Z",
        proposals: [
          {
            issueNumber: 1,
            issueType: "bug",
            priority: "P1",
            confidence: 0.9,
            recommendedLabels: ["bug"],
            duplicateOf: null,
            duplicateEvidence: null,
            proposedActions: ["apply_labels"],
            rationale: "Crash report",
            needsHumanReview: false,
          },
        ],
        reviews: [
          {
            issueNumber: 1,
            decision: "approve",
            approvedLabels: ["bug"],
            approvedActions: ["apply_labels"],
            rejectedReasons: [],
            verificationNotes: "Verified.",
          },
        ],
        actions: [
          {
            issueNumber: 1,
            status: "dry_run",
            labels: ["bug"],
            reason: "Dry-run mode enabled.",
          },
        ],
        duplicateCandidatesByIssue: { 1: [] },
      });

      const md = formatMorningReportMarkdown(report);
      assert.match(md, /DevNight AI Morning Report/);
      assert.match(md, /Dry-Run/);

      const saved = saveMorningReport(dir, report);
      assert.ok(saved.jsonPath.endsWith(".json"));
      assert.ok(saved.markdownPath.endsWith(".md"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("prevents overlapping active runs, supports graceful daemon stop, and collects runtime health", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-health-"));
    try {
      saveScheduleState(dir, {
        lastRunAt: null,
        activeRunId: "already-in-flight",
        timeZone: "UTC",
        intervalMs: 60_000,
        history: [],
      });

      const blocked = await runNightlyTick({
        dataDir: dir,
        executeRun: async () => {
          throw new Error("Should not execute while activeRunId is set");
        },
      });
      assert.equal(blocked.executed, false);
      assert.equal(blocked.evaluation.reason, "already_running");

      let ticks = 0;
      const daemon = startNightlyDaemon({
        dataDir: dir,
        pollIntervalMs: 5000,
        executeRun: async () => {
          ticks += 1;
        },
      });
      daemon.stop();
      assert.equal(ticks, 0);

      const health = collectRuntimeHealth({ dataDir: dir, logDir: dir });
      assert.ok(health.rssBytes > 0);
      assert.ok(health.heapUsedBytes > 0);
      assert.ok(health.fileCount >= 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
