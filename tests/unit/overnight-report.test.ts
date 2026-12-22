import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateOvernightReport, type SavedOvernightReport } from "../../src/reports/generate.js";
import type { OvernightReport } from "../../src/reports/overnight-report.js";
import { escapeHtml } from "../../src/reports/render-html.js";
import { CHAT_MAX_CHARS, escapeMarkdown } from "../../src/reports/render-text.js";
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
} from "../fixtures/overnight-fixture.js";

interface Night {
  readonly dir: string;
  readonly saved: SavedOvernightReport;
  readonly report: OvernightReport;
  readonly md: string;
  readonly html: string;
  readonly chat: string;
  readonly json: string;
}

function withNight(
  options: FixtureOptions,
  check: (night: Night) => void,
  extra: { readonly secrets?: string[]; readonly damage?: (dir: string) => void } = {}
): void {
  const dir = mkdtempSync(join(tmpdir(), "devnight-overnight-"));
  try {
    const dirs = writeNight(dir, options);
    extra.damage?.(dir);
    const saved = generateOvernightReport({
      ...dirs,
      ...NIGHT,
      outputDir: join(dir, "out"),
      now: NIGHT_NOW,
      knownSecrets: extra.secrets,
      syntheticNotice: SYNTHETIC_NOTICE,
    });
    const read = (path: string) => readFileSync(path, "utf8");
    check({
      dir,
      saved,
      report: saved.report,
      md: read(saved.markdownPath),
      html: read(saved.htmlPath),
      chat: read(saved.chatPath),
      json: read(saved.jsonPath),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const value = (report: OvernightReport, id: string) =>
  [...report.executive.metrics, ...report.reliability, ...report.issues.metrics, ...report.agents.flatMap((a) => a.metrics)].find(
    (m) => m.id === id
  );
const API_FAILURE = { step: "issue_analyst", error: "Model provider synthetic:model failed: 429 quota exceeded" } as const;

describe("Overnight report: run outcomes", () => {
  it("reports a successful night, with figures that match the execution data", () => {
    withNight({ slots: [{ minute: 60 }, { minute: 120 }] }, ({ report }) => {
      assert.equal(report.status, "succeeded");
      assert.equal(value(report, "slots")?.value, "2 of 2");
      assert.equal(value(report, "decisions")?.value, "2");
      assert.equal(value(report, "issues")?.value, "1", "one issue seen twice is one unique issue");
      assert.equal(value(report, "writes")?.value, "0");
      assert.equal(value(report, "rel.duplicates")?.value, "0");
      assert.equal(value(report, "rel.journal")?.value, "12 records, 0 without an outcome");
      assert.equal(value(report, "rel.ledger")?.value, "2 succeeded");
      assert.equal(value(report, "analyst.completed")?.value, "2");
      assert.equal(report.incidents.length, 0);
      assert.equal(report.slots[0].durationMs, 15_000);
      assert.match(report.issues.items[0].awaitingHuman ?? "", /dry-run/);
    });
  });

  it("reports a failed night as failed, with cause, impact and a critical action", () => {
    withNight({ slots: [{ minute: 60, fail: API_FAILURE }] }, ({ report, md, html, chat }) => {
      assert.equal(report.status, "failed");
      const [incident] = report.incidents;
      assert.equal(incident.kind, "api_error");
      assert.equal(incident.severity, "critical");
      assert.equal(incident.recovery, "unresolved");
      assert.equal(incident.whatHappened, API_FAILURE.error);
      assert.match(incident.impact, /1 of 5/);
      assert.match(incident.when, /2026-01-10 01:00:15 UTC/);
      assert.equal(report.actions[0].priority, "critical");
      assert.equal(value(report, "analyst.errors")?.value, "1");
      for (const text of [md, html, chat]) {
        assert.match(text, /No slot succeeded \(1 failed\)/);
      }
      assert.ok(report.incidents.some((i) => i.kind === "state_mismatch"), "stale 'running' state file is surfaced");
    });
  });

  it("reports a partly completed night and says the failed slot itself never finished", () => {
    withNight({ slots: [{ minute: 60, fail: API_FAILURE }, { minute: 120 }] }, ({ report }) => {
      assert.equal(report.status, "partial");
      assert.equal(report.executive.headline, "1 of 2 slots succeeded");
      assert.equal(report.incidents[0].recovery, "later_slot_succeeded");
      assert.match(report.incidents[0].recoveryDetail, /never completed/);
    });
  });

  it("reports an interrupted night without inventing a cause", () => {
    withNight({ slots: [{ minute: 60, interrupt: { afterSteps: 2, recovered: false } }] }, ({ report }) => {
      assert.equal(report.status, "interrupted");
      const incident = report.incidents.find((i) => i.kind === "interruption");
      assert.equal(incident?.recovery, "unresolved");
      assert.match(incident?.whatHappened ?? "", /cause of the exit was not recorded/);
      assert.equal(report.slots[0].completedSteps.length, 2);
    });
  });

  it("reports an interruption that was recovered, counting the retry and the resume", () => {
    withNight({ slots: [{ minute: 60, interrupt: { afterSteps: 2, recovered: true } }] }, ({ report }) => {
      assert.equal(report.status, "succeeded");
      assert.equal(report.slots[0].attempts, 2);
      assert.equal(value(report, "omega.retries")?.value, "1");
      assert.equal(value(report, "omega.resumes")?.value, "1");
      assert.equal(report.incidents.find((i) => i.kind === "interruption")?.recovery, "recovered");
    });
  });

  it("classifies output that fails validation as invalid model output", () => {
    withNight(
      {
        slots: [
          {
            minute: 60,
            analystContent: '{"proposals":[{"issueNumber":1,"issueType":"bug","priority":"P2","confidence":0.9}]}',
            fail: { step: "execute_safe_actions", error: "Invalid recommendedLabels for issue #1." },
          },
        ],
      },
      ({ report }) => {
        assert.equal(report.incidents[0].kind, "invalid_model_output");
        assert.equal(value(report, "analyst.invalid")?.value, "1");
        assert.equal(value(report, "analyst.proposals")?.value, "0");
      }
    );
  });

  it("lists rejected and human-review proposals as work for a person", () => {
    const issues = [1, 2, 3].map((n) => issue(n));
    withNight(
      {
        slots: [
          {
            minute: 60,
            issues,
            proposals: [proposal(1, { priority: "P0" }), proposal(2), proposal(3)],
            reviews: [
              review(1, { decision: "needs_human_review", approvedLabels: [] }),
              review(2, { decision: "reject", approvedLabels: [], rejectedReasons: ["Label does not exist."] }),
              review(3),
            ],
          },
        ],
      },
      ({ report }) => {
        assert.equal(value(report, "guardian.human")?.value, "1");
        assert.equal(value(report, "guardian.rejected")?.value, "1");
        assert.equal(value(report, "guardian.approved")?.value, "1");
        assert.equal(report.incidents.find((i) => i.kind === "rejected_proposal")?.whatHappened, "Label does not exist.");
        assert.equal(report.actions[0].priority, "critical");
        assert.match(report.actions[0].action, /issue #1/);
        assert.deepEqual(report.issues.byPriority, { P0: 1, P2: 2 });
      }
    );
  });
});

describe("Overnight report: runtime honesty", () => {
  it("separates elapsed time from observed activity and flags late slots", () => {
    // Alive for minutes 0-60 and 300-359: a five-hour span with a four-hour hole.
    const tickMinutes = [...Array.from({ length: 60 }, (_, i) => i + 1), ...Array.from({ length: 60 }, (_, i) => i + 300)];
    withNight({ slots: [{ minute: 30 }], tickMinutes }, ({ report, md, html, chat }) => {
      const silent = report.coverage.segments.filter((s) => s.kind === "silent");
      assert.equal(silent.length, 1);
      assert.equal(silent[0].from, at(60, 30));
      assert.equal(silent[0].to, at(300, 30));
      assert.equal(value(report, "elapsed")?.value, "6 h 0 min");
      assert.equal(value(report, "observed")?.value, "2 h 0 min");
      assert.equal(report.incidents[0].kind, "silent_period");
      for (const text of [md, html]) {
        assert.match(text, /does not show a continuous six-hour run/);
      }
      assert.match(chat, /logs cover only 2 h 0 min of 6 h 0 min/);
    });
  });

  it("supports a six-hour claim only when the records are continuous for six hours", () => {
    withNight({ slots: [{ minute: 60 }] }, ({ report }) => {
      assert.equal(report.coverage.longestObservedMs, 6 * 60 * 60 * 1000);
      assert.match(report.executive.summary, /six-hour run is supported/);
    });
    withNight({ slots: [{ minute: 60 }], tickMinutes: Array.from({ length: 357 }, (_, i) => i + 1) }, ({ report }) => {
      assert.match(report.executive.summary, /does not show a continuous six-hour run/);
    });
  });

  it("flags a session that ended without a recorded stop, inside the window or just at its end", () => {
    withNight({ slots: [{ minute: 60 }], cleanStop: false, tickMinutes: [1, 2, 3] }, ({ report }) => {
      assert.ok(report.incidents.some((i) => i.kind === "service_death"));
    });
    withNight({ slots: [{ minute: 60 }], cleanStop: false, tickMinutes: Array.from({ length: 356 }, (_, i) => i + 1) }, ({ report }) => {
      assert.ok(report.incidents.some((i) => i.kind === "service_death" || i.kind === "unclean_shutdown"));
    });
  });
});

describe("Overnight report: missing and damaged data", () => {
  it("reports an empty window and missing files as unavailable, not as zero or success", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-empty-"));
    try {
      const { report, htmlPath } = generateOvernightReport({
        dataDir: join(dir, "no-data"),
        logDir: join(dir, "no-runs"),
        outputDir: join(dir, "out"),
        ...NIGHT,
        now: NIGHT_NOW,
      });
      assert.equal(report.status, "no_data");
      assert.equal(value(report, "issues")?.basis, "unavailable");
      assert.equal(value(report, "elapsed")?.value, "Not recorded");
      assert.equal(value(report, "rel.ledger")?.basis, "unavailable");
      assert.equal(value(report, "rel.scheduler")?.basis, "unavailable");
      assert.match(readFileSync(htmlPath, "utf8"), /No slots ran in this window/);
      assert.deepEqual(readdirSync(dir), ["out"], "the collector must not create data folders");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports an empty issue list as a measured zero", () => {
    withNight({ slots: [{ minute: 60, issues: [] }] }, ({ report }) => {
      assert.deepEqual([value(report, "issues")?.value, value(report, "issues")?.basis], ["0", "measured"]);
      assert.match(report.executive.summary, /No open issues were found/);
    });
  });

  it("keeps readable lines from a truncated log and reports the damage", () => {
    withNight(
      { slots: [{ minute: 60 }] },
      ({ report }) => {
        const incident = report.incidents.find((i) => i.kind === "data_integrity");
        assert.match(incident?.whatHappened ?? "", /1 unreadable line/);
        assert.equal(value(report, "slots")?.value, "1 of 1");
        assert.equal(value(report, "analyst.attempted")?.basis, "unavailable");
        assert.equal(value(report, "issues")?.basis, "unavailable");
      },
      {
        damage: (dir) => {
          const log = join(dir, "runs", `${epochAt(60)}.jsonl`);
          writeFileSync(log, `${readFileSync(log, "utf8")}{"timestamp":"2026-01`);
          writeFileSync(join(dir, "data", "checkpoints", `${epochAt(60)}.json`), "{ broken");
        },
      }
    );
  });

  it("survives a corrupt scheduler state by using the run log and checkpoint", () => {
    withNight(
      { slots: [{ minute: 60, fail: API_FAILURE }] },
      ({ report }) => {
        assert.equal(report.status, "failed");
        assert.equal(value(report, "omega.retries")?.basis, "unavailable");
      },
      { damage: (dir) => writeFileSync(join(dir, "data", "schedule-state.json"), "[]") }
    );
  });

  it("rejects an invalid window", () => {
    assert.throws(
      () => generateOvernightReport({ dataDir: "x", logDir: "x", outputDir: "x", since: NIGHT.until, until: NIGHT.since }),
      /window is invalid/
    );
  });
});

describe("Overnight report: output safety and consistency", () => {
  it("prints identical figures in every format and labels synthetic data in all of them", () => {
    withNight({ slots: [{ minute: 60, fail: API_FAILURE }, { minute: 120 }] }, ({ report, md, html, chat, json }) => {
      assert.deepEqual(JSON.parse(json), JSON.parse(JSON.stringify(report)));
      const everywhere = [...report.executive.metrics, ...report.reliability, ...report.issues.metrics, ...report.agents.flatMap((a) => a.metrics)];
      for (const m of everywhere) {
        assert.ok(md.includes(`| ${escapeMarkdown(m.label)} | ${escapeMarkdown(m.value)} |`), `Markdown: ${m.id}`);
        assert.ok(html.includes(`<dd>${escapeHtml(m.value)}</dd>`), `HTML: ${m.id}`);
      }
      for (const id of ["slots", "elapsed", "observed", "longest", "issues", "decisions", "incidents", "writes"]) {
        const m = report.executive.metrics.find((x) => x.id === id)!;
        assert.ok(chat.includes(`${m.label}: ${m.value}`), `chat: ${id}`);
      }
      for (const incident of report.incidents) {
        assert.ok(md.includes(escapeMarkdown(incident.title)) && html.includes(escapeHtml(incident.title)));
      }
      for (const text of [md, html, chat, json]) {
        assert.ok(text.includes(SYNTHETIC_NOTICE));
      }
    });
  });

  it("gives every incident and action evidence to trace", () => {
    withNight({ slots: [{ minute: 60, fail: API_FAILURE }, { minute: 120 }], cleanStop: false, tickMinutes: [1] }, ({ report }) => {
      assert.ok(report.actions.length > 0);
      for (const item of [...report.incidents, ...report.actions]) {
        assert.ok(item.evidence.length > 0);
      }
    });
  });

  it("redacts secrets in every format, including ones that need escaping", () => {
    const quoted = 'p@ss"word<&\\1';
    const pattern = "ghp_SyntheticSecret000000000001";
    withNight(
      {
        slots: [
          { minute: 60, issues: [issue(1, { title: `Leak ${quoted} and ${pattern}` })] },
          { minute: 120, fail: { step: "issue_analyst", error: `Model provider x failed: 401 key ${quoted} Bearer abc.def.ghi` } },
        ],
      },
      ({ md, html, chat, json }) => {
        for (const text of [md, html, chat, json]) {
          for (const form of [quoted, escapeHtml(quoted), escapeMarkdown(quoted), JSON.stringify(quoted).slice(1, -1), pattern, "abc.def.ghi"]) {
            assert.ok(!text.includes(form), `leaked: ${form}`);
          }
        }
        assert.match(json, /\[REDACTED\]/);
      },
      { secrets: [quoted] }
    );
  });

  it("escapes hostile issue content and refuses non-GitHub links", () => {
    const title = `<script>alert(1)</script><img src=x onerror=alert(2)> [click](javascript:x) @everyone | a`;
    withNight(
      { slots: [{ minute: 60, issues: [issue(1, { title, url: `javascript:alert(1)//"onclick="x` })] }] },
      ({ report, html, md, chat }) => {
        assert.ok(!/<script|<img|href="javascript|onclick="x/i.test(html));
        assert.ok(html.includes("&lt;script&gt;"));
        assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
        assert.ok(!/<(link|script|iframe)|src=["']?http|url\(/i.test(html), "dashboard must be self-contained");
        assert.equal(report.issues.items[0].url, null);
        assert.ok(!md.includes("[click]("));
        assert.ok(!/(^|[^\\])<script/.test(md));
        assert.ok(!md.includes("@everyone") && !chat.includes("@everyone"));
      }
    );
  });

  it("keeps the chat summary within Discord's message limit", () => {
    const slots = Array.from({ length: 12 }, (_, i) => ({ minute: 10 + i * 20, fail: { step: "issue_analyst" as const, error: "x".repeat(900) } }));
    withNight({ slots }, ({ chat }) => assert.ok(chat.length <= CHAT_MAX_CHARS + 1));
  });

  it("marks weak text overlap as inferred and keeps it apart from duplicate candidates", () => {
    const issues = [
      issue(1, { title: "Login page rejects valid email address", body: "Validation blocks users" }),
      issue(2, { title: "Login page layout broken", body: "Buttons overlap header" }),
    ];
    withNight({ slots: [{ minute: 60, issues }] }, ({ report }) => {
      assert.equal(value(report, "issues.related")?.basis, "inferred");
      assert.equal(report.issues.items[0].possiblyRelated[0]?.issueNumber, 2);
      assert.equal(report.issues.items[0].duplicateCandidates.length, 0);
    });
  });

  it("never changes the evidence it reads", () => {
    const hash = (dir: string): string[] =>
      readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => join(e.parentPath, e.name))
        .sort()
        .map((p) => `${p}:${createHash("sha256").update(readFileSync(p)).digest("hex")}`);
    const dir = mkdtempSync(join(tmpdir(), "devnight-readonly-"));
    try {
      const dirs = writeNight(dir, { slots: [{ minute: 60 }, { minute: 120, fail: API_FAILURE }] });
      const before = [...hash(dirs.dataDir), ...hash(dirs.logDir)];
      generateOvernightReport({ ...dirs, ...NIGHT, outputDir: join(dir, "out"), now: NIGHT_NOW });
      assert.deepEqual([...hash(dirs.dataDir), ...hash(dirs.logDir)], before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
