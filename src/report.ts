import { parseArgs } from "node:util";
import { join } from "node:path";
import { loadProjectEnv, redactSecrets } from "./config/environment.js";
import { generateOvernightReport } from "./reports/generate.js";

/**
 * On-demand report: `npm run report -- --since <ISO date> [--until <ISO date>] [--out <folder>]`.
 * Reads saved files only. It never starts the scheduler and never calls GitHub or a model.
 * `.env` is read solely to learn which values must be redacted and where the data folders are.
 */
const knownSecrets = () =>
  ["GITHUB_TOKEN", "LLM_API_KEY", "GEMINI_API_KEY", "SONAR_TOKEN"]
    .map((name) => process.env[name]?.trim())
    .filter((value): value is string => Boolean(value));

try {
  loadProjectEnv();
  const { values } = parseArgs({
    options: { since: { type: "string" }, until: { type: "string" }, out: { type: "string" } },
  });
  const until = values.until ?? new Date().toISOString();
  const since = values.since ?? new Date(Date.parse(until) - 24 * 60 * 60 * 1000).toISOString();
  const logDir = process.env.OMEGA_LOG_DIR?.trim() || "runs";
  const saved = generateOvernightReport({
    dataDir: process.env.OMEGA_DATA_DIR?.trim() || "data",
    logDir,
    outputDir: values.out ?? join(logDir, "reports"),
    since,
    until,
    knownSecrets: knownSecrets(),
  });
  console.log(`${saved.report.executive.headline}. ${saved.report.executive.summary}`);
  for (const path of [saved.markdownPath, saved.jsonPath, saved.htmlPath, saved.chatPath]) {
    console.log(`  ${path}`);
  }
} catch (error) {
  console.error(
    `Report failed: ${redactSecrets(error instanceof Error ? error.message : String(error), knownSecrets())}`
  );
  process.exitCode = 1;
}
