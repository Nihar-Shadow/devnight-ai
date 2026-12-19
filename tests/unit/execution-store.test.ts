import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ExecutionStore,
  readJsonIfExists,
  writeAtomicJson,
} from "../../src/storage/execution-store.js";

describe("writeAtomicJson & readJsonIfExists", () => {
  it("writes JSON atomically without leaving .tmp files", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-atomic-"));
    try {
      const target = join(dir, "nested", "state.json");
      writeAtomicJson(target, { ok: true, count: 2 });

      assert.equal(existsSync(target), true);
      assert.equal(existsSync(`${target}.tmp`), false);
      assert.deepEqual(readJsonIfExists(target), { ok: true, count: 2 });
      assert.equal(readJsonIfExists(join(dir, "missing.json")), undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("ExecutionStore", () => {
  it("persists idempotency records and run state across instances", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-store-"));
    try {
      const storeA = new ExecutionStore(dir);
      const key = ExecutionStore.buildIdempotencyKey({
        runId: "run-01",
        owner: "org",
        repo: "repo",
        issueNumber: 42,
        action: "add_label",
        payload: { labels: ["bug", "p1"] },
      });

      assert.equal(storeA.hasExecuted(key), false);
      const first = storeA.recordExecution({
        key,
        runId: "run-01",
        action: "add_label",
        target: "org/repo#42",
        result: { applied: true },
      });

      // Second store instance simulates process restart
      const storeB = new ExecutionStore(dir);
      assert.equal(storeB.hasExecuted(key), true);
      const duplicate = storeB.recordExecution({
        key,
        runId: "run-01",
        action: "add_label",
        target: "org/repo#42",
        result: { applied: false },
      });
      assert.equal(duplicate.recordedAt, first.recordedAt);
      assert.deepEqual(duplicate.result, { applied: true });

      storeA.saveRunState({
        runId: "run-01",
        status: "running",
        taskIds: ["issue-42"],
        completedSteps: ["discover_issues"],
        pendingSteps: ["issue_analyst", "quality_guardian"],
        agentState: { issueCount: 1 },
        metadata: { dryRun: true },
      });

      const loaded = storeB.getRunState("run-01");
      assert.equal(loaded?.status, "running");
      assert.deepEqual(loaded?.completedSteps, ["discover_issues"]);
      assert.deepEqual(loaded?.pendingSteps, ["issue_analyst", "quality_guardian"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
