import { createProviderFromModel, type ModelProvider } from "@future-agi/omega-core";

/** Live providers DevNight AI supports and tests. */
export const SUPPORTED_LLM_PROVIDERS = ["anthropic", "google"] as const;
export type SupportedLlmProvider = (typeof SUPPORTED_LLM_PROVIDERS)[number];

export const DEFAULT_LLM_MODEL = "claude-opus-5-5";
export const DEFAULT_LLM_MODELS: Readonly<Record<SupportedLlmProvider, string>> = {
  anthropic: DEFAULT_LLM_MODEL,
  google: "gemini-3.5-flash-lite",
};

const MODEL_NAME_RE = /^[A-Za-z0-9._-]+$/;

/**
 * Builds the live Omega model provider from validated configuration.
 *
 * Uses Omega's `createProviderFromModel("<provider>:<model>")` (`anthropic:` or `google:`), which
 * retries 429/5xx with backoff and masks known secrets. The key is passed explicitly and the provider
 * gets an empty `env`, so it can never silently pick up a different key from the process environment.
 * Error messages name variables, never values.
 */
export function createLlmProvider(
  config: {
    readonly llmProvider?: string;
    readonly llmApiKey?: string;
    readonly geminiApiKey?: string;
    readonly llmModel?: string;
  },
  options: { readonly fetch?: typeof fetch; readonly timeoutMs?: number } = {}
): ModelProvider {
  const provider = config.llmProvider?.trim().toLowerCase();
  if (!provider) {
    throw new Error(`LLM_PROVIDER is not set. Supported: ${SUPPORTED_LLM_PROVIDERS.join(", ")}.`);
  }
  if (!(SUPPORTED_LLM_PROVIDERS as readonly string[]).includes(provider)) {
    throw new Error(
      `Unsupported LLM_PROVIDER '${provider}'. Supported: ${SUPPORTED_LLM_PROVIDERS.join(", ")}.`
    );
  }

  const typedProvider = provider as SupportedLlmProvider;
  const apiKey =
    typedProvider === "google" ? config.geminiApiKey?.trim() : config.llmApiKey?.trim();
  if (!apiKey) {
    const keyName = typedProvider === "google" ? "GEMINI_API_KEY" : "LLM_API_KEY";
    throw new Error(`${keyName} is not set; it is required for the live LLM provider.`);
  }

  const model = config.llmModel?.trim() || DEFAULT_LLM_MODELS[typedProvider];
  if (!MODEL_NAME_RE.test(model)) {
    throw new Error("LLM_MODEL contains invalid characters.");
  }

  return createProviderFromModel(`${typedProvider}:${model}`, {
    apiKey,
    env: {},
    retry: true,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
}
