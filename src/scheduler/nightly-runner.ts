import { withFileLock } from "@future-agi/omega-core";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readJsonIfExists, writeAtomicJson } from "../storage/execution-store.js";

export interface ScheduleRunRecord {
  readonly epoch: string;
  readonly runId: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly status: "succeeded" | "failed" | "interrupted";
  readonly error?: string;
}

export interface NightlyScheduleState {
  readonly lastRunAt: string | null;
  readonly activeRunId: string | null;
  /** Pid of the process executing activeRunId; lets a later tick detect a crashed owner. */
  readonly activeRunPid?: number | null;
  readonly activeRunEpoch?: string | null;
  readonly activeRunStartedAt?: string | null;
  readonly timeZone: string;
  readonly intervalMs: number;
  readonly history: readonly ScheduleRunRecord[];
}

export interface ScheduleEvaluation {
  readonly due: boolean;
  readonly reason: "never_run" | "interval_elapsed" | "not_due" | "already_running" | "retry_backoff";
  readonly epoch: string;
  readonly missedIntervals: number;
}

export interface NightlyTickResult {
  readonly executed: boolean;
  readonly evaluation: ScheduleEvaluation;
  readonly status?: "succeeded" | "failed";
  readonly runId?: string;
  readonly error?: string;
}

const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAEMON_RETRY_BACKOFF_MS = 15 * 60 * 1000;

export function formatEpoch(date: Date): string {
  return `nightly-${date.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
}

export function loadScheduleState(
  dataDir: string,
  defaults: { readonly timeZone?: string; readonly intervalMs?: number } = {}
): NightlyScheduleState {
  const filePath = join(dataDir, "schedule-state.json");
  const existing = readJsonIfExists<NightlyScheduleState>(filePath);
  if (existing) {
    return existing;
  }
  return {
    lastRunAt: null,
    activeRunId: null,
    timeZone: defaults.timeZone ?? "UTC",
    intervalMs: defaults.intervalMs ?? DEFAULT_INTERVAL_MS,
    history: [],
  };
}

export function saveScheduleState(dataDir: string, state: NightlyScheduleState): void {
  writeAtomicJson(join(dataDir, "schedule-state.json"), state);
}

export function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Evaluates whether a scheduled run is due without advancing state.
 */
export function evaluateScheduleDue(
  state: NightlyScheduleState,
  now: Date,
  retryBackoffMs = 0
): ScheduleEvaluation {
  if (state.activeRunId) {
    return {
      due: false,
      reason: "already_running",
      epoch: formatEpoch(now),
      missedIntervals: 0,
    };
  }

  const lastAttempt = state.history[state.history.length - 1];
  if (
    retryBackoffMs > 0 &&
    lastAttempt &&
    lastAttempt.status === "failed" &&
    now.getTime() - Date.parse(lastAttempt.endedAt) < retryBackoffMs
  ) {
    return {
      due: false,
      reason: "retry_backoff",
      epoch: formatEpoch(now),
      missedIntervals: 0,
    };
  }

  // A slot whose owner crashed is retried under its own epoch, so the run resumes its checkpoint.
  const interruptedEpoch =
    lastAttempt?.status === "interrupted" && lastAttempt.epoch !== "unknown"
      ? lastAttempt.epoch
      : undefined;

  if (!state.lastRunAt) {
    return {
      due: true,
      reason: "never_run",
      epoch: interruptedEpoch ?? formatEpoch(now),
      missedIntervals: 1,
    };
  }

  const lastMs = Date.parse(state.lastRunAt);
  const elapsedMs = now.getTime() - lastMs;
  if (elapsedMs < state.intervalMs) {
    return {
      due: false,
      reason: "not_due",
      epoch: formatEpoch(now),
      missedIntervals: 0,
    };
  }

  const missedIntervals = Math.max(1, Math.floor(elapsedMs / state.intervalMs));
  // Catch up one missed interval at a time, oldest first (41-nightly-scheduled-agent pattern).
  const targetSlot = new Date(lastMs + state.intervalMs);
  return {
    due: true,
    reason: "interval_elapsed",
    epoch: interruptedEpoch ?? formatEpoch(targetSlot),
    missedIntervals,
  };
}

/**
 * Executes one nightly schedule tick.
 *
 * The schedule lock is held only while claiming and finalizing a slot, never during the run itself;
 * the persisted activeRunId/activeRunPid is what prevents overlapping runs. A slot claimed by a process
 * that has since died is recorded as "interrupted" and released. lastRunAt advances ONLY on success.
 */
export async function runNightlyTick(options: {
  readonly dataDir: string;
  readonly now?: () => Date;
  readonly timeZone?: string;
  readonly intervalMs?: number;
  /** Minimum wait after a failed attempt before retrying (an interrupted one resumes at once). Default 0. */
  readonly retryBackoffMs?: number;
  readonly executeRun: (context: { readonly runId: string; readonly epoch: string }) => Promise<void>;
}): Promise<NightlyTickResult> {
  const nowFn = options.now ?? (() => new Date());
  const lockPath = join(options.dataDir, "schedule.lock");
  const loadState = () =>
    loadScheduleState(options.dataDir, {
      timeZone: options.timeZone,
      intervalMs: options.intervalMs,
    });

  type Claim =
    | { readonly evaluation: ScheduleEvaluation; readonly runId?: undefined }
    | {
        readonly evaluation: ScheduleEvaluation;
        readonly runId: string;
        readonly startedAt: string;
        readonly previousLastRunAt: string | null;
      };

  const claim = await withFileLock(lockPath, async (): Promise<Claim> => {
    const now = nowFn();
    let state = loadState();

    if (state.activeRunId && state.activeRunPid && !processIsAlive(state.activeRunPid)) {
      state = {
        ...state,
        activeRunId: null,
        activeRunPid: null,
        activeRunEpoch: null,
        activeRunStartedAt: null,
        history: [
          ...state.history,
          {
            epoch: state.activeRunEpoch ?? "unknown",
            runId: state.activeRunId,
            startedAt: state.activeRunStartedAt ?? now.toISOString(),
            endedAt: now.toISOString(),
            status: "interrupted",
            error: `Owner process ${state.activeRunPid} exited before completing the run.`,
          },
        ],
      };
      saveScheduleState(options.dataDir, state);
    }

    const evaluation = evaluateScheduleDue(state, now, options.retryBackoffMs ?? 0);
    if (!evaluation.due) {
      return { evaluation };
    }

    const runId = `${evaluation.epoch}-${now.getTime()}`;
    const startedAt = now.toISOString();
    saveScheduleState(options.dataDir, {
      ...state,
      activeRunId: runId,
      activeRunPid: process.pid,
      activeRunEpoch: evaluation.epoch,
      activeRunStartedAt: startedAt,
    });
    return { evaluation, runId, startedAt, previousLastRunAt: state.lastRunAt };
  });

  if (claim.runId === undefined) {
    return { executed: false, evaluation: claim.evaluation };
  }

  const { evaluation, runId, startedAt, previousLastRunAt } = claim;
  let failure: string | undefined;
  try {
    await options.executeRun({ runId, epoch: evaluation.epoch });
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }

  return withFileLock(lockPath, async () => {
    const state = loadState();
    const endedAt = nowFn().toISOString();
    const released = {
      ...state,
      activeRunId: null,
      activeRunPid: null,
      activeRunEpoch: null,
      activeRunStartedAt: null,
    };

    if (failure !== undefined) {
      saveScheduleState(options.dataDir, {
        ...released,
        history: [
          ...state.history,
          { epoch: evaluation.epoch, runId, startedAt, endedAt, status: "failed", error: failure },
        ],
      });
      return { executed: true, evaluation, status: "failed", runId, error: failure } as const;
    }

    // Advance lastRunAt by exactly one interval slot (or start time on first run) only on success.
    const nextLastRunAt = previousLastRunAt
      ? new Date(Date.parse(previousLastRunAt) + state.intervalMs).toISOString()
      : startedAt;
    saveScheduleState(options.dataDir, {
      ...released,
      lastRunAt: nextLastRunAt,
      history: [
        ...state.history,
        { epoch: evaluation.epoch, runId, startedAt, endedAt, status: "succeeded" },
      ],
    });
    return { executed: true, evaluation, status: "succeeded", runId } as const;
  });
}

/**
 * Runs a polling daemon for long-lived (6+ hour) autonomous execution with graceful SIGINT/SIGTERM shutdown.
 * Tick errors are reported via onError and never crash the daemon; stop() resolves once any in-flight
 * run has finished and the schedule state has been persisted.
 */
export function startNightlyDaemon(options: {
  readonly dataDir: string;
  readonly pollIntervalMs?: number;
  readonly scheduleIntervalMs?: number;
  readonly timeZone?: string;
  /** Wait after a failed run before retrying. Default 15 minutes. */
  readonly retryBackoffMs?: number;
  readonly executeRun: (context: { readonly runId: string; readonly epoch: string }) => Promise<void>;
  readonly onTick?: (result: NightlyTickResult) => void;
  readonly onError?: (error: unknown) => void;
}): { readonly stop: () => Promise<void> } {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> = Promise.resolve();
  const pollMs = options.pollIntervalMs ?? 60_000;

  const tick = async () => {
    try {
      const result = await runNightlyTick({
        dataDir: options.dataDir,
        intervalMs: options.scheduleIntervalMs,
        timeZone: options.timeZone,
        retryBackoffMs: options.retryBackoffMs ?? DEFAULT_DAEMON_RETRY_BACKOFF_MS,
        executeRun: options.executeRun,
      });
      options.onTick?.(result);
    } catch (error) {
      options.onError?.(error);
    }
  };

  const scheduleNext = () => {
    if (stopped) {
      return;
    }
    timer = setTimeout(() => {
      if (stopped) {
        return;
      }
      inFlight = tick().then(scheduleNext);
    }, pollMs);
  };

  const onSignal = () => {
    void stop();
  };

  const stop = async () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
    }
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    await inFlight;
  };

  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  scheduleNext();

  return { stop };
}

export interface RuntimeHealthSnapshot {
  readonly capturedAt: string;
  readonly rssBytes: number;
  readonly heapUsedBytes: number;
  readonly dataDirBytes: number;
  readonly logDirBytes: number;
  readonly fileCount: number;
}

function measureDirectory(dir: string): { readonly bytes: number; readonly files: number } {
  if (!existsSync(dir)) {
    return { bytes: 0, files: 0 };
  }
  let bytes = 0;
  let files = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = measureDirectory(fullPath);
      bytes += sub.bytes;
      files += sub.files;
    } else if (entry.isFile()) {
      bytes += statSync(fullPath).size;
      files += 1;
    }
  }
  return { bytes, files };
}

/**
 * Captures process memory and persistent storage disk usage for 6+ hour endurance monitoring.
 */
export function collectRuntimeHealth(dirs: {
  readonly dataDir: string;
  readonly logDir: string;
}): RuntimeHealthSnapshot {
  const mem = process.memoryUsage();
  const dataStats = measureDirectory(dirs.dataDir);
  const logStats = measureDirectory(dirs.logDir);

  return {
    capturedAt: new Date().toISOString(),
    rssBytes: mem.rss,
    heapUsedBytes: mem.heapUsed,
    dataDirBytes: dataStats.bytes,
    logDirBytes: logStats.bytes,
    fileCount: dataStats.files + logStats.files,
  };
}
