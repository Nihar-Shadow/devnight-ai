import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertSafeId, redactDeep } from "../config/environment.js";
import { collectOvernightEvidence } from "./evidence.js";
import { buildOvernightReport, type OvernightReport } from "./overnight-report.js";
import { renderHtml } from "./render-html.js";
import { renderChat, renderMarkdown } from "./render-text.js";

export interface SavedOvernightReport {
  readonly report: OvernightReport;
  readonly markdownPath: string;
  readonly jsonPath: string;
  readonly htmlPath: string;
  readonly chatPath: string;
}

export function overnightReportId(since: string): string {
  return `overnight-${new Date(since).toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
}

/**
 * Collects a window's evidence and writes `<reportId>-overnight-report.{md,json,html}` plus a chat summary.
 *
 * Redaction happens first, on the raw evidence inside the collector, because shortening text can cut a secret
 * into a piece that no longer matches. The finished model gets a second pass as a safety net. Every format is
 * rendered from that model alone. Rendered files are not redacted again: a pattern could remove their markup.
 * Runtime state is only read; per-slot `*-morning-report.*` files are never touched.
 */
export function generateOvernightReport(options: {
  readonly dataDir: string;
  readonly logDir: string;
  readonly outputDir: string;
  readonly since: string;
  readonly until: string;
  readonly knownSecrets?: readonly string[];
  readonly now?: Date;
  readonly syntheticNotice?: string;
}): SavedOvernightReport {
  const secrets = options.knownSecrets ?? [];
  const reportId = assertSafeId(overnightReportId(options.since), "reportId");
  const evidence = collectOvernightEvidence(options);
  const report = redactDeep(
    buildOvernightReport(evidence, {
      reportId,
      generatedAt: (options.now ?? new Date()).toISOString(),
      syntheticNotice: options.syntheticNotice,
    }),
    secrets
  );

  mkdirSync(options.outputDir, { recursive: true });
  const save = (suffix: string, content: string): string => {
    const path = join(options.outputDir, `${reportId}-${suffix}`);
    writeFileSync(`${path}.tmp`, content, "utf8");
    renameSync(`${path}.tmp`, path);
    return path;
  };
  return {
    report,
    jsonPath: save("overnight-report.json", `${JSON.stringify(report, null, 2)}\n`),
    markdownPath: save("overnight-report.md", renderMarkdown(report)),
    htmlPath: save("overnight-report.html", renderHtml(report)),
    chatPath: save("overnight-summary.txt", renderChat(report)),
  };
}
