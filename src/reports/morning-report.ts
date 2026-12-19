import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertSafeId } from "../config/environment.js";
import type { IssueProposal } from "../agents/issue-analyst.js";
import type { GuardianReview } from "../agents/quality-guardian.js";
import type { DuplicateCandidate } from "../github/duplicates.js";
import type { LabelApplicationResult } from "../github/labels.js";
import type { RunLogRecord } from "../logging/run-logger.js";
import { writeAtomicJson } from "../storage/execution-store.js";

export interface MorningReportData {
  readonly runId: string;
  readonly repository: string;
  readonly dryRun: boolean;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly totalIssuesDiscovered: number;
  readonly classificationsByType: Readonly<Record<string, number>>;
  readonly prioritiesBreakdown: Readonly<Record<string, number>>;
  readonly recommendedLabels: Readonly<Record<number, readonly string[]>>;
  readonly duplicateCandidates: Readonly<Record<number, readonly DuplicateCandidate[]>>;
  readonly reviews: readonly GuardianReview[];
  readonly actions: readonly LabelApplicationResult[];
  readonly failures: readonly string[];
  readonly recoveryEvents: readonly string[];
  readonly unresolvedIssues: readonly number[];
  readonly followUpRecommendations: readonly string[];
}

export function buildMorningReport(input: {
  readonly runId: string;
  readonly repository: string;
  readonly dryRun: boolean;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly proposals: readonly IssueProposal[];
  readonly reviews: readonly GuardianReview[];
  readonly actions: readonly LabelApplicationResult[];
  readonly duplicateCandidatesByIssue: Readonly<Record<number, readonly DuplicateCandidate[]>>;
  readonly logRecords?: readonly RunLogRecord[];
}): MorningReportData {
  const classificationsByType: Record<string, number> = {};
  const prioritiesBreakdown: Record<string, number> = {};
  const recommendedLabels: Record<number, readonly string[]> = {};

  for (const proposal of input.proposals) {
    classificationsByType[proposal.issueType] =
      (classificationsByType[proposal.issueType] ?? 0) + 1;
    prioritiesBreakdown[proposal.priority] =
      (prioritiesBreakdown[proposal.priority] ?? 0) + 1;
    recommendedLabels[proposal.issueNumber] = proposal.recommendedLabels;
  }

  const failures = (input.logRecords ?? [])
    .filter((r) => r.level === "error" || r.event.includes("failed"))
    .map((r) => `${r.timestamp}: ${r.event}${r.error ? ` - ${r.error}` : ""}`);

  const recoveryEvents = (input.logRecords ?? [])
    .filter((r) => r.event.startsWith("recovery."))
    .map((r) => `${r.timestamp}: ${r.event} (${r.step ?? "resume"})`);

  const unresolvedIssues = input.reviews
    .filter((r) => r.decision !== "approve")
    .map((r) => r.issueNumber);

  const followUpRecommendations = input.reviews
    .filter((r) => r.decision !== "approve")
    .map(
      (r) =>
        `Issue #${r.issueNumber} (${r.decision}): ${r.verificationNotes || r.rejectedReasons.join("; ")}`
    );

  return {
    runId: input.runId,
    repository: input.repository,
    dryRun: input.dryRun,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    totalIssuesDiscovered: input.proposals.length,
    classificationsByType,
    prioritiesBreakdown,
    recommendedLabels,
    duplicateCandidates: input.duplicateCandidatesByIssue,
    reviews: input.reviews,
    actions: input.actions,
    failures,
    recoveryEvents,
    unresolvedIssues,
    followUpRecommendations,
  };
}

export function formatMorningReportMarkdown(report: MorningReportData): string {
  const approved = report.reviews.filter((r) => r.decision === "approve").length;
  const rejected = report.reviews.filter((r) => r.decision === "reject").length;
  const humanReview = report.reviews.filter((r) => r.decision === "needs_human_review").length;

  const lines: string[] = [
    `# DevNight AI Morning Report — ${report.runId}`,
    "",
    `- **Repository:** \`${report.repository}\``,
    `- **Mode:** ${report.dryRun ? "Dry-Run (Read-Only)" : "Live Execution"}`,
    `- **Execution Window:** ${report.startedAt} -> ${report.endedAt}`,
    `- **Issues Discovered:** ${report.totalIssuesDiscovered}`,
    `- **Guardian Summary:** ${approved} approved, ${rejected} rejected, ${humanReview} needs human review`,
    "",
    "## Classifications & Priorities",
    `- **By Type:** ${JSON.stringify(report.classificationsByType)}`,
    `- **By Priority:** ${JSON.stringify(report.prioritiesBreakdown)}`,
    "",
    "## Actions",
    ...report.actions.map(
      (a) => `- Issue #${a.issueNumber}: **${a.status}** (${a.labels.join(", ") || "none"}) — ${a.reason}`
    ),
    "",
    "## Recovery & Failures",
    `- **Recovery Events:** ${report.recoveryEvents.length}`,
    ...report.recoveryEvents.map((e) => `  - ${e}`),
    `- **Failures:** ${report.failures.length}`,
    ...report.failures.map((f) => `  - ${f}`),
    "",
    "## Unresolved Issues & Follow-Up",
    ...(report.followUpRecommendations.length > 0
      ? report.followUpRecommendations.map((rec) => `- ${rec}`)
      : ["- None."]),
    "",
  ];

  return lines.join("\n");
}

export function saveMorningReport(
  outputDir: string,
  report: MorningReportData
): { readonly jsonPath: string; readonly markdownPath: string } {
  const safeRunId = assertSafeId(report.runId, "runId");
  mkdirSync(outputDir, { recursive: true });
  const jsonPath = join(outputDir, `${safeRunId}-morning-report.json`);
  const markdownPath = join(outputDir, `${safeRunId}-morning-report.md`);
  writeAtomicJson(jsonPath, report);
  writeFileSync(markdownPath, formatMorningReportMarkdown(report), "utf8");
  return { jsonPath, markdownPath };
}
