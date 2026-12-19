import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface EnvironmentConfig {
  readonly githubToken: string;
  readonly githubOwner: string;
  readonly githubRepo: string;
  readonly dryRun: boolean;
  readonly llmApiKey?: string;
  readonly geminiApiKey?: string;
  readonly llmProvider?: string;
  readonly llmModel?: string;
  /** How often a scheduled slot is due (default 24h). */
  readonly scheduleIntervalMs: number;
  /** How often the daemon checks whether a slot is due (default 60s). */
  readonly pollIntervalMs: number;
  readonly omegaDataDir: string;
  readonly omegaLogDir: string;
  readonly sonarToken?: string;
  readonly sonarProjectKey?: string;
  readonly sonarOrganization?: string;
}

const REQUIRED_KEYS = ["GITHUB_TOKEN", "GITHUB_OWNER", "GITHUB_REPO"] as const;
const PLACEHOLDER_PREFIXES = ["ghp_replace_", "replace_with_", "your-"];

export interface LoadProjectEnvResult {
  readonly loaded: boolean;
  readonly path: string;
}

/**
 * Resolves the project root by walking up from this module until `package.json` is found.
 * Works identically from both `src/` (tsx) and `dist/src/` (compiled JS) regardless of `process.cwd()`.
 */
export function findProjectRoot(startDir: string = dirname(fileURLToPath(import.meta.url))): string {
  let current = resolve(startDir);
  while (true) {
    if (existsSync(join(current, "package.json"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return resolve(startDir);
    }
    current = parent;
  }
}

/**
 * Loads `.env` from the project root using Node's built-in `process.loadEnvFile` without overwriting
 * existing `process.env` variables. Set `DEVNIGHT_ENV_FILE=""` (or pass `envFilePath: ""`) to skip.
 */
export function loadProjectEnv(options: { readonly envFilePath?: string } = {}): LoadProjectEnvResult {
  const configuredPath = options.envFilePath ?? process.env.DEVNIGHT_ENV_FILE;
  if (configuredPath === "") {
    return { loaded: false, path: "" };
  }

  const targetPath = configuredPath ? resolve(configuredPath) : join(findProjectRoot(), ".env");
  if (!existsSync(targetPath)) {
    return { loaded: false, path: targetPath };
  }

  process.loadEnvFile(targetPath);
  return { loaded: true, path: targetPath };
}

const SECRET_TOKEN_PATTERNS = [
  /ghp_[A-Za-z0-9_]+/g,
  /github_pat_[A-Za-z0-9_]+/g,
  /gh[ousr]_[A-Za-z0-9_]+/g,
  /sq[pua]_[A-Za-z0-9]+/g,
  /sk-[A-Za-z0-9_-]+/g,
  /AIza[0-9A-Za-z_-]{16,}/g,
  /Bearer\s+[A-Za-z0-9._-]+/gi,
];

function isMissingOrPlaceholder(value: string | undefined): boolean {
  if (!value || value.trim().length === 0) {
    return true;
  }
  const normalized = value.trim();
  return PLACEHOLDER_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

function optionalPositiveInt(name: string, value: string | undefined): number | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  if (!/^[0-9]+$/.test(trimmed) || Number(trimmed) <= 0 || !Number.isSafeInteger(Number(trimmed))) {
    throw new Error(`${name} must be a positive integer (milliseconds).`);
  }
  return Number(trimmed);
}

function optionalTrimmed(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Validates required environment variables for DevNight AI without exposing secret values.
 */
export function validateEnvironment(
  env: Record<string, string | undefined> = process.env
): EnvironmentConfig {
  const missing = REQUIRED_KEYS.filter((key) => isMissingOrPlaceholder(env[key]));

  if (missing.length > 0) {
    throw new Error(
      `Missing or unconfigured required environment variables: ${missing.join(", ")}`
    );
  }

  return {
    githubToken: env.GITHUB_TOKEN!.trim(),
    githubOwner: env.GITHUB_OWNER!.trim(),
    githubRepo: env.GITHUB_REPO!.trim(),
    dryRun: env.DEVNIGHT_DRY_RUN?.trim().toLowerCase() !== "false",
    llmApiKey: optionalTrimmed(env.LLM_API_KEY),
    geminiApiKey: optionalTrimmed(env.GEMINI_API_KEY),
    llmProvider: optionalTrimmed(env.LLM_PROVIDER),
    llmModel: optionalTrimmed(env.LLM_MODEL),
    scheduleIntervalMs:
      optionalPositiveInt("DEVNIGHT_SCHEDULE_INTERVAL_MS", env.DEVNIGHT_SCHEDULE_INTERVAL_MS) ??
      24 * 60 * 60 * 1000,
    pollIntervalMs:
      optionalPositiveInt("DEVNIGHT_POLL_INTERVAL_MS", env.DEVNIGHT_POLL_INTERVAL_MS) ?? 60_000,
    omegaDataDir: optionalTrimmed(env.OMEGA_DATA_DIR) ?? "data",
    omegaLogDir: optionalTrimmed(env.OMEGA_LOG_DIR) ?? "runs",
    sonarToken: optionalTrimmed(env.SONAR_TOKEN),
    sonarProjectKey: optionalTrimmed(env.SONAR_PROJECT_KEY),
    sonarOrganization: optionalTrimmed(env.SONAR_ORGANIZATION),
  };
}

const SAFE_ID_RE = /^[A-Za-z0-9._-]+$/;

/**
 * Validates identifiers used in file paths (such as runId) to prevent path traversal.
 */
export function assertSafeId(value: string, field = "runId"): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes("..") || !SAFE_ID_RE.test(trimmed)) {
    throw new Error(`Invalid ${field} identifier.`);
  }
  return trimmed;
}

/**
 * Redacts known secret values and common API token patterns from log text.
 */
export function redactSecrets(input: string, knownSecrets: readonly string[] = []): string {
  let output = input;

  for (const secret of knownSecrets) {
    if (secret && secret.length >= 4) {
      // Also match the secret as it appears inside JSON-serialized text (escaped quotes/backslashes).
      for (const form of new Set([secret, JSON.stringify(secret).slice(1, -1)])) {
        output = output.split(form).join("[REDACTED]");
      }
    }
  }

  for (const pattern of SECRET_TOKEN_PATTERNS) {
    output = output.replace(pattern, "[REDACTED]");
  }

  return output;
}
