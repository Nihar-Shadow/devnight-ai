import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { liveOrScripted } from "@future-agi/omega-core/testing";
import type { Octokit } from "@octokit/rest";
import { createGitHubContext } from "../../src/github/client.js";
import { RunLogger } from "../../src/logging/run-logger.js";
import { createTriageRunner } from "../../src/omega/runtime.js";
import {
  buildTriageWorkflow,
  createTriageTools,
  type MorningReportSummary,
} from "../../src/omega/workflow.js";
import { ExecutionStore } from "../../src/storage/execution-store.js";

describe("Two-agent Omega triage workflow (integration)", () => {
  it("runs end-to-end in dry-run mode and blocks rejected proposals from execution", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "devnight-int-"));
    let addLabelsCalls = 0;

    try {
      const listForRepo = Object.assign(() => Promise.resolve({ data: [] }), { _id: "issues" });
      const listLabelsForRepo = Object.assign(() => Promise.resolve({ data: [] }), { _id: "labels" });

      const mockOctokit = {
        paginate: async (fn: unknown) => {
          if (fn === listForRepo) {
            return [
              {
                number: 101,
                title: "Crash when saving settings",
                body: "Throws unhandled exception on save.",
                state: "open",
                labels: [],
                user: { login: "alice" },
                created_at: "2026-12-17T00:00:00Z",
                updated_at: "2026-12-17T01:00:00Z",
                html_url: "https://github.com/org/repo/issues/101",
              },
              {
                number: 102,
                title: "Ambiguous title",
                body: "Maybe related to something?",
                state: "open",
                labels: [],
                user: { login: "bob" },
                created_at: "2026-12-17T00:00:00Z",
                updated_at: "2026-12-17T01:00:00Z",
                html_url: "https://github.com/org/repo/issues/102",
              },
            ];
          }
          if (fn === listLabelsForRepo) {
            return [{ name: "bug", description: "Something isn't working", color: "d73a4a" }];
          }
          return [];
        },
        rest: {
          issues: {
            listForRepo,
            listLabelsForRepo,
            addLabels: async () => {
              addLabelsCalls += 1;
              return { data: [] };
            },
          },
        },
      } as unknown as Octokit;

      const model = liveOrScripted({
        scripted: {
          id: "scripted-triage-model",
          turns: [
            // Turn 1: Issue Analyst
            JSON.stringify({
              proposals: [
                {
                  issueNumber: 101,
                  issueType: "bug",
                  priority: "P1",
                  confidence: 0.92,
                  recommendedLabels: ["bug"],
                  duplicateOf: null,
                  duplicateEvidence: null,
                  proposedActions: ["apply_labels"],
                  rationale: "Issue describes a crash and unhandled exception.",
                  needsHumanReview: false,
                },
                {
                  issueNumber: 102,
                  issueType: "question",
                  priority: "P3",
                  confidence: 0.45,
                  recommendedLabels: ["nonexistent-label"],
                  duplicateOf: null,
                  duplicateEvidence: null,
                  proposedActions: ["apply_labels"],
                  rationale: "Unclear issue description.",
                  needsHumanReview: true,
                },
              ],
            }),
            // Turn 2: Quality Guardian
            JSON.stringify({
              reviews: [
                {
                  issueNumber: 101,
                  decision: "approve",
                  approvedLabels: ["bug"],
                  approvedActions: ["apply_labels"],
                  rejectedReasons: [],
                  verificationNotes: "Crash evidence supports bug classification.",
                },
                {
                  issueNumber: 102,
                  decision: "reject",
                  approvedLabels: [],
                  approvedActions: [],
                  rejectedReasons: ["Label nonexistent-label does not exist."],
                  verificationNotes: "Rejected nonexistent label.",
                },
              ],
            }),
          ],
        },
        maxCalls: 2,
      });

      const runId = "run-integration-001";
      const logger = new RunLogger({ runId, logDir: join(tempDir, "runs") });
      const store = new ExecutionStore(join(tempDir, "data"));
      const github = createGitHubContext({
        token: "ghp_integration_secret",
        owner: "org",
        repo: "repo",
        dryRun: true,
        octokit: mockOctokit,
      });

      const tools = createTriageTools({ runId, github, logger, store, maxIssues: 10 });
      const runner = createTriageRunner({ runId, model, tools, logger, store });
      const workflow = buildTriageWorkflow(model.id);

      const result = await runner.run(workflow, { input: { maxIssues: 10 } });
      assert.equal(result.status, "succeeded");
      assert.equal(addLabelsCalls, 0);

      const report = JSON.parse(String(result.output)) as MorningReportSummary;
      assert.equal(report.dryRun, true);
      assert.equal(report.totalIssuesDiscovered, 2);
      assert.equal(report.approvedCount, 1);
      assert.equal(report.rejectedCount, 1);

      const approvedAction = report.actions.find((a) => a.issueNumber === 101);
      const rejectedAction = report.actions.find((a) => a.issueNumber === 102);
      assert.equal(approvedAction?.status, "dry_run");
      assert.equal(rejectedAction?.status, "rejected");

      assert.equal(store.getRunState(runId)?.status, "completed");
      assert.ok(logger.readRecords().some((r) => r.event === "run.end"));
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
