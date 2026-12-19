import {
  withFileLock,
  type AgentWorkflowCheckpoint,
  type FileLockOptions,
  type JsonObject,
} from "@future-agi/omega-core";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assertSafeId } from "../config/environment.js";
import { writeAtomicJson } from "../storage/execution-store.js";

export const CHECKPOINT_SCHEMA_VERSION = 1 as const;

export interface PersistedCheckpointEnvelope {
  readonly version: typeof CHECKPOINT_SCHEMA_VERSION;
  readonly runId: string;
  readonly workflowRunId: string;
  readonly savedAt: string;
  readonly input: JsonObject;
  readonly checkpoint: AgentWorkflowCheckpoint;
}

export class CheckpointValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckpointValidationError";
  }
}

export function checkpointFilePath(checkpointsDir: string, runId: string): string {
  return join(checkpointsDir, `${assertSafeId(runId, "runId")}.json`);
}

export function checkpointHistoryPath(checkpointsDir: string, runId: string): string {
  return join(checkpointsDir, `${assertSafeId(runId, "runId")}.jsonl`);
}

export function checkpointLockPath(checkpointsDir: string, runId: string): string {
  return join(checkpointsDir, `${assertSafeId(runId, "runId")}.lock`);
}

/**
 * Validates that a parsed checkpoint envelope matches the expected Omega checkpoint schema.
 */
export function validateCheckpointEnvelope(raw: unknown): PersistedCheckpointEnvelope {
  if (typeof raw !== "object" || raw === null) {
    throw new CheckpointValidationError("Checkpoint envelope must be a JSON object.");
  }

  const env = raw as Record<string, unknown>;
  if (env.version !== CHECKPOINT_SCHEMA_VERSION) {
    throw new CheckpointValidationError(
      `Unsupported checkpoint version: ${String(env.version)}`
    );
  }
  if (typeof env.runId !== "string" || env.runId.trim().length === 0) {
    throw new CheckpointValidationError("Checkpoint envelope missing runId.");
  }
  if (typeof env.workflowRunId !== "string" || env.workflowRunId.trim().length === 0) {
    throw new CheckpointValidationError("Checkpoint envelope missing workflowRunId.");
  }
  if (typeof env.input !== "object" || env.input === null || Array.isArray(env.input)) {
    throw new CheckpointValidationError("Checkpoint envelope missing input object.");
  }

  const cp = env.checkpoint as Record<string, unknown> | undefined;
  if (typeof cp !== "object" || cp === null) {
    throw new CheckpointValidationError("Checkpoint envelope missing checkpoint payload.");
  }

  const validPhases = new Set(["after_superstep", "waiting", "failed", "finished"]);
  if (
    typeof cp.id !== "string" ||
    !validPhases.has(String(cp.phase)) ||
    typeof cp.superstep !== "number" ||
    !Array.isArray(cp.completedNodeIds) ||
    !Array.isArray(cp.nextNodeIds) ||
    typeof cp.state !== "object" ||
    cp.state === null
  ) {
    throw new CheckpointValidationError("Checkpoint payload failed structural validation.");
  }

  return raw as PersistedCheckpointEnvelope;
}

/**
 * Atomically saves an Omega workflow checkpoint and appends an audit entry to its .jsonl history.
 */
export function saveWorkflowCheckpoint(options: {
  readonly checkpointsDir: string;
  readonly runId: string;
  readonly workflowRunId: string;
  readonly input: JsonObject;
  readonly checkpoint: AgentWorkflowCheckpoint;
}): PersistedCheckpointEnvelope {
  mkdirSync(options.checkpointsDir, { recursive: true });

  const envelope: PersistedCheckpointEnvelope = {
    version: CHECKPOINT_SCHEMA_VERSION,
    runId: options.runId,
    workflowRunId: options.workflowRunId,
    savedAt: new Date().toISOString(),
    input: options.input,
    checkpoint: options.checkpoint,
  };

  validateCheckpointEnvelope(envelope);
  writeAtomicJson(checkpointFilePath(options.checkpointsDir, options.runId), envelope);

  const historyLine = JSON.stringify({
    savedAt: envelope.savedAt,
    workflowRunId: envelope.workflowRunId,
    phase: envelope.checkpoint.phase,
    superstep: envelope.checkpoint.superstep,
    completedNodeIds: envelope.checkpoint.completedNodeIds,
    nextNodeIds: envelope.checkpoint.nextNodeIds,
  });
  appendFileSync(checkpointHistoryPath(options.checkpointsDir, options.runId), `${historyLine}\n`, "utf8");

  return envelope;
}

/**
 * Loads and validates a persisted checkpoint from disk.
 */
export function loadWorkflowCheckpoint(
  checkpointsDir: string,
  runId: string
): PersistedCheckpointEnvelope | undefined {
  const filePath = checkpointFilePath(checkpointsDir, runId);
  if (!existsSync(filePath)) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new CheckpointValidationError(
      `Corrupted checkpoint JSON for run ${runId}: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const envelope = validateCheckpointEnvelope(parsed);
  if (envelope.runId !== runId) {
    throw new CheckpointValidationError(
      `Checkpoint file for run ${runId} names a different runId; refusing to resume it.`
    );
  }
  return envelope;
}

/**
 * Lists all valid, incomplete workflow checkpoints (excluding finished runs).
 * Invalid or corrupt checkpoints are skipped (and reported via onInvalid) so one bad file
 * cannot block recovery of every other run.
 */
export function listIncompleteCheckpoints(
  checkpointsDir: string,
  onInvalid?: (runId: string, error: Error) => void
): PersistedCheckpointEnvelope[] {
  if (!existsSync(checkpointsDir)) {
    return [];
  }

  const results: PersistedCheckpointEnvelope[] = [];
  for (const entry of readdirSync(checkpointsDir)) {
    if (!entry.endsWith(".json")) {
      continue;
    }
    const runId = entry.slice(0, -".json".length);
    let loaded: PersistedCheckpointEnvelope | undefined;
    try {
      loaded = loadWorkflowCheckpoint(checkpointsDir, runId);
    } catch (error) {
      onInvalid?.(runId, error instanceof Error ? error : new Error(String(error)));
      continue;
    }
    if (loaded && loaded.checkpoint.phase !== "finished") {
      results.push(loaded);
    }
  }
  return results;
}

/**
 * Omega's file lock has no heartbeat: it is considered stale once its file is older than staleMs,
 * even if the owner is alive. Long runs therefore use a stale age far beyond any run length and rely
 * on Omega's owner-liveness check (dead pid) to reclaim locks left by crashed processes.
 */
export const LONG_RUNNING_LOCK_STALE_MS = 24 * 60 * 60 * 1000;

/**
 * Serializes access to a run across concurrent processes using Omega's file lock.
 */
export async function withRunLock<T>(
  checkpointsDir: string,
  runId: string,
  operation: () => Promise<T>,
  options?: FileLockOptions
): Promise<T> {
  mkdirSync(checkpointsDir, { recursive: true });
  return withFileLock(checkpointLockPath(checkpointsDir, runId), operation, {
    timeoutMs: options?.timeoutMs ?? 250,
    staleMs: options?.staleMs ?? LONG_RUNNING_LOCK_STALE_MS,
    ...(options?.signal ? { signal: options.signal } : {}),
  });
}
