import {
  formatDuration,
  formatTime,
  type Metric,
  type OvernightReport,
  type RunStatus,
  type Severity,
} from "./overnight-report.js";
import { DECISION_LABEL, RECOVERY_LABEL, SEGMENT_LABEL } from "./render-text.js";

/** Escapes text for HTML element content and double- or single-quoted attributes. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const h = escapeHtml;

type Tone = "good" | "warning" | "serious" | "critical" | "neutral";
const TONE_ICON: Readonly<Record<Tone, string>> = { good: "✓", warning: "!", serious: "▲", critical: "✕", neutral: "–" };
const STATUS_TONE = {
  succeeded: "good", partial: "warning", failed: "critical", interrupted: "serious", in_progress: "neutral", no_data: "neutral",
} as const;
const STATUS_TEXT = {
  succeeded: "Succeeded", partial: "Partly succeeded", failed: "Failed", interrupted: "Interrupted", in_progress: "In progress", no_data: "No data",
} as const;
const SLOT_TONE: Readonly<Record<RunStatus, Tone>> = {
  succeeded: "good", failed: "critical", interrupted: "serious", running: "neutral", unknown: "neutral",
};
const SEVERITY_TONE: Readonly<Record<Severity, Tone>> = {
  critical: "critical", high: "serious", medium: "warning", low: "neutral",
};
function badge(tone: Tone, text: string): string {
  return `<span class="badge ${tone}"><i aria-hidden="true">${TONE_ICON[tone]}</i>${h(text)}</span>`;
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function clock(iso: string): string {
  return iso.slice(11, 16);
}

function metricRows(metrics: readonly Metric[]): string {
  return `<dl class="rows">${metrics
    .map(
      (m) =>
        `<div class="${m.basis}"><dt>${h(m.label)}${m.basis === "inferred" ? " <em>inferred</em>" : ""}</dt><dd>${h(m.value)}</dd>${
          m.note ? `<p>${h(m.note)}</p>` : ""
        }</div>`
    )
    .join("")}</dl>`;
}

function paths(items: readonly string[]): string {
  return items
    .map((e) => (e.startsWith("https://github.com/") ? `<a href="${h(e)}" rel="noreferrer">${h(e)}</a>` : `<code>${h(e)}</code>`))
    .join(" ");
}

function evidence(items: readonly string[]): string {
  return items.length === 0
    ? ""
    : `<details><summary>Evidence (${items.length})</summary><p class="paths">${paths(items)}</p></details>`;
}

function table(caption: string, head: readonly string[], rows: readonly string[][]): string {
  return `<div class="scroll" tabindex="0" role="region" aria-label="${h(caption)}"><table><thead><tr>${head
    .map((c) => `<th scope="col">${h(c)}</th>`)
    .join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table></div>`;
}

/** The night on one time axis: when the service was provably alive, and when each slot ran. */
function timeline(report: OvernightReport): string {
  const { segments } = report.coverage;
  const start = Date.parse(segments[0]?.from ?? "");
  const elapsedMs = Date.parse(segments.at(-1)?.to ?? "") - start;
  if (!(elapsedMs > 0)) {
    return `<p class="empty">There is not enough recorded activity to draw a timeline.</p>`;
  }
  const pct = (ms: number) => ((ms / elapsedMs) * 100).toFixed(3);
  const longSpan = elapsedMs > 24 * 60 * 60 * 1000;
  const bars = segments
    .map((s) => {
      const text = `${SEGMENT_LABEL[s.kind]}: ${clock(s.from)} to ${clock(s.to)}, ${formatDuration(s.durationMs)}`;
      const label = s.kind !== "observed" && s.durationMs / elapsedMs > 0.08 ? `<b${s.durationMs / elapsedMs < 0.2 ? ' class="tight"' : ""}>${formatDuration(s.durationMs)}</b>` : "";
      return `<span class="seg ${s.kind}" style="left:${pct(Date.parse(s.from) - start)}%;width:${pct(s.durationMs)}%" tabindex="0" role="img" aria-label="${h(text)}" data-tip="${h(text)}">${label}</span>`;
    })
    .join("");
  // Slots that start close together go on separate rows, so none hides another.
  const lanes: number[] = [];
  const marks = report.slots
    .filter((s) => s.startedAt)
    .map((s) => {
      const at = Math.min(100, Math.max(0, ((Date.parse(s.startedAt!) - start) / elapsedMs) * 100));
      const free = lanes.findIndex((last) => at - last >= 7);
      const lane = free >= 0 ? free : lanes.length < 6 ? lanes.length : 5;
      lanes[lane] = at;
      const text = `${s.runId}: ${s.status}, started ${clock(s.startedAt!)}`;
      return `<span class="mark ${SLOT_TONE[s.status]}${at > 70 ? " end" : ""}" style="left:${at.toFixed(3)}%;bottom:${lane * 25 + 5}px" tabindex="0" role="img" aria-label="${h(text)}" data-tip="${h(text)}">${TONE_ICON[SLOT_TONE[s.status]]}</span>`;
    })
    .join("");
  const ticks = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const iso = new Date(start + f * elapsedMs).toISOString();
      return `<span>${longSpan ? `${iso.slice(5, 10)} ` : ""}${clock(iso)}</span>`;
    })
    .join("");
  const kinds = [...new Set(segments.map((s) => s.kind))];
  return `<figure class="timeline">
<figcaption>Service activity and slot starts (UTC)</figcaption>
<div class="marks" style="height:${Math.max(1, lanes.length) * 25 + 5}px">${marks}</div><div class="track">${bars}</div><div class="axis">${ticks}</div>
<ul class="legend">${kinds.map((k) => `<li><span class="seg ${k}"></span>${SEGMENT_LABEL[k]}</li>`).join("")}<li>Symbols above the bar are slot starts</li></ul>
</figure>`;
}

/** Slot durations as bars. Skipped below two slots: one bar compares nothing. */
function durationChart(report: OvernightReport): string {
  const timed = report.slots.filter((s) => s.durationMs !== null);
  if (timed.length < 2) {
    return "";
  }
  const max = Math.max(...timed.map((s) => s.durationMs!), 1);
  return `<figure class="bars"><figcaption>Slot duration</figcaption>${timed
    .map((s) => {
      const value = formatDuration(s.durationMs!);
      return `<div class="bar"><code>${h(s.runId.replace("nightly-", ""))}</code><span class="lane"><span class="fill" style="width:${(
        (s.durationMs! / max) * 100
      ).toFixed(2)}%" title="${h(`${s.runId}: ${value}`)}"></span></span><span class="num">${value}</span></div>`;
    })
    .join("")}</figure>`;
}

function countList(title: string, values: Readonly<Record<string, number>>): string {
  const entries = Object.entries(values);
  return `<div><h3>${h(title)}</h3>${
    entries.length === 0
      ? `<p class="empty">None</p>`
      : `<ul class="counts">${entries.map(([k, n]) => `<li><span>${h(k)}</span><b>${n}</b></li>`).join("")}</ul>`
  }</div>`;
}

const CSS = `
:root{color-scheme:dark;--bg:#111213;--panel:#191919;--line:#303236;--ink:#f1f1ef;--soft:#b4b6ba;--blue:#338ced;--good:#0aac23;--warning:#fbb315;--serious:#f18a59;--critical:#dc3c3d;--neutral:#8b8e94;--mono:ui-monospace,"Cascadia Mono",Consolas,Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 "Segoe UI",system-ui,-apple-system,Roboto,sans-serif;overflow-wrap:break-word}
main,header,footer{max-width:1120px;margin:0 auto;padding:0 24px}
header{padding-top:40px}
h1{font-size:15px;font-weight:600;color:var(--soft);margin:0 0 12px}
.verdict{font-size:clamp(30px,5vw,48px);line-height:1.1;font-weight:650;letter-spacing:-.02em;margin:0 0 14px;text-wrap:balance}
.lede{font-size:18px;color:var(--soft);max-width:68ch;margin:0 0 20px}
.meta{display:flex;flex-wrap:wrap;gap:8px 20px;align-items:center;color:var(--soft);font-size:14px;margin:0 0 28px}
section{padding:32px 0 8px;border-top:1px solid var(--line);margin-top:32px}
h2{font-size:23px;line-height:1.25;margin:0 0 18px;letter-spacing:-.01em}
h3{font-size:16px;margin:0 0 8px}
p{margin:0 0 10px}
code{font:13px/1.5 var(--mono);color:var(--soft);overflow-wrap:anywhere}
a{color:#7ab6f5}
:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.synthetic{background:var(--warning);color:#0b0b0b;font-weight:600;padding:12px 24px;text-align:center}
.badge{display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:600;white-space:nowrap}
.badge i{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:50%;font-style:normal;font-size:11px;line-height:1;color:#0b0b0b;background:var(--neutral)}
.badge.good i,.mark.good{background:var(--good)}.badge.warning i,.mark.warning{background:var(--warning)}
.badge.serious i,.mark.serious{background:var(--serious)}.badge.critical i,.mark.critical{background:var(--critical);color:#fff}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:var(--panel);border:1px solid var(--line);border-radius:8px;overflow:hidden;margin:0 0 24px}
.stats div{box-shadow:0 0 0 1px var(--line);padding:16px 18px}
.stats dt{font-size:13px;color:var(--soft)}.stats dd{margin:2px 0 0;font-size:25px;font-weight:600;line-height:1.25}
.stats p{font-size:13px;color:var(--soft);margin:4px 0 0}.stats .unavailable dd,.rows .unavailable dd{color:var(--soft);font-style:italic;font-weight:400}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:20px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:20px}
figure{margin:0}figcaption{font-size:14px;color:var(--soft);margin-bottom:10px}
.timeline{margin:0 0 28px}
.marks{position:relative}
.mark{position:absolute;width:22px;height:22px;margin-left:-11px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:700;color:#0b0b0b;background:var(--neutral);box-shadow:0 0 0 2px var(--bg)}
.track{position:relative;height:40px}
.seg{display:block;border-radius:4px;background:var(--blue)}
.track .seg{position:absolute;top:0;height:100%;min-width:3px;display:grid;place-items:center}
.seg.silent{background:repeating-linear-gradient(135deg,#3a3c40 0 5px,#232427 5px 10px);border:1px solid #55585e}
.seg.lost{background:#2a1617;border:1px solid var(--critical)}
.seg.stopped{background:#232427;border:1px solid var(--line)}
.seg b{font-size:12px;font-weight:600;background:var(--bg);padding:1px 7px;border-radius:4px;white-space:nowrap}
.axis{display:flex;justify-content:space-between;font-size:12px;color:var(--soft);padding-top:6px;font-variant-numeric:tabular-nums}
.legend{list-style:none;display:flex;flex-wrap:wrap;gap:6px 20px;padding:0;margin:10px 0 0;font-size:13px;color:var(--soft)}
.legend li{display:flex;align-items:center;gap:8px}.legend .seg{width:20px;height:12px}
[data-tip]:hover::after,[data-tip]:focus::after{content:attr(data-tip);position:absolute;z-index:2;bottom:calc(100% + 8px);left:0;width:max-content;max-width:260px;background:#2b2d31;color:var(--ink);border:1px solid #55585e;border-radius:6px;padding:7px 10px;font-size:13px;font-weight:400;line-height:1.4;text-align:left}
.mark.end::after,.track .seg:last-child::after{left:auto!important;right:0}
.bars{display:grid;gap:7px;margin:24px 0}
.bar{display:grid;grid-template-columns:150px 1fr 64px;gap:12px;align-items:center}
.lane{height:14px}.fill{display:block;height:100%;min-width:2px;background:var(--blue);border-radius:0 4px 4px 0}
.num{font-size:13px;text-align:right;font-variant-numeric:tabular-nums}
.rows{margin:0}.rows div{display:grid;grid-template-columns:1fr auto;gap:0 14px;padding:8px 0;border-top:1px solid var(--line)}
.rows div:first-child{border-top:0}.rows dt{color:var(--soft);font-size:14px}.rows dd{margin:0;font-weight:600;text-align:right;font-size:14px}
.rows p{grid-column:1/-1;font-size:13px;color:var(--neutral);margin:0}.rows em{font-size:12px;color:var(--warning)}
.role{color:var(--soft);font-size:14px;margin-bottom:12px}
.incident{border:1px solid var(--line);background:var(--panel);border-radius:8px;padding:20px;margin:0 0 14px}
.incident header{padding:0;margin:0 0 10px;max-width:none;display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;font-size:13px;color:var(--soft)}
.incident h3{font-size:18px;line-height:1.35;overflow-wrap:anywhere}
.facts{display:grid;grid-template-columns:130px 1fr;gap:6px 16px;margin:12px 0;font-size:15px}
.facts dt{color:var(--soft)}.facts dd{margin:0;overflow-wrap:anywhere;min-width:0}
.plan{list-style:none;margin:0;padding:0}
.plan li{display:grid;grid-template-columns:100px 1fr;gap:4px 16px;align-items:start;padding:14px 0;border-top:1px solid var(--line)}
.plan li:first-child{border-top:0}.plan p{margin:0}.plan .why{color:var(--soft);font-size:14px;overflow-wrap:anywhere}
details{font-size:13px;color:var(--soft);margin-top:8px}summary{cursor:pointer;padding:3px 0}.paths{display:flex;flex-wrap:wrap;gap:4px 14px;margin:6px 0 0}
.scroll{overflow-x:auto;margin:0 0 20px}table{border-collapse:collapse;width:100%;font-size:14px}
th{text-align:left;color:var(--soft);font-weight:500;font-size:13px}th,td{padding:9px 16px 9px 0;border-bottom:1px solid var(--line);vertical-align:top;white-space:nowrap}
td code{white-space:nowrap}
.counts{list-style:none;padding:0;margin:0}.counts li{display:flex;justify-content:space-between;padding:5px 0;font-size:14px}.empty{color:var(--soft)}
.stack>*{margin-bottom:20px}
footer{padding-top:28px;padding-bottom:48px;color:var(--neutral);font-size:13px}
@media(max-width:640px){main,header,footer{padding-left:16px;padding-right:16px}header{padding-top:24px}.lede{font-size:16px}
.stats{grid-template-columns:1fr 1fr}.stats div{padding:12px}.stats dd{font-size:20px}.facts,.plan li{grid-template-columns:1fr}.facts dt{margin-top:6px;font-size:13px}
.bar{grid-template-columns:1fr 60px}.bar code{grid-column:1/-1}.panel,.incident{padding:16px}.track .seg b{font-size:11px;padding:1px 4px}.track .seg b.tight{display:none}}
@media print{body{background:#fff}}
`;

/**
 * Self-contained dashboard: inline CSS, no script, no network. The CSP blocks scripts and remote content
 * even if an escaping bug let markup through.
 */
export function renderHtml(report: OvernightReport): string {
  const { executive, coverage } = report;
  const notRecorded = `<em class="empty">Not recorded</em>`;
  const issues = report.issues.items
    .map(
      (issue) => `<article class="incident"><header>${
        issue.decision
          ? badge(issue.decision === "approve" ? "good" : issue.decision === "reject" ? "critical" : "warning", DECISION_LABEL[issue.decision])
          : badge("neutral", "No decision recorded")
      }<span>${h(issue.type ?? "not classified")}, ${h(issue.priority ?? "no priority")}</span></header>
<h3>${issue.url ? `<a href="${h(issue.url)}" rel="noreferrer">#${h(String(issue.number))}</a>` : `#${h(String(issue.number))}`} ${h(issue.title)}</h3>
<dl class="facts"><dt>Proposed labels</dt><dd>${h(issue.proposedLabels.join(", ") || "None")}</dd>
<dt>Approved</dt><dd>${h(issue.approvedLabels.join(", ") || "None")}</dd>
<dt>Rejected</dt><dd>${h(issue.rejectedLabels.join(", ") || "None")}</dd>
<dt>Pending</dt><dd>${h(issue.pendingLabels.join(", ") || "None")}</dd>
<dt>Confidence</dt><dd>${issue.confidence ?? notRecorded}</dd>
<dt>Review</dt><dd>${h(issue.decisionNotes ?? "No notes recorded")} (reviewed ${issue.timesReviewed} time${issue.timesReviewed === 1 ? "" : "s"}${issue.decidedIn ? `, latest in ${h(issue.decidedIn)}` : ""})</dd>
<dt>Duplicates</dt><dd>${h(issue.duplicateCandidates.map((d) => `#${d.issueNumber}: ${d.evidence}`).join("; ") || "None found")}</dd>
<dt>Related (inferred)</dt><dd>${h(issue.possiblyRelated.map((d) => `#${d.issueNumber}: ${d.evidence}`).join("; ") || "None found")}</dd>
<dt>Needs a human</dt><dd>${h(issue.awaitingHuman ?? "No")}</dd></dl></article>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>DevNight AI overnight report ${h(report.reportId)}</title>
<style>${CSS}</style>
</head>
<body>
${report.syntheticNotice ? `<div class="synthetic" role="note">Synthetic data. ${h(report.syntheticNotice)}</div>` : ""}
<header>
<h1>DevNight AI overnight intelligence report</h1>
<p class="verdict">${h(executive.headline)}</p>
<p class="lede">${h(executive.summary)}</p>
<div class="meta">${badge(STATUS_TONE[report.status], STATUS_TEXT[report.status])}${
    coverage.segments.some((s) => s.kind === "silent" || s.kind === "lost") ? badge("warning", "Gaps in activity") : ""
  }<span>${h(report.mode)}</span><span>${h(report.repository ?? "Repository not recorded")}</span><span>${formatTime(report.window.since)} to ${formatTime(report.window.until)}</span></div>
${timeline(report)}
</header>
<main>
<dl class="stats">${executive.metrics
    .map((m) => `<div class="${m.basis}"><dt>${h(m.label)}</dt><dd>${h(m.value)}</dd>${m.note ? `<p>${h(m.note)}</p>` : ""}</div>`)
    .join("")}</dl>
<div class="pair">
<div class="panel"><h3>Most important finding</h3><p>${h(executive.mostImportantFinding)}</p></div>
<div class="panel"><h3>Unresolved problem</h3><p>${h(executive.unresolvedProblem)}</p></div>
</div>

<section id="actions"><h2>Morning action plan</h2>
${
  report.actions.length === 0
    ? `<p class="empty">No action is needed based on the records for this window.</p>`
    : `<p class="role">Priorities and actions are inferred from the evidence listed with each one.</p><ol class="plan">${report.actions
        .map(
          (a) =>
            `<li>${badge(SEVERITY_TONE[a.priority], capital(a.priority))}<div><p>${h(a.action)}</p><p class="why">${h(a.reason)}</p>${evidence(a.evidence)}</div></li>`
        )
        .join("")}</ol>`
}</section>

<section id="incidents"><h2>Failures and incidents</h2>
${
  report.incidents.length === 0
    ? `<p class="empty">No incidents were found in the records for this window.</p>`
    : report.incidents
        .map(
          (i) => `<article class="incident"><header>${badge(SEVERITY_TONE[i.severity], capital(i.severity))}<span>${i.id}</span><span>${
            RECOVERY_LABEL[i.recovery]
          }</span></header><h3>${h(i.title)}</h3>
<dl class="facts"><dt>What happened</dt><dd>${h(i.whatHappened)}</dd><dt>When</dt><dd>${h(i.when)}</dd><dt>Impact</dt><dd>${h(i.impact)}</dd><dt>Recovery</dt><dd>${h(i.recoveryDetail)}</dd><dt>Next action</dt><dd>${h(i.nextAction)}</dd></dl>${evidence(i.evidence)}</article>`
        )
        .join("")
}</section>

<section id="agents"><h2>Agent performance</h2><div class="pair">${report.agents
    .map((a) => `<article class="panel"><h3>${h(a.name)}</h3><p class="role">${h(a.role)}</p>${metricRows(a.metrics)}${evidence(a.evidence)}</article>`)
    .join("")}</div></section>

<section id="issues"><h2>GitHub issue intelligence</h2>
<div class="pair stack"><div>${metricRows(report.issues.metrics)}</div>${countList("Categories", report.issues.byType)}${countList("Priorities", report.issues.byPriority)}</div>
${issues}</section>

<section id="reliability"><h2>Reliability and recovery</h2>
${metricRows(report.reliability)}
${durationChart(report)}
${
  report.slots.length === 0
    ? `<p class="empty">No slots ran in this window.</p>`
    : table(
        "Slots",
        ["Slot", "Status", "Started", "Late by", "Steps", "Attempts", "Checkpoint"],
        report.slots.map((s) => [
          `<code>${h(s.runId)}</code>`,
          badge(SLOT_TONE[s.status], capital(s.status) + (s.failedStep ? ` at ${s.failedStep}` : "")),
          s.startedAt ? formatTime(s.startedAt) : notRecorded,
          s.startDelayMs === null ? notRecorded : formatDuration(s.startDelayMs),
          `${s.completedSteps.length} of 5`,
          s.attempts ? String(s.attempts) : notRecorded,
          h(s.checkpointPhase ?? "None"),
        ])
      )
}</section>

<section id="audit"><h2>Audit trail</h2>
<dl class="facts"><dt>Report ID</dt><dd><code>${h(report.reportId)}</code></dd><dt>Generated</dt><dd>${formatTime(report.generatedAt)}</dd>
<dt>First record</dt><dd>${coverage.evidenceStart ? formatTime(coverage.evidenceStart) : notRecorded}</dd><dt>Last record</dt><dd>${
    coverage.evidenceEnd ? formatTime(coverage.evidenceEnd) : notRecorded
  }</dd></dl>
${
  report.slots.length === 0
    ? ""
    : `<details><summary>Checkpoint references (${report.slots.length})</summary>${table(
        "Checkpoint references",
        ["Slot", "Saved", "Workflow run", "Model"],
        report.slots.map((s) => [
          `<code>${h(s.runId)}</code>`,
          s.checkpointSavedAt ? formatTime(s.checkpointSavedAt) : notRecorded,
          s.workflowRunId ? `<code>${h(s.workflowRunId)}</code>` : notRecorded,
          h(s.model ?? "Not recorded"),
        ])
      )}</details>`
}
<details><summary>Data sources (${report.audit.sources.length})</summary>${table(
    "Data sources",
    ["File", "State", "Records"],
    report.audit.sources.map((s) => [`<code>${h(s.path)}</code>`, h(s.state), String(s.records)])
  )}</details>
<h3 style="margin-top:20px">Not recorded by DevNight AI</h3><ul>${report.notRecorded.map((n) => `<li>${h(n)}</li>`).join("")}</ul>
</section>
</main>
<footer>Figures are measured from saved records unless marked inferred or not recorded.</footer>
</body>
</html>
`;
}
