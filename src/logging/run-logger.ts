import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assertSafeId, redactDeep } from "../config/environment.js";

export type RunLogLevel = "info" | "warn" | "error";

export interface RunLogEvent {
  readonly level?: RunLogLevel;
  readonly event: string;
  readonly agent?: string;
  readonly task?: string;
  readonly step?: string;
  readonly data?: Record<string, unknown>;
  readonly error?: string;
}

export interface RunLogRecord {
  readonly timestamp: string;
  readonly runId: string;
  readonly level: RunLogLevel;
  readonly event: string;
  readonly agent?: string;
  readonly task?: string;
  readonly step?: string;
  readonly data?: Record<string, unknown>;
  readonly error?: string;
}

/**
 * Writes timestamped, secret-redacted JSONL execution logs under the configured runs directory.
 */
export class RunLogger {
  readonly runId: string;
  readonly logFilePath: string;
  private readonly knownSecrets: readonly string[];

  constructor(options: {
    readonly runId: string;
    readonly logDir?: string;
    readonly knownSecrets?: readonly string[];
  }) {
    this.runId = assertSafeId(options.runId, "runId");
    const logDir = options.logDir ?? "runs";
    mkdirSync(logDir, { recursive: true });
    this.logFilePath = join(logDir, `${this.runId}.jsonl`);
    this.knownSecrets = options.knownSecrets ?? [];
  }

  log(entry: RunLogEvent): RunLogRecord {
    const record: RunLogRecord = {
      timestamp: new Date().toISOString(),
      runId: this.runId,
      level: entry.level ?? "info",
      event: entry.event,
      ...(entry.agent ? { agent: entry.agent } : {}),
      ...(entry.task ? { task: entry.task } : {}),
      ...(entry.step ? { step: entry.step } : {}),
      ...(entry.data ? { data: entry.data } : {}),
      ...(entry.error ? { error: entry.error } : {}),
    };

    // Redacting the values, not the serialized line, keeps every line valid JSON.
    const serialized = JSON.stringify(redactDeep(JSON.parse(JSON.stringify(record)) as RunLogRecord, this.knownSecrets));
    appendFileSync(this.logFilePath, `${serialized}\n`, "utf8");
    return JSON.parse(serialized) as RunLogRecord;
  }

  readRecords(): RunLogRecord[] {
    if (!existsSync(this.logFilePath)) {
      return [];
    }
    const content = readFileSync(this.logFilePath, "utf8");
    return content
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as RunLogRecord);
  }
}
