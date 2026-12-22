import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IssueProposal } from "../../src/agents/issue-analyst.js";
import type { GuardianReview } from "../../src/agents/quality-guardian.js";
import type { GitHubIssue } from "../../src/github/issues.js";
import { WORKFLOW_STEPS } from "../../src/reports/overnight-report.js";

/** SYNTHETIC test data: writes the files a night would leave on disk, in the production formats. */
export const SYNTHETIC_NOTICE = "Built from a test fixture. No real run, issue or repository is shown.";
export const NIGHT = { since: "2026-01-10T00:00:00.000Z", until: "2026-01-10T06:00:00.000Z" } as const;
export const NIGHT_NOW = new Date("2026-01-10T06:00:30.000Z");

export function at(minute: number, second = 0): string {
  return new Date(Date.parse(NIGHT.since) + (minute * 60 + second) * 1000).toISOString();
}

export function epochAt(minute: number): string {
  return `nightly-${at(minute).replace(/[-:]/g, "").slice(0, 15)}Z`;
}

export function issue(number: number, over: Partial<GitHubIssue> = {}): GitHubIssue {
  return {
    number,
    title: `Synthetic issue ${number}`,
    body: "",
    state: "open",
    labels: [],
    author: "fixture",
    createdAt: at(0),
    updatedAt: at(0),
    url: `https://github.com/example/synthetic/issues/${number}`,
    ...over,
  };
}

export function proposal(issueNumber: number, over: Partial<IssueProposal> = {}): IssueProposal {
  return {
    issueNumber,
    issueType: "bug",
    priority: "P2",
    confidence: 0.9,
    recommendedLabels: ["bug"],
    duplicateOf: null,
    duplicateEvidence: null,
    proposedActions: ["apply_labels"],
    rationale: "Synthetic rationale.",
    needsHumanReview: false,
    ...over,
  };
}

export function review(issueNumber: number, over: Partial<GuardianReview> = {}): GuardianReview {
  return {
    issueNumber,
    decision: "approve",
    approvedLabels: ["bug"],
    approvedActions: ["apply_labels"],
    rejectedReasons: [],
    verificationNotes: "Synthetic verification.",
    ...over,
  };
}

export interface FixtureSlot {
  readonly minute: number;
  readonly issues?: readonly GitHubIssue[];
  readonly proposals?: readonly IssueProposal[];
  readonly reviews?: readonly GuardianReview[];
  /** Fails this step with this error. */
  readonly fail?: { readonly step: (typeof WORKFLOW_STEPS)[number]; readonly error: string };
  /** The process dies after this many steps; `recovered` adds a successful second attempt. */
  readonly interrupt?: { readonly afterSteps: number; readonly recovered: boolean };
  readonly analystContent?: string;
}

export interface FixtureOptions {
  readonly slots: readonly FixtureSlot[];
  /** Minutes at which the idle scheduler logged a check. Default: every minute of the night. */
  readonly tickMinutes?: readonly number[];
  readonly cleanStop?: boolean;
}

export function writeNight(dir: string, options: FixtureOptions): { readonly dataDir: string; readonly logDir: string } {
  const dataDir = join(dir, "data");
  const logDir = join(dir, "runs");
  for (const path of [join(dataDir, "checkpoints"), join(dataDir, "runs"), logDir]) {
    mkdirSync(path, { recursive: true });
  }
  const line = (records: readonly unknown[]) => records.map((r) => `${JSON.stringify(r)}\n`).join("");
  const history: unknown[] = [];
  const journal: unknown[] = [];
  const ledger: Record<string, unknown> = {};

  for (const slot of options.slots) {
    const runId = epochAt(slot.minute);
    const log = (second: number, event: string, extra: object = {}) => ({
      timestamp: at(slot.minute, second),
      runId,
      level: "info",
      event,
      ...extra,
    });
    const issues = slot.issues ?? [issue(1)];
    const proposals = slot.proposals ?? issues.map((i) => proposal(i.number));
    const reviews = slot.reviews ?? proposals.map((p) => review(p.issueNumber));
    const actions = reviews.map((r) => ({
      issueNumber: r.issueNumber,
      status: r.decision === "approve" ? "dry_run" : "rejected",
      labels: r.approvedLabels,
      reason: "Synthetic action.",
    }));
    const contents: Record<string, string> = {
      discover_issues: JSON.stringify({ issues, availableLabels: [], duplicateCandidatesByIssue: {} }),
      issue_analyst: slot.analystContent ?? JSON.stringify({ proposals }),
      quality_guardian: JSON.stringify({ reviews }),
      execute_safe_actions: JSON.stringify({ verifiedReviews: reviews, actions }),
      generate_morning_report: "{}",
    };
    const stop = slot.fail
      ? WORKFLOW_STEPS.indexOf(slot.fail.step)
      : slot.interrupt && !slot.interrupt.recovered
        ? slot.interrupt.afterSteps
        : WORKFLOW_STEPS.length;
    const done = WORKFLOW_STEPS.slice(0, stop);
    const finished = stop === WORKFLOW_STEPS.length;

    const steps: object[] = done.map((nodeId, i) => ({
      nodeId,
      status: "succeeded",
      startedAt: at(slot.minute, i * 2),
      endedAt: at(slot.minute, i * 2 + 1),
    }));
    if (slot.fail) {
      steps.push({ nodeId: slot.fail.step, status: "failed", error: slot.fail.error, startedAt: at(slot.minute, 11), endedAt: at(slot.minute, 12) });
    }
    writeFileSync(
      join(dataDir, "checkpoints", `${runId}.json`),
      JSON.stringify({
        version: 1,
        runId,
        workflowRunId: `workflow_synthetic_${slot.minute}`,
        savedAt: at(slot.minute, 14),
        input: { maxIssues: 25 },
        checkpoint: {
          id: `cp-${slot.minute}`,
          phase: finished ? "finished" : slot.fail ? "failed" : "after_superstep",
          superstep: stop,
          completedNodeIds: ["input", ...done],
          nextNodeIds: [],
          state: {
            input: { maxIssues: 25 },
            nodes: Object.fromEntries(done.map((s) => [s, { content: contents[s] }])),
            steps,
          },
        },
      })
    );
    writeFileSync(
      join(logDir, `${runId}.jsonl`),
      line([
        log(0, "run.start", { data: { model: "synthetic:model", dryRun: true, repository: "example/synthetic" } }),
        ...done.map((_, i) => log(i + 1, "checkpoint.created", { data: { completedNodeIds: ["input", ...done.slice(0, i + 1)] } })),
        ...(slot.interrupt?.recovered ? [log(8, "recovery.resumed")] : []),
        ...(slot.fail ? [log(13, "run.failed", { level: "error", error: `${slot.fail.step}: ${slot.fail.error}` })] : []),
      ])
    );
    writeFileSync(
      join(dataDir, "runs", `${runId}.json`),
      JSON.stringify({ runId, status: finished ? "completed" : "running", completedSteps: done })
    );
    for (const node of done.filter((s) => !["issue_analyst", "quality_guardian"].includes(s))) {
      const base = { taskId: runId, stepId: `step-${node}`, input: { nodeId: node, attempt: 1 } };
      journal.push({ ...base, status: "started" }, { ...base, status: "succeeded" });
    }
    if (done.includes("execute_safe_actions")) {
      for (const r of reviews.filter((x) => x.decision === "approve")) {
        ledger[`${runId}#${r.issueNumber}`] = { runId, action: "apply_labels", status: "succeeded", result: { status: "dry_run", labels: r.approvedLabels } };
      }
    }
    const attempt = { epoch: runId, runId: `${runId}-1`, startedAt: at(slot.minute), endedAt: at(slot.minute, 15) };
    if (slot.interrupt) {
      history.push({ ...attempt, endedAt: at(slot.minute, 7), status: "interrupted", error: "Owner process 1 exited before completing the run." });
    }
    if (slot.fail) {
      history.push({ ...attempt, status: "failed", error: `Run ${runId} failed: ${slot.fail.step}: ${slot.fail.error}` });
    } else if (finished) {
      history.push({ ...attempt, status: "succeeded" });
    }
  }

  const ticks = options.tickMinutes ?? Array.from({ length: 359 }, (_, i) => i + 1);
  const service = (timestamp: string, event: string, data: object) => ({ timestamp, runId: "devnight-service", level: "info", event, data });
  writeFileSync(
    join(logDir, "devnight-service.jsonl"),
    line([
      service(at(0), "service.start", { pollIntervalMs: 60_000, dryRun: true, repository: "example/synthetic", health: { rssBytes: 100_000_000 } }),
      ...ticks.map((m) => service(at(m, 30), "schedule.tick", { executed: false, health: { rssBytes: 120_000_000 } })),
      ...(options.cleanStop === false ? [] : [service(at((ticks.at(-1) ?? 0) + 1), "service.stop", {})]),
    ])
  );
  writeFileSync(
    join(dataDir, "schedule-state.json"),
    JSON.stringify({ lastRunAt: null, activeRunId: null, timeZone: "UTC", intervalMs: 3_600_000, history })
  );
  writeFileSync(join(dataDir, "tool-journal.jsonl"), line(journal));
  writeFileSync(join(dataDir, "idempotency-ledger.json"), JSON.stringify(ledger));
  return { dataDir, logDir };
}
