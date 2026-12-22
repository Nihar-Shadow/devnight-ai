import type { ModelProvider } from "@future-agi/omega-core";
import type { Octokit } from "@octokit/rest";
import { join } from "node:path";
import { redactSecrets, validateEnvironment, type EnvironmentConfig } from "./config/environment.js";
import { createGitHubContext, type GitHubContext } from "./github/client.js";
import { createLlmProvider } from "./llm/provider.js";
import { RunLogger } from "./logging/run-logger.js";
import { loadWorkflowCheckpoint, withRunLock } from "./omega/checkpoint.js";
import { detectInterruptedRuns, resumeFromCheckpoint } from "./omega/recovery.js";
import { createTriageRunner } from "./omega/runtime.js";
import { buildTriageWorkflow, createTriageTools } from "./omega/workflow.js";
import { generateOvernightReport } from "./reports/generate.js";
import { collectRuntimeHealth, startNightlyDaemon } from "./scheduler/nightly-runner.js";
import { ExecutionStore } from "./storage/execution-store.js";

export interface DevNightAppOptions {
  readonly env?: Record<string, string | undefined>;
  /** Injected for tests; otherwise built from LLM_PROVIDER / LLM_API_KEY / LLM_MODEL. */
  readonly model?: ModelProvider;
  /** Injected for tests; otherwise a real authenticated Octokit. */
  readonly octokit?: Octokit;
  /** Injected for tests: the fetch the live LLM provider uses. */
  readonly fetch?: typeof fetch;
}

export interface DevNightApp {
  readonly config: EnvironmentConfig;
  readonly serviceLogPath: string;
  /** Stops polling, waits for any in-flight run, and logs shutdown. Idempotent. */
  stop(): Promise<void>;
}

const DEFAULT_MAX_ISSUES = 25;
const REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;

interface SlotContext {
  readonly config: EnvironmentConfig;
  readonly model: ModelProvider;
  readonly github: GitHubContext;
  readonly store: ExecutionStore;
  readonly knownSecrets: readonly string[];
}

/**
 * Executes one scheduled slot. The workflow runId is the slot's epoch, so a slot retried after a crash
 * resumes its own checkpoint and reuses its own idempotency keys instead of starting over.
 */
export async function runScheduledSlot(ctx: SlotContext, epoch: string): Promise<void> {
  const runId = epoch;
  const logDir = ctx.config.omegaLogDir;
  const logger = new RunLogger({ runId, logDir, knownSecrets: ctx.knownSecrets });
  // The workflow template reads input.maxIssues, so it must always be present.
  const input = { maxIssues: DEFAULT_MAX_ISSUES };
  const tools = createTriageTools({
    runId,
    github: ctx.github,
    logger,
    store: ctx.store,
    reportDir: join(logDir, "reports"),
  });
  const runner = createTriageRunner({ runId, model: ctx.model, tools, logger, store: ctx.store, workflowInput: input });
  const workflow = buildTriageWorkflow(ctx.model.id);

  const existing = loadWorkflowCheckpoint(ctx.store.checkpointsDir, runId);
  if (existing?.checkpoint.phase === "finished") {
    logger.log({ event: "run.skipped", data: { reason: "checkpoint already finished" } });
    return;
  }

  logger.log({
    event: existing ? "run.resume" : "run.start",
    agent: "issue-analyst,quality-guardian",
    data: { model: ctx.model.id, dryRun: ctx.github.dryRun, repository: `${ctx.github.owner}/${ctx.github.repo}` },
  });

  const result = existing
    ? await resumeFromCheckpoint({
        runId,
        checkpointsDir: ctx.store.checkpointsDir,
        runner,
        workflow,
        logger,
        store: ctx.store,
      })
    : await withRunLock(ctx.store.checkpointsDir, runId, () => runner.run(workflow, { input }));

  if (result.status !== "succeeded") {
    const failedStep = result.steps.find((s) => s.status === "failed");
    const detail = failedStep ? `${failedStep.nodeId}: ${failedStep.error ?? "failed"}` : result.statusReason;
    const reason = redactSecrets(String(detail ?? result.status), ctx.knownSecrets);
    logger.log({ level: "error", event: "run.failed", data: { status: result.status }, error: reason });
    throw new Error(`Run ${runId} ${result.status}: ${reason}`);
  }
}

/**
 * Production composition root: validates configuration, builds the live services, reports interrupted
 * runs, and starts the nightly daemon (whose ticks run, or resume, one slot at a time).
 */
export function startDevNight(options: DevNightAppOptions = {}): DevNightApp {
  const config = validateEnvironment(options.env ?? process.env);
  const knownSecrets = [
    config.githubToken,
    config.llmApiKey,
    config.geminiApiKey,
    config.sonarToken,
  ].filter((s): s is string => Boolean(s));
  const model = options.model ?? createLlmProvider(config, { fetch: options.fetch });
  const github = createGitHubContext({
    token: config.githubToken,
    owner: config.githubOwner,
    repo: config.githubRepo,
    dryRun: config.dryRun,
    octokit: options.octokit,
  });
  const store = new ExecutionStore(config.omegaDataDir);
  // Taken before service.start is logged, so the report window always includes that event.
  const startedAtMs = Date.now();
  const service = new RunLogger({ runId: "devnight-service", logDir: config.omegaLogDir, knownSecrets });
  const sampleHealth = () =>
    collectRuntimeHealth({ dataDir: config.omegaDataDir, logDir: config.omegaLogDir });

  service.log({
    event: "service.start",
    data: {
      pid: process.pid,
      repository: `${github.owner}/${github.repo}`,
      dryRun: github.dryRun,
      model: model.id,
      scheduleIntervalMs: config.scheduleIntervalMs,
      pollIntervalMs: config.pollIntervalMs,
      health: { ...sampleHealth() },
    },
  });

  // Report only: the scheduler retries the interrupted slot and runScheduledSlot resumes its checkpoint.
  const interrupted = detectInterruptedRuns(store.checkpointsDir, (runId, error) =>
    service.log({ level: "error", event: "checkpoint.invalid", data: { runId }, error: error.message })
  );
  service.log({
    event: "recovery.detected",
    data: { interruptedRunIds: interrupted.map((e) => e.runId) },
  });

  /**
   * Refreshes the overnight report after a slot has settled, whatever its result. It runs once the scheduler
   * has saved that result, and swallows its own errors, so reporting can never change a run's outcome.
   * A long-lived service gets one report per 24 hours of uptime.
   */
  const refreshOvernightReport = () => {
    try {
      const now = Date.now();
      const windowStart = startedAtMs + Math.floor((now - startedAtMs) / REPORT_WINDOW_MS) * REPORT_WINDOW_MS;
      const saved = generateOvernightReport({
        dataDir: config.omegaDataDir,
        logDir: config.omegaLogDir,
        outputDir: join(config.omegaLogDir, "reports"),
        since: new Date(windowStart).toISOString(),
        until: new Date(now).toISOString(),
        knownSecrets,
      });
      service.log({
        event: "report.saved",
        data: { status: saved.report.status, htmlPath: saved.htmlPath, markdownPath: saved.markdownPath },
      });
    } catch (error) {
      service.log({
        level: "error",
        event: "report.failed",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const slot: SlotContext = { config, model, github, store, knownSecrets };
  const daemon = startNightlyDaemon({
    dataDir: config.omegaDataDir,
    pollIntervalMs: config.pollIntervalMs,
    scheduleIntervalMs: config.scheduleIntervalMs,
    executeRun: ({ epoch }) => runScheduledSlot(slot, epoch),
    onTick: (result) => {
      service.log({
        level: result.status === "failed" ? "error" : "info",
        event: "schedule.tick",
        data: {
          executed: result.executed,
          reason: result.evaluation.reason,
          epoch: result.evaluation.epoch,
          ...(result.status ? { status: result.status } : {}),
          health: { ...sampleHealth() },
        },
        ...(result.error ? { error: result.error } : {}),
      });
      if (result.executed) {
        refreshOvernightReport();
      }
    },
    onError: (error) =>
      service.log({
        level: "error",
        event: "schedule.error",
        error: error instanceof Error ? error.message : String(error),
      }),
  });

  let stopping: Promise<void> | undefined;
  return {
    config,
    serviceLogPath: service.logFilePath,
    stop: () =>
      (stopping ??= daemon.stop().then(() => {
        service.log({ event: "service.stop", data: { health: { ...sampleHealth() } } });
      })),
  };
}
