import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { assertSafeId, redactDeep } from "../config/environment.js";
import type { RunLogRecord } from "../logging/run-logger.js";
import { loadWorkflowCheckpoint, type PersistedCheckpointEnvelope } from "../omega/checkpoint.js";
import { processIsAlive, type ScheduleRunRecord } from "../scheduler/nightly-runner.js";
import type { ExecutionRunState, IdempotencyRecord } from "../storage/execution-store.js";

/**
 * Read-only access to everything an overnight window left on disk. Nothing in this module creates,
 * writes, locks or repairs a file.
 *
 * Every file is untrusted. Text is redacted here, before anything downstream can shorten or split it, and
 * malformed records are dropped but counted: they mark the source `damaged`, which the report shows as an incident.
 */

/** skipped: readable, but it describes a state saved after the reporting window. */
export type SourceState = "read" | "missing" | "damaged" | "skipped";

export interface SourceStatus {
  readonly path: string;
  readonly state: SourceState;
  readonly records: number;
  readonly detail?: string;
}

/** The fields of an Omega durable-journal record the report relies on. */
export interface JournalRecord {
  readonly taskId: string;
  readonly stepId: string;
  readonly status: string;
  readonly node?: string;
  readonly attempt?: number;
}

/** Scheduler state with every field checked. */
export interface ScheduleEvidence {
  readonly activeRunId: string | null;
  readonly activeRunEpoch: string | null;
  readonly activeRunPid: number | null;
  readonly activeRunStartedAt: string | null;
  readonly intervalMs: number | null;
  readonly history: readonly ScheduleRunRecord[];
}

export interface RunEvidence {
  /** The slot's epoch, which is also its workflow run id. */
  readonly runId: string;
  /** Scheduler attempts overlapping the window, oldest first. */
  readonly attempts: readonly ScheduleRunRecord[];
  /** Set when the scheduler still lists this slot as active. ownerAlive is absent when no pid was saved. */
  readonly active?: { readonly startedAt: string | null; readonly ownerAlive?: boolean };
  readonly log: readonly RunLogRecord[];
  readonly checkpoint?: PersistedCheckpointEnvelope;
  readonly runState?: ExecutionRunState;
  readonly logPath: string;
  readonly checkpointPath: string;
  readonly runStatePath: string;
}

export interface OvernightEvidence {
  readonly since: string;
  readonly until: string;
  readonly service: readonly RunLogRecord[];
  /** Last service event before the window, if any: shows whether the service was already stopped or dead. */
  readonly previousServiceEvent?: RunLogRecord;
  /** First service event after the window, if any: tells a cut-off window from a service that went quiet. */
  readonly nextServiceEvent?: RunLogRecord;
  /** The service.start in effect during the window, even if it happened before the window. */
  readonly serviceStart?: RunLogRecord;
  readonly schedule?: ScheduleEvidence;
  readonly ledger?: readonly IdempotencyRecord[];
  readonly journal?: readonly JournalRecord[];
  readonly runs: readonly RunEvidence[];
  readonly sources: readonly SourceStatus[];
  readonly paths: {
    readonly service: string;
    readonly schedule: string;
    readonly ledger: string;
    readonly journal: string;
  };
}

const EPOCH_RE = /^nightly-\d{8}T\d{6}Z$/;
const SERVICE_LOG = "devnight-service.jsonl";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Normalizes a saved timestamp to ISO form, or returns undefined when it is not a date. */
function toIso(value: unknown): string | undefined {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

function isOptional(value: unknown, type: "string"): boolean {
  return value === undefined || typeof value === type;
}

function toLogRecord(value: unknown): RunLogRecord | undefined {
  if (!isObject(value) || typeof value.event !== "string") {
    return undefined;
  }
  const timestamp = toIso(value.timestamp);
  const valid =
    timestamp !== undefined &&
    (value.data === undefined || isObject(value.data)) &&
    [value.error, value.task, value.step, value.agent].every((v) => isOptional(v, "string"));
  return valid ? ({ ...value, timestamp } as unknown as RunLogRecord) : undefined;
}

const ATTEMPT_STATUSES: readonly unknown[] = ["succeeded", "failed", "interrupted"];

function toAttempt(value: unknown): ScheduleRunRecord | undefined {
  if (
    !isObject(value) ||
    typeof value.epoch !== "string" ||
    typeof value.runId !== "string" ||
    !ATTEMPT_STATUSES.includes(value.status) ||
    !isOptional(value.error, "string")
  ) {
    return undefined;
  }
  const startedAt = toIso(value.startedAt);
  const endedAt = toIso(value.endedAt);
  return startedAt && endedAt ? ({ ...value, startedAt, endedAt } as unknown as ScheduleRunRecord) : undefined;
}

function toLedgerRecord(value: unknown): IdempotencyRecord | undefined {
  return isObject(value) &&
    typeof value.runId === "string" &&
    typeof value.status === "string" &&
    (value.result === undefined || isObject(value.result))
    ? (value as unknown as IdempotencyRecord)
    : undefined;
}

function toJournalRecord(value: unknown): JournalRecord | undefined {
  if (
    !isObject(value) ||
    typeof value.taskId !== "string" ||
    typeof value.stepId !== "string" ||
    typeof value.status !== "string"
  ) {
    return undefined;
  }
  const input = isObject(value.input) ? value.input : {};
  return {
    taskId: value.taskId,
    stepId: value.stepId,
    status: value.status,
    ...(typeof input.nodeId === "string" ? { node: input.nodeId } : {}),
    ...(typeof input.attempt === "number" ? { attempt: input.attempt } : {}),
  };
}

/** Shows a path relative to the working directory, and never leaks an absolute (user-named) path. */
function displayDir(dir: string): string {
  const rel = relative(process.cwd(), dir);
  const shown = rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : basename(dir);
  return shown.replaceAll("\\", "/");
}

export function collectOvernightEvidence(options: {
  readonly dataDir: string;
  readonly logDir: string;
  readonly since: string;
  readonly until: string;
  readonly knownSecrets?: readonly string[];
}): OvernightEvidence {
  const redact = <T>(value: T): T => redactDeep(value, options.knownSecrets ?? []);
  const sinceMs = Date.parse(options.since);
  const untilMs = Date.parse(options.until);
  if (Number.isNaN(sinceMs) || Number.isNaN(untilMs) || sinceMs >= untilMs) {
    throw new Error("Report window is invalid: 'since' must be a date before 'until'.");
  }
  const dataLabel = displayDir(options.dataDir);
  const logLabel = displayDir(options.logDir);
  const sources: SourceStatus[] = [];

  /** Keeps the valid items of a list and says how many were not. */
  const keepValid = <T>(items: readonly unknown[], parse: (raw: unknown) => T | undefined) => {
    const valid = items.map(parse).filter((item): item is NonNullable<typeof item> => item !== undefined);
    return { valid, malformed: items.length - valid.length };
  };
  const markDamaged = (path: string, detail: string) => {
    const index = sources.findIndex((s) => s.path === path);
    if (index >= 0) {
      const previous = sources[index];
      sources[index] = { ...previous, state: "damaged", detail: [previous.detail, detail].filter(Boolean).join("; ") };
    }
  };

  // Failure details are fixed phrases: a parser's own message can quote the file, and so part of a secret.
  const readJson = <T>(file: string, path: string, parse: (raw: unknown) => T | undefined): T | undefined => {
    if (!existsSync(file)) {
      sources.push({ path, state: "missing", records: 0 });
      return undefined;
    }
    try {
      const value = parse(redact(JSON.parse(readFileSync(file, "utf8")) as unknown));
      if (value === undefined) {
        sources.push({ path, state: "damaged", records: 0, detail: "unexpected structure" });
        return undefined;
      }
      sources.push({ path, state: "read", records: Array.isArray(value) ? value.length : 1 });
      return value;
    } catch {
      sources.push({ path, state: "damaged", records: 0, detail: "not readable as JSON" });
      return undefined;
    }
  };

  /** Keeps every readable line: a crash can leave a half-written last line. */
  const readLines = <T>(file: string, path: string, parse: (raw: unknown) => T | undefined): T[] | undefined => {
    if (!existsSync(file)) {
      sources.push({ path, state: "missing", records: 0 });
      return undefined;
    }
    let text: string;
    try {
      text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    } catch {
      sources.push({ path, state: "damaged", records: 0, detail: "file could not be opened" });
      return undefined;
    }
    const records: T[] = [];
    let bad = 0;
    for (const line of text.split(/\r?\n/)) {
      if (line.trim().length === 0) {
        continue;
      }
      try {
        const record = parse(redact(JSON.parse(line) as unknown));
        if (record === undefined) {
          bad += 1;
        } else {
          records.push(record);
        }
      } catch {
        bad += 1;
      }
    }
    sources.push({
      path,
      state: bad > 0 ? "damaged" : "read",
      records: records.length,
      ...(bad > 0 ? { detail: `${bad} unreadable line(s) skipped` } : {}),
    });
    return records;
  };

  const inWindow = (timestamp: string): boolean => {
    const ms = Date.parse(timestamp);
    return ms >= sinceMs && ms <= untilMs;
  };

  const paths = {
    service: `${logLabel}/${SERVICE_LOG}`,
    schedule: `${dataLabel}/schedule-state.json`,
    ledger: `${dataLabel}/idempotency-ledger.json`,
    journal: `${dataLabel}/tool-journal.jsonl`,
  };

  const allService = readLines(join(options.logDir, SERVICE_LOG), paths.service, toLogRecord) ?? [];
  const service = allService.filter((r) => inWindow(r.timestamp));
  const previousServiceEvent = allService.findLast((r) => Date.parse(r.timestamp) < sinceMs);
  const nextServiceEvent = allService.find((r) => Date.parse(r.timestamp) > untilMs);
  const serviceStart = allService.findLast((r) => r.event === "service.start" && Date.parse(r.timestamp) <= untilMs);

  let malformedAttempts = 0;
  let malformedFields: string[] = [];
  const schedule = readJson(join(options.dataDir, "schedule-state.json"), paths.schedule, (raw): ScheduleEvidence | undefined => {
    if (!isObject(raw) || !Array.isArray(raw.history)) {
      return undefined;
    }
    const history = keepValid(raw.history, toAttempt);
    malformedAttempts = history.malformed;
    const text = (value: unknown) => (typeof value === "string" ? value : null);
    const isCount = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
    const checks: Record<string, (value: unknown) => boolean> = {
      activeRunId: (v) => typeof v === "string",
      activeRunEpoch: (v) => typeof v === "string",
      activeRunPid: isCount,
      activeRunStartedAt: (v) => toIso(v) !== undefined,
      intervalMs: isCount,
    };
    malformedFields = Object.keys(checks).filter((k) => raw[k] !== undefined && raw[k] !== null && !checks[k](raw[k]));
    return {
      activeRunId: text(raw.activeRunId),
      activeRunEpoch: text(raw.activeRunEpoch),
      activeRunPid: isCount(raw.activeRunPid) ? Number(raw.activeRunPid) : null,
      activeRunStartedAt: toIso(raw.activeRunStartedAt) ?? null,
      intervalMs: isCount(raw.intervalMs) ? Number(raw.intervalMs) : null,
      history: history.valid,
    };
  });
  if (malformedAttempts > 0) {
    markDamaged(paths.schedule, `${malformedAttempts} malformed history record(s) skipped`);
  }
  if (malformedFields.length > 0) {
    markDamaged(paths.schedule, `malformed ${malformedFields.join(", ")}`);
  }
  let malformedLedger = 0;
  const ledger = readJson(join(options.dataDir, "idempotency-ledger.json"), paths.ledger, (raw) => {
    if (!isObject(raw)) {
      return undefined;
    }
    const entries = keepValid(Object.values(raw), toLedgerRecord);
    malformedLedger = entries.malformed;
    return entries.valid;
  });
  if (malformedLedger > 0) {
    markDamaged(paths.ledger, `${malformedLedger} malformed record(s) skipped`);
  }
  const journal = readLines(join(options.dataDir, "tool-journal.jsonl"), paths.journal, toJournalRecord);

  // A slot is in scope when any attempt overlaps the window, it is active, or its own log has events in it.
  const attemptsByRun = new Map<string, ScheduleRunRecord[]>();
  for (const attempt of schedule?.history ?? []) {
    if (Date.parse(attempt.startedAt) <= untilMs && Date.parse(attempt.endedAt) >= sinceMs) {
      attemptsByRun.set(attempt.epoch, [...(attemptsByRun.get(attempt.epoch) ?? []), attempt]);
    }
  }
  const runIds = new Set(attemptsByRun.keys());
  const activeEpoch = schedule?.activeRunId ? schedule.activeRunEpoch : null;
  if (activeEpoch && Date.parse(schedule?.activeRunStartedAt ?? options.since) <= untilMs) {
    runIds.add(activeEpoch);
  }
  for (const record of service) {
    if (record.event !== "schedule.tick" || record.data?.executed !== true) {
      continue;
    }
    if (typeof record.data.epoch === "string") {
      runIds.add(record.data.epoch);
    } else {
      markDamaged(paths.service, "an executed check does not name its slot");
    }
  }
  try {
    for (const entry of existsSync(options.logDir) ? readdirSync(options.logDir) : []) {
      const runId = entry.replace(/\.jsonl$/, "");
      if (!entry.endsWith(".jsonl") || !EPOCH_RE.test(runId) || runIds.has(runId)) {
        continue;
      }
      // Peek without registering a source: most of these files belong to other nights.
      const text = readFileSync(join(options.logDir, entry), "utf8");
      if ([...text.matchAll(/"timestamp":"([^"]+)"/g)].some((m) => inWindow(m[1]))) {
        runIds.add(runId);
      }
    }
  } catch {
    sources.push({ path: logLabel, state: "damaged", records: 0, detail: "some run logs could not be listed or opened" });
  }

  const runs: RunEvidence[] = [];
  for (const runId of [...runIds].sort((a, b) => a.localeCompare(b))) {
    try {
      assertSafeId(runId, "runId"); // ids come from files on disk and are used to build paths
    } catch {
      sources.push({ path: paths.schedule, state: "damaged", records: 0, detail: "unsafe run id skipped" });
      continue;
    }
    const logPath = `${logLabel}/${runId}.jsonl`;
    const checkpointPath = `${dataLabel}/checkpoints/${runId}.json`;
    const runStatePath = `${dataLabel}/runs/${runId}.json`;

    let checkpoint: PersistedCheckpointEnvelope | undefined;
    try {
      const loaded = redact(loadWorkflowCheckpoint(join(options.dataDir, "checkpoints"), runId));
      const savedAt = toIso(loaded?.savedAt);
      if (loaded && !savedAt) {
        sources.push({ path: checkpointPath, state: "damaged", records: 0, detail: "save time is not a date" });
      } else if (loaded && savedAt && Date.parse(savedAt) > untilMs) {
        sources.push({ path: checkpointPath, state: "skipped", records: 0, detail: "saved after the reporting window" });
      } else {
        checkpoint = loaded && savedAt ? { ...loaded, savedAt } : undefined;
        sources.push({ path: checkpointPath, state: checkpoint ? "read" : "missing", records: checkpoint ? 1 : 0 });
      }
    } catch {
      sources.push({ path: checkpointPath, state: "damaged", records: 0, detail: "not a valid checkpoint" });
    }

    const isActive = activeEpoch === runId;
    runs.push({
      runId,
      attempts: attemptsByRun.get(runId) ?? [],
      ...(isActive
        ? {
            active: {
              startedAt: schedule?.activeRunStartedAt ?? null,
              ...(schedule?.activeRunPid ? { ownerAlive: processIsAlive(schedule.activeRunPid) } : {}),
            },
          }
        : {}),
      log: (readLines(join(options.logDir, `${runId}.jsonl`), logPath, toLogRecord) ?? []).filter(
        (r) => Date.parse(r.timestamp) <= untilMs
      ),
      checkpoint,
      runState: readJson(join(options.dataDir, "runs", `${runId}.json`), runStatePath, (raw) =>
        isObject(raw) && typeof raw.status === "string" ? (raw as unknown as ExecutionRunState) : undefined
      ),
      logPath,
      checkpointPath,
      runStatePath,
    });
  }

  return {
    since: new Date(sinceMs).toISOString(),
    until: new Date(untilMs).toISOString(),
    service,
    previousServiceEvent,
    nextServiceEvent,
    serviceStart,
    schedule,
    ledger,
    journal,
    runs,
    sources,
    paths,
  };
}
