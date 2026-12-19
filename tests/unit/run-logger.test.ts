import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunLogger } from "../../src/logging/run-logger.js";

describe("RunLogger", () => {
  it("writes timestamped JSONL records and redacts secrets", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-logs-"));
    try {
      const logger = new RunLogger({
        runId: "run-test-001",
        logDir: dir,
        knownSecrets: ["super-secret-value"],
      });

      logger.log({
        event: "run.start",
        agent: "issue-analyst",
        task: "triage",
        data: { tokenPreview: "ghp_abcdef123456", custom: "super-secret-value" },
      });
      logger.log({
        level: "error",
        event: "step.failed",
        step: "discover_issues",
        error: "Request failed with Bearer xyz.123.456",
      });

      const records = logger.readRecords();
      assert.equal(records.length, 2);
      assert.equal(records[0].runId, "run-test-001");
      assert.equal(records[0].agent, "issue-analyst");
      assert.ok(!Number.isNaN(Date.parse(records[0].timestamp)));
      assert.equal(records[0].data?.tokenPreview, "[REDACTED]");
      assert.equal(records[0].data?.custom, "[REDACTED]");
      assert.doesNotMatch(records[1].error ?? "", /xyz\.123\.456/);
      assert.match(records[1].error ?? "", /\[REDACTED\]/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
