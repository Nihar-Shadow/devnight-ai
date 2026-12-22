import {
  formatDuration,
  formatTime,
  type CoverageSegment,
  type Incident,
  type Metric,
  type OvernightReport,
  type RecoveryStatus,
} from "./overnight-report.js";

/** Discord rejects messages over 2,000 characters. */
export const CHAT_MAX_CHARS = 1900;

export const RECOVERY_LABEL: Readonly<Record<RecoveryStatus, string>> = {
  recovered: "Recovered",
  later_slot_succeeded: "Later slot succeeded",
  superseded: "Superseded by a later decision",
  contained: "Contained",
  unresolved: "Unresolved",
};

export const SEGMENT_LABEL: Readonly<Record<CoverageSegment["kind"], string>> = {
  observed: "Active",
  silent: "Silent, cause not recorded",
  stopped: "Stopped cleanly",
  lost: "No records after the service went quiet",
};

export const DECISION_LABEL = {
  approve: "Approved",
  reject: "Rejected",
  needs_human_review: "Human review",
} as const;

/** Makes untrusted text inert in Markdown and chat: no links, HTML, headings, table breaks or mentions. */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/[\\`*_[\]<>|#~]/g, "\\$&")
    .replace(/@/g, "@\u200b")
    .replace(/:\/\//g, ":\u200b//")
    .replace(/www\./gi, "www\u200b.");
}

/** For chat, where Slack and Discord also link bare domains and brackets. Decimals such as 1.5 are kept. */
function inertChat(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/[<>[\]`*_~|\\]/g, "")
    .replace(/@/g, "@\u200b")
    .replace(/:\/\//g, ":\u200b//")
    .replace(/\.(?=[\p{L}]{2})/gu, ".\u200b");
}

const esc = escapeMarkdown;

function basisText(metric: Metric): string {
  const tag = metric.basis === "inferred" ? "Inferred. " : "";
  return `${tag}${metric.note ?? ""}`.trim();
}

function metricTable(metrics: readonly Metric[]): string[] {
  return [
    "| Measure | Value | Notes |",
    "| :--- | :--- | :--- |",
    ...metrics.map((m) => `| ${esc(m.label)} | ${esc(m.value)} | ${esc(basisText(m))} |`),
  ];
}

function counts(values: Readonly<Record<string, number>>): string {
  return Object.entries(values).map(([key, n]) => `${esc(key)}: ${n}`).join(", ") || "None";
}

/** One line, without backticks or table pipes, so untrusted text cannot leave the code span. */
function code(text: string): string {
  return `\`${text.replace(/\s+/g, " ").replace(/`/g, "'").replace(/\|/g, "¦")}\``;
}

function labels(values: readonly string[]): string {
  return values.map(esc).join(", ") || "None";
}

function incidentLines(incident: Incident): string[] {
  return [
    `### ${incident.id}: ${esc(incident.title)}`,
    "",
    `- **Severity:** ${incident.severity}`,
    `- **What happened:** ${esc(incident.whatHappened)}`,
    `- **When:** ${esc(incident.when)}`,
    `- **Impact:** ${esc(incident.impact)}`,
    `- **Recovery:** ${RECOVERY_LABEL[incident.recovery]}. ${esc(incident.recoveryDetail)}`,
    `- **Recommended next action (inferred):** ${esc(incident.nextAction)}`,
    `- **Evidence:** ${incident.evidence.map(code).join(", ")}`,
    "",
  ];
}

export function renderMarkdown(report: OvernightReport): string {
  const { coverage } = report;
  const lines: string[] = [
    "# DevNight AI overnight intelligence report",
    "",
    ...(report.syntheticNotice ? [`> **Synthetic data.** ${esc(report.syntheticNotice)}`, ""] : []),
    `**${esc(report.executive.headline)}**`,
    "",
    "Figures are measured from saved records unless marked inferred or not recorded.",
    "",
    "## 1. Executive briefing",
    "",
    esc(report.executive.summary),
    "",
    `- **Most important finding:** ${esc(report.executive.mostImportantFinding)}`,
    `- **Unresolved problem:** ${esc(report.executive.unresolvedProblem)}`,
    `- **Report ID:** ${code(report.reportId)}`,
    `- **Reporting period:** ${formatTime(report.window.since)} to ${formatTime(report.window.until)}`,
    `- **First and last record:** ${
      coverage.evidenceStart && coverage.evidenceEnd
        ? `${formatTime(coverage.evidenceStart)} to ${formatTime(coverage.evidenceEnd)}`
        : "Not recorded"
    }`,
    `- **Repository:** ${report.repository ? code(report.repository) : "Not recorded"}`,
    `- **Mode:** ${report.mode}`,
    "",
    ...metricTable(report.executive.metrics),
    "",
    "### Activity",
    "",
    ...(coverage.segments.length > 0
      ? [
          "| From | To | Length | State |",
          "| :--- | :--- | :--- | :--- |",
          ...coverage.segments.map(
            (s) =>
              `| ${formatTime(s.from)} | ${formatTime(s.to)} | ${formatDuration(s.durationMs)} | ${
                SEGMENT_LABEL[s.kind]
              } |`
          ),
        ]
      : ["No activity was recorded."]),
    "",
    "### Slots",
    "",
    ...(report.slots.length > 0
      ? [
          "| Slot | Status | Started | Duration | Late by | Steps | Attempts |",
          "| :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
          ...report.slots.map(
            (s) =>
              `| ${code(s.runId)} | ${s.status}${s.failedStep ? ` at ${esc(s.failedStep)}` : ""} | ${
                s.startedAt ? formatTime(s.startedAt) : "Not recorded"
              } | ${s.durationMs === null ? "Not recorded" : formatDuration(s.durationMs)} | ${
                s.startDelayMs === null ? "Not recorded" : formatDuration(s.startDelayMs)
              } | ${s.completedSteps.length} of 5 | ${s.attempts || "Not recorded"} |`
          ),
        ]
      : ["No slots ran in this window."]),
    "",
    "## 2. Agent performance",
    "",
    ...report.agents.flatMap((agent) => [
      `### ${agent.name}`,
      "",
      `${agent.role}.`,
      "",
      ...metricTable(agent.metrics),
      "",
      `Evidence: ${agent.evidence.length > 0 ? agent.evidence.map(code).join(", ") : "none"}`,
      "",
    ]),
    "## 3. GitHub issue intelligence",
    "",
    ...metricTable(report.issues.metrics),
    "",
    `- **Categories:** ${counts(report.issues.byType)}`,
    `- **Priorities:** ${counts(report.issues.byPriority)}`,
    "",
    ...report.issues.items.flatMap((issue) => [
      `### Issue #${issue.number}: ${esc(issue.title)}`,
      "",
      `- **Link:** ${issue.url ?? "Not recorded"}`,
      `- **Category and priority:** ${esc(issue.type ?? "not classified")}, ${issue.priority ?? "not classified"}${
        issue.confidence === null ? "" : ` (confidence ${issue.confidence})`
      }`,
      `- **Proposed labels:** ${labels(issue.proposedLabels)}`,
      `- **Approved labels:** ${labels(issue.approvedLabels)}`,
      `- **Rejected labels:** ${labels(issue.rejectedLabels)}`,
      `- **Pending labels:** ${labels(issue.pendingLabels)}`,
      `- **Latest Guardian decision:** ${issue.decision ? DECISION_LABEL[issue.decision] : "Not recorded"} (reviewed ${
        issue.timesReviewed
      } time${issue.timesReviewed === 1 ? "" : "s"}${issue.decidedIn ? `, latest in ${code(issue.decidedIn)}` : ""})${issue.decisionNotes ? `. ${esc(issue.decisionNotes)}` : ""}`,
      `- **Duplicate candidates:** ${
        issue.duplicateCandidates.map((d) => `#${d.issueNumber} (${esc(d.evidence)})`).join("; ") || "None found"
      }`,
      `- **Possibly related (inferred):** ${
        issue.possiblyRelated.map((d) => `#${d.issueNumber} (${esc(d.evidence)})`).join("; ") || "None found"
      }`,
      `- **Awaiting a human:** ${issue.awaitingHuman ?? "No"}`,
      "",
    ]),
    "## 4. Failures and incidents",
    "",
    ...(report.incidents.length > 0
      ? report.incidents.flatMap(incidentLines)
      : ["No incidents were found in the records for this window.", ""]),
    "## 5. Reliability and recovery",
    "",
    ...metricTable(report.reliability),
    "",
    "## 6. Morning action plan",
    "",
    "Priorities and actions are inferred from the evidence listed with each one.",
    "",
    ...(report.actions.length > 0
      ? [
          "| Priority | Action | Why | Evidence |",
          "| :--- | :--- | :--- | :--- |",
          ...report.actions.map(
            (a) =>
              `| ${a.priority} | ${esc(a.action)} | ${esc(a.reason)} | ${a.evidence
                .map((e) => (e.startsWith("https://") ? e : code(e)))
                .join(", ")} |`
          ),
        ]
      : ["No action is needed based on the records for this window."]),
    "",
    "## 7. Audit trail",
    "",
    `- **Report generated:** ${formatTime(report.generatedAt)}`,
    `- **Run IDs:** ${report.audit.runIds.map(code).join(", ") || "None"}`,
    "",
    ...(report.slots.length > 0
      ? [
          "| Slot | Checkpoint | Saved | Workflow run | Model |",
          "| :--- | :--- | :--- | :--- | :--- |",
          ...report.slots.map(
            (s) =>
              `| ${code(s.runId)} | ${s.checkpointPhase ?? "None"} | ${
                s.checkpointSavedAt ? formatTime(s.checkpointSavedAt) : "Not recorded"
              } | ${s.workflowRunId ? code(s.workflowRunId) : "Not recorded"} | ${esc(s.model ?? "Not recorded")} |`
          ),
          "",
        ]
      : []),
    "**Data sources**",
    "",
    "| File | State | Records |",
    "| :--- | :--- | :--- |",
    ...report.audit.sources.map(
      (s) => `| ${code(s.path)} | ${s.state}${s.detail ? `: ${esc(s.detail.slice(0, 160))}` : ""} | ${s.records} |`
    ),
    "",
    "**Not recorded by DevNight AI**",
    "",
    ...report.notRecorded.map((n) => `- ${n}`),
    "",
  ];
  return lines.join("\n");
}

/** Short plain-text summary for Slack or Discord. */
export function renderChat(report: OvernightReport): string {
  const metric = (id: string) => {
    const m = report.executive.metrics.find((x) => x.id === id);
    return m ? `${m.label}: ${m.value}${m.note && id !== "elapsed" ? ` (${m.note})` : ""}` : undefined;
  };
  const icon = { succeeded: "✅", partial: "⚠️", failed: "❌", interrupted: "⏸️", in_progress: "⏳", no_data: "❔" }[report.status];
  const top = report.actions.slice(0, 3);
  const lines = [
    `${icon} DevNight AI overnight report: ${report.executive.headline}`,
    ...(report.syntheticNotice ? [`SYNTHETIC DATA: ${report.syntheticNotice}`] : []),
    `${formatTime(report.window.since)} to ${formatTime(report.window.until)}, ${report.mode.toLowerCase()}`,
    "",
    ...["slots", "elapsed", "observed", "longest", "issues", "decisions", "incidents", "writes"]
      .map(metric)
      .filter((l): l is string => l !== undefined)
      .map((l) => `• ${l}`),
    "",
    `Main finding: ${report.executive.mostImportantFinding}`,
    `Unresolved: ${report.executive.unresolvedProblem}`,
    ...(top.length > 0 ? ["", "Do first:", ...top.map((a, i) => `${i + 1}. ${a.priority}: ${a.action}`)] : []),
  ].map(inertChat);
  const text = lines.join("\n");
  return `${text.length > CHAT_MAX_CHARS ? `${text.slice(0, CHAT_MAX_CHARS - 1)}…` : text}\n`;
}
