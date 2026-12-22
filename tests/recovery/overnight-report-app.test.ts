import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startDevNight } from "../../src/app.js";
import type { OvernightReport } from "../../src/reports/overnight-report.js";
import { loadScheduleState } from "../../src/scheduler/nightly-runner.js";
import { NIGHT, writeNight } from "../fixtures/overnight-fixture.js";
import { FIXTURE_GITHUB_TOKEN, FIXTURE_LLM_KEY, fixtureEnv, fixtureFetch, fixtureOctokit, readEffects } from "./app-fixture.js";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));

/** Runs the real app until one slot settles, then stops it. Always stops the app, even on timeout. */
async function runOneSlot(dir: string, fetchImpl: typeof fetch): Promise<void> {
  const app = startDevNight({ env: fixtureEnv(dir), octokit: fixtureOctokit(dir), fetch: fetchImpl });
  try {
    const deadline = Date.now() + 30_000;
    while (loadScheduleState(join(dir, "data")).history.length === 0) {
      if (Date.now() > deadline) throw new Error("Timed out waiting for the slot.");
      await new Promise((r) => setTimeout(r, 25));
    }
  } finally {
    await app.stop();
  }
}

const reportsIn = (dir: string) => readdirSync(join(dir, "runs", "reports")).filter((f) => f.startsWith("overnight-"));

describe("Overnight report in the running app", () => {
  it("writes all four formats after a failed slot, which previously produced no report", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-report-fail-"));
    try {
      const rejected: typeof fetch = async () =>
        new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: `bad key ${FIXTURE_LLM_KEY}` } }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      await runOneSlot(dir, rejected);

      assert.equal(loadScheduleState(join(dir, "data")).history[0].status, "failed");
      const files = reportsIn(dir);
      assert.deepEqual(files.map((f) => f.replace(/^overnight-\w+-/, "")).sort(), [
        "overnight-report.html",
        "overnight-report.json",
        "overnight-report.md",
        "overnight-summary.txt",
      ]);
      assert.ok(!readdirSync(join(dir, "runs", "reports")).some((f) => f.includes("morning-report")));
      const read = (suffix: string) => readFileSync(join(dir, "runs", "reports", files.find((f) => f.endsWith(suffix))!), "utf8");
      const report = JSON.parse(read(".json")) as OvernightReport;
      assert.equal(report.status, "failed");
      assert.equal(report.slots[0].failedStep, "issue_analyst");
      assert.equal(report.incidents[0].kind, "api_error");
      for (const suffix of [".json", ".md", ".html", ".txt"]) {
        assert.ok(!read(suffix).includes(FIXTURE_LLM_KEY) && !read(suffix).includes(FIXTURE_GITHUB_TOKEN));
      }
      assert.ok(!readEffects(dir).includes("github.addLabels"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps the run succeeded when no report can be written", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-report-blocked-"));
    try {
      mkdirSync(join(dir, "runs"), { recursive: true });
      writeFileSync(join(dir, "runs", "reports"), "a file where the reports folder should be");
      await runOneSlot(dir, fixtureFetch(dir));

      const [attempt] = loadScheduleState(join(dir, "data")).history;
      assert.equal(attempt.status, "succeeded", attempt.error);
      assert.match(readFileSync(join(dir, "runs", "devnight-service.jsonl"), "utf8"), /"event":"report.failed"/);
      assert.match(readFileSync(join(dir, "runs", `${attempt.epoch}.jsonl`), "utf8"), /"event":"report.failed"/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("generates a report on demand from saved files, with no credentials and no service start", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-report-cli-"));
    try {
      const { dataDir, logDir } = writeNight(dir, { slots: [{ minute: 60 }] });
      const before = readFileSync(join(logDir, "devnight-service.jsonl"), "utf8");
      const run = (...args: string[]) =>
        new Promise<{ status: number | null; stderr: string }>((resolve, reject) => {
          const child = spawn(process.execPath, ["--import", "tsx", join(projectRoot, "src", "report.ts"), ...args], {
            cwd: projectRoot,
            stdio: ["ignore", "ignore", "pipe"],
            timeout: 60_000,
            env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DEVNIGHT_ENV_FILE: "", OMEGA_DATA_DIR: dataDir, OMEGA_LOG_DIR: logDir },
          });
          let stderr = "";
          child.stderr.on("data", (chunk) => (stderr += String(chunk)));
          child.once("error", reject);
          child.once("close", (status) => resolve({ status, stderr }));
        });
      const [ok, bad] = await Promise.all([run("--since", NIGHT.since, "--until", NIGHT.until), run("--since", "not-a-date")]);
      assert.equal(ok.status, 0, ok.stderr);
      assert.equal(reportsIn(dir).length, 4);
      assert.equal(readFileSync(join(logDir, "devnight-service.jsonl"), "utf8"), before);
      assert.ok(!existsSync(join(dataDir, "schedule.lock")));

      assert.equal(bad.status, 1);
      assert.match(bad.stderr, /Report failed/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
