import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { redactDeep, redactSecrets } from "../../src/config/environment.js";
import { findDuplicateCandidates } from "../../src/github/duplicates.js";
import { RunLogger } from "../../src/logging/run-logger.js";
import { generateOvernightReport } from "../../src/reports/generate.js";
import type { OvernightReport } from "../../src/reports/overnight-report.js";
import {
  at,
  epochAt,
  issue,
  NIGHT,
  NIGHT_NOW,
  proposal,
  review,
  SYNTHETIC_NOTICE,
  writeNight,
  type FixtureOptions,
  type FixtureSlot,
} from "../fixtures/overnight-fixture.js";

/** Regression tests for the 2026-12-22 independent review. All data is SYNTHETIC. */

type Json = Record<string, any>;
interface Output {
  readonly report: OvernightReport;
  readonly texts: Readonly<Record<"md" | "html" | "chat" | "json", string>>;
}

function night(
  slots: readonly FixtureSlot[],
  options: Partial<FixtureOptions> & { readonly secrets?: string[]; readonly until?: string; readonly now?: Date; readonly damage?: (dir: string) => void } = {}
): Output {
  const dir = mkdtempSync(join(tmpdir(), "devnight-review-"));
  try {
    const { secrets, until, now, damage, ...fixture } = options;
    const dirs = writeNight(dir, { slots, ...fixture });
    damage?.(dir);
    const saved = generateOvernightReport({
      ...dirs,
      since: NIGHT.since,
      until: until ?? NIGHT.until,
      outputDir: join(dir, "out"),
      now: now ?? NIGHT_NOW,
      knownSecrets: secrets,
      syntheticNotice: SYNTHETIC_NOTICE,
    });
    const read = (p: string) => readFileSync(p, "utf8");
    return {
      report: saved.report,
      texts: { md: read(saved.markdownPath), html: read(saved.htmlPath), chat: read(saved.chatPath), json: read(saved.jsonPath) },
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const editJson = (file: string, edit: (value: Json) => void) => (dir: string) => {
  const path = join(dir, file);
  const value = JSON.parse(readFileSync(path, "utf8")) as Json;
  edit(value);
  writeFileSync(path, JSON.stringify(value));
};
const editSchedule = (edit: (value: Json) => void) => editJson("data/schedule-state.json", edit);
const editCheckpoint = (minute: number, edit: (value: Json) => void) => editJson(`data/checkpoints/${epochAt(minute)}.json`, edit);
const editService = (edit: (lines: string[]) => string[]) => (dir: string) => {
  const path = join(dir, "runs", "devnight-service.jsonl");
  writeFileSync(path, `${edit(readFileSync(path, "utf8").trim().split("\n")).join("\n")}\n`);
};
const event = (timestamp: string, name: string, data: Json = {}) =>
  JSON.stringify({ timestamp, runId: "devnight-service", level: "info", event: name, data });
const metric = (report: OvernightReport, id: string) =>
  [...report.executive.metrics, ...report.reliability, ...report.issues.metrics, ...report.agents.flatMap((a) => a.metrics)].find((m) => m.id === id);
const incidents = (report: OvernightReport, kind: string) => report.incidents.filter((i) => i.kind === (kind as never));
const longestFragment = (text: string, secret: string) => {
  let longest = 0;
  for (let i = 0; i < secret.length; i++) {
    for (let j = i + longest + 1; j <= secret.length && text.includes(secret.slice(i, j)); j++) longest = j - i;
  }
  return longest;
};
const HEX_SECRET = "9f3c1a77be5540d2a6e81b04c7d95f2e6a10b8c3"; // no recognisable prefix

describe("Review 1: secrets are redacted before text is shortened", () => {
  it("leaks no fragment at any cut position in errors, titles, rationales or notes", () => {
    for (let pad = 100; pad <= 290; pad += 19) {
      const text = `${"x ".repeat(pad / 2)}${HEX_SECRET} tail tail tail`;
      const { texts } = night(
        [
          {
            minute: 60,
            issues: [issue(1, { title: text })],
            proposals: [proposal(1, { rationale: text })],
            reviews: [review(1, { decision: "reject", approvedLabels: [], rejectedReasons: [text], verificationNotes: text })],
          },
          { minute: 120, fail: { step: "issue_analyst", error: text } },
        ],
        { secrets: [HEX_SECRET] }
      );
      for (const [format, body] of Object.entries(texts)) {
        assert.ok(longestFragment(body, HEX_SECRET) < 8, `${format} leaked a fragment at offset ${pad}`);
      }
    }
  });

  it("redacts a known secret that was already cut off in the saved evidence", () => {
    const { texts } = night([{ minute: 60, issues: [issue(1, { title: `key ${HEX_SECRET.slice(0, 25)}` })] }], { secrets: [HEX_SECRET] });
    for (const body of Object.values(texts)) assert.ok(longestFragment(body, HEX_SECRET) < 12);
  });

  it("does not quote damaged file content, which may hold part of a secret", () => {
    const { report, texts } = night([{ minute: 60 }], {
      damage: (dir) => writeFileSync(join(dir, "data", "idempotency-ledger.json"), `x${HEX_SECRET}`),
    });
    assert.equal(incidents(report, "data_integrity").length, 1);
    for (const body of Object.values(texts)) assert.ok(longestFragment(body, HEX_SECRET) < 6);
  });

  it("recognises other common credential formats", () => {
    // Assembled at run time so that no credential-shaped literal is stored in the repository.
    const j = (...parts: string[]) => parts.join("");
    const samples = [
      j("AKIA", "ABCDEFGHIJKLMNOP"),
      j("xoxb-", "123456789012-abcdefGHIJKL"),
      j("glpat-", "abcdefghij0123456789"),
      j("npm_", "abcdefghijklmnopqrstuvwxyz0123456789"),
      j("sk_live_", "abcdefghij0123456789"),
      j("AQ.", "Ab8RN6abcdefghij0123456789"),
      j("eyJ", "hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlLXZhbHVl"),
      j("Basic ", "dXNlcjpwYXNzd29yZDEyMzQ="),
    ];
    for (const sample of samples) {
      const body = sample.replace(/^Basic /, "");
      assert.ok(!redactSecrets(`before ${sample} after`).includes(body.slice(4)), `not redacted: ${sample.slice(0, 5)}…`);
    }
    assert.ok(!redactSecrets("postgres://admin:hunter2pass@db.example/x").includes("hunter2pass"));
    assert.ok(!redactSecrets("api_key=abc123def456ghi").includes("abc123def456ghi"));
    const pem = j("-----BEGIN RSA PRIVATE", " KEY-----\nMIIEabc\ndef\n-----END RSA PRIVATE", " KEY-----");
    assert.ok(!redactSecrets(pem).includes("MIIEabc"));
    // The run logger redacts serialized JSON and parses it again, so redaction must keep JSON valid.
    for (const sample of [...samples, pem, "token=abc123def456\"quoted\"", pem.slice(0, 45)]) {
      assert.doesNotThrow(() => JSON.parse(redactSecrets(JSON.stringify({ a: sample, b: 1 }))));
    }
  });
});

describe("Review 2: shared terms never expose text from issue bodies", () => {
  const token = ["ghp", "AbCdEfSyntheticToken0000000000000001"].join("_");
  const split = "Zq7RtLm9-Xw2PkVb4"; // unknown format, broken into short pieces by punctuation

  it("omits tokens and body-only words from related and duplicate evidence", () => {
    const issues = [1, 2].map((n) => issue(n, { title: "Login page broken", body: `token ${token} ${HEX_SECRET} ${split}` }));
    const { report, texts } = night([{ minute: 60, issues }], {
      damage: editCheckpoint(60, (cp) => {
        // What the discovery step of an older version saved: raw terms from the bodies.
        const nodes = cp.checkpoint.state.nodes;
        const content = JSON.parse(nodes.discover_issues.content);
        const term = token.slice(4).toLowerCase();
        content.duplicateCandidatesByIssue = {
          1: [{ issueNumber: 2, title: "Login page broken", score: 0.9, sharedKeywords: ["login", term], evidence: `shared terms: login, ${term}` }],
        };
        nodes.discover_issues.content = JSON.stringify(content);
      }),
    });
    assert.equal(report.issues.items[0].duplicateCandidates.length, 1);
    assert.match(report.issues.items[0].duplicateCandidates[0].evidence, /login/);
    for (const [format, body] of Object.entries(texts)) {
      for (const secret of [token.slice(4), HEX_SECRET, "zq7rtlm9", "xw2pkvb4"]) {
        assert.ok(!body.toLowerCase().includes(secret.toLowerCase()), `${format} exposes ${secret.slice(0, 6)}…`);
      }
    }
  });

  it("does not treat credentials, or their redaction marker, as shared terms when matching", () => {
    const a = { number: 1, title: "Alpha", body: `${token} ${HEX_SECRET} zebra` };
    const b = { number: 2, title: "Beta", body: `${token} ${HEX_SECRET} zebra` };
    const [match] = findDuplicateCandidates(a, [b], { minScore: 0, minSharedKeywords: 1 });
    assert.deepEqual(match.sharedKeywords, ["zebra"]);
  });
});

describe("Review 3: six continuous hours need continuous records", () => {
  it("does not count a long slot as activity when nothing was logged during it", () => {
    const { report } = night([{ minute: 0 }], {
      damage: (dir) => {
        editSchedule((s) => (s.history[0].endedAt = at(359)))(dir);
        editService(() => [event(at(0), "service.start"), event(at(360), "service.stop")])(dir);
      },
    });
    assert.match(report.executive.summary, /does not show a continuous six-hour run/);
    assert.ok((report.coverage.longestObservedMs ?? 0) < 5 * 60_000);
    assert.equal(report.status, "partial");
  });

  it("splits activity at a quick stop and restart, and at a restart without a stop", () => {
    for (const withStop of [true, false]) {
      const { report } = night([{ minute: 60 }], {
        damage: editService((lines) => [
          ...lines.slice(0, 180),
          ...(withStop ? [event(at(179, 40), "service.stop")] : []),
          event(at(180, 20), "service.start", { pollIntervalMs: 60_000 }),
          ...lines.slice(180),
        ]),
      });
      assert.equal(report.coverage.segments.filter((s) => s.kind === "observed").length, 2);
      assert.match(report.executive.summary, /does not show a continuous six-hour run/);
    }
  });

  it("does not let a long configured poll interval stretch into proof", () => {
    const { report } = night([], {
      damage: editService(() => [
        event(at(0), "service.start", { pollIntervalMs: 3 * 60 * 60_000 }),
        event(at(180), "schedule.tick"),
        event(at(360), "service.stop"),
      ]),
    });
    assert.match(report.executive.summary, /does not show a continuous six-hour run/);
  });
});

describe("Review 4: only labels the Guardian approved are called approved", () => {
  it("keeps approved, pending and proposed labels apart when a later proposal was never reviewed", () => {
    const { report, texts } = night([
      { minute: 60 },
      { minute: 120, proposals: [proposal(1, { recommendedLabels: ["never-reviewed"] })], fail: { step: "quality_guardian", error: "Model provider x failed: 500" } },
    ]);
    const [item] = report.issues.items;
    assert.deepEqual(item.approvedLabels, ["bug"]);
    assert.deepEqual(item.pendingLabels, ["never-reviewed"]);
    assert.deepEqual(item.proposedLabels, ["never-reviewed"]);
    assert.deepEqual(item.rejectedLabels, []);
    const action = report.actions.find((a) => /issue #1/.test(a.action))?.action ?? "";
    assert.match(action, /approved label \(bug\)/);
    assert.ok(!action.includes("never-reviewed") && !texts.chat.includes("never-reviewed"));
  });

  it("lists rejected and human-review labels as such, never as approved", () => {
    const { report } = night([
      {
        minute: 60,
        issues: [issue(1), issue(2)],
        proposals: [proposal(1, { recommendedLabels: ["wrong"] }), proposal(2, { recommendedLabels: ["unsure"] })],
        reviews: [review(1, { decision: "reject", approvedLabels: [] }), review(2, { decision: "needs_human_review", approvedLabels: [] })],
      },
    ]);
    const [one, two] = report.issues.items;
    assert.deepEqual([one.approvedLabels, one.rejectedLabels, one.pendingLabels], [[], ["wrong"], []]);
    assert.deepEqual([two.approvedLabels, two.rejectedLabels, two.pendingLabels], [[], [], ["unsure"]]);
  });
});

describe("Review 5: a service that dies early is not a success", () => {
  it("reports an unresolved incident, a partial night and the lost time", () => {
    const { report, texts } = night([{ minute: 1 }], { tickMinutes: [1, 2, 3], cleanStop: false });
    const [death] = incidents(report, "service_death");
    assert.equal(death?.recovery, "unresolved");
    assert.equal(death.severity, "critical");
    assert.match(death.whatHappened, /5 h 56 min/);
    assert.equal(report.status, "partial");
    assert.match(report.executive.unresolvedProblem, /service/i);
    assert.ok(!/All 1 slot/.test(report.executive.headline));
    assert.equal(report.actions[0].priority, "critical");
    assert.match(texts.chat, /only partly observed/);
  });

  it("does not raise it after a clean stop, or when the window ends while the service is alive", () => {
    assert.equal(incidents(night([{ minute: 1 }], { tickMinutes: [1, 2, 3] }).report, "service_death").length, 0);
    const { report } = night([{ minute: 60 }], { until: at(200) });
    assert.equal(incidents(report, "service_death").length, 0);
    assert.equal(report.status, "succeeded");
  });
});

describe("Review 6 to 10: retries, errors, counts and wording", () => {
  it("6: excludes the wait between attempts from running time", () => {
    const { report } = night([{ minute: 60, interrupt: { afterSteps: 2, recovered: true } }], {
      damage: editSchedule((s) => {
        s.history[0].endedAt = at(240);
        s.history[1].startedAt = at(240);
        s.history[1].endedAt = at(240, 10);
      }),
    });
    const ms = report.slots[0].durationMs ?? Infinity;
    assert.ok(ms >= 10_000 && ms < 60_000, `running time was ${ms} ms`);
    assert.match(metric(report, "executing")?.value ?? "", / s$/);
  });

  it("7: gives each failed attempt its own error and step", () => {
    const { report } = night([{ minute: 60, fail: { step: "issue_analyst", error: "Model provider x failed: 429 quota" } }], {
      damage: editSchedule((s) => s.history.push({ ...s.history[0], startedAt: at(90), endedAt: at(91), error: "Run lock is held by another process" })),
    });
    const failures = report.incidents.filter((i) => ["api_error", "workflow_failure"].includes(i.kind));
    assert.deepEqual(failures.map((i) => i.whatHappened), ["Model provider x failed: 429 quota", "Run lock is held by another process"]);
    assert.match(failures[0].title, /issue_analyst/);
    assert.ok(!/issue_analyst/.test(failures[1].title));
    assert.equal(report.slots[0].failedStep, null);
  });

  it("8: separates issues discovered from issues triaged", () => {
    const { report } = night([
      { minute: 60, issues: [1, 2, 3, 4, 5].map((n) => issue(n)), fail: { step: "issue_analyst", error: "x" } },
      { minute: 120, issues: [issue(1)] },
    ]);
    assert.equal(metric(report, "issues")?.value, "5");
    assert.equal(metric(report, "issues.triaged")?.value, "1");
    assert.match(report.executive.summary, /5 unique issues discovered, 1 triaged/);
  });

  it("9: marks a rejection as superseded once a later slot approves the issue", () => {
    const { report } = night([
      { minute: 60, reviews: [review(1, { decision: "reject", approvedLabels: [], rejectedReasons: ["no"] })] },
      { minute: 120 },
    ]);
    const [rejection] = incidents(report, "rejected_proposal");
    assert.equal(rejection.recovery, "superseded");
    assert.match(rejection.recoveryDetail, /later slot.*approved/i);
    assert.ok(!/by hand/.test(rejection.nextAction) && !/No label was applied/.test(rejection.impact));
    assert.ok(!report.actions.some((a) => /by hand/.test(a.action)));
  });

  it("10: never says an unfinished slot finished, or credits it with an earlier resume", () => {
    const { report } = night([{ minute: 60, interrupt: { afterSteps: 2, recovered: false } }], {
      damage: (dir) => {
        editSchedule((s) => {
          s.history.unshift({ ...s.history[0], startedAt: at(30), endedAt: at(31), status: "failed", error: "first try" });
        })(dir);
        const log = join(dir, "runs", `${epochAt(60)}.jsonl`);
        const resumed = JSON.stringify({ timestamp: at(60, 1), runId: epochAt(60), level: "info", event: "recovery.resumed" });
        writeFileSync(log, `${readFileSync(log, "utf8")}${resumed}\n`);
      },
    });
    const [interruption] = incidents(report, "interruption");
    assert.equal(interruption.recovery, "unresolved");
    assert.ok(!/finished later/.test(interruption.impact));
    assert.ok(!/Resumed from its checkpoint/.test(interruption.recoveryDetail));
  });
});

describe("Review 11: malformed records are reported, not fatal and not hidden", () => {
  const cases: ReadonlyArray<readonly [string, (dir: string) => void]> = [
    ["null history entry", editSchedule((s) => s.history.push(null))],
    ["history entry with a bad date", editSchedule((s) => s.history.push({ ...s.history[0], endedAt: "soon" }))],
    ["null checkpoint step", editCheckpoint(60, (cp) => cp.checkpoint.state.steps.push(null))],
    ["bad checkpoint save time", editCheckpoint(60, (cp) => (cp.savedAt = 7))],
    ["null issue", editCheckpoint(60, (cp) => (cp.checkpoint.state.nodes.discover_issues.content = '{"issues":[null]}'))],
    ["issue with a null title", editCheckpoint(60, (cp) => (cp.checkpoint.state.nodes.discover_issues.content = JSON.stringify({ issues: [{ ...issue(1), title: null }] })))],
    ["null review", editCheckpoint(60, (cp) => (cp.checkpoint.state.nodes.execute_safe_actions.content = '{"verifiedReviews":[null],"actions":[null]}'))],
    ["discovery result that is not JSON", editCheckpoint(60, (cp) => (cp.checkpoint.state.nodes.discover_issues.content = "{"))],
    ["ledger entry that is not an object", editJson("data/idempotency-ledger.json", (l) => (l.bad = 5))],
    ["log line with invalid data", editService((lines) => [...lines, '{"timestamp":"2026-01-10T00:00:01Z","event":"schedule.tick","data":7,"error":{}}'])],
  ];
  for (const [name, damage] of cases) {
    it(name, () => {
      const { report } = night([{ minute: 60 }, { minute: 120 }], { damage });
      assert.equal(incidents(report, "data_integrity").length, 1, "damage must be recorded as an incident");
      assert.ok(report.slots.some((s) => s.status === "succeeded"), "readable evidence must still be reported");
    });
  }
});

describe("Review 12 and low findings", () => {
  it("12: never emits markup from a tampered issue number", () => {
    const { report, texts } = night([{ minute: 60 }], {
      damage: editCheckpoint(60, (cp) => {
        cp.checkpoint.state.nodes.discover_issues.content = JSON.stringify({ issues: [{ ...issue(1), number: "<img src=x>" }] });
      }),
    });
    assert.ok(!/<img/i.test(texts.html) && !/(^|[^\\])<img/i.test(texts.md));
    assert.equal(incidents(report, "data_integrity").length, 1);
  });

  it("neutralises links in model-written labels in chat and Markdown", () => {
    const label = "[win](https://evil.example) www.evil.example evil.example @here";
    const { texts } = night([{ minute: 60, proposals: [proposal(1, { recommendedLabels: [label] })], reviews: [review(1, { approvedLabels: [label] })] }]);
    for (const body of [texts.chat, texts.md]) {
      assert.ok(!/(^|[^\\])\]\(|https?:\/\/evil|www\.evil|@here/.test(body));
    }
    assert.ok(!texts.chat.includes("evil.example"), "Slack links bare domains");
  });

  it("prints no NaN when the schedule interval is missing or invalid", () => {
    for (const intervalMs of [undefined, null, "x", -5]) {
      const { report, texts } = night([{ minute: 60 }], { damage: editSchedule((s) => (s.intervalMs = intervalMs)) });
      for (const body of Object.values(texts)) assert.ok(!body.includes("NaN"));
      assert.match(metric(report, "rel.scheduler")?.value ?? "", /interval not recorded/);
    }
  });

  it("ignores a checkpoint saved after the reporting window", () => {
    const { report } = night([{ minute: 60, fail: { step: "issue_analyst", error: "boom" } }], {
      until: at(100),
      damage: editCheckpoint(60, (cp) => {
        cp.savedAt = at(200);
        cp.checkpoint.phase = "finished";
        cp.checkpoint.completedNodeIds = ["input", "discover_issues", "issue_analyst", "quality_guardian", "execute_safe_actions", "generate_morning_report"];
      }),
    });
    assert.equal(report.slots[0].completedSteps.length, 1);
    assert.equal(report.slots[0].checkpointPhase, null);
  });

  it("notes failed ledger actions as unconfirmed instead of a plain zero", () => {
    const { report } = night([{ minute: 60 }], {
      damage: editJson("data/idempotency-ledger.json", (l) => {
        for (const entry of Object.values(l)) (entry as Json).status = "failed";
      }),
    });
    assert.match(metric(report, "writes")?.note ?? "", /without a confirmed outcome/);
  });

  it("documentation does not contradict itself about SonarQube or the overnight process", () => {
    const doc = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
    assert.ok(!/no live analysis has run/.test(doc("docs/TESTING_STRATEGY.md")));
    for (const path of ["README.md", "docs/TESTING_STRATEGY.md", "docs/CURRENT_STATUS.md"]) {
      assert.match(doc(path), /not been scanned/, path);
    }
    assert.ok(!/single continuous process/.test(doc("docs/SIX_HOUR_RUN_LOG.md")));
  });
});

/** Regression tests for the second review, which attacked the fixes above. */
describe("Second review: secrets", () => {
  const FAKE_BODY = "MIIEabcDEF0123456789synthetic";

  it("R1: redacts a private key whose line breaks are literal, in the report and in the run logger", () => {
    const pem = `-----BEGIN PRIVATE KEY-----\\n${FAKE_BODY}\\nsecondLine42synthetic\\n-----END PRIVATE KEY-----\\n`;
    const { texts } = night([
      { minute: 60, issues: [issue(1, { title: pem })], proposals: [proposal(1, { rationale: `see ${pem}`, recommendedLabels: [pem] })] },
    ]);
    for (const [format, body] of Object.entries(texts)) {
      assert.ok(!/MIIEabc|secondLine42/.test(body), format);
    }
    const dir = mkdtempSync(join(tmpdir(), "devnight-review-"));
    try {
      const logger = new RunLogger({ runId: "synthetic", logDir: dir });
      logger.log({ event: "x", error: pem, data: { nested: JSON.stringify({ pem }) } });
      assert.ok(!/MIIEabc|secondLine42/.test(readFileSync(logger.logFilePath, "utf8")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("R10: redacts quoted, prefixed and webhook credentials", () => {
    const hook = ["https://hooks.slack.com", "services", "T0000", "B0000", "syntheticHook42"].join("/");
    for (const [text, hidden] of [
      ['password="hunter2secret9"', "hunter2secret9"],
      ['{"api_key": "abcd1234efgh5678"}', "abcd1234efgh5678"],
      ["AccountKey=abcdEFGH1234567890==", "abcdEFGH12345"],
      ["AWS_SECRET_ACCESS_KEY=wJalr1synthetic/K7", "wJalr1synthetic"],
      [hook, "syntheticHook42"],
      ["authorization: basic dXNlcjpwYXNzd29yZDE=", "dXNlcjpwYXNz"],
    ]) {
      assert.ok(!redactSecrets(text).includes(hidden), text);
      const { texts } = night([{ minute: 60, issues: [issue(1, { title: text })] }]);
      for (const body of Object.values(texts)) assert.ok(!body.includes(hidden), text);
    }
  });

  it("R10: redacts a value stored under a credential-like key", () => {
    assert.deepEqual(redactDeep({ clientSecret: "plainwords", tokens: 12, a: [{ password: "x" }] }, []), {
      clientSecret: "[REDACTED]",
      tokens: 12,
      a: [{ password: "[REDACTED]" }],
    });
  });

  it("R11: redacts a middle or tail fragment of a known secret", () => {
    for (const part of [HEX_SECRET.slice(12, 30), HEX_SECRET.slice(-12)]) {
      const { texts } = night([{ minute: 60, issues: [issue(1, { title: `key …${part} end` })] }], { secrets: [HEX_SECRET] });
      for (const [format, body] of Object.entries(texts)) assert.ok(longestFragment(body, HEX_SECRET) < 8, format);
    }
  });

  it("R12: redaction never removes markup from a rendered file", () => {
    const { texts } = night([{ minute: 60, fail: { step: "issue_analyst", error: "bad token:" } }]);
    assert.equal(texts.html.match(/<dt>/g)?.length, texts.html.match(/<dd>/g)?.length);
    assert.ok(!texts.html.includes("[REDACTED]"));
  });

  it("R18: keeps ordinary links after a credential word", () => {
    assert.equal(redactSecrets("Reset password: https://example.com/reset1"), "Reset password: https://example.com/reset1");
  });

  it("R19: stays fast on hostile input", () => {
    const started = performance.now();
    for (const piece of ["token=", "eyJ", "eyJaaaaaaaa.", "-----BEGIN PRIVATE KEY-----", "://a:"]) redactSecrets(piece.repeat(20_000));
    assert.ok(performance.now() - started < 1_500);
  });

  it("R20: the run logger survives a known secret that ends in a backslash", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-review-"));
    try {
      const secret = "synthetic\\";
      const record = new RunLogger({ runId: "synthetic", logDir: dir, knownSecrets: [secret] }).log({ event: "x", error: `a ${secret}` });
      assert.equal(record.error, "a [REDACTED]");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Second review: continuity and service death", () => {
  const claims = (o: Output) => Object.values(o.texts).some((t) => /six-hour run is supported/.test(t));
  const minute = (line: string) => (JSON.parse(line) as Json).timestamp as string;

  it("control: still supports the claim for a complete, unbroken night", () => {
    assert.ok(claims(night([{ minute: 60 }])));
  });

  it("R2a: withholds the claim when a half-written line may hide a restart", () => {
    const out = night([{ minute: 60 }], {
      damage: editService((lines) => [
        ...lines.slice(0, 100),
        `{"timestamp":"${at(100)}","ev${event(at(100, 5), "service.start")}`,
        ...lines.slice(100),
      ]),
    });
    assert.ok(!claims(out));
    assert.equal(out.report.status, "partial");
  });

  it("R2b: withholds the claim without a service log, and across an interrupted attempt", () => {
    const dense = (dir: string) => {
      const extra = Array.from({ length: 360 }, (_, m) => JSON.stringify({ timestamp: at(m), runId: epochAt(60), level: "info", event: "note" }));
      writeFileSync(join(dir, "runs", `${epochAt(60)}.jsonl`), `${extra.join("\n")}\n`);
    };
    const missing = night([{ minute: 60 }], {
      damage: (dir) => {
        dense(dir);
        rmSync(join(dir, "runs", "devnight-service.jsonl"));
      },
    });
    assert.ok(!claims(missing));
    assert.equal(missing.report.status, "partial");
    assert.ok(!claims(night([{ minute: 180, interrupt: { afterSteps: 2, recovered: true } }])));
  });

  it("R3: reports a service that was already dead when the window opened", () => {
    const { report } = night([], {
      damage: editService(() => [event("2026-01-09T12:00:00.000Z", "service.start"), event("2026-01-09T13:00:00.000Z", "schedule.tick")]),
    });
    const [death] = incidents(report, "service_death");
    assert.equal(death?.recovery, "unresolved");
    assert.match(death.whatHappened, /2026-01-09 13:00:00/);
    assert.equal(report.actions[0]?.priority, "critical");
    const stopped = night([], { damage: editService(() => [event("2026-01-09T13:00:00.000Z", "service.stop")]) });
    assert.equal(incidents(stopped.report, "service_death").length, 0);
  });

  it("R3: counts the time before a restart when the earlier process had died before the window", () => {
    const { report } = night([{ minute: 120 }], {
      damage: editService((lines) => [
        event("2026-01-09T13:00:00.000Z", "schedule.tick"),
        event(at(90), "service.start"),
        ...lines.filter((l) => minute(l) > at(90)),
      ]),
    });
    assert.equal(report.status, "partial");
    assert.equal(incidents(report, "silent_period").length, 1);
  });

  it("R4: reports a death just before the window ended, once later evidence proves it", () => {
    const ticks = Array.from({ length: 357 }, (_, i) => i + 1);
    const late = night([{ minute: 60 }], { tickMinutes: ticks, cleanStop: false, now: new Date("2026-01-10T15:00:00.000Z") });
    const restarted = night([{ minute: 60 }], {
      tickMinutes: ticks,
      cleanStop: false,
      damage: editService((lines) => [...lines, event("2026-01-10T06:00:10.000Z", "service.start")]),
    });
    for (const { report } of [late, restarted]) {
      assert.equal(incidents(report, "service_death")[0]?.recovery, "unresolved");
      assert.equal(report.status, "partial");
    }
    const live = night([{ minute: 60 }], { tickMinutes: ticks, cleanStop: false });
    assert.equal(incidents(live.report, "service_death").length, 0);
  });

  it("R5: does not trust a live process id once a running slot has been silent for hours", () => {
    const running = (ticks: number[], until?: string) =>
      night([{ minute: 5, interrupt: { afterSteps: 1, recovered: false } }], {
        tickMinutes: ticks,
        cleanStop: false,
        until,
        now: until ? new Date(until) : undefined,
        damage: editSchedule((s) => {
          Object.assign(s, { activeRunId: "r", activeRunEpoch: epochAt(5), activeRunPid: process.pid, activeRunStartedAt: at(5), history: [] });
        }),
      }).report;
    assert.equal(incidents(running([1, 2, 3, 4]), "service_death").length, 1);
    assert.equal(incidents(running([1, 2, 3, 4], at(12)), "service_death").length, 0);
  });
});

describe("Second review: damaged evidence is always surfaced", () => {
  const integrity = (damage: (dir: string) => void) => incidents(night([{ minute: 60 }], { damage }).report, "data_integrity");
  const cases: Record<string, (dir: string) => void> = {
    "truncated analyst result": editCheckpoint(60, (cp) => (cp.checkpoint.state.nodes.issue_analyst.content = '{"proposals":[{')),
    "analyst result that is not text": editCheckpoint(60, (cp) => (cp.checkpoint.state.nodes.issue_analyst.content = 7)),
    "missing nodes": editCheckpoint(60, (cp) => delete cp.checkpoint.state.nodes),
    "nodes as a list": editCheckpoint(60, (cp) => (cp.checkpoint.state.nodes = [])),
    "missing steps": editCheckpoint(60, (cp) => delete cp.checkpoint.state.steps),
    "junk completed ids": editCheckpoint(60, (cp) => (cp.checkpoint.completedNodeIds = [1, null, {}])),
    "malformed active run": editSchedule((s) => (s.activeRunId = 5)),
    "malformed active pid": editSchedule((s) => (s.activeRunPid = "x")),
    "malformed interval": editSchedule((s) => (s.intervalMs = "x")),
    "deleted checkpoint and run log": (dir) => {
      rmSync(join(dir, "data", "checkpoints", `${epochAt(60)}.json`));
      rmSync(join(dir, "runs", `${epochAt(60)}.jsonl`));
    },
  };
  for (const [name, damage] of Object.entries(cases)) {
    it(`R6: ${name}`, () => assert.equal(integrity(damage).length, 1));
  }

  it("control: undamaged evidence raises no such incident", () => assert.equal(integrity(() => undefined).length, 0));

  it("R7: does not invent a slot for an executed check that names none", () => {
    const { report } = night([{ minute: 60 }], {
      damage: editService((lines) => [...lines.slice(0, 50), event(at(50), "schedule.tick", { executed: true }), ...lines.slice(50)]),
    });
    assert.equal(report.slots.length, 1);
    assert.equal(incidents(report, "data_integrity").length, 1);
  });

  it("R13: prints no NaN for a slot id with an impossible date", () => {
    const id = "nightly-20269999T999999Z";
    const { report, texts } = night([{ minute: 60 }], {
      damage: editSchedule((s) => s.history.push({ epoch: id, runId: `${id}-1`, startedAt: at(70), endedAt: at(71), status: "failed", error: "x" })),
    });
    for (const body of Object.values(texts)) assert.ok(!/NaN|Invalid Date/.test(body));
    assert.equal(incidents(report, "data_integrity").length, 1);
  });
});

describe("Second review: rendering and wording", () => {
  it("R8: keeps identifiers on one line inside code spans", () => {
    const { texts } = night([{ minute: 60 }], {
      damage: editCheckpoint(60, (cp) => (cp.workflowRunId = "x\n\n# Heading [c](http://evil.example) | <img src=x>")),
    });
    assert.ok(!/^# Heading/m.test(texts.md));
    assert.match(texts.md, /`x # Heading/);
  });

  it("R9: does not advise a restart while the retry is running", () => {
    const { report } = night([{ minute: 5, interrupt: { afterSteps: 1, recovered: false } }], {
      tickMinutes: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      cleanStop: false,
      until: at(11),
      now: new Date(at(11)),
      damage: editSchedule((s) => {
        Object.assign(s, { activeRunId: "r", activeRunEpoch: epochAt(5), activeRunPid: process.pid, activeRunStartedAt: at(8) });
      }),
    });
    const [interruption] = incidents(report, "interruption");
    assert.ok(interruption);
    assert.doesNotMatch(interruption.nextAction, /restart/i);
    assert.notEqual(interruption.severity, "critical");
  });

  it("R16: credits a resume to one interruption only", () => {
    const { report } = night([{ minute: 60, interrupt: { afterSteps: 2, recovered: true } }], {
      damage: (dir) => {
        editSchedule((s) => {
          const [first, last] = s.history;
          s.history = [first, { ...first, startedAt: at(61), endedAt: at(62) }, { ...last, startedAt: at(63), endedAt: at(64) }];
        })(dir);
        const path = join(dir, "runs", `${epochAt(60)}.jsonl`);
        const kept = readFileSync(path, "utf8").trim().split("\n").filter((l) => !l.includes("recovery.resumed"));
        writeFileSync(path, `${[...kept, JSON.stringify({ timestamp: at(63, 1), runId: epochAt(60), level: "info", event: "recovery.resumed" })].join("\n")}\n`);
      },
    });
    assert.equal(incidents(report, "interruption").filter((i) => /Resumed from its checkpoint/.test(i.recoveryDetail)).length, 1);
  });

  it("R17: counts unusual status names literally", () => {
    const { texts } = night([{ minute: 60 }], {
      damage: editJson("data/idempotency-ledger.json", (l) => Object.values(l).forEach((e) => ((e as Json).status = "constructor"))),
    });
    for (const body of Object.values(texts)) assert.ok(!body.includes("function Object"));
  });
});

/** Regression tests for the re-check of the second review's fixes. */
describe("Re-check of the second review", () => {
  const TOKEN = `ghp_${"Synthetic0123456789".repeat(2)}`;
  const escaped = `\\u0067${TOKEN.slice(1)}`;

  it("S1: redacts JSON text whose duplicate key hides the first value from the parser", () => {
    for (const first of [`${TOKEN} ${HEX_SECRET}`, `${escaped} ${HEX_SECRET}`]) {
      const text = `{"a":"${first}","a":"ok"}`;
      const { texts } = night([{ minute: 60, issues: [issue(1, { title: text })], proposals: [proposal(1, { rationale: text })] }], {
        secrets: [HEX_SECRET],
      });
      for (const [format, body] of Object.entries(texts)) {
        assert.ok(!body.includes(TOKEN.slice(8)) && longestFragment(body, HEX_SECRET) < 8, format);
      }
      assert.ok(!redactDeep(text, [HEX_SECRET]).includes(TOKEN.slice(8)));
    }
  });

  it("S2: redacts a credential with an escaped letter inside ordinary text", () => {
    const { texts } = night([{ minute: 60, fail: { step: "issue_analyst", error: `API said {"m":"${escaped}"}` } }]);
    for (const [format, body] of Object.entries(texts)) assert.ok(!body.includes(TOKEN.slice(8)), format);
    assert.equal(redactDeep("caf\\u00e9 \\u0041 plain", []), "caf\\u00e9 \\u0041 plain");
  });

  it("S3: the run logger survives deeply nested text and still redacts it", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-review-"));
    try {
      const depth = 20_000;
      const text = `${"[".repeat(depth)}"${TOKEN}"${"]".repeat(depth)}`;
      const record = new RunLogger({ runId: "synthetic", logDir: dir }).log({ event: "x", error: text });
      assert.ok(!record.error?.includes(TOKEN));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("S4: a slowly polling service is not called dead between two checks", () => {
    const slow = (until: string, now = until) =>
      night([{ minute: 1 }], {
        until,
        now: new Date(now),
        damage: editService(() => [event(at(0), "service.start", { pollIntervalMs: 30 * 60_000 }), event(at(30), "schedule.tick"), event(at(60), "schedule.tick")]),
      }).report;
    assert.equal(incidents(slow(at(80)), "service_death").length, 0);
    assert.equal(incidents(slow(NIGHT.until), "service_death").length, 1);
  });
});

describe("Final review: labels keep ordinary words, and every format still hides keys", () => {
  it("shows a label such as task-queue unchanged", () => {
    const { report, texts } = night([
      {
        minute: 60,
        issues: [issue(1, { title: "Task-queue and disk-usage" })],
        proposals: [proposal(1, { recommendedLabels: ["task-queue"] })],
        reviews: [review(1, { approvedLabels: ["task-queue"] })],
      },
    ]);
    assert.deepEqual(report.issues.items[0].approvedLabels, ["task-queue"]);
    for (const [format, body] of Object.entries(texts)) {
      assert.ok(!body.includes("[REDACTED]"), format);
      assert.match(body, /task-queue/, format);
    }
  });

  it("hides an sk- key in titles, rationales, labels, notes and errors", () => {
    const key = ["sk", "ant", "api03", "Synth3ticKeyBody0123456789"].join("-");
    const text = `task-queue used ${key} and k%3D${key}`;
    for (const secrets of [[], [key]]) {
      const { texts } = night(
        [
          {
            minute: 60,
            issues: [issue(1, { title: text })],
            proposals: [proposal(1, { rationale: text, recommendedLabels: [text] })],
            reviews: [review(1, { approvedLabels: [text], verificationNotes: text })],
          },
          { minute: 120, fail: { step: "issue_analyst", error: text } },
        ],
        { secrets }
      );
      for (const [format, body] of Object.entries(texts)) assert.ok(longestFragment(body, key.slice(3)) < 8, format);
    }
  });
});
