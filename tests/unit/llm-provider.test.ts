import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDevNight } from "../../src/app.js";
import { validateEnvironment } from "../../src/config/environment.js";
import { createLlmProvider, DEFAULT_LLM_MODEL, DEFAULT_LLM_MODELS } from "../../src/llm/provider.js";
import { evaluateScheduleDue, loadScheduleState } from "../../src/scheduler/nightly-runner.js";
import { ANALYST_JSON, fixtureOctokit, GUARDIAN_JSON, GUARDIAN_MARKER } from "../recovery/app-fixture.js";

const KEY = "sk-ant-unit-secret-value-123";
const GEMINI_KEY = "AIzaSyUnitTestGeminiKeyValue123456789";

describe("Live LLM provider initialization", () => {
  it("builds the Omega Anthropic provider when credentials are present", () => {
    const provider = createLlmProvider({ llmProvider: "anthropic", llmApiKey: KEY });
    assert.equal(provider.id, `anthropic:${DEFAULT_LLM_MODEL}`);
    assert.equal(DEFAULT_LLM_MODEL, "claude-opus-5-5");
    assert.equal(
      createLlmProvider({ llmProvider: " Anthropic ", llmApiKey: KEY, llmModel: "claude-sonnet-5-5" }).id,
      "anthropic:claude-sonnet-5-5"
    );
  });

  it("builds the Omega Google Gemini provider when credentials are present", () => {
    const provider = createLlmProvider({ llmProvider: "google", geminiApiKey: GEMINI_KEY });
    assert.equal(provider.id, `google:${DEFAULT_LLM_MODELS.google}`);
    assert.equal(DEFAULT_LLM_MODELS.google, "gemini-3.5-flash-lite");
    assert.equal(
      createLlmProvider({ llmProvider: " Google ", geminiApiKey: GEMINI_KEY, llmModel: "gemini-2.5-pro" }).id,
      "google:gemini-2.5-pro"
    );
  });

  it("fails clearly, without echoing secrets, when credentials or settings are missing or invalid", () => {
    const cases: Array<[Parameters<typeof createLlmProvider>[0], RegExp]> = [
      [{ llmApiKey: KEY }, /LLM_PROVIDER is not set/],
      [{ llmProvider: "gemini", llmApiKey: KEY }, /Unsupported LLM_PROVIDER 'gemini'/],
      [{ llmProvider: "anthropic" }, /LLM_API_KEY is not set/],
      [{ llmProvider: "anthropic", llmApiKey: "   " }, /LLM_API_KEY is not set/],
      [{ llmProvider: "google" }, /GEMINI_API_KEY is not set/],
      [{ llmProvider: "google", geminiApiKey: "   " }, /GEMINI_API_KEY is not set/],
      [{ llmProvider: "anthropic", llmApiKey: KEY, llmModel: "x;rm -rf" }, /LLM_MODEL contains invalid/],
      [{ llmProvider: "google", geminiApiKey: GEMINI_KEY, llmModel: "x;rm -rf" }, /LLM_MODEL contains invalid/],
    ];
    for (const [config, expected] of cases) {
      assert.throws(
        () => createLlmProvider(config),
        (err: Error) => expected.test(err.message) && !err.message.includes(KEY) && !err.message.includes(GEMINI_KEY)
      );
    }
  });

  it("runs both Issue Analyst and Quality Guardian with the Google Gemini provider (mocked wire)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-gemini-"));
    const calls: Array<{
      url: string;
      model?: string;
      hasAuth: boolean;
      responseFormatType?: string;
      responseFormatStrict?: boolean;
      responseFormatName?: string;
    }> = [];
    const geminiMockFetch: typeof fetch = async (url, init) => {
      const body = typeof init?.body === "string" ? init.body : "";
      const parsed = body
        ? (JSON.parse(body) as {
            model?: string;
            response_format?: {
              type?: string;
              json_schema?: { name?: string; strict?: boolean };
            };
          })
        : {};
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(url),
        model: parsed.model,
        hasAuth: headers.get("authorization") === `Bearer ${GEMINI_KEY}`,
        responseFormatType: parsed.response_format?.type,
        responseFormatStrict: parsed.response_format?.json_schema?.strict,
        responseFormatName: parsed.response_format?.json_schema?.name,
      });
      const content = body.includes(GUARDIAN_MARKER) ? GUARDIAN_JSON : ANALYST_JSON;
      const sse = [
        `data: ${JSON.stringify({
          id: "chatcmpl-gemini-mock",
          object: "chat.completion.chunk",
          model: parsed.model ?? "gemini-3.5-flash-lite",
          choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }],
        })}\n\n`,
        `data: ${JSON.stringify({
          id: "chatcmpl-gemini-mock",
          object: "chat.completion.chunk",
          model: parsed.model ?? "gemini-3.5-flash-lite",
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        })}\n\n`,
        "data: [DONE]\n\n",
      ].join("");
      return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
    };

    try {
      const app = startDevNight({
        env: {
          GITHUB_TOKEN: "ghp_GeminiMockToken1234567890",
          GITHUB_OWNER: "org",
          GITHUB_REPO: "repo",
          LLM_PROVIDER: "google",
          GEMINI_API_KEY: GEMINI_KEY,
          OMEGA_DATA_DIR: join(dir, "data"),
          OMEGA_LOG_DIR: join(dir, "runs"),
          DEVNIGHT_POLL_INTERVAL_MS: "20",
        },
        octokit: fixtureOctokit(dir),
        fetch: geminiMockFetch,
      });

      const deadline = Date.now() + 30_000;
      while (loadScheduleState(join(dir, "data")).history.length < 1) {
        if (Date.now() > deadline) throw new Error("Timed out waiting for Gemini mocked slot");
        await new Promise((r) => setTimeout(r, 25));
      }
      await app.stop();

      const state = loadScheduleState(join(dir, "data"));
      assert.equal(state.history[0].status, "succeeded", state.history[0].error);
      assert.equal(calls.length, 2);
      for (const call of calls) {
        assert.match(call.url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/openai\/chat\/completions/);
        assert.equal(call.model, "gemini-3.5-flash-lite");
        assert.equal(call.hasAuth, true);
        assert.equal(call.responseFormatType, "json_schema");
        assert.equal(call.responseFormatStrict, true);
      }
      assert.deepEqual(
        calls.map((c) => c.responseFormatName),
        ["issue-analyst", "quality-guardian"]
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses to start the app without LLM credentials", () => {
    assert.throws(
      () =>
        startDevNight({
          env: { GITHUB_TOKEN: "ghp_unitTokenValue12345", GITHUB_OWNER: "org", GITHUB_REPO: "repo" },
        }),
      (err: Error) => /LLM_PROVIDER is not set/.test(err.message) && !err.message.includes("ghp_unit")
    );
  });

  it("validates scheduling intervals and reads LLM_MODEL", () => {
    const base = { GITHUB_TOKEN: "t0ken-value", GITHUB_OWNER: "org", GITHUB_REPO: "repo" };
    const defaults = validateEnvironment(base);
    assert.equal(defaults.scheduleIntervalMs, 24 * 60 * 60 * 1000);
    assert.equal(defaults.pollIntervalMs, 60_000);
    const custom = validateEnvironment({
      ...base,
      LLM_MODEL: "claude-haiku-5-5",
      DEVNIGHT_SCHEDULE_INTERVAL_MS: "1800000",
      DEVNIGHT_POLL_INTERVAL_MS: "15000",
    });
    assert.equal(custom.llmModel, "claude-haiku-5-5");
    assert.equal(custom.scheduleIntervalMs, 1_800_000);
    assert.equal(custom.pollIntervalMs, 15_000);
    for (const bad of ["0", "-5", "1.5", "abc"]) {
      assert.throws(() => validateEnvironment({ ...base, DEVNIGHT_POLL_INTERVAL_MS: bad }), /positive integer/);
    }
  });
});

describe("Interrupted-slot retry semantics", () => {
  it("retries an interrupted slot under its own epoch immediately, but backs off after a failure", () => {
    const now = new Date("2026-12-18T03:00:00.000Z");
    const base = { lastRunAt: null, activeRunId: null, timeZone: "UTC", intervalMs: 86_400_000 };
    const interrupted = evaluateScheduleDue(
      {
        ...base,
        history: [
          {
            epoch: "nightly-20261218T020000Z",
            runId: "r1",
            startedAt: "2026-12-18T02:00:00.000Z",
            endedAt: "2026-12-18T02:59:00.000Z",
            status: "interrupted",
          },
        ],
      },
      now,
      15 * 60 * 1000
    );
    assert.equal(interrupted.due, true);
    assert.equal(interrupted.epoch, "nightly-20261218T020000Z");

    const failed = evaluateScheduleDue(
      {
        ...base,
        history: [
          {
            epoch: "nightly-20261218T020000Z",
            runId: "r1",
            startedAt: "2026-12-18T02:00:00.000Z",
            endedAt: "2026-12-18T02:59:00.000Z",
            status: "failed",
          },
        ],
      },
      now,
      15 * 60 * 1000
    );
    assert.equal(failed.reason, "retry_backoff");
  });
});
