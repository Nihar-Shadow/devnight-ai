import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scriptedModel } from "@future-agi/omega-core/testing";
import type { Octokit } from "@octokit/rest";
import { redactDeep, redactSecrets, redactText } from "../../src/config/environment.js";
import { createGitHubContext } from "../../src/github/client.js";
import { findDuplicateCandidates } from "../../src/github/duplicates.js";
import { RunLogger } from "../../src/logging/run-logger.js";
import { createTriageRunner } from "../../src/omega/runtime.js";
import { buildTriageWorkflow, createTriageTools, type MorningReportSummary } from "../../src/omega/workflow.js";
import { ExecutionStore } from "../../src/storage/execution-store.js";

/** Redaction must hide credentials without hiding ordinary words. All secrets here are SYNTHETIC. */

const ANT_KEY = ["sk", "ant", "api03", "Synth3ticKeyBody_0123456789-abcdefXYZ"].join("-");
const PROJ_KEY = ["sk", "proj", "Synth3ticProject0123456789abcdef"].join("-");
const OLD_KEY = ["sk", "Synth3ticLegacy0123456789abcdefghijklmnopqrstuvw"].join("-");

const SERVICE_KEY = ["sk", "svcacct", "Synth3ticService0123456789abcdef"].join("-");
const ROUTER_KEY = ["sk", "or", "v1", "0123456789abcdef0123456789abcdef"].join("-");

describe("sk- keys and ordinary words", () => {
  it("leaves words that merely contain sk- alone", () => {
    for (const text of [
      "Disk-usage alert broken",
      "Task-queue crash on start",
      "risk-based review of the mask-image and ask-user flows",
      "helpdesk-integration v2 fails",
      "task-management-dashboard-2026-release-candidate",
      "desk-proj-notes and task-ant-farm",
      "sk-SK locale",
      "C:\\work\\task-queue\\disk-usage.log",
    ]) {
      assert.equal(redactSecrets(text), text);
      assert.equal(redactDeep({ label: text }, []).label, text);
    }
  });

  it("redacts a key after any separator, at the start, and inside structured or escaped text", () => {
    for (const key of [ANT_KEY, PROJ_KEY, OLD_KEY, SERVICE_KEY, ROUTER_KEY]) {
      const body = key.slice(3);
      for (const text of [
        key,
        `key ${key} end`,
        `"${key}"`,
        `(${key})`,
        `LLM_API_KEY=${key}`,
        `llm_${key}`,
        `x-${key}`,
        `https://host.example/?k=${key}&b=1`,
        `line one\\n${key}`,
        `col\\t${key}`,
        `k%3D${key}`,
        `quote\\u0022${key}`,
        `quote\\x22${key}`,
        `nul\\0${key}`,
        `octal\\075${key}`,
        `k%253D${key}`,
        `\u001b[1;31m${key}\u001b[0m`,
        `KEY${key}`,
      ]) {
        assert.ok(!redactSecrets(text).includes(body), text.replace(body, "…"));
        assert.ok(!redactText(text, []).includes(body), text.replace(body, "…"));
      }
    }
  });

  it("redacts truncated keys, and every piece of a configured key that was cut or wrapped", () => {
    for (const length of [10, 16, 24, 36]) {
      const cut = ANT_KEY.slice(0, length);
      assert.equal(redactSecrets(`rejected ${cut}…`), "rejected [REDACTED]…");
      for (const prefix of ["\u001b[31m", "%3D", "%253D", "\\n", "\\x22"]) {
        assert.equal(redactSecrets(`${prefix}${cut} end`), `${prefix}[REDACTED] end`);
      }
    }
    for (const at of [12, 20, 30]) {
      const wrapped = `rejected ${ANT_KEY.slice(0, at)}\n${ANT_KEY.slice(at)} here`;
      const out = redactText(wrapped, [ANT_KEY]);
      for (let i = 3; i + 8 <= ANT_KEY.length; i++) assert.ok(!out.includes(ANT_KEY.slice(i, i + 8)), `wrap at ${at}`);
    }
  });
});

const EXAMPLES = [
  { a: "Disk-usage alert broken", b: "Disk-usage alert fails", score: 0.6, shared: ["alert", "disk", "usage"] },
  { a: "Task-queue crash", b: "Task-queue crash on start", score: 0.75, shared: ["crash", "queue", "task"] },
  {
    a: "TypeError in getUserAccountSettings2",
    b: "getUserAccountSettings2 throws TypeError",
    score: 0.667,
    shared: ["getuseraccountsettings2", "typeerror"],
  },
] as const;

describe("duplicate detection keeps useful words", () => {
  for (const { a, b, score, shared } of EXAMPLES) {
    it(`matches "${a}" with "${b}"`, () => {
      const [match] = findDuplicateCandidates({ number: 1, title: a, body: "" }, [{ number: 2, title: b, body: "" }]);
      assert.equal(match?.score, score);
      assert.deepEqual(match.sharedKeywords, shared);
      for (const word of shared) assert.ok(match.evidence.includes(word));
    });
  }

  it("keeps code names, versions and long words", () => {
    const words = ["oauth2client", "base64url", "http2server", "log4shell", "internationalization", "getUserAccountSettingsForOrganization", "sha256sum"];
    for (const word of words) {
      const [match] = findDuplicateCandidates({ number: 1, title: `${word} zebra`, body: "" }, [{ number: 2, title: `${word} zebra`, body: "" }]);
      assert.deepEqual(match?.sharedKeywords, [...word.toLowerCase().split(" "), "zebra"].sort((x, y) => x.localeCompare(y)), word);
    }
  });

  it("scores words that are withheld from the evidence, so redaction never hides a match", () => {
    // Scores are those of the committed version, which compared every word.
    for (const [a, b, score, hidden] of [
      ["parseIPv4 crash", "parseIPv4 crash on empty string", 0.5, 1],
      ["k8sPodName missing", "k8sPodName missing in logs", 0.667, 1],
      ["Error 0x800f081f on update", "Update fails with 0x800f081f", 0.667, 1],
      ["Build broken by 9f3c1a77be5540d2", "9f3c1a77be5540d2 broke the build", 0.5, 1],
      ["sk-learn import fails", "sk-learn import broken", 0.5, 1],
      ["Bearer Token rejected", "Bearer Token rejected twice", 0.75, 2],
    ] as const) {
      const [match] = findDuplicateCandidates({ number: 1, title: a, body: "" }, [{ number: 2, title: b, body: "" }]);
      assert.equal(match?.score, score, a);
      assert.match(match.evidence, new RegExp(`\\(${hidden} more withheld`), a);
    }
  });

  it("never shows these credentials, or a piece of one, as a shared term", () => {
    const secrets = [
      ANT_KEY,
      PROJ_KEY,
      OLD_KEY,
      `Bearer ${"Synth3tic".repeat(3)}`,
      "9f3c1a77be5540d2a6e81b04c7d95f2e6a10b8c3", // hex, no prefix
      "9F3C1A77BE5540D2A6E81B04C7D95F2E6A10B8C3",
      "Zq7RtLm9-Xw2PkVb4", // unknown format, split by punctuation
      "JBSWY3DPEHPK3PXP", // base32, as in one-time password seeds
      "jbswy3dpehpk3pxp",
      "vR8kQ2mZ7xW4nT9bL3pY6cH1", // random letters and digits
      "KVhNbXqTRswEYzpLcGfDmJua", // random letters, mixed case
      "QWMZXNBVLKJHGFDSAPOIUYTR", // random capitals
    ];
    for (const secret of secrets) {
      const body = `${secret} zebra`;
      const [match] = findDuplicateCandidates({ number: 1, title: "Alpha", body }, [{ number: 2, title: "Beta", body }], {
        minScore: 0,
        minSharedKeywords: 1,
      });
      assert.deepEqual(match?.sharedKeywords, ["zebra"], secret.slice(0, 6));
      assert.match(match.evidence, /shared terms: zebra \(\d+ more withheld as possible credentials\)$/);
    }
  });
});

describe("duplicate evidence reaches the Quality Guardian (dry run, mocked GitHub)", () => {
  it("passes on each score with its terms, and accepts the supported claims", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-duplicates-"));
    try {
      const raw = (number: number, title: string) => ({
        number,
        title,
        body: "",
        state: "open",
        labels: [],
        user: { login: "fixture" },
        created_at: "2026-01-10T00:00:00Z",
        updated_at: "2026-01-10T00:00:00Z",
        html_url: `https://github.com/org/repo/issues/${number}`,
      });
      const issues = EXAMPLES.flatMap(({ a, b }, i) => [raw(i * 2 + 1, a), raw(i * 2 + 2, b)]);
      const listForRepo = () => undefined;
      const listLabelsForRepo = () => undefined;
      const octokit = {
        paginate: async (fn: unknown) => (fn === listForRepo ? issues : [{ name: "bug", description: "", color: "d73a4a" }]),
        rest: { issues: { listForRepo, listLabelsForRepo } },
      } as unknown as Octokit;

      const proposals = EXAMPLES.map(({ shared }, i) => ({
        issueNumber: i * 2 + 1,
        issueType: "bug",
        priority: "P2",
        confidence: 0.9,
        recommendedLabels: ["bug"],
        duplicateOf: i * 2 + 2,
        duplicateEvidence: `Shared terms: ${shared.join(", ")}`,
        proposedActions: ["apply_labels"],
        rationale: "Synthetic rationale.",
        needsHumanReview: false,
      }));
      const reviews = proposals.map((p) => ({
        issueNumber: p.issueNumber,
        decision: "approve",
        approvedLabels: ["bug"],
        approvedActions: ["apply_labels"],
        rejectedReasons: [],
        verificationNotes: "Synthetic verification.",
      }));
      const model = scriptedModel({ id: "scripted-duplicates", turns: [JSON.stringify({ proposals }), JSON.stringify({ reviews })] });

      const runId = "duplicates-run";
      const logger = new RunLogger({ runId, logDir: join(dir, "runs") });
      const store = new ExecutionStore(join(dir, "data"));
      const github = createGitHubContext({ token: "ghp_SyntheticToken0000000001", owner: "org", repo: "repo", dryRun: true, octokit });
      const runner = createTriageRunner({ runId, model, tools: createTriageTools({ runId, github, logger, store }), logger, store });
      const result = await runner.run(buildTriageWorkflow(model.id), { input: { maxIssues: 10 } });

      assert.equal(result.status, "succeeded");
      assert.equal(model.requests.length, 2);
      const guardianInput = JSON.stringify(model.requests[1].messages).replaceAll("\\", "");
      assert.match(guardianInput, /Quality Guardian/);
      for (const { score, shared } of EXAMPLES) {
        assert.ok(guardianInput.includes(`"score":${score},"sharedKeywords":${JSON.stringify(shared)}`), `score ${score}`);
      }
      const report = JSON.parse(String(result.output)) as MorningReportSummary;
      assert.equal(report.approvedCount, 3);
      assert.equal(report.rejectedCount, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
