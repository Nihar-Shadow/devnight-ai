import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createIssueAnalystSpec,
  parseAnalystProposals,
  type IssueProposal,
} from "../../src/agents/issue-analyst.js";
import {
  createQualityGuardianSpec,
  enforceGuardianPolicies,
  parseGuardianReviews,
} from "../../src/agents/quality-guardian.js";
import { redactSecrets, validateEnvironment } from "../../src/config/environment.js";
import type { GitHubIssue } from "../../src/github/issues.js";
import { RunLogger } from "../../src/logging/run-logger.js";
import {
  CheckpointValidationError,
  listIncompleteCheckpoints,
  loadWorkflowCheckpoint,
} from "../../src/omega/checkpoint.js";

const ISSUE: GitHubIssue = {
  number: 5,
  title: "Crash on save",
  body: "Unhandled exception when saving settings.",
  state: "open",
  labels: [],
  author: "alice",
  createdAt: "2026-12-17T00:00:00Z",
  updatedAt: "2026-12-17T00:00:00Z",
  url: "https://github.com/org/repo/issues/5",
};

function proposal(overrides: Partial<IssueProposal> = {}): IssueProposal {
  return {
    issueNumber: 5,
    issueType: "bug",
    priority: "P1",
    confidence: 0.95,
    recommendedLabels: ["bug"],
    duplicateOf: null,
    duplicateEvidence: null,
    proposedActions: ["apply_labels"],
    rationale: "Crash evidence.",
    needsHumanReview: false,
    ...overrides,
  };
}

function validCheckpointEnvelope(runId: string, phase = "after_superstep") {
  return {
    version: 1,
    runId,
    workflowRunId: `wf-${runId}`,
    savedAt: "2026-12-18T00:00:00.000Z",
    input: {},
    checkpoint: {
      id: `cp-${runId}`,
      phase,
      superstep: 1,
      completedNodeIds: ["input"],
      nextNodeIds: ["discover_issues"],
      state: {},
    },
  };
}

describe("Quality Guardian fail-closed enforcement", () => {
  it("does not approve a proposal the Guardian model never reviewed", () => {
    const [review] = enforceGuardianPolicies({
      proposals: [proposal()],
      guardianReviews: [],
      issues: [ISSUE],
      availableLabels: [{ name: "bug", description: "", color: "d73a4a" }],
      duplicateCandidatesByIssue: { 5: [] },
    });
    assert.notEqual(review.decision, "approve");
    assert.deepEqual(review.approvedLabels, []);
  });

  it("rejects actions outside the executable allowlist even when the Guardian model approves", () => {
    const [review] = enforceGuardianPolicies({
      proposals: [proposal({ proposedActions: ["apply_labels", "transfer_issue"] })],
      guardianReviews: parseGuardianReviews(
        JSON.stringify({
          reviews: [
            {
              issueNumber: 5,
              decision: "approve",
              approvedLabels: ["bug"],
              approvedActions: ["apply_labels", "transfer_issue"],
              rejectedReasons: [],
              verificationNotes: "ok",
            },
          ],
        })
      ),
      issues: [ISSUE],
      availableLabels: [{ name: "bug", description: "", color: "d73a4a" }],
      duplicateCandidatesByIssue: { 5: [] },
    });
    assert.equal(review.decision, "reject");
    assert.ok(review.rejectedReasons.some((r) => r.includes("transfer_issue")));
    assert.deepEqual(review.approvedActions, []);
  });

  it("uses the most restrictive Guardian decision when the model emits conflicting reviews", () => {
    const [review] = enforceGuardianPolicies({
      proposals: [proposal()],
      guardianReviews: parseGuardianReviews(
        JSON.stringify({
          reviews: [
            {
              issueNumber: 5,
              decision: "reject",
              approvedLabels: [],
              approvedActions: [],
              rejectedReasons: ["Not a bug."],
              verificationNotes: "first",
            },
            {
              issueNumber: 5,
              decision: "approve",
              approvedLabels: ["bug"],
              approvedActions: ["apply_labels"],
              rejectedReasons: [],
              verificationNotes: "second",
            },
          ],
        })
      ),
      issues: [ISSUE],
      availableLabels: [{ name: "bug", description: "", color: "d73a4a" }],
      duplicateCandidatesByIssue: { 5: [] },
    });
    assert.equal(review.decision, "reject");
  });

  it("gives both agents zero tools so model output can never invoke tools directly", () => {
    assert.deepEqual(createIssueAnalystSpec("m").tools, []);
    assert.deepEqual(createQualityGuardianSpec("m").tools, []);
  });
});

describe("Malformed model responses", () => {
  const base = {
    issueNumber: 1,
    issueType: "bug",
    priority: "P1",
    confidence: 0.9,
    recommendedLabels: ["bug"],
    duplicateOf: null,
    duplicateEvidence: null,
    proposedActions: ["apply_labels"],
    rationale: "r",
    needsHumanReview: false,
  };
  const wrap = (p: unknown) => JSON.stringify({ proposals: [p] });

  it("rejects markdown-fenced, non-object, and wrong-shape Analyst output", () => {
    assert.throws(() => parseAnalystProposals("```json\n{\"proposals\":[]}\n```"), /invalid JSON/);
    assert.throws(() => parseAnalystProposals("[]"), /proposals array/);
    assert.throws(() => parseAnalystProposals("null"), /proposals array/);
    assert.throws(() => parseAnalystProposals(JSON.stringify({ proposals: {} })), /proposals array/);
    assert.throws(() => parseAnalystProposals(JSON.stringify({ proposals: [null] })), /object/);
  });

  it("rejects invalid field values in Analyst proposals", () => {
    assert.throws(() => parseAnalystProposals(wrap({ ...base, issueNumber: "1" })), /issueNumber/);
    assert.throws(() => parseAnalystProposals(wrap({ ...base, issueNumber: 1.5 })), /issueNumber/);
    assert.throws(() => parseAnalystProposals(wrap({ ...base, issueType: "rm -rf" })), /issueType/);
    assert.throws(() => parseAnalystProposals(wrap({ ...base, priority: "P9" })), /priority/);
    assert.throws(() => parseAnalystProposals(wrap({ ...base, confidence: 1.5 })), /confidence/);
    assert.throws(
      () => parseAnalystProposals(wrap({ ...base, recommendedLabels: [{ name: "bug" }] })),
      /recommendedLabels/
    );
    assert.throws(() => parseAnalystProposals(wrap({ ...base, duplicateOf: 2.5 })), /duplicateOf/);
    assert.throws(() => parseAnalystProposals(wrap({ ...base, duplicateOf: -3 })), /duplicateOf/);
    assert.throws(() => parseAnalystProposals(wrap({ ...base, rationale: "  " })), /rationale/);
  });

  it("rejects malformed Guardian reviews", () => {
    assert.throws(() => parseGuardianReviews(JSON.stringify({ reviews: "nope" })), /reviews array/);
    assert.throws(
      () => parseGuardianReviews(JSON.stringify({ reviews: [{ issueNumber: 1, decision: "yolo" }] })),
      /decision/
    );
    assert.throws(
      () =>
        parseGuardianReviews(
          JSON.stringify({ reviews: [{ issueNumber: 1, decision: "approve", approvedLabels: [] }] })
        ),
      /fields/
    );
  });
});

describe("Secret redaction coverage", () => {
  it("redacts GitHub app/user/refresh tokens and SonarQube tokens", () => {
    const text = [
      "ghs_abcdefghijklmnop1234",
      "ghu_abcdefghijklmnop1234",
      "ghr_abcdefghijklmnop1234",
      "sqp_0123456789abcdef0123",
      "squ_0123456789abcdef0123",
      "sqa_0123456789abcdef0123",
    ].join(" ");
    const out = redactSecrets(text);
    assert.doesNotMatch(out, /gh[sur]_|sq[pua]_/);
  });

  it("redacts known secrets even when JSON serialization escapes their characters", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-redact-"));
    try {
      const secret = 'pa"ss\\word-XYZ';
      const logger = new RunLogger({ runId: "redact-run", logDir: dir, knownSecrets: [secret] });
      logger.log({ event: "test", error: `failed with ${secret}` });
      const raw = JSON.stringify(logger.readRecords());
      assert.doesNotMatch(raw, /word-XYZ/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Dry-run enforcement in environment validation", () => {
  const required = { GITHUB_TOKEN: "t0ken-value", GITHUB_OWNER: "org", GITHUB_REPO: "repo" };

  it("keeps dry-run enabled for every value except an explicit 'false'", () => {
    for (const value of [undefined, "", "true", "0", "no", "off", "disabled", "fals"]) {
      assert.equal(
        validateEnvironment({ ...required, DEVNIGHT_DRY_RUN: value }).dryRun,
        true,
        `DEVNIGHT_DRY_RUN=${String(value)} must stay dry-run`
      );
    }
    assert.equal(validateEnvironment({ ...required, DEVNIGHT_DRY_RUN: " FALSE " }).dryRun, false);
  });
});

describe("Checkpoint corruption and tampering", () => {
  it("rejects a checkpoint whose embedded runId does not match its file", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-tamper-"));
    try {
      writeFileSync(join(dir, "run-a.json"), JSON.stringify(validCheckpointEnvelope("run-b")));
      assert.throws(() => loadWorkflowCheckpoint(dir, "run-a"), CheckpointValidationError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("skips and reports corrupt checkpoints instead of blocking recovery of valid runs", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-listcp-"));
    try {
      writeFileSync(join(dir, "good-run.json"), JSON.stringify(validCheckpointEnvelope("good-run")));
      writeFileSync(join(dir, "done-run.json"), JSON.stringify(validCheckpointEnvelope("done-run", "finished")));
      writeFileSync(join(dir, "bad-run.json"), "{truncated");
      writeFileSync(join(dir, "good-run.json.tmp"), "{half-written");

      const invalid: string[] = [];
      const found = listIncompleteCheckpoints(dir, (runId) => invalid.push(runId));
      assert.deepEqual(
        found.map((e) => e.runId),
        ["good-run"]
      );
      assert.deepEqual(invalid, ["bad-run"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
