import type { Octokit } from "@octokit/rest";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { startDevNight } from "../../src/app.js";

export const FIXTURE_GITHUB_TOKEN = "ghp_AppFixtureSecretToken0001";
export const FIXTURE_LLM_KEY = "sk-ant-fixture-secret-key-0001";
export const GUARDIAN_MARKER = "Agent 2 (Quality Guardian)";

export const ANALYST_JSON = JSON.stringify({
  proposals: [
    {
      issueNumber: 101,
      issueType: "bug",
      priority: "P1",
      confidence: 0.92,
      recommendedLabels: ["bug"],
      duplicateOf: null,
      duplicateEvidence: null,
      proposedActions: ["apply_labels"],
      rationale: "Crash with unhandled exception.",
      needsHumanReview: false,
    },
  ],
});

export const GUARDIAN_JSON = JSON.stringify({
  reviews: [
    {
      issueNumber: 101,
      decision: "approve",
      approvedLabels: ["bug"],
      approvedActions: ["apply_labels"],
      rejectedReasons: [],
      verificationNotes: "Crash evidence supports bug.",
    },
  ],
});

/** Environment for the real app, isolated under `dir`. */
export function fixtureEnv(dir: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    GITHUB_TOKEN: FIXTURE_GITHUB_TOKEN,
    GITHUB_OWNER: "org",
    GITHUB_REPO: "repo",
    LLM_PROVIDER: "anthropic",
    LLM_API_KEY: FIXTURE_LLM_KEY,
    OMEGA_DATA_DIR: join(dir, "data"),
    OMEGA_LOG_DIR: join(dir, "runs"),
    DEVNIGHT_POLL_INTERVAL_MS: "20",
    ...extra,
  };
}

export function appendEffect(dir: string, effect: string): void {
  appendFileSync(join(dir, "effects.log"), `${effect}\n`, "utf8");
}

export function readEffects(dir: string): string[] {
  const p = join(dir, "effects.log");
  return existsSync(p) ? readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean) : [];
}

/** Mock GitHub: one open issue and a `bug` label. Every call is recorded; writes are counted. */
export function fixtureOctokit(dir: string): Octokit {
  const listForRepo = Object.assign(() => Promise.resolve({ data: [] }), { _id: "issues" });
  const listLabelsForRepo = Object.assign(() => Promise.resolve({ data: [] }), { _id: "labels" });
  return {
    paginate: async (fn: unknown) => {
      if (fn === listForRepo) {
        appendEffect(dir, "github.listForRepo");
        return [
          {
            number: 101,
            title: "Crash when saving settings",
            body: "Throws unhandled exception on save.",
            state: "open",
            labels: [],
            user: { login: "alice" },
            created_at: "2026-12-17T00:00:00Z",
            updated_at: "2026-12-17T01:00:00Z",
            html_url: "https://github.com/org/repo/issues/101",
          },
        ];
      }
      if (fn === listLabelsForRepo) {
        appendEffect(dir, "github.listLabelsForRepo");
        return [{ name: "bug", description: "", color: "d73a4a" }];
      }
      return [];
    },
    rest: {
      issues: {
        listForRepo,
        listLabelsForRepo,
        listLabelsOnIssue: async () => ({ data: [] }),
        addLabels: async () => {
          appendEffect(dir, "github.addLabels");
          return { data: [] };
        },
      },
    },
  } as unknown as Octokit;
}

export function anthropicMessage(model: string, text: string, stream = false): Response {
  if (stream) {
    const events: Array<[string, unknown]> = [
      [
        "message_start",
        {
          type: "message_start",
          message: {
            id: "msg_fixture",
            type: "message",
            role: "assistant",
            model,
            content: [],
            stop_reason: null,
            usage: { input_tokens: 10, output_tokens: 0 },
          },
        },
      ],
      ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }],
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      [
        "message_delta",
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 10 } },
      ],
      ["message_stop", { type: "message_stop" }],
    ];
    const sse = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
    return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
  }
  return new Response(
    JSON.stringify({
      id: "msg_fixture",
      type: "message",
      role: "assistant",
      model,
      content: [{ type: "text", text }],
      stop_reason: "end_turn",
      usage: { input_tokens: 10, output_tokens: 10 },
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

/**
 * Fake Anthropic Messages endpoint for the REAL Omega Anthropic provider. Answers the Analyst or the
 * Guardian by the agent's own instructions, records each call, and can hang the Guardian call.
 */
export function fixtureFetch(dir: string, options: { readonly hangGuardian?: boolean } = {}): typeof fetch {
  return async (url, init) => {
    const raw = String(init?.body ?? "");
    const body = JSON.parse(raw) as { model: string; stream?: boolean };
    const headers = new Headers(init?.headers);
    const isGuardian = raw.includes(GUARDIAN_MARKER);
    appendEffect(
      dir,
      `llm.${isGuardian ? "guardian" : "analyst"} url=${String(url)} model=${body.model} key=${
        headers.get("x-api-key") === FIXTURE_LLM_KEY ? "ok" : "wrong"
      }`
    );
    if (isGuardian && options.hangGuardian) {
      // Keep the event loop alive like a real open socket would; otherwise Node exits on its own (code 0).
      return new Promise<Response>(() => setInterval(() => undefined, 1_000));
    }
    return anthropicMessage(body.model, isGuardian ? GUARDIAN_JSON : ANALYST_JSON, body.stream === true);
  };
}

// Child-process entry: start the real app, then hang inside the Guardian's LLM call until killed.
if (process.argv[2] === "--app-crash-child") {
  const dir = process.argv[3];
  startDevNight({
    env: fixtureEnv(dir),
    octokit: fixtureOctokit(dir),
    fetch: fixtureFetch(dir, { hangGuardian: true }),
  });
}
