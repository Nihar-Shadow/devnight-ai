import {
  parseAnalystProposals,
  type IssuePriority,
  type IssueProposal,
} from "../agents/issue-analyst.js";
import {
  GUARDIAN_DECISIONS,
  parseGuardianReviews,
  type GuardianDecision,
  type GuardianReview,
} from "../agents/quality-guardian.js";
import { createDuplicateFinder, type DuplicateCandidate } from "../github/duplicates.js";
import type { GitHubIssue } from "../github/issues.js";
import type { LabelApplicationResult } from "../github/labels.js";
import type { RunLogRecord } from "../logging/run-logger.js";
import type { OvernightEvidence, RunEvidence, SourceStatus } from "./evidence.js";

export const OVERNIGHT_REPORT_VERSION = 1 as const;

/** measured: read or counted from saved records. inferred: a rule-based judgement. unavailable: never recorded. */
export type Basis = "measured" | "inferred" | "unavailable";
export type RunStatus = "succeeded" | "failed" | "interrupted" | "running" | "unknown";
export type OverallStatus = "succeeded" | "partial" | "failed" | "interrupted" | "in_progress" | "no_data";
export type Severity = "critical" | "high" | "medium" | "low";
export type RecoveryStatus = "recovered" | "later_slot_succeeded" | "superseded" | "contained" | "unresolved";

export interface Metric {
  readonly id: string;
  readonly label: string;
  /** Display text. Every format prints this same string, so figures cannot drift between formats. */
  readonly value: string;
  readonly basis: Basis;
  readonly note?: string;
}

export interface Incident {
  readonly id: string;
  readonly kind:
    | "api_error"
    | "invalid_model_output"
    | "workflow_failure"
    | "interruption"
    | "rejected_proposal"
    | "silent_period"
    | "service_death"
    | "unclean_shutdown"
    | "service_error"
    | "data_integrity"
    | "state_mismatch";
  readonly severity: Severity;
  readonly title: string;
  readonly whatHappened: string;
  readonly when: string;
  readonly impact: string;
  readonly recovery: RecoveryStatus;
  readonly recoveryDetail: string;
  /** Always a rule-based recommendation, never a measured fact. */
  readonly nextAction: string;
  readonly evidence: readonly string[];
}

export interface AgentReport {
  readonly name: string;
  readonly role: string;
  readonly metrics: readonly Metric[];
  readonly evidence: readonly string[];
}

export interface SlotReport {
  readonly runId: string;
  readonly status: RunStatus;
  readonly scheduledFor: string | null;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  /** Time inside attempts. Waits between attempts are not included. */
  readonly durationMs: number | null;
  readonly startDelayMs: number | null;
  readonly attempts: number;
  readonly completedSteps: readonly string[];
  readonly failedStep: string | null;
  readonly model: string | null;
  readonly checkpointPhase: string | null;
  readonly checkpointSavedAt: string | null;
  readonly workflowRunId: string | null;
}

export interface IssueReport {
  readonly number: number;
  readonly title: string;
  readonly url: string | null;
  readonly type: string | null;
  readonly priority: IssuePriority | null;
  readonly confidence: number | null;
  /** Labels in the latest valid Analyst proposal, whatever happened to them. */
  readonly proposedLabels: readonly string[];
  /** Labels the Guardian approved in its latest decision. Empty unless that decision is an approval. */
  readonly approvedLabels: readonly string[];
  /** Labels in the proposal that the latest decision rejected. */
  readonly rejectedLabels: readonly string[];
  /** Proposed labels with no approval or rejection: sent to a person, or never reviewed. */
  readonly pendingLabels: readonly string[];
  /** The slot whose verified decision is shown. */
  readonly decidedIn: string | null;
  readonly rationale: string | null;
  readonly timesReviewed: number;
  readonly decision: GuardianDecision | null;
  readonly decisionNotes: string | null;
  readonly actionStatus: LabelApplicationResult["status"] | null;
  readonly duplicateCandidates: readonly DuplicateCandidate[];
  /** Weaker text overlap computed by this report, not by an agent. */
  readonly possiblyRelated: readonly DuplicateCandidate[];
  readonly awaitingHuman: string | null;
  readonly evidence: string;
}

export interface CoverageSegment {
  /** lost: from the last record of a service that never logged a stop to the end of the window. */
  readonly kind: "observed" | "silent" | "stopped" | "lost";
  readonly from: string;
  readonly to: string;
  readonly durationMs: number;
}

export interface MorningAction {
  readonly priority: Severity;
  readonly action: string;
  readonly reason: string;
  readonly basis: "inferred";
  readonly evidence: readonly string[];
}

export interface OvernightReport {
  readonly schemaVersion: typeof OVERNIGHT_REPORT_VERSION;
  readonly reportId: string;
  /** Set only for reports built from test fixtures; printed prominently in every format. */
  readonly syntheticNotice: string | null;
  readonly generatedAt: string;
  readonly window: { readonly since: string; readonly until: string };
  readonly repository: string | null;
  readonly mode: string;
  readonly status: OverallStatus;
  readonly executive: {
    readonly headline: string;
    readonly summary: string;
    readonly mostImportantFinding: string;
    readonly unresolvedProblem: string;
    readonly metrics: readonly Metric[];
  };
  readonly coverage: {
    readonly evidenceStart: string | null;
    readonly evidenceEnd: string | null;
    readonly elapsedMs: number | null;
    readonly observedMs: number | null;
    readonly longestObservedMs: number | null;
    /** False when slots ran but the service log is missing, empty or damaged: a restart could go unseen. */
    readonly serviceLogComplete: boolean;
    readonly silenceThresholdMs: number;
    readonly segments: readonly CoverageSegment[];
  };
  readonly slots: readonly SlotReport[];
  readonly agents: readonly AgentReport[];
  readonly issues: {
    readonly metrics: readonly Metric[];
    readonly byType: Readonly<Record<string, number>>;
    readonly byPriority: Readonly<Record<string, number>>;
    readonly items: readonly IssueReport[];
  };
  readonly incidents: readonly Incident[];
  readonly reliability: readonly Metric[];
  readonly actions: readonly MorningAction[];
  readonly notRecorded: readonly string[];
  readonly audit: {
    readonly runIds: readonly string[];
    readonly sources: readonly SourceStatus[];
  };
}

export const WORKFLOW_STEPS = [
  "discover_issues",
  "issue_analyst",
  "quality_guardian",
  "execute_safe_actions",
  "generate_morning_report",
] as const;

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const DEFAULT_POLL_MS = 60_000;
const MIN_SILENCE_MS = 120_000;
/** However slowly the service is set to poll, records further apart than this never prove it was running. */
const MAX_SILENCE_MS = 15 * 60_000;
const RELATED_MIN_SCORE = 0.12;
const SEVERITY_ORDER: readonly Severity[] = ["critical", "high", "medium", "low"];
const PRIORITY_SEVERITY: Readonly<Record<IssuePriority, Severity>> = {
  P0: "critical",
  P1: "high",
  P2: "medium",
  P3: "low",
};

export function formatDuration(ms: number): string {
  if (ms < 60_000) {
    return `${(Math.floor(ms / 100) / 10).toFixed(1)} s`;
  }
  const minutes = Math.floor(ms / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function formatTime(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function clip(text: string, max = 280): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function measured(id: string, label: string, value: string | number, note?: string): Metric {
  return { id, label, value: String(value), basis: "measured", ...(note ? { note } : {}) };
}

function unavailable(id: string, label: string, note: string): Metric {
  return { id, label, value: "Not recorded", basis: "unavailable", note };
}

interface StepRecord {
  readonly nodeId: string;
  readonly status: string;
  readonly startedAt?: string;
  readonly endedAt?: string;
  readonly error?: string;
}

interface AttemptFailure {
  readonly when: string | null;
  readonly step: string | null;
  readonly error: string;
}

/** One slot's evidence, interpreted once and reused by every section. */
interface RunFacts {
  readonly evidence: RunEvidence;
  readonly slot: SlotReport;
  readonly steps: readonly StepRecord[];
  readonly stepsKnown: boolean;
  readonly failures: readonly AttemptFailure[];
  /** Malformed parts of this slot's evidence that were left out. */
  readonly problems: readonly string[];
  readonly discovered: readonly GitHubIssue[] | null;
  readonly maxIssues: number | null;
  readonly storedDuplicates: Readonly<Record<number, readonly DuplicateCandidate[]>>;
  readonly proposals: readonly IssueProposal[] | null;
  readonly proposalsError: string | null;
  readonly guardianError: string | null;
  readonly reviews: readonly GuardianReview[];
  readonly actions: readonly LabelApplicationResult[];
}

function nodeContent(run: RunEvidence, nodeId: string): string | undefined {
  const nodes = (run.checkpoint?.checkpoint.state as { nodes?: Record<string, unknown> } | undefined)?.nodes;
  const node = nodes?.[nodeId] as { content?: unknown } | undefined;
  return typeof node?.content === "string" ? node.content : undefined;
}

function tryParse<T>(parse: () => T): { readonly value: T | null; readonly error: string | null } {
  try {
    return { value: parse(), error: null };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : String(error) };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIssueNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isIssue(value: unknown): value is GitHubIssue {
  return isRecord(value) && isIssueNumber(value.number) && typeof value.title === "string" && typeof value.body === "string";
}

function isAction(value: unknown): value is LabelApplicationResult {
  return (
    isRecord(value) &&
    isIssueNumber(value.issueNumber) &&
    ["dry_run", "rejected", "applied"].includes(String(value.status)) &&
    isStrings(value.labels) &&
    typeof value.reason === "string"
  );
}

function isDuplicate(value: unknown): value is DuplicateCandidate {
  return isRecord(value) && isIssueNumber(value.issueNumber) && typeof value.score === "number" && isStrings(value.sharedKeywords);
}

function isReview(value: unknown): value is GuardianReview {
  return (
    isRecord(value) &&
    isIssueNumber(value.issueNumber) &&
    tryParse(() => parseGuardianReviews(JSON.stringify({ reviews: [value] }))).error === null
  );
}

function isStep(value: unknown): value is StepRecord {
  const text = (v: unknown) => v === undefined || typeof v === "string";
  const date = (v: unknown) => v === undefined || (typeof v === "string" && !Number.isNaN(Date.parse(v)));
  return (
    isRecord(value) &&
    typeof value.nodeId === "string" &&
    typeof value.status === "string" &&
    text(value.error) &&
    date(value.startedAt) &&
    date(value.endedAt)
  );
}

/** Keeps the valid items of an untrusted list and records how many were dropped. */
function validItems<T>(value: unknown, guard: (item: unknown) => item is T, what: string, problems: string[]): T[] {
  if (!Array.isArray(value)) {
    problems.push(`${what} is not a list`);
    return [];
  }
  const valid = value.filter(guard);
  if (valid.length < value.length) {
    problems.push(`${plural(value.length - valid.length, "malformed record")} in ${what}`);
  }
  return valid;
}

/** Reviews from the run log: the only record of verified decisions when the executor step did not finish. */
function reviewsFromLog(log: readonly RunLogRecord[], problems: string[]): GuardianReview[] {
  const byIssue = new Map<number, GuardianReview>();
  for (const record of log.filter((r) => r.event === "verification.recorded")) {
    const issueNumber = Number(/^issue-(\d+)$/.exec(record.task ?? "")?.[1]);
    const { decision, approvedLabels, rejectedReasons } = record.data ?? {};
    if (
      !isIssueNumber(issueNumber) ||
      !(GUARDIAN_DECISIONS as readonly unknown[]).includes(decision) ||
      !isStrings(approvedLabels) ||
      !isStrings(rejectedReasons)
    ) {
      problems.push("malformed decision in the run log");
      continue;
    }
    byIssue.set(issueNumber, {
      issueNumber,
      decision: decision as GuardianDecision,
      approvedLabels,
      approvedActions: [],
      rejectedReasons,
      verificationNotes: "",
    });
  }
  return [...byIssue.values()];
}

function scheduledTime(runId: string): string | null {
  const m = /^nightly-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(runId);
  const text = m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z` : "";
  return Number.isNaN(Date.parse(text)) ? null : text;
}

function runStatus(run: RunEvidence): RunStatus {
  if (run.active) {
    if (run.active.ownerAlive === undefined) {
      return "unknown";
    }
    return run.active.ownerAlive ? "running" : "interrupted";
  }
  const last = run.attempts.at(-1);
  if (last) {
    return last.status;
  }
  const phase = run.checkpoint?.checkpoint.phase;
  if (phase === "finished") {
    return "succeeded";
  }
  if (phase === "failed" || run.log.some((r) => r.event === "run.failed")) {
    return "failed";
  }
  return "unknown";
}

/** When each attempt started and was last known to be running, oldest first. */
function attemptSpans(run: RunEvidence): Array<{ readonly from: number; readonly to: number }> {
  const logTimes = run.log.map((r) => Date.parse(r.timestamp));
  const lastLogBetween = (from: number, before: number) =>
    Math.max(from, ...logTimes.filter((t) => t >= from && t < before));
  const starts = [
    ...run.attempts.map((a) => Date.parse(a.startedAt)),
    ...(run.active?.startedAt ? [Date.parse(run.active.startedAt)] : []),
  ];
  if (starts.length === 0) {
    // Scheduler history is unreadable: each run.start or run.resume in the log opens an attempt.
    const opened = run.log.filter((r) => r.event === "run.start" || r.event === "run.resume").map((r) => Date.parse(r.timestamp));
    return opened.map((from, i) => ({ from, to: lastLogBetween(from, opened[i + 1] ?? Infinity) }));
  }
  return starts.map((from, i) => {
    const attempt = run.attempts[i];
    // The recorded end of an interrupted attempt is when a later check noticed it, not when it stopped.
    return attempt && attempt.status !== "interrupted"
      ? { from, to: Math.max(from, Date.parse(attempt.endedAt)) }
      : { from, to: lastLogBetween(from, starts[i + 1] ?? Infinity) };
  });
}

/** Splits the scheduler's "Run <id> failed: <step>: <message>" wording. The step is absent for other errors. */
function parseFailure(text: string): { readonly step: string | null; readonly error: string } {
  const bare = text.replace(/^Run \S+ \w+: /, "");
  const match = /^(\w+): ([\s\S]+)$/.exec(bare);
  return match && (WORKFLOW_STEPS as readonly string[]).includes(match[1])
    ? { step: match[1], error: match[2] }
    : { step: null, error: bare };
}

function readFailures(run: RunEvidence, status: RunStatus, steps: readonly StepRecord[]): AttemptFailure[] {
  const noMessage = "No error message was recorded.";
  const fromHistory = run.attempts
    .filter((a) => a.status === "failed")
    .map((a) => ({ when: a.endedAt, ...parseFailure(a.error ?? noMessage) }));
  if (fromHistory.length > 0) {
    return fromHistory;
  }
  if (status !== "failed") {
    return [];
  }
  const fromLog = run.log
    .filter((r) => r.event === "run.failed")
    .map((r) => ({ when: r.timestamp, ...parseFailure(r.error ?? noMessage) }));
  const failedStep = steps.findLast((s) => s.status === "failed");
  return fromLog.length > 0
    ? fromLog
    : [{ when: failedStep?.endedAt ?? null, step: failedStep?.nodeId ?? null, error: failedStep?.error ?? noMessage }];
}

function readRun(run: RunEvidence): RunFacts {
  const problems: string[] = [];
  const status = runStatus(run);
  const state = (run.checkpoint?.checkpoint.state ?? {}) as { steps?: unknown; input?: unknown };
  if (run.checkpoint && !isRecord((state as { nodes?: unknown }).nodes)) {
    problems.push("checkpoint has no step results");
  }
  const steps = !run.checkpoint ? [] : validItems(state.steps, isStep, "checkpoint steps", problems);
  const loggedIds = run.log.findLast((r) => r.event === "checkpoint.created")?.data?.completedNodeIds;
  const completedIds: readonly unknown[] =
    run.checkpoint?.checkpoint.completedNodeIds ?? (Array.isArray(loggedIds) ? loggedIds : []);
  if (!isStrings(completedIds)) {
    problems.push("malformed list of completed steps");
  }
  if (WORKFLOW_STEPS.some((s) => run.checkpoint && completedIds.includes(s) && nodeContent(run, s) === undefined)) {
    problems.push("a completed step has no saved result");
  }
  if (status === "succeeded" && !run.checkpoint && run.log.length === 0) {
    problems.push("neither a checkpoint nor a run log exists for a slot that succeeded");
  }
  if (run.runId.startsWith("nightly-") && !scheduledTime(run.runId)) {
    problems.push("slot id does not contain a valid date");
  }

  const failures = readFailures(run, status, steps);
  const spans = attemptSpans(run);
  const iso = (ms: number | undefined) => (ms === undefined ? null : new Date(ms).toISOString());
  const startedAt = iso(spans[0]?.from) ?? run.log[0]?.timestamp ?? null;
  const endedAt = status === "running" ? null : iso(spans.at(-1)?.to) ?? run.log.at(-1)?.timestamp ?? null;
  const scheduledFor = scheduledTime(run.runId);

  const parseNode = (nodeId: string, what: string): Record<string, unknown> | null => {
    const raw = nodeContent(run, nodeId);
    if (raw === undefined) {
      return null;
    }
    const parsed = tryParse(() => JSON.parse(raw) as unknown).value;
    if (!isRecord(parsed)) {
      problems.push(`${what} is not valid JSON`);
      return null;
    }
    return parsed;
  };
  const discovery = parseNode("discover_issues", "discovery result");
  const discovered = discovery && Array.isArray(discovery.issues) ? validItems(discovery.issues, isIssue, "discovered issues", problems) : null;
  if (discovery && !discovered) {
    problems.push("discovery result has no issue list");
  }
  const storedDuplicates: Record<number, readonly DuplicateCandidate[]> = {};
  for (const [number, list] of Object.entries(isRecord(discovery?.duplicateCandidatesByIssue) ? discovery.duplicateCandidatesByIssue : {})) {
    storedDuplicates[Number(number)] = validItems(list, isDuplicate, "duplicate candidates", problems);
  }

  const analystRaw = nodeContent(run, "issue_analyst");
  const proposals = analystRaw === undefined ? null : tryParse(() => parseAnalystProposals(analystRaw));
  const guardianRaw = nodeContent(run, "quality_guardian");
  const guardian = guardianRaw === undefined ? null : tryParse(() => parseGuardianReviews(guardianRaw));
  // On a failed slot the same error is already the reported cause.
  if (status === "succeeded" && (proposals?.error || guardian?.error)) {
    problems.push("a saved agent result is not valid");
  }
  const executed = parseNode("execute_safe_actions", "execution result");
  const maxIssues = isRecord(state.input) ? state.input.maxIssues : undefined;
  const model = run.log.find((r) => typeof r.data?.model === "string")?.data?.model;

  return {
    evidence: run,
    slot: {
      runId: run.runId,
      status,
      scheduledFor,
      startedAt,
      endedAt,
      durationMs: status !== "running" && spans.length > 0 ? spans.reduce((sum, s) => sum + s.to - s.from, 0) : null,
      startDelayMs:
        scheduledFor && startedAt ? Math.max(0, Date.parse(startedAt) - Date.parse(scheduledFor)) : null,
      attempts: run.attempts.length + (run.active ? 1 : 0),
      completedSteps: WORKFLOW_STEPS.filter((s) => completedIds.includes(s)),
      failedStep: status === "failed" ? failures.at(-1)?.step ?? null : null,
      model: typeof model === "string" ? model : null,
      checkpointPhase: run.checkpoint?.checkpoint.phase ?? null,
      checkpointSavedAt: run.checkpoint?.savedAt ?? null,
      workflowRunId: run.checkpoint?.workflowRunId ?? null,
    },
    steps,
    stepsKnown: run.checkpoint !== undefined,
    failures,
    problems,
    discovered,
    maxIssues: isIssueNumber(maxIssues) ? maxIssues : null,
    storedDuplicates,
    proposals: proposals?.value ?? null,
    proposalsError: proposals?.error ?? null,
    guardianError: guardian?.error ?? null,
    reviews: executed
      ? validItems(executed.verifiedReviews, isReview, "verified decisions", problems)
      : reviewsFromLog(run.log, problems),
    actions: executed ? validItems(executed.actions, isAction, "recorded actions", problems) : [],
  };
}

/** One unreadable slot must not cost the rest of the report. */
function readRunSafely(run: RunEvidence): RunFacts {
  try {
    return readRun(run);
  } catch {
    const facts = readRun({ ...run, checkpoint: undefined, log: [] });
    return { ...facts, problems: [...facts.problems, "checkpoint and run log could not be interpreted"] };
  }
}

function isPartlyObserved(coverage: OvernightReport["coverage"]): boolean {
  return !coverage.serviceLogComplete || coverage.segments.some((s) => s.kind === "silent" || s.kind === "lost");
}

function overallStatus(slots: readonly SlotReport[], coverage: OvernightReport["coverage"]): OverallStatus {
  if (slots.length === 0) {
    return "no_data";
  }
  const all = (status: RunStatus) => slots.every((s) => s.status === status);
  if (slots.some((s) => s.status === "running")) {
    return "in_progress";
  }
  if (all("succeeded")) {
    // A night that was not fully observed is never reported as a full success.
    return isPartlyObserved(coverage) ? "partial" : "succeeded";
  }
  if (all("interrupted")) {
    return "interrupted";
  }
  return slots.some((s) => s.status === "succeeded") ? "partial" : slots.every((s) => s.status === "unknown") ? "no_data" : "failed";
}

/**
 * Splits the window into stretches where saved records prove the service was alive, and stretches where they
 * do not. Only the moment of each record counts as proof: a slot that lasted hours proves nothing about the
 * time between its records. A service start or stop, or an interrupted slot, always ends a stretch, however
 * short the pause.
 */
function measureCoverage(
  evidence: OvernightEvidence,
  runs: readonly RunFacts[],
  generatedAt: string
): OvernightReport["coverage"] {
  const poll = evidence.serviceStart?.data?.pollIntervalMs;
  const pollMs = typeof poll === "number" && poll > 0 ? poll : DEFAULT_POLL_MS;
  const threshold = Math.min(MAX_SILENCE_MS, Math.max(3 * pollMs, MIN_SILENCE_MS));
  const lo = Date.parse(evidence.since);
  // Records dated after the report was made prove nothing.
  const hi = Math.max(lo, Math.min(Date.parse(evidence.until), Date.parse(generatedAt)));

  type Edge = "start" | "stop" | "resume";
  const points: Array<{ readonly ms: number; readonly edge?: Edge }> = [];
  const add = (timestamp: string | undefined, edge?: Edge) => {
    const ms = timestamp === undefined ? NaN : Date.parse(timestamp);
    if (ms >= lo && ms <= hi) {
      points.push({ ms, ...(edge ? { edge } : {}) });
    }
  };
  for (const record of evidence.service) {
    add(record.timestamp, record.event === "service.start" ? "start" : record.event === "service.stop" ? "stop" : undefined);
  }
  for (const run of runs) {
    run.evidence.log.forEach((r) => add(r.timestamp));
    run.steps.forEach((s) => [s.startedAt, s.endedAt].forEach((t) => add(t)));
    const { attempts, active } = run.evidence;
    attempts.forEach((a, i) => {
      add(a.startedAt, attempts[i - 1]?.status === "interrupted" ? "resume" : undefined);
      add(a.endedAt);
    });
    if (active?.startedAt && attempts.at(-1)?.status === "interrupted") {
      add(active.startedAt, "resume");
    }
  }
  points.sort((a, b) => a.ms - b.ms);

  const segments: CoverageSegment[] = [];
  const push = (kind: CoverageSegment["kind"], from: number, to: number) =>
    segments.push({ kind, from: new Date(from).toISOString(), to: new Date(to).toISOString(), durationMs: to - from });

  const first = points[0];
  const last = points.at(-1);
  const before = evidence.previousServiceEvent;
  const wasUp = before !== undefined && before.event !== "service.stop";
  if (first && last) {
    // Records that begin mid-session, or after an earlier session that never stopped, leave the opening unobserved.
    if ((wasUp || (first.edge !== "start" && evidence.service.length > 0)) && first.ms - lo > threshold) {
      push("silent", lo, first.ms);
    }
    let from = first.ms;
    for (let i = 1; i < points.length; i++) {
      const previous = points[i - 1];
      const current = points[i];
      const boundary = previous.edge === "stop" || current.edge === "start";
      if (boundary || current.ms - previous.ms > threshold) {
        push("observed", from, previous.ms);
        if (current.ms > previous.ms) {
          push(previous.edge === "stop" ? "stopped" : "silent", previous.ms, current.ms);
        }
        from = current.ms;
      } else if (current.edge === "resume") {
        push("observed", from, current.ms);
        from = current.ms;
      }
    }
    push("observed", from, last.ms);
  }

  // Did a service that never logged a stop go quiet before the window ended?
  const latest = evidence.service.at(-1) ?? before;
  if (latest && latest.event !== "service.stop") {
    const next = evidence.nextServiceEvent;
    const from = last?.ms ?? lo;
    // A running slot may log nothing for a while. Its process id alone is no proof: ids are reused.
    const busy = !next && runs.some((r) => r.slot.status === "running");
    // Unlike proof of activity, this must allow for the real poll interval, however long.
    const expected = Math.max(3 * pollMs, MIN_SILENCE_MS);
    const limit = busy ? Math.max(MAX_SILENCE_MS, expected) : expected;
    const quietSince = last?.ms ?? Date.parse(latest.timestamp);
    // Close to the end the window alone cannot tell, but what happened afterwards can.
    const silentAfter = !next && Date.parse(generatedAt) - quietSince > limit;
    if (hi - quietSince > limit || silentAfter || next?.event === "service.start") {
      push("lost", from, hi);
    }
  }

  const lengths = segments.filter((s) => s.kind === "observed").map((s) => s.durationMs);
  const known = first !== undefined && last !== undefined;
  return {
    evidenceStart: known ? new Date(first.ms).toISOString() : null,
    evidenceEnd: known ? new Date(last.ms).toISOString() : null,
    elapsedMs: known ? last.ms - first.ms : null,
    observedMs: known ? lengths.reduce((sum, ms) => sum + ms, 0) : null,
    longestObservedMs: known ? Math.max(...lengths) : null,
    silenceThresholdMs: threshold,
    serviceLogComplete:
      runs.length === 0 ||
      (evidence.service.length > 0 &&
        evidence.sources.some((s) => s.path === evidence.paths.service && s.state === "read")),
    segments,
  };
}

const INVALID_OUTPUT_RE =
  /returned invalid JSON|must be a JSON object|must be an object|^(Analyst proposal|Guardian review)|^(Invalid|Missing) .+ for issue #\d+/;

/** GitHub errors, Omega's two provider error wordings, and network failures. */
const API_ERROR_RE = /GitHub API error|Model provider .*failed|refused the key|fetch failed|ECONN|ETIMEDOUT|timed out/;

function classifyFailure(error: string): "api_error" | "invalid_model_output" | "workflow_failure" {
  if (API_ERROR_RE.test(error)) {
    return "api_error";
  }
  return INVALID_OUTPUT_RE.test(error) ? "invalid_model_output" : "workflow_failure";
}

function failureAdvice(kind: ReturnType<typeof classifyFailure>, error: string): string {
  if (kind === "invalid_model_output") {
    return "Compare the agent's saved output in the checkpoint with its output schema, then adjust the schema or prompt.";
  }
  if (/credit balance|billing/i.test(error)) {
    return "Top up the model provider account, or select another supported provider.";
  }
  if (/\b429\b|rate limit|quota/i.test(error)) {
    return "Check the provider's quota and rate limits before the next run.";
  }
  if (/\b(401|403)\b/.test(error)) {
    return "Check that the credential is valid and has the permissions the failed call needs.";
  }
  if (/GitHub API error \(404\)/.test(error)) {
    return "Check the configured repository owner and name, and that the token can read that repository.";
  }
  if (/Model provider/.test(error) && /\b404\b/.test(error)) {
    return "Configure a model that the provider still offers.";
  }
  return "Open the run log and checkpoint for this slot and fix the failed step before the next run.";
}

function buildIncidents(
  evidence: OvernightEvidence,
  runs: readonly RunFacts[],
  coverage: OvernightReport["coverage"],
  generatedAt: string
): Incident[] {
  const incidents: Array<Omit<Incident, "id">> = [];

  for (const run of runs) {
    const { slot } = run;
    const later = runs.find(
      (r) => r.slot.status === "succeeded" && (r.slot.startedAt ?? "") > (slot.startedAt ?? "") && r !== run
    );
    const recovery: Pick<Incident, "recovery" | "recoveryDetail"> =
      slot.status === "succeeded"
        ? { recovery: "recovered", recoveryDetail: "The same slot was retried and succeeded." }
        : later
          ? {
              recovery: "later_slot_succeeded",
              recoveryDetail: `This slot never completed. A later slot (${later.slot.runId}) succeeded.`,
            }
          : { recovery: "unresolved", recoveryDetail: "No later success is recorded in this window." };
    const severity: Severity = recovery.recovery === "unresolved" ? "critical" : "high";
    const retrying = slot.status === "running";
    const progress = `${slot.completedSteps.length} of ${WORKFLOW_STEPS.length} workflow steps completed.`;

    for (const failure of run.failures) {
      const kind = classifyFailure(failure.error);
      const step = failure.step ? ` at ${failure.step}` : "";
      const label = { api_error: "API error", invalid_model_output: "Invalid model output", workflow_failure: "Failure" }[kind];
      incidents.push({
        kind,
        severity,
        title: `${label}${step} stopped slot ${slot.runId}`,
        whatHappened: clip(failure.error),
        when: failure.when ? formatTime(failure.when) : "Time not recorded",
        impact: progress,
        ...recovery,
        ...(retrying ? { recoveryDetail: "Another attempt is running. Its result is not known yet." } : {}),
        nextAction: failureAdvice(kind, failure.error),
        evidence: [run.evidence.logPath, run.evidence.checkpointPath, evidence.paths.schedule],
      });
    }

    const starts = [...run.evidence.attempts.map((a) => a.startedAt), ...(run.evidence.active?.startedAt ? [run.evidence.active.startedAt] : [])];
    const interruptions = [
      ...run.evidence.attempts.map((a, i) => ({ i, interrupted: a.status === "interrupted" })),
      { i: run.evidence.attempts.length, interrupted: run.evidence.active?.ownerAlive === false },
    ].filter((a) => a.interrupted);
    for (const { i } of interruptions) {
      const from = starts[i] ?? "";
      const next = starts[i + 1];
      const after = starts[i + 2];
      const lastAlive = run.evidence.log.findLast((r) => r.timestamp >= from && (!next || r.timestamp < next));
      // Only a resume after this interruption belongs to it.
      const resumed = next ? run.evidence.log.find((r) => r.event === "recovery.resumed" && r.timestamp >= next && (!after || r.timestamp < after)) : undefined;
      const finished = slot.status === "succeeded";
      incidents.push({
        kind: "interruption",
        severity: finished || retrying ? "medium" : severity,
        title: `Slot ${slot.runId} was interrupted`,
        whatHappened: "The process running this slot exited before finishing. The cause of the exit was not recorded.",
        when: lastAlive ? `Last sign of life ${formatTime(lastAlive.timestamp)}` : "Time not recorded",
        impact: finished ? "The slot finished later than planned." : `The slot has not finished. ${progress}`,
        recovery: recovery.recovery,
        recoveryDetail: resumed
          ? `Resumed from its checkpoint at ${formatTime(resumed.timestamp)}. ${recovery.recoveryDetail}`
          : recovery.recoveryDetail,
        ...(retrying ? { recoveryDetail: "Another attempt is running. Its result is not known yet." } : {}),
        nextAction: finished
          ? "Find out why the process exited. No repair of this slot is needed."
          : retrying
            ? "Wait for the running attempt to finish, then find out why the earlier process exited."
          : "Restart the service: the scheduler resumes this slot from its last checkpoint.",
        evidence: [run.evidence.logPath, run.evidence.checkpointPath, evidence.paths.schedule],
      });
    }
  }

  const rejected = new Map<number, { readonly runs: RunFacts[]; review: GuardianReview }>();
  for (const run of runs) {
    for (const review of run.reviews.filter((r) => r.decision === "reject")) {
      const entry = rejected.get(review.issueNumber) ?? { runs: [], review };
      entry.runs.push(run);
      entry.review = review;
      rejected.set(review.issueNumber, entry);
    }
  }
  for (const [issueNumber, { runs: where, review }] of rejected) {
    const last = where[where.length - 1];
    const laterApproval = runs.slice(runs.indexOf(last) + 1).findLast((r) => r.reviews.some((v) => v.issueNumber === issueNumber));
    const superseded = laterApproval?.reviews.find((v) => v.issueNumber === issueNumber)?.decision === "approve";
    incidents.push({
      kind: "rejected_proposal",
      severity: "medium",
      title: `Quality Guardian rejected the proposal for issue #${issueNumber}`,
      whatHappened: clip(review.rejectedReasons.join(" ") || review.verificationNotes || "No reason was recorded."),
      when: `${last.slot.endedAt ? formatTime(last.slot.endedAt) : "Time not recorded"} (${plural(where.length, "rejection")})`,
      impact: "The rejected proposal was not carried out.",
      recovery: superseded ? "superseded" : "contained",
      recoveryDetail: superseded
        ? `A later slot (${laterApproval?.slot.runId}) approved a proposal for this issue.`
        : "The unsafe or unsupported proposal was blocked before any action.",
      nextAction: superseded
        ? "Nothing further for this rejection. Use the later decision."
        : `Triage issue #${issueNumber} by hand.`,
      evidence: where.map((r) => r.evidence.checkpointPath),
    });
  }

  const silent = coverage.segments.filter((s) => s.kind === "silent");
  if (silent.length > 0) {
    const total = silent.reduce((sum, s) => sum + s.durationMs, 0);
    const delayed = runs.filter((r) => (r.slot.startDelayMs ?? 0) > coverage.silenceThresholdMs);
    const worst = Math.max(0, ...delayed.map((r) => r.slot.startDelayMs ?? 0));
    // A gap that ends in service.start means the earlier process was gone; otherwise the same process went quiet.
    const starts = new Set(evidence.service.filter((r) => r.event === "service.start").map((r) => Date.parse(r.timestamp)));
    const restarted = silent.filter((s) => starts.has(Date.parse(s.to))).length;
    const paused = silent.length - restarted;
    incidents.push({
      kind: "silent_period",
      severity: total >= 60 * 60 * 1000 ? "high" : "medium",
      title: `The service wrote nothing for ${formatDuration(total)}`,
      whatHappened: `${plural(silent.length, "silent period")} with no proof that the service was running. ${
        restarted > 0 ? `${restarted} ended with a new service start, so the earlier process had stopped. ` : ""
      }${paused > 0 ? `${paused} ended with the same process logging again. ` : ""}The cause was not recorded.`,
      when: silent.map((s) => `${formatTime(s.from)} to ${formatTime(s.to)} (${formatDuration(s.durationMs)})`).join("; "),
      impact:
        delayed.length > 0
          ? `${plural(delayed.length, "slot")} started late, by up to ${formatDuration(worst)}. Continuous operation cannot be shown for these periods.`
          : "Continuous operation cannot be shown for these periods.",
      recovery: "unresolved",
      recoveryDetail: "Records resumed after each silent period, but nothing prevents it from happening again.",
      nextAction:
        paused > 0
          ? "Check the host's sleep and power logs for these times, then keep the host awake for overnight runs."
          : "Check whether these stops were intended, and keep the service running for overnight runs.",
      evidence: [evidence.paths.service, evidence.paths.schedule],
    });
  }

  const lost = coverage.segments.find((s) => s.kind === "lost");
  if (lost) {
    const lastRecord = coverage.evidenceEnd ?? evidence.previousServiceEvent?.timestamp ?? lost.from;
    const interval = evidence.schedule?.intervalMs ?? null;
    const missed = interval ? Math.floor(lost.durationMs / interval) : 0;
    incidents.push({
      kind: "service_death",
      severity: lost.durationMs >= 60 * 60 * 1000 || missed > 0 ? "critical" : "high",
      title: coverage.evidenceEnd
        ? `The service stopped logging ${formatDuration(lost.durationMs)} before the window ended`
        : "The service had stopped logging before the window opened",
      whatHappened: `The last record is at ${formatTime(lastRecord)}. Nothing was logged for the remaining ${formatDuration(lost.durationMs)} of the window, and no service.stop was recorded. The cause was not recorded.`,
      when: `${formatTime(lost.from)} to ${formatTime(lost.to)}`,
      impact:
        missed > 0
          ? `No work is recorded for this time. At the current schedule, up to ${plural(missed, "slot")} may have been missed (inferred).`
          : "No work is recorded for this time.",
      recovery: "unresolved",
      recoveryDetail: evidence.nextServiceEvent
        ? `The next service record is at ${formatTime(evidence.nextServiceEvent.timestamp)}, after the window.`
        : "No later service record exists.",
      nextAction: "Check whether the service is running, restart it if needed, and look for the cause in the host's logs.",
      evidence: [evidence.paths.service],
    });
  }

  // Sessions inside the window that were replaced by a new start without a service.stop.
  const uncleanEnds: string[] = [];
  evidence.service.forEach((record, i) => {
    if (record.event !== "service.stop" && evidence.service[i + 1]?.event === "service.start") {
      uncleanEnds.push(record.timestamp);
    }
  });
  if (uncleanEnds.length > 0) {
    incidents.push({
      kind: "unclean_shutdown",
      severity: "low",
      title: `${plural(uncleanEnds.length, "service session")} ended without a recorded stop`,
      whatHappened: "The service log has no service.stop event where a session ended. How it ended was not recorded.",
      when: `Last events: ${uncleanEnds.map(formatTime).join("; ")}`,
      impact: "A clean shutdown cannot be confirmed.",
      recovery: "contained",
      recoveryDetail: "State is checkpointed, so an unclean stop does not lose completed steps.",
      nextAction: "Stop the service with a single Ctrl+C so that it records a clean stop.",
      evidence: [evidence.paths.service],
    });
  }

  const serviceErrors = evidence.service.filter((r) => r.level === "error" && r.event !== "schedule.tick");
  if (serviceErrors.length > 0) {
    incidents.push({
      kind: "service_error",
      severity: "high",
      title: `${plural(serviceErrors.length, "service error")} logged`,
      whatHappened: clip([...new Set(serviceErrors.map((r) => `${r.event}: ${r.error ?? "no message"}`))].join("; ")),
      when: serviceErrors.slice(0, 5).map((r) => formatTime(r.timestamp)).join("; "),
      impact: "Impact on individual slots is listed separately when a slot was affected.",
      recovery: "unresolved",
      recoveryDetail: "The log does not say whether the cause was fixed.",
      nextAction: "Read these errors in the service log and fix their cause.",
      evidence: [evidence.paths.service],
    });
  }

  const damaged = [
    ...evidence.sources.filter((s) => s.state === "damaged").map((s) => ({ path: s.path, detail: s.detail ?? "unreadable" })),
    ...runs.flatMap((r) => [...new Set(r.problems)].map((detail) => ({ path: r.evidence.checkpointPath, detail }))),
    // These two always exist once a slot has run, so their absence is damage rather than an empty night.
    ...evidence.sources
      .filter((s) => s.state === "missing" && runs.length > 0 && [evidence.paths.service, evidence.paths.schedule].includes(s.path))
      .map((s) => ({ path: s.path, detail: "file is missing although slots ran" })),
  ];
  if (damaged.length > 0) {
    const files = [...new Set(damaged.map((d) => d.path))];
    incidents.push({
      kind: "data_integrity",
      severity: "high",
      title: `${plural(files.length, "evidence file")} could not be fully read`,
      whatHappened: clip(damaged.map((d) => `${d.path}: ${d.detail}`).join("; "), 600),
      when: `Found at ${formatTime(generatedAt)}`,
      impact: "Unreadable records were left out, so figures that depend on these files may be incomplete.",
      recovery: "unresolved",
      recoveryDetail: "The files were not changed.",
      nextAction: "Inspect these files, and restore them from a backup if one exists.",
      evidence: files,
    });
  }

  const stale = runs.filter((r) => r.slot.status === "failed" && r.evidence.runState?.status === "running");
  if (stale.length > 0) {
    incidents.push({
      kind: "state_mismatch",
      severity: "low",
      title: `${plural(stale.length, "failed slot")} still marked as running`,
      whatHappened: "The per-run state file says running, but the scheduler and checkpoint record a failure.",
      when: stale.map((r) => (r.slot.endedAt ? formatTime(r.slot.endedAt) : r.slot.runId)).join("; "),
      impact: "Tools that read only the state file would show the wrong status. This report uses the scheduler record.",
      recovery: "unresolved",
      recoveryDetail: "The state files are unchanged.",
      nextAction: "Make the workflow save a failed status when a slot fails.",
      evidence: stale.map((r) => r.evidence.runStatePath),
    });
  }

  return incidents
    .map((incident, i) => ({ incident, i }))
    .sort(
      (a, b) =>
        SEVERITY_ORDER.indexOf(a.incident.severity) - SEVERITY_ORDER.indexOf(b.incident.severity) || a.i - b.i
    )
    .map(({ incident }, i) => ({ id: `INC-${i + 1}`, ...incident }));
}

/** Only real GitHub links are kept, so issue data can never put another scheme or host into a report. */
function safeIssueUrl(url: unknown): string | null {
  return typeof url === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+$/.test(url) ? url : null;
}

/**
 * Rebuilds duplicate evidence from words visible in both titles. Terms that occur only in an issue body are
 * left out: the matching step lowercases and splits text, so a credential in a body could survive redaction there.
 */
function describeMatches(
  issue: GitHubIssue,
  candidates: readonly DuplicateCandidate[],
  pool: ReadonlyMap<number, GitHubIssue>
): DuplicateCandidate[] {
  const words = (title: string) => new Set(title.replaceAll("[REDACTED]", " ").toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const own = words(issue.title);
  return candidates.map((candidate) => {
    const title = pool.get(candidate.issueNumber)?.title ?? "";
    const other = words(title);
    const sharedKeywords = [...new Set(candidate.sharedKeywords)].filter((w) => own.has(w) && other.has(w));
    return {
      issueNumber: candidate.issueNumber,
      title: clip(title, 160),
      score: candidate.score,
      sharedKeywords,
      evidence: `text similarity ${candidate.score}${sharedKeywords.length > 0 ? `, shared title words: ${sharedKeywords.join(", ")}` : ""}`,
    };
  });
}

function buildIssues(runs: readonly RunFacts[]): IssueReport[] {
  // The latest slot that discovered an issue describes it; the latest valid proposal and review judge it.
  const latest = new Map<number, { readonly run: RunFacts; readonly issue: GitHubIssue }>();
  for (const run of runs) {
    for (const issue of run.discovered ?? []) {
      latest.set(issue.number, { run, issue });
    }
  }
  const pool = [...latest.values()].map((e) => e.issue);
  const byNumber = new Map(pool.map((issue) => [issue.number, issue]));
  const findRelated = createDuplicateFinder(pool);

  return [...latest.values()]
    .map(({ run, issue }): IssueReport => {
      const proposalIn = (r: RunFacts | undefined) => r?.proposals?.findLast((p) => p.issueNumber === issue.number);
      const proposer = runs.findLast((r) => proposalIn(r));
      const proposal = proposalIn(proposer);
      const reviews = runs.flatMap((r) => r.reviews).filter((r) => r.issueNumber === issue.number);
      const review = reviews.at(-1);
      const decider = runs.findLast((r) => r.reviews.some((v) => v.issueNumber === issue.number));
      // The labels a decision was about are those proposed in the same slot, not the latest ones.
      const judged = proposalIn(decider)?.recommendedLabels ?? [];
      const proposedLabels = proposal?.recommendedLabels ?? [];
      const approvedLabels = review?.decision === "approve" ? review.approvedLabels : [];
      const rejectedLabels = review?.decision === "reject" ? judged : [];
      const unreviewed = proposer && (!decider || runs.indexOf(proposer) > runs.indexOf(decider)) ? proposedLabels : [];
      const settled = new Set([...approvedLabels, ...rejectedLabels].map((l) => l.toLowerCase()));
      const pendingLabels = [...new Set([...(review?.decision === "needs_human_review" ? judged : []), ...unreviewed])].filter(
        (l) => !settled.has(l.toLowerCase())
      );
      const action = runs.flatMap((r) => r.actions).findLast((a) => a.issueNumber === issue.number);
      const duplicateCandidates = describeMatches(issue, run.storedDuplicates[issue.number] ?? [], byNumber);
      const duplicates = new Set(duplicateCandidates.map((d) => d.issueNumber));

      let awaitingHuman: string | null = null;
      if (review?.decision === "needs_human_review") {
        awaitingHuman = "The Quality Guardian asked for human review.";
      } else if (review?.decision === "reject") {
        awaitingHuman = "The Quality Guardian rejected the proposal.";
      } else if (!review) {
        awaitingHuman = "No verified decision was recorded.";
      } else if (action?.status === "dry_run" && action.labels.length > 0) {
        awaitingHuman = "Approved, but not applied because the service ran in dry-run mode.";
      }

      return {
        number: issue.number,
        title: clip(issue.title, 160),
        url: safeIssueUrl(issue.url),
        type: proposal?.issueType ?? null,
        priority: proposal?.priority ?? null,
        confidence: proposal?.confidence ?? null,
        proposedLabels,
        approvedLabels,
        rejectedLabels,
        pendingLabels,
        decidedIn: decider?.slot.runId ?? null,
        rationale: proposal ? clip(proposal.rationale) : null,
        timesReviewed: reviews.length,
        decision: review?.decision ?? null,
        decisionNotes: review ? clip(review.verificationNotes || review.rejectedReasons.join(" ")) || null : null,
        actionStatus: action?.status ?? null,
        duplicateCandidates,
        possiblyRelated: describeMatches(
          issue,
          findRelated(issue, { minScore: RELATED_MIN_SCORE }).filter((c) => !duplicates.has(c.issueNumber)),
          byNumber
        ),
        awaitingHuman,
        evidence: run.evidence.checkpointPath,
      };
    })
    .sort((a, b) => (a.priority ?? "P9").localeCompare(b.priority ?? "P9") || a.number - b.number);
}

function countBy(values: readonly (string | null)[]): Record<string, number> {
  // A Map, because saved values can be names such as "constructor".
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = value ?? "not classified";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

function agentNodeMetrics(runs: readonly RunFacts[], nodeId: string, prefix: string): Metric[] {
  const steps = runs.flatMap((r) => r.steps.filter((s) => s.nodeId === nodeId));
  const unknown = runs.filter((r) => !r.stepsKnown).length;
  const note = unknown > 0 ? `${plural(unknown, "slot")} had no readable checkpoint and is not counted` : undefined;
  const timed = steps.filter((s) => s.status === "succeeded" && s.startedAt && s.endedAt);
  const mean =
    timed.reduce((sum, s) => sum + Date.parse(s.endedAt!) - Date.parse(s.startedAt!), 0) / Math.max(1, timed.length);
  if (runs.length > 0 && unknown === runs.length) {
    return [unavailable(`${prefix}.attempted`, "Tasks attempted", "No readable checkpoint")];
  }
  return [
    measured(`${prefix}.attempted`, "Tasks attempted", steps.length, note ?? "One task per attempt that reached this agent"),
    measured(`${prefix}.completed`, "Tasks completed", steps.filter((s) => s.status === "succeeded").length),
    measured(`${prefix}.errors`, "Step errors", steps.filter((s) => s.status === "failed").length),
    ...(timed.length > 0 ? [measured(`${prefix}.mean`, "Average time per task", formatDuration(mean))] : []),
  ];
}

function buildAgents(evidence: OvernightEvidence, runs: readonly RunFacts[]): AgentReport[] {
  const reviews = runs.flatMap((r) => r.reviews);
  const decided = (decision: GuardianDecision) => reviews.filter((r) => r.decision === decision).length;
  const proposals = runs.flatMap((r) => r.proposals ?? []);
  const checkpoints = runs.map((r) => r.evidence.checkpointPath);
  const providerRetries = (prefix: string) =>
    unavailable(`${prefix}.retries`, "Provider retries", "Retries inside the model provider are not logged");
  const attempts = runs.reduce((sum, r) => sum + r.slot.attempts, 0);
  const resumes = runs.flatMap((r) => r.evidence.log).filter((r) => r.event === "recovery.resumed").length;
  const allSteps = runs.flatMap((r) => r.steps.filter((s) => (WORKFLOW_STEPS as readonly string[]).includes(s.nodeId)));

  return [
    {
      name: "Issue Analyst",
      role: "Classifies issues and proposes labels",
      metrics: [
        ...agentNodeMetrics(runs, "issue_analyst", "analyst"),
        measured("analyst.proposals", "Valid proposals", proposals.length),
        measured("analyst.flagged", "Flagged for human review", proposals.filter((p) => p.needsHumanReview).length),
        measured("analyst.invalid", "Outputs rejected as invalid", runs.filter((r) => r.proposalsError).length),
        providerRetries("analyst"),
      ],
      evidence: checkpoints,
    },
    {
      name: "Quality Guardian",
      role: "Independently approves or blocks proposals",
      metrics: [
        ...agentNodeMetrics(runs, "quality_guardian", "guardian"),
        measured("guardian.approved", "Approved", decided("approve")),
        measured("guardian.rejected", "Rejected", decided("reject")),
        measured("guardian.human", "Sent to human review", decided("needs_human_review")),
        measured("guardian.invalid", "Outputs rejected as invalid", runs.filter((r) => r.guardianError).length),
        providerRetries("guardian"),
      ],
      evidence: checkpoints,
    },
    {
      name: "Omega Orchestrator",
      role: "Runs, checkpoints and resumes the workflow",
      metrics: [
        measured("omega.attempted", "Slots attempted", runs.length),
        measured("omega.completed", "Slots completed", runs.filter((r) => r.slot.status === "succeeded").length),
        measured("omega.steps", "Workflow steps succeeded", `${allSteps.filter((s) => s.status === "succeeded").length} of ${allSteps.length} run`),
        measured("omega.errors", "Step errors", allSteps.filter((s) => s.status === "failed").length),
        evidence.schedule
          ? measured("omega.retries", "Slot retries", Math.max(0, attempts - runs.length), "Extra attempts of the same slot")
          : unavailable("omega.retries", "Slot retries", "Scheduler state could not be read"),
        measured("omega.resumes", "Resumes from checkpoint", resumes),
        measured(
          "omega.checkpoints",
          "Checkpoints saved",
          runs.flatMap((r) => r.evidence.log).filter((r) => r.event === "checkpoint.created").length
        ),
      ],
      evidence: [evidence.paths.schedule, evidence.paths.journal, ...runs.map((r) => r.evidence.logPath)],
    },
  ];
}

function buildReliability(evidence: OvernightEvidence, runs: readonly RunFacts[]): Metric[] {
  const ids = new Set(runs.map((r) => r.slot.runId));
  const metrics: Metric[] = [];
  const phases = countBy(runs.map((r) => r.slot.checkpointPhase ?? "no checkpoint"));
  metrics.push(
    measured(
      "rel.checkpoints",
      "Checkpoints",
      Object.entries(phases).map(([phase, n]) => `${n} ${phase}`).join(", ") || "None",
      "Final saved phase of each slot"
    ),
    measured(
      "rel.workflow",
      "Slots that completed all steps",
      `${runs.filter((r) => r.slot.completedSteps.length === WORKFLOW_STEPS.length).length} of ${runs.length}`
    )
  );

  const ledgerState = evidence.sources.find((s) => s.path === evidence.paths.ledger)?.state;
  const ledger = (evidence.ledger ?? []).filter((r) => ids.has(r.runId));
  if (ledgerState === "read") {
    const states = countBy(ledger.map((r) => r.status));
    metrics.push(
      measured(
        "rel.ledger",
        "Execution ledger",
        Object.entries(states).map(([status, n]) => `${n} ${status}`).join(", ") || "No entries",
        "Dry-run actions are also recorded here"
      )
    );
  } else {
    metrics.push(unavailable("rel.ledger", "Execution ledger", `Ledger file is ${ledgerState ?? "missing"}`));
  }

  if (evidence.journal) {
    const records = evidence.journal.filter((r) => ids.has(r.taskId));
    const key = (r: { readonly taskId: string; readonly stepId: string }) => `${r.taskId}|${r.stepId}`;
    const closed = new Set(records.filter((r) => r.status !== "started").map(key));
    const open = new Set(records.filter((r) => r.status === "started" && !closed.has(key(r))).map(key)).size;
    const successes = Object.values(
      countBy(records.filter((r) => r.status === "succeeded").map((r) => `${r.taskId}|${r.node ?? r.stepId}`))
    );
    metrics.push(
      measured("rel.journal", "Omega journal", `${plural(records.length, "record")}, ${open} without an outcome`),
      measured(
        "rel.duplicates",
        "Steps executed twice",
        successes.filter((n) => n > 1).length,
        "Journaled tool steps that succeeded more than once in the same slot"
      )
    );
  } else {
    metrics.push(
      unavailable("rel.journal", "Omega journal", "Journal file could not be read"),
      unavailable("rel.duplicates", "Steps executed twice", "Needs the Omega journal")
    );
  }
  const skipped = runs
    .flatMap((r) => r.actions)
    .filter((a) => /^Skipped duplicate|^Reconciled uncertain/.test(a.reason)).length;
  metrics.push(
    measured(
      "rel.prevented",
      "Duplicate actions prevented",
      skipped,
      skipped === 0 ? "The safeguard was not triggered in this window" : undefined
    )
  );

  const ticks = evidence.service.filter((r) => r.event === "schedule.tick");
  if (evidence.schedule) {
    const active = evidence.schedule.activeRunId ? "a slot is active" : "idle";
    metrics.push(
      measured(
        "rel.scheduler",
        "Scheduler",
        `${active}, ${
          evidence.schedule.intervalMs === null ? "interval not recorded" : `every ${formatDuration(evidence.schedule.intervalMs)}`
        }`,
        "State when this report was generated"
      )
    );
  } else {
    metrics.push(unavailable("rel.scheduler", "Scheduler", "Scheduler state could not be read"));
  }
  metrics.push(
    measured("rel.ticks", "Scheduler checks logged", ticks.length),
    measured("rel.starts", "Service starts", evidence.service.filter((r) => r.event === "service.start").length)
  );
  const rss = evidence.service
    .map((r) => (r.data?.health as { rssBytes?: unknown } | undefined)?.rssBytes)
    .filter((v): v is number => typeof v === "number");
  metrics.push(
    rss.length > 0
      ? measured(
          "rel.memory",
          "Memory used",
          `${Math.round(Math.min(...rss) / 1e6)} to ${Math.round(Math.max(...rss) / 1e6)} MB`,
          `${plural(rss.length, "sample")}`
        )
      : unavailable("rel.memory", "Memory used", "No health samples in this window")
  );
  return metrics;
}

function githubWrites(evidence: OvernightEvidence, runs: readonly RunFacts[]): Metric {
  const label = "GitHub changes made";
  const state = evidence.sources.find((s) => s.path === evidence.paths.ledger)?.state;
  const reachedExecution = runs.some((r) => r.reviews.some((review) => review.decision === "approve"));
  if (state === "damaged" || (state !== "read" && reachedExecution)) {
    return unavailable("writes", label, "The execution ledger could not be read");
  }
  const ids = new Set(runs.map((r) => r.slot.runId));
  const entries = (evidence.ledger ?? []).filter((r) => ids.has(r.runId));
  const applied = entries.filter(
    (r) => r.result?.status === "applied" && Array.isArray(r.result.labels) && r.result.labels.length > 0
  ).length;
  const uncertain = entries.filter((r) => r.status !== "succeeded").length;
  return measured(
    "writes",
    label,
    applied,
    uncertain > 0 ? `${plural(uncertain, "action")} without a confirmed outcome: check GitHub` : "Counted from the execution ledger"
  );
}

function buildActions(incidents: readonly Incident[], issues: readonly IssueReport[]): MorningAction[] {
  const actions: MorningAction[] = incidents
    .filter((i) => i.kind !== "rejected_proposal") // the issue itself is listed below with the same evidence
    .map((i) => ({
      priority: i.recovery === "recovered" || i.recovery === "later_slot_succeeded" ? "low" : i.severity,
      action: i.nextAction,
      reason: `${i.id}: ${i.title}`,
      basis: "inferred",
      evidence: i.evidence,
    }));
  for (const issue of issues) {
    if (!issue.awaitingHuman) {
      continue;
    }
    const labels = issue.approvedLabels.join(", ");
    actions.push({
      priority: issue.priority ? PRIORITY_SEVERITY[issue.priority] : "medium",
      action:
        issue.decision === "approve"
          ? `Review issue #${issue.number} and apply the approved label${issue.approvedLabels.length === 1 ? "" : "s"} (${labels || "none"}) if you agree.`
          : `Triage issue #${issue.number} by hand.`,
      reason: `${issue.awaitingHuman} Priority: ${issue.priority ?? "not classified"}.`,
      basis: "inferred",
      evidence: [issue.url ?? issue.evidence],
    });
  }
  return actions
    .map((action, i) => ({ action, i }))
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.action.priority) - SEVERITY_ORDER.indexOf(b.action.priority) || a.i - b.i)
    .map(({ action }) => action);
}

/** Derives the whole report from collected evidence. Pure: no I/O, clock or environment access. */
export function buildOvernightReport(
  evidence: OvernightEvidence,
  options: { readonly reportId: string; readonly generatedAt: string; readonly syntheticNotice?: string }
): OvernightReport {
  const runs = evidence.runs
    .map(readRunSafely)
    .sort((a, b) => (a.slot.startedAt ?? a.slot.runId).localeCompare(b.slot.startedAt ?? b.slot.runId));
  const slots = runs.map((r) => r.slot);
  const coverage = measureCoverage(evidence, runs, options.generatedAt);
  const status = overallStatus(slots, coverage);
  const incidents = buildIncidents(evidence, runs, coverage, options.generatedAt);
  const issues = buildIssues(runs);
  const count = (s: RunStatus) => slots.filter((slot) => slot.status === s).length;
  const reviews = runs.flatMap((r) => r.reviews);
  const decided = (d: GuardianDecision) => reviews.filter((r) => r.decision === d).length;

  const logged = [...evidence.service, ...runs.flatMap((r) => r.evidence.log)];
  const modes = new Set(logged.map((r) => r.data?.dryRun).filter((v) => typeof v === "boolean"));
  const mode = modes.size === 0 ? "Not recorded" : modes.size === 2 ? "Dry run and live" : modes.has(true) ? "Dry run" : "Live";
  const repository = logged.findLast((r) => typeof r.data?.repository === "string")?.data?.repository;

  const slotsValue = `${count("succeeded")} of ${slots.length}`;
  const outcomeParts = (["failed", "interrupted", "running", "unknown"] as const)
    .filter((s) => count(s) > 0)
    .map((s) => `${count(s)} ${s}`);
  const executing = slots.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);
  const triaged = issues.filter((i) => i.decision !== null).length;
  const issuesKnown = runs.some((r) => r.discovered !== null);
  const cappedAt = runs.find((r) => r.discovered && r.maxIssues && r.discovered.length >= r.maxIssues)?.maxIssues;
  const openIncidents = incidents.filter((i) => i.recovery === "unresolved");
  const issuesMetric = issuesKnown
    ? measured("issues", "Issues discovered", issues.length, cappedAt ? `Each slot reads at most ${cappedAt} issues; there may be more` : "Unique issues across all slots")
    : unavailable("issues", "Issues discovered", "No slot saved a discovery result");

  const metrics: Metric[] = [
    measured("slots", "Slots succeeded", slotsValue, outcomeParts.join(", ") || undefined),
    ...(coverage.elapsedMs !== null && coverage.observedMs !== null && coverage.longestObservedMs !== null
      ? [
          measured("elapsed", "Elapsed time", formatDuration(coverage.elapsedMs), "First to last record"),
          measured("observed", "Observed activity", formatDuration(coverage.observedMs), "Time covered by records close enough to prove the service was alive"),
          measured("longest", "Longest continuous stretch", formatDuration(coverage.longestObservedMs)),
        ]
      : [
          unavailable("elapsed", "Elapsed time", "No records in this window"),
          unavailable("observed", "Observed activity", "No records in this window"),
        ]),
    measured("executing", "Time running slots", formatDuration(executing), "Time inside attempts, without waits between them"),
    issuesMetric,
    measured("decisions", "Guardian decisions", reviews.length, `${decided("approve")} approved, ${decided("reject")} rejected, ${decided("needs_human_review")} for human review`),
    measured("incidents", "Incidents", incidents.length, `${openIncidents.length} unresolved`),
    githubWrites(evidence, runs),
  ];

  const headline: Record<OverallStatus, string> = {
    succeeded: `All ${plural(slots.length, "slot")} succeeded`,
    partial:
      count("succeeded") === slots.length
        ? `${slotsValue} slots succeeded, but the night was only partly observed`
        : `${slotsValue} slots succeeded`,
    failed: `No slot succeeded (${outcomeParts.join(", ")})`,
    interrupted: `${plural(slots.length, "slot")} interrupted, none completed`,
    in_progress: "A slot is still running",
    no_data: slots.length === 0 ? "No slots ran in this window" : "Slot results are not known",
  };
  const partlyObserved = isPartlyObserved(coverage);
  const sixHours = coverage.serviceLogComplete && (coverage.longestObservedMs ?? 0) >= SIX_HOURS_MS;
  const runtimeSentence =
    coverage.elapsedMs === null || coverage.observedMs === null
      ? "No activity was recorded."
      : `Records span ${formatDuration(coverage.elapsedMs)} and show ${formatDuration(coverage.observedMs)} of activity.`;
  const enduranceSentence = sixHours
    ? `A continuous six-hour run is supported: no restart, and no gap between records over ${formatDuration(coverage.silenceThresholdMs)}.`
    : coverage.serviceLogComplete
      ? "This evidence does not show a continuous six-hour run."
      : "A continuous six-hour run cannot be confirmed, because the service log is missing or damaged.";
  const triageSentence = !issuesKnown
    ? "Issue discovery results are not available."
    : issues.length === 0
      ? "No open issues were found."
      : `${plural(issues.length, "unique issue")} discovered, ${triaged} triaged, with ${plural(reviews.length, "Guardian decision")}.`;

  const topIncident = incidents[0];
  const mostImportantFinding =
    partlyObserved && slots.length > 0 && count("succeeded") === slots.length && topIncident?.kind !== "service_death"
      ? `Every slot succeeded, but the logs cover only ${formatDuration(coverage.observedMs ?? 0)} of ${formatDuration(coverage.elapsedMs ?? 0)}.`
      : topIncident && topIncident.severity !== "low"
        ? `${topIncident.title}.`
        : issues[0]
          ? `Issue #${issues[0].number} is the highest-priority item (${issues[0].priority ?? "not classified"}).`
          : "Nothing in the records needs attention.";
  const unresolved = openIncidents[0];

  return {
    schemaVersion: OVERNIGHT_REPORT_VERSION,
    reportId: options.reportId,
    syntheticNotice: options.syntheticNotice ?? null,
    generatedAt: options.generatedAt,
    window: { since: evidence.since, until: evidence.until },
    repository: typeof repository === "string" ? repository : null,
    mode,
    status,
    executive: {
      headline: headline[status],
      summary: `${runtimeSentence} ${enduranceSentence} ${triageSentence}`,
      mostImportantFinding,
      unresolvedProblem: unresolved
        ? `${unresolved.title}. ${unresolved.nextAction}`
        : "No unresolved incident is recorded.",
      metrics,
    },
    coverage,
    slots,
    agents: buildAgents(evidence, runs),
    issues: {
      metrics: [
        issuesMetric,
        issuesKnown
          ? measured("issues.triaged", "Issues triaged", triaged, "Issues with a verified Guardian decision")
          : unavailable("issues.triaged", "Issues triaged", "No slot saved a discovery result"),
        measured("issues.duplicates", "With duplicate candidates", issues.filter((i) => i.duplicateCandidates.length > 0).length),
        {
          id: "issues.related",
          label: "Possibly related",
          value: String(issues.filter((i) => i.possiblyRelated.length > 0).length),
          basis: "inferred",
          note: "Text overlap below the duplicate threshold, computed by this report",
        },
        measured("issues.awaiting", "Awaiting a human", issues.filter((i) => i.awaitingHuman).length),
      ],
      byType: countBy(issues.map((i) => i.type)),
      byPriority: countBy(issues.map((i) => i.priority)),
      items: issues,
    },
    incidents,
    reliability: buildReliability(evidence, runs),
    actions: buildActions(incidents, issues),
    notRecorded: [
      "Model token usage and cost.",
      "Retries made inside the model provider.",
      "Why a process exited or stopped logging.",
      "Issues beyond the per-slot discovery limit.",
    ],
    audit: { runIds: slots.map((s) => s.runId), sources: evidence.sources },
  };
}
