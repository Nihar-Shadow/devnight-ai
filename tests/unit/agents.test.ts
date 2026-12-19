import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createIssueAnalystSpec,
  ISSUE_ANALYST_OUTPUT_SCHEMA,
  parseAnalystProposals,
} from "../../src/agents/issue-analyst.js";
import {
  createQualityGuardianSpec,
  enforceGuardianPolicies,
  parseGuardianReviews,
  QUALITY_GUARDIAN_OUTPUT_SCHEMA,
} from "../../src/agents/quality-guardian.js";

describe("Issue Analyst & Quality Guardian", () => {
  it("throws on invalid Analyst JSON and marks low-confidence proposals for human review", () => {
    assert.throws(() => parseAnalystProposals("not-json"), /invalid JSON/);

    const proposals = parseAnalystProposals(
      JSON.stringify({
        proposals: [
          {
            issueNumber: 1,
            issueType: "bug",
            priority: "P2",
            confidence: 0.55,
            recommendedLabels: ["bug"],
            duplicateOf: null,
            duplicateEvidence: null,
            proposedActions: ["apply_labels"],
            rationale: "Partial stack trace only.",
            needsHumanReview: false,
          },
        ],
      })
    );

    assert.equal(proposals[0].needsHumanReview, true);
  });

  it("rejects nonexistent labels, unsupported duplicate claims, and unsafe actions", () => {
    const proposals = parseAnalystProposals(
      JSON.stringify({
        proposals: [
          {
            issueNumber: 1,
            issueType: "bug",
            priority: "P1",
            confidence: 0.9,
            recommendedLabels: ["invented-label"],
            duplicateOf: 99,
            duplicateEvidence: null,
            proposedActions: ["close_issue"],
            rationale: "Looks like a duplicate.",
            needsHumanReview: false,
          },
        ],
      })
    );

    const guardianReviews = parseGuardianReviews(
      JSON.stringify({
        reviews: [
          {
            issueNumber: 1,
            decision: "approve",
            approvedLabels: ["invented-label"],
            approvedActions: ["close_issue"],
            rejectedReasons: [],
            verificationNotes: "Model approved prematurely.",
          },
        ],
      })
    );

    const enforced = enforceGuardianPolicies({
      proposals,
      guardianReviews,
      issues: [
        {
          number: 1,
          title: "Login crash",
          body: "Fails on submit",
          state: "open",
          labels: [],
          author: "alice",
          createdAt: "2026-12-17T00:00:00Z",
          updatedAt: "2026-12-17T00:00:00Z",
          url: "https://github.com/org/repo/issues/1",
        },
      ],
      availableLabels: [{ name: "bug", description: "Bug", color: "d73a4a" }],
      duplicateCandidatesByIssue: { 1: [] },
    });

    assert.equal(enforced[0].decision, "reject");
    assert.deepEqual(enforced[0].approvedLabels, []);
    assert.deepEqual(enforced[0].approvedActions, []);
    assert.ok(enforced[0].rejectedReasons.some((r) => r.includes("invented-label")));
    assert.ok(enforced[0].rejectedReasons.some((r) => r.includes("Unsupported duplicate")));
    assert.ok(enforced[0].rejectedReasons.some((r) => r.includes("Unsafe actions")));
  });

  it("throws on malformed Guardian JSON and honors Guardian rejection on disagreement", () => {
    assert.throws(() => parseGuardianReviews("bad-json"), /invalid JSON/);

    const proposals = parseAnalystProposals(
      JSON.stringify({
        proposals: [
          {
            issueNumber: 2,
            issueType: "bug",
            priority: "P1",
            confidence: 0.95,
            recommendedLabels: ["bug"],
            duplicateOf: null,
            duplicateEvidence: null,
            proposedActions: ["apply_labels"],
            rationale: "Analyst thinks this is a bug.",
            needsHumanReview: false,
          },
        ],
      })
    );

    const guardianReviews = parseGuardianReviews(
      JSON.stringify({
        reviews: [
          {
            issueNumber: 2,
            decision: "reject",
            approvedLabels: [],
            approvedActions: [],
            rejectedReasons: ["Issue body contradicts bug label; appears to be user config error."],
            verificationNotes: "Guardian disagreed with Analyst.",
          },
        ],
      })
    );

    const enforced = enforceGuardianPolicies({
      proposals,
      guardianReviews,
      issues: [
        {
          number: 2,
          title: "How do I set port?",
          body: "Question about configuration",
          state: "open",
          labels: [],
          author: "bob",
          createdAt: "2026-12-17T00:00:00Z",
          updatedAt: "2026-12-17T00:00:00Z",
          url: "https://github.com/org/repo/issues/2",
        },
      ],
      availableLabels: [{ name: "bug", description: "Bug", color: "d73a4a" }],
      duplicateCandidatesByIssue: { 2: [] },
    });

    assert.equal(enforced[0].decision, "reject");
    assert.deepEqual(enforced[0].approvedLabels, []);
  });

  it("rejects wrong field names, missing required fields, invalid enums, and invalid action structures", () => {
    // Wrong field name: `labels` instead of `recommendedLabels`
    assert.throws(
      () =>
        parseAnalystProposals(
          JSON.stringify({
            proposals: [
              {
                issueNumber: 9,
                issueType: "bug",
                priority: "P2",
                confidence: 0.95,
                labels: ["bug"],
                duplicateOf: null,
                duplicateEvidence: null,
                proposedActions: ["apply_labels"],
                rationale: "Email validation missing.",
                needsHumanReview: false,
              },
            ],
          })
        ),
      /Invalid recommendedLabels/
    );

    // Invalid action structure: object instead of string in proposedActions
    assert.throws(
      () =>
        parseAnalystProposals(
          JSON.stringify({
            proposals: [
              {
                issueNumber: 9,
                issueType: "bug",
                priority: "P2",
                confidence: 0.95,
                recommendedLabels: ["bug"],
                duplicateOf: null,
                duplicateEvidence: null,
                proposedActions: [{ type: "apply_labels", labels: ["bug"] }],
                rationale: "Email validation missing.",
                needsHumanReview: false,
              },
            ],
          })
        ),
      /Invalid proposedActions/
    );

    // Missing required fields: duplicateEvidence and rationale
    assert.throws(
      () =>
        parseAnalystProposals(
          JSON.stringify({
            proposals: [
              {
                issueNumber: 9,
                issueType: "bug",
                priority: "P2",
                confidence: 0.95,
                recommendedLabels: ["bug"],
                duplicateOf: null,
                proposedActions: ["apply_labels"],
                needsHumanReview: false,
              },
            ],
          })
        ),
      /Invalid duplicateEvidence/
    );

    // Invalid enum values
    assert.throws(
      () =>
        parseAnalystProposals(
          JSON.stringify({
            proposals: [
              {
                issueNumber: 9,
                issueType: "incident",
                priority: "P2",
                confidence: 0.95,
                recommendedLabels: ["bug"],
                duplicateOf: null,
                duplicateEvidence: null,
                proposedActions: ["apply_labels"],
                rationale: "Email validation missing.",
                needsHumanReview: false,
              },
            ],
          })
        ),
      /Invalid issueType/
    );

    // Guardian with Analyst fields instead of decision/approvedLabels/etc.
    assert.throws(
      () =>
        parseGuardianReviews(
          JSON.stringify({
            reviews: [
              {
                issueNumber: 9,
                issueType: "bug",
                priority: "P2",
                labels: ["bug"],
              },
            ],
          })
        ),
      /Invalid Guardian decision/
    );

    // Guardian with invalid action structure (object in approvedActions)
    assert.throws(
      () =>
        parseGuardianReviews(
          JSON.stringify({
            reviews: [
              {
                issueNumber: 9,
                decision: "approve",
                approvedLabels: ["bug"],
                approvedActions: [{ type: "apply_labels" }],
                rejectedReasons: [],
                verificationNotes: "Verified.",
              },
            ],
          })
        ),
      /Invalid Guardian review fields/
    );
  });

  it("attaches explicit Omega structured-output schemas to both agent specs", () => {
    const analyst = createIssueAnalystSpec("google:gemini-3.5-flash-lite");
    const guardian = createQualityGuardianSpec("google:gemini-3.5-flash-lite");
    const analystSchema = (analyst.metadata?.omega as { framework?: { output?: { schema?: unknown } } })?.framework
      ?.output?.schema;
    const guardianSchema = (guardian.metadata?.omega as { framework?: { output?: { schema?: unknown } } })?.framework
      ?.output?.schema;
    assert.deepEqual(analystSchema, ISSUE_ANALYST_OUTPUT_SCHEMA);
    assert.deepEqual(guardianSchema, QUALITY_GUARDIAN_OUTPUT_SCHEMA);
  });
});
