import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { assertSafeId } from "../config/environment.js";

export type IdempotencyStatus = "started" | "succeeded" | "failed";

export interface IdempotencyRecord {
  readonly key: string;
  readonly runId: string;
  readonly action: string;
  readonly target: string;
  readonly status: IdempotencyStatus;
  readonly recordedAt: string;
  readonly updatedAt: string;
  readonly result?: Record<string, unknown>;
  readonly error?: string;
}

export interface ExecutionRunState {
  readonly runId: string;
  readonly status: "running" | "completed" | "failed" | "interrupted";
  readonly taskIds: readonly string[];
  readonly completedSteps: readonly string[];
  readonly pendingSteps: readonly string[];
  readonly agentState: Record<string, unknown>;
  readonly metadata: Record<string, unknown>;
  readonly updatedAt: string;
}

/**
 * Atomically writes JSON to disk using a temporary file and rename.
 */
export function writeAtomicJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  renameSync(tmpPath, filePath);
}

/**
 * Reads and parses a JSON file if it exists; returns undefined when missing.
 */
export function readJsonIfExists<T>(filePath: string): T | undefined {
  if (!existsSync(filePath)) {
    return undefined;
  }
  const raw = readFileSync(filePath, "utf8");
  return JSON.parse(raw) as T;
}

/**
 * Persistent execution state and idempotency ledger backed by atomic JSON files.
 */
export class ExecutionStore {
  readonly dataDir: string;
  readonly checkpointsDir: string;
  readonly ledgerPath: string;
  private readonly runsStateDir: string;

  constructor(dataDir = "data") {
    this.dataDir = dataDir;
    this.checkpointsDir = join(dataDir, "checkpoints");
    this.runsStateDir = join(dataDir, "runs");
    this.ledgerPath = join(dataDir, "idempotency-ledger.json");
    mkdirSync(this.checkpointsDir, { recursive: true });
    mkdirSync(this.runsStateDir, { recursive: true });
  }

  static buildIdempotencyKey(parts: {
    readonly runId: string;
    readonly owner: string;
    readonly repo: string;
    readonly issueNumber: number;
    readonly action: string;
    readonly payload?: unknown;
  }): string {
    const payloadHash = createHash("sha256")
      .update(JSON.stringify(parts.payload ?? null))
      .digest("hex")
      .slice(0, 12);
    return `${parts.runId}:${parts.owner}/${parts.repo}#${parts.issueNumber}:${parts.action}:${payloadHash}`;
  }

  private readLedger(): Record<string, IdempotencyRecord> {
    return readJsonIfExists<Record<string, IdempotencyRecord>>(this.ledgerPath) ?? {};
  }

  hasExecuted(key: string): boolean {
    const record = this.getExecution(key);
    return record?.status === "succeeded";
  }

  getExecution(key: string): IdempotencyRecord | undefined {
    const ledger = this.readLedger();
    return ledger[key];
  }

  /**
   * Records intent ("started") before an external side effect so crashes mid-flight are detectable.
   */
  recordIntent(entry: {
    readonly key: string;
    readonly runId: string;
    readonly action: string;
    readonly target: string;
  }): IdempotencyRecord {
    const ledger = this.readLedger();
    const existing = ledger[entry.key];
    if (existing && (existing.status === "succeeded" || existing.status === "started")) {
      return existing;
    }

    const now = new Date().toISOString();
    const record: IdempotencyRecord = {
      key: entry.key,
      runId: entry.runId,
      action: entry.action,
      target: entry.target,
      status: "started",
      recordedAt: now,
      updatedAt: now,
    };
    ledger[entry.key] = record;
    writeAtomicJson(this.ledgerPath, ledger);
    return record;
  }

  /**
   * Marks an idempotent operation as succeeded. Preserves existing succeeded record if already present.
   */
  recordExecution(entry: {
    readonly key: string;
    readonly runId: string;
    readonly action: string;
    readonly target: string;
    readonly result?: Record<string, unknown>;
  }): IdempotencyRecord {
    const ledger = this.readLedger();
    const existing = ledger[entry.key];
    if (existing && existing.status === "succeeded") {
      return existing;
    }

    const now = new Date().toISOString();
    const record: IdempotencyRecord = {
      key: entry.key,
      runId: entry.runId,
      action: entry.action,
      target: entry.target,
      status: "succeeded",
      recordedAt: existing?.recordedAt ?? now,
      updatedAt: now,
      ...(entry.result ? { result: entry.result } : {}),
    };
    ledger[entry.key] = record;
    writeAtomicJson(this.ledgerPath, ledger);
    return record;
  }

  markExecutionFailed(key: string, error: string): IdempotencyRecord | undefined {
    const ledger = this.readLedger();
    const existing = ledger[key];
    if (!existing || existing.status === "succeeded") {
      return existing;
    }
    const updated: IdempotencyRecord = {
      ...existing,
      status: "failed",
      updatedAt: new Date().toISOString(),
      error,
    };
    ledger[key] = updated;
    writeAtomicJson(this.ledgerPath, ledger);
    return updated;
  }

  saveRunState(state: Omit<ExecutionRunState, "updatedAt">): ExecutionRunState {
    const safeRunId = assertSafeId(state.runId, "runId");
    const persisted: ExecutionRunState = {
      ...state,
      runId: safeRunId,
      updatedAt: new Date().toISOString(),
    };
    writeAtomicJson(join(this.runsStateDir, `${safeRunId}.json`), persisted);
    return persisted;
  }

  getRunState(runId: string): ExecutionRunState | undefined {
    const safeRunId = assertSafeId(runId, "runId");
    return readJsonIfExists<ExecutionRunState>(join(this.runsStateDir, `${safeRunId}.json`));
  }
}
