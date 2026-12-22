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
  // Not inside a word such as "task-queue". Escapes and colour codes before a key (\n, %3D, \u0022, ESC[31m) are not words.
  /(?:(?<![A-Za-z0-9])|(?<=\\(?:[bfnrtv]|[0-7]{1,3}))|(?<=(?:%(?:25)?|\\x)[0-9A-Fa-f]{2})|(?<=\[[0-9;]{0,12}m)|(?<=\\u[0-9A-Fa-f]{4}))sk-[A-Za-z0-9_-]{3,}/g,
  // Joined to other text, only a shape that no ordinary word has.
  /sk-(?:ant-[a-z]+\d{2}-[A-Za-z0-9_-]+|or-v\d-[A-Za-z0-9]+|(?:proj|svcacct|admin)-(?=[A-Za-z_-]{0,200}\d)[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{32,})/g,
  /AIza[0-9A-Za-z_-]{16,}/g,
  /Bearer\s+[A-Za-z0-9._-]+/gi,
  /(?:[Bb]asic|BASIC)\s+(?=[a-z+/]{0,200}[0-9A-Z])[A-Za-z0-9+/]{16,}={0,2}/g,
  /hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/g,
  /discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/g,
  /A(?:KIA|SIA)[A-Z0-9]{16}/g, // AWS access key ids
  /AQ\.[A-Za-z0-9_-]{20,}/g, // newer Google API keys
  /xox[a-z]-[A-Za-z0-9-]{10,}/g, // Slack
  /glpat-[A-Za-z0-9_-]{16,}/g, // GitLab
  /npm_[A-Za-z0-9]{30,}/g,
  /hf_[A-Za-z0-9]{30,}/g, // Hugging Face
  /[rs]k_(?:live|test)_[A-Za-z0-9]{10,}/g, // Stripe
  /eyJ[A-Za-z0-9_-]{8,2000}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, // JWT
  // Line breaks in a key may be real, or literal \n escaped any number of times. Never consumes a quote.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:(?!-----END)(?:\\+[nrt/]|[^"\\]))*(?:-----END [A-Z ]*PRIVATE KEY-----)?/g,
  /(?<=:\/\/)[^\s"'\\/:@]+:[^\s"'\\/@]+(?=@)/g, // user:password@ in a URL
  // A labelled value with a digit in it, quoted or not. Links are kept: "Reset password: https://…".
  /(?<=(?:api[_-]?key|(?:access|account)[_-]?key|token|secret|password|passwd)\\*["']?\s?[:=]\s?\\*["']?)(?!https?:)(?=[^\s"'\\,;{}[\]]{0,200}\d)[^\s"'\\,;{}[\]]{8,}/gi,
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

/** Shortest fragment of a known secret that is treated as that secret, for evidence that was already cut up. */
const MIN_SECRET_FRAGMENT = 8;

function redactFragments(text: string, secret: string): string {
  if (secret.length <= MIN_SECRET_FRAGMENT) {
    return text;
  }
  const pieces = new Set<string>();
  for (let i = 0; i + MIN_SECRET_FRAGMENT <= secret.length; i++) {
    const piece = secret.slice(i, i + MIN_SECRET_FRAGMENT);
    // Past the beginning, a piece made only of small letters could be an ordinary word.
    if (i === 0 || /[0-9A-Z]/.test(piece)) {
      pieces.add(piece);
    }
  }
  let output = "";
  let copied = 0;
  for (let at = 0; at + MIN_SECRET_FRAGMENT <= text.length; at++) {
    if (!pieces.has(text.slice(at, at + MIN_SECRET_FRAGMENT))) {
      continue;
    }
    let end = at + MIN_SECRET_FRAGMENT;
    while (end < text.length && secret.includes(text.slice(at, end + 1))) {
      end += 1;
    }
    output += `${text.slice(copied, at)}[REDACTED]`;
    copied = end;
    at = end - 1;
  }
  return output + text.slice(copied);
}

/** Redacts secrets, including pieces of a known secret that an earlier truncation left behind. */
export function redactText(text: string, knownSecrets: readonly string[]): string {
  const clean = (raw: string) => knownSecrets.reduce(redactFragments, redactSecrets(raw, knownSecrets));
  // An escaped letter can hide a secret in text that is not JSON. Decode only when that reveals one.
  const decoded = text.replace(/\\+u00([2-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  const cleanDecoded = clean(decoded);
  const output = cleanDecoded === decoded ? text : cleanDecoded;
  // Node quotes a piece of the file in this error, which can be a piece of a secret.
  return output.replace(/(Unexpected token )[\s\S]*?( is not valid JSON)/g, "$1in content that$2");
}

const SECRET_KEY_RE = /(?:api[_-]?key|(?:access|account)[_-]?key|private[_-]?key|token|secret|password|passwd)$/i;

function parseJsonContainer(text: string): object | undefined {
  if (!/^\s*[{[]/.test(text)) {
    return undefined;
  }
  try {
    return JSON.parse(text) as object;
  } catch {
    return undefined;
  }
}

/**
 * Redacts every string and object key in a parsed value, and any string stored under a credential-like key.
 * JSON stored inside a string is decoded first, so escapes such as \u0067 cannot hide a secret.
 */
export function redactDeep<T>(value: T, knownSecrets: readonly string[]): T {
  if (typeof value === "string") {
    try {
      const nested = parseJsonContainer(value);
      const redacted = nested && JSON.stringify(redactDeep(nested, knownSecrets));
      if (redacted && redacted !== JSON.stringify(nested)) {
        return redacted as T;
      }
    } catch {
      // Nested too deeply to walk: redact it as plain text.
    }
    // Also for clean JSON: a parser drops the first of two equal keys, so its value was not checked above.
    return redactText(value, knownSecrets) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactDeep(item, knownSecrets)) as T;
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        redactText(k, knownSecrets),
        typeof v === "string" && v !== "" && SECRET_KEY_RE.test(k) ? "[REDACTED]" : redactDeep(v, knownSecrets),
      ])
    ) as T;
  }
  return value;
}
