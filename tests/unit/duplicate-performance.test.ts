import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Octokit } from "@octokit/rest";
import { redactSecrets } from "../../src/config/environment.js";
import { createGitHubContext } from "../../src/github/client.js";
import type { DuplicateCandidate } from "../../src/github/duplicates.js";
import { RunLogger } from "../../src/logging/run-logger.js";
import { createTriageTools } from "../../src/omega/workflow.js";
import { generateOvernightReport } from "../../src/reports/generate.js";
import { ExecutionStore } from "../../src/storage/execution-store.js";
import { issue, NIGHT, NIGHT_NOW, writeNight } from "../fixtures/overnight-fixture.js";

/**
 * PERF-001: matching must read each issue's text once, and must not change any result.
 * All issues and secrets here are SYNTHETIC. These tests count work instead of measuring time, which varies by machine.
 */

interface Text {
  readonly number: number;
  readonly title: string;
  readonly body: string;
}

const fullText = (i: Text) => `${i.title} ${i.body}`;

/** Runs the real discovery step against a mocked GitHub. */
async function discover(issues: readonly Text[]): Promise<Record<string, DuplicateCandidate[]>> {
  const dir = mkdtempSync(join(tmpdir(), "devnight-perf-"));
  try {
    const raw = issues.map((i) => ({ ...i, state: "open", labels: [], user: { login: "fixture" }, html_url: `https://github.com/org/repo/issues/${i.number}` }));
    const listForRepo = () => undefined;
    const octokit = {
      paginate: async (fn: unknown) => (fn === listForRepo ? raw : []),
      rest: { issues: { listForRepo, listLabelsForRepo: () => undefined } },
    } as unknown as Octokit;
    const github = createGitHubContext({ token: "ghp_SyntheticToken0000000001", owner: "org", repo: "repo", dryRun: true, octokit });
    const runId = "perf-run";
    const [tool] = createTriageTools({
      runId,
      github,
      logger: new RunLogger({ runId, logDir: join(dir, "runs") }),
      store: new ExecutionStore(join(dir, "data")),
    });
    const output = await tool.execute({ maxIssues: issues.length }, {} as never);
    const parsed = typeof output === "string" ? JSON.parse(output) : output;
    return (parsed as { duplicateCandidatesByIssue: Record<string, DuplicateCandidate[]> }).duplicateCandidatesByIssue;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Counts how often each text is redacted (one replacement per pattern) and lowercased while `run` works. */
async function countWork(texts: readonly string[], run: () => unknown): Promise<{ redactions: number[]; lowercased: number[] }> {
  const { replace, toLowerCase } = String.prototype;
  const replaced = new Map<string, number>();
  const lowered = new Map<string, number>();
  const add = (counts: Map<string, number>, text: string) => counts.set(text, (counts.get(text) ?? 0) + 1);
  String.prototype.replace = function (this: string, ...args: unknown[]) {
    if (args[1] === "[REDACTED]") add(replaced, String(this));
    return Reflect.apply(replace, this, args) as string;
  } as typeof replace;
  String.prototype.toLowerCase = function (this: string) {
    add(lowered, String(this));
    return toLowerCase.call(this);
  };
  try {
    redactSecrets("probe text");
    await run();
  } finally {
    String.prototype.replace = replace;
    String.prototype.toLowerCase = toLowerCase;
  }
  const patterns = replaced.get("probe text") ?? 0;
  assert.ok(patterns > 0, "the probe must see redaction");
  return {
    redactions: texts.map((t) => (replaced.get(t) ?? 0) / patterns),
    lowercased: texts.map((t) => lowered.get(t) ?? 0),
  };
}

const HOSTILE = {
  "a label followed by backslashes": `token${"\\".repeat(3990)}`,
  "repeated token prefixes": "eyJ".repeat(1330),
} as const;

/** The three pairs reported with the redaction fix, and two issues that match nothing. */
const REPORTED: readonly Text[] = [
  { number: 1, title: "Disk-usage alert broken", body: "" },
  { number: 2, title: "Disk-usage alert fails", body: "" },
  { number: 3, title: "Task-queue crash", body: "" },
  { number: 4, title: "Task-queue crash on start", body: "" },
  { number: 5, title: "TypeError in getUserAccountSettings2", body: "" },
  { number: 6, title: "getUserAccountSettings2 throws TypeError", body: "" },
  { number: 7, title: "Update README badges", body: "Documentation polish" },
  { number: 8, title: "Dark theme for calendar", body: "Feature request" },
];

/** A repeatable mix of ordinary issues, code names, credentials, empty text and hostile text. */
function corpus(size: number): Text[] {
  let seed = 20261222;
  const next = (n: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >>> 8) % n;
  };
  const words =
    "login page upload disk usage alert task queue crash settings profile email reset cache handler returns wrong value after saving parseIPv4 k8sPodName getUserAccountSettings2 sk-learn 0x800f081f".split(" ");
  const secrets = [
    ["ghp", "AbCdEfSyntheticToken0000000000000001"].join("_"),
    ["sk", "proj", "Synth3ticProject0123456789abcdef"].join("-"),
    "9f3c1a77be5540d2a6e81b04c7d95f2e6a10b8c3",
    "Zq7RtLm9-Xw2PkVb4",
  ];
  const pick = (n: number) => Array.from({ length: n }, () => words[next(words.length)]).join(" ");
  return Array.from({ length: size }, (_, i) => {
    if (i === 5) return { number: i + 1, title: "", body: "" };
    if (i % 20 === 7) return { number: i + 1, title: `login page broken ${i}`, body: HOSTILE["a label followed by backslashes"] };
    const secret = next(3) === 0 ? ` ${secrets[next(secrets.length)]}` : "";
    return { number: i + 1, title: pick(3 + next(3)), body: `${pick(next(12))}${secret}`.trim() };
  });
}

const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

describe("duplicate detection processes each issue once", () => {
  for (const [name, body] of Object.entries(HOSTILE)) {
    it(`discovery reads 25 crafted issues once each: ${name}`, async () => {
      const issues = Array.from({ length: 25 }, (_, i) => ({ number: i + 1, title: `login page broken ${i + 1}`, body }));
      let found: Record<string, DuplicateCandidate[]> = {};
      const work = await countWork(issues.map(fullText), async () => (found = await discover(issues)));
      assert.ok(Object.values(found).every((c) => c.length === 24), "every crafted issue matches the others");
      assert.deepEqual(work.redactions, issues.map(() => 1));
      assert.deepEqual(work.lowercased, issues.map(() => 1));
    });
  }

  it("the overnight report reads each issue once", async () => {
    const issues = Array.from({ length: 6 }, (_, i) => issue(i + 1, { title: `Login page broken ${i + 1}`, body: "Validation blocks users" }));
    const dir = mkdtempSync(join(tmpdir(), "devnight-perf-report-"));
    try {
      const dirs = writeNight(dir, { slots: [{ minute: 60, issues }] });
      const work = await countWork(issues.map(fullText), () =>
        generateOvernightReport({ ...dirs, ...NIGHT, outputDir: join(dir, "out"), now: NIGHT_NOW })
      );
      assert.deepEqual(work.redactions, issues.map(() => 1));
      assert.deepEqual(work.lowercased, issues.map(() => 1));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("duplicate detection results are unchanged", () => {
  it("matches the three reported pairs, and nothing else", async () => {
    const found = await discover(REPORTED);
    const summary = Object.entries(found).map(([n, c]) => [Number(n), ...c.map((m) => [m.issueNumber, m.score, m.sharedKeywords.join(" ")])]);
    assert.deepEqual(summary, [
      [1, [2, 0.6, "alert disk usage"]],
      [2, [1, 0.6, "alert disk usage"]],
      [3, [4, 0.75, "crash queue task"]],
      [4, [3, 0.75, "crash queue task"]],
      [5, [6, 0.667, "getuseraccountsettings2 typeerror"]],
      [6, [5, 0.667, "getuseraccountsettings2 typeerror"]],
      [7],
      [8],
    ]);
  });

  it("ranks by score, and keeps the order of discovery for equal scores", async () => {
    const found = await discover([
      { number: 1, title: "login page upload crash", body: "" },
      { number: 2, title: "login page upload settings", body: "" },
      { number: 3, title: "login page upload crash", body: "" },
      { number: 4, title: "login page upload profile", body: "" },
    ]);
    assert.deepEqual(found[1].map((c) => [c.issueNumber, c.score]), [[3, 1], [2, 0.6], [4, 0.6]]);
  });

  it("gives the same matches, scores, order and evidence as commit bbb55b9 for a mixed corpus", async () => {
    const found = await discover(corpus(60));
    const matches = Object.values(found).flat();
    // Recorded by running this test against bbb55b9, before the change.
    assert.deepEqual(
      { matches: matches.length, withheld: matches.filter((m) => m.evidence.includes("withheld")).length, hash: sha256(found) },
      { matches: 534, withheld: 376, hash: "21f5482d305d1ca9fb96856731e7154418e008c52ea798b11fde94c75133c7a6" }
    );
  });
});
