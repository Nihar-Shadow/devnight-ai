import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProjectEnv, redactSecrets, validateEnvironment } from "./config/environment.js";
import { SUPPORTED_LLM_PROVIDERS } from "./llm/provider.js";

export const PREFLIGHT_REQUIRED_KEYS = [
  "LLM_PROVIDER",
  "LLM_API_KEY",
  "GEMINI_API_KEY",
  "GITHUB_TOKEN",
  "GITHUB_OWNER",
  "GITHUB_REPO",
  "DEVNIGHT_DRY_RUN",
] as const;

export type PreflightKey = (typeof PREFLIGHT_REQUIRED_KEYS)[number];

export interface PreflightResult {
  readonly ok: boolean;
  readonly envFileLoaded: boolean;
  readonly variables: Record<PreflightKey, { readonly present: boolean }>;
  readonly dryRun?: boolean;
  readonly error?: string;
}

const PLACEHOLDER_PREFIXES = ["ghp_replace_", "replace_with_", "your-"];

function hasNonEmptyNonPlaceholder(value: string | undefined): boolean {
  const trimmed = value?.trim();
  if (!trimmed) {
    return false;
  }
  return !PLACEHOLDER_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/**
 * Validates `.env` loading, required credential presence, and dry-run safety without making
 * network calls or exposing any secret values.
 */
export function runPreflight(
  options: { readonly env?: Record<string, string | undefined>; readonly envFilePath?: string } = {}
): PreflightResult {
  const loadResult = options.env
    ? { loaded: false, path: "" }
    : loadProjectEnv({ envFilePath: options.envFilePath });
  const env = options.env ?? process.env;

  const variables = Object.fromEntries(
    PREFLIGHT_REQUIRED_KEYS.map((key) => [key, { present: Boolean(env[key]?.trim()) }])
  ) as Record<PreflightKey, { readonly present: boolean }>;

  try {
    const config = validateEnvironment(env);

    const llmProvider = config.llmProvider?.trim().toLowerCase();
    if (!llmProvider) {
      throw new Error(`LLM_PROVIDER is not set. Supported: ${SUPPORTED_LLM_PROVIDERS.join(", ")}.`);
    }
    if (!(SUPPORTED_LLM_PROVIDERS as readonly string[]).includes(llmProvider)) {
      throw new Error(
        `Unsupported LLM_PROVIDER '${llmProvider}'. Supported: ${SUPPORTED_LLM_PROVIDERS.join(", ")}.`
      );
    }

    if (llmProvider === "google") {
      if (!hasNonEmptyNonPlaceholder(config.geminiApiKey)) {
        throw new Error("GEMINI_API_KEY is missing or unconfigured.");
      }
    } else if (!hasNonEmptyNonPlaceholder(config.llmApiKey)) {
      throw new Error("LLM_API_KEY is missing or unconfigured.");
    }

    if (!config.dryRun) {
      throw new Error("DEVNIGHT_DRY_RUN must be true for preflight trial verification.");
    }

    return {
      ok: true,
      envFileLoaded: loadResult.loaded,
      variables,
      dryRun: config.dryRun,
    };
  } catch (error) {
    const knownSecrets = [env.GITHUB_TOKEN, env.LLM_API_KEY, env.GEMINI_API_KEY, env.SONAR_TOKEN].filter(
      (s): s is string => Boolean(s)
    );
    const message = redactSecrets(error instanceof Error ? error.message : String(error), knownSecrets);
    return {
      ok: false,
      envFileLoaded: loadResult.loaded,
      variables,
      error: message,
    };
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = runPreflight();
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) {
    process.exitCode = 1;
  }
}
