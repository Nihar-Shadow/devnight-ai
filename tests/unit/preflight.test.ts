import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findProjectRoot, loadProjectEnv } from "../../src/config/environment.js";
import { PREFLIGHT_REQUIRED_KEYS, runPreflight } from "../../src/preflight.js";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const preflightSourcePath = join(projectRoot, "src", "preflight.ts");
const tsxImportUrl = pathToFileURL(join(projectRoot, "node_modules", "tsx", "dist", "loader.mjs")).href;

function createTempEnvFile(dir: string, entries: Record<string, string>): string {
  const envPath = join(dir, ".env");
  const content = Object.entries(entries)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  writeFileSync(envPath, `${content}\n`, "utf8");
  return envPath;
}

describe("loadProjectEnv", () => {
  it("resolves the project root regardless of current working directory", () => {
    const originalCwd = process.cwd();
    const otherDir = mkdtempSync(join(tmpdir(), "devnight-cwd-"));
    try {
      process.chdir(otherDir);
      assert.equal(findProjectRoot(), join(projectRoot).replace(/[\\/]+$/, ""));
    } finally {
      process.chdir(originalCwd);
      rmSync(otherDir, { recursive: true, force: true });
    }
  });

  it("loads variables from an env file without overwriting existing process.env values", () => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-envload-"));
    const prevToken = process.env.GITHUB_TOKEN;
    const prevOwner = process.env.GITHUB_OWNER;
    try {
      process.env.GITHUB_TOKEN = "ghp_existing_shell_override";
      delete process.env.GITHUB_OWNER;
      const envPath = createTempEnvFile(dir, {
        GITHUB_TOKEN: "ghp_from_dotenv_file",
        GITHUB_OWNER: "dotenv-owner",
      });

      const result = loadProjectEnv({ envFilePath: envPath });
      assert.equal(result.loaded, true);
      assert.equal(process.env.GITHUB_TOKEN, "ghp_existing_shell_override");
      assert.equal(process.env.GITHUB_OWNER, "dotenv-owner");
    } finally {
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
      if (prevOwner === undefined) delete process.env.GITHUB_OWNER;
      else process.env.GITHUB_OWNER = prevOwner;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("runPreflight", () => {
  it("loads .env from a child process even when launched from another working directory and never prints secrets", () => {
    const envDir = mkdtempSync(join(tmpdir(), "devnight-preflight-env-"));
    const otherCwd = mkdtempSync(join(tmpdir(), "devnight-preflight-cwd-"));
    try {
      const secretGithub = "ghp_preflight_secret_token_12345";
      const secretLlm = "sk-ant-preflight_secret_key_67890";
      const envPath = createTempEnvFile(envDir, {
        LLM_PROVIDER: "anthropic",
        LLM_API_KEY: secretLlm,
        GITHUB_TOKEN: secretGithub,
        GITHUB_OWNER: "devnight-org",
        GITHUB_REPO: "target-repo",
        DEVNIGHT_DRY_RUN: "true",
      });

      const cleanEnv = { ...process.env, DEVNIGHT_ENV_FILE: envPath } as Record<string, string | undefined>;
      for (const key of PREFLIGHT_REQUIRED_KEYS) {
        delete cleanEnv[key];
      }

      const result = spawnSync(process.execPath, ["--import", tsxImportUrl, preflightSourcePath], {
        cwd: otherCwd,
        env: cleanEnv,
        encoding: "utf8",
        timeout: 60_000,
      });

      assert.equal(result.status, 0, result.stderr);
      const parsed = JSON.parse(result.stdout);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.envFileLoaded, true);
      assert.equal(parsed.dryRun, true);
      for (const key of PREFLIGHT_REQUIRED_KEYS) {
        assert.equal(parsed.variables[key].present, key !== "GEMINI_API_KEY");
      }

      const combinedOutput = `${result.stdout}\n${result.stderr}`;
      assert.ok(!combinedOutput.includes(secretGithub));
      assert.ok(!combinedOutput.includes(secretLlm));
      assert.ok(!combinedOutput.includes("devnight-org"));
      assert.ok(!combinedOutput.includes("target-repo"));
    } finally {
      rmSync(envDir, { recursive: true, force: true });
      rmSync(otherCwd, { recursive: true, force: true });
    }
  });

  it("detects missing credentials without leaking any provided secret", () => {
    const secretGithub = "ghp_visible_only_if_leaked_999";
    const res = runPreflight({
      env: {
        LLM_PROVIDER: "anthropic",
        LLM_API_KEY: "",
        GITHUB_TOKEN: secretGithub,
        GITHUB_OWNER: "devnight-org",
        GITHUB_REPO: "target-repo",
        DEVNIGHT_DRY_RUN: "true",
      },
    });

    assert.equal(res.ok, false);
    assert.equal(res.variables.LLM_API_KEY.present, false);
    assert.equal(res.variables.GITHUB_TOKEN.present, true);
    assert.match(res.error ?? "", /LLM_API_KEY/);
    assert.ok(!(res.error ?? "").includes(secretGithub));
  });

  it("requires DEVNIGHT_DRY_RUN to be true for the trial", () => {
    const res = runPreflight({
      env: {
        LLM_PROVIDER: "anthropic",
        LLM_API_KEY: "sk-ant-test-key",
        GITHUB_TOKEN: "ghp_test_token",
        GITHUB_OWNER: "devnight-org",
        GITHUB_REPO: "target-repo",
        DEVNIGHT_DRY_RUN: "false",
      },
    });

    assert.equal(res.ok, false);
    assert.match(res.error ?? "", /DEVNIGHT_DRY_RUN must be true/);
  });

  it("supports LLM_PROVIDER=google with GEMINI_API_KEY and rejects missing GEMINI_API_KEY without leaking secrets", () => {
    const secretGemini = "AIzaSyPreflightSecretKey1234567890";
    const valid = runPreflight({
      env: {
        LLM_PROVIDER: "google",
        GEMINI_API_KEY: secretGemini,
        GITHUB_TOKEN: "ghp_test_token",
        GITHUB_OWNER: "devnight-org",
        GITHUB_REPO: "target-repo",
        DEVNIGHT_DRY_RUN: "true",
      },
    });
    assert.equal(valid.ok, true);
    assert.equal(valid.variables.GEMINI_API_KEY.present, true);

    const missing = runPreflight({
      env: {
        LLM_PROVIDER: "google",
        GEMINI_API_KEY: "",
        GITHUB_TOKEN: "ghp_test_token",
        GITHUB_OWNER: "devnight-org",
        GITHUB_REPO: "target-repo",
        DEVNIGHT_DRY_RUN: "true",
      },
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.variables.GEMINI_API_KEY.present, false);
    assert.match(missing.error ?? "", /GEMINI_API_KEY/);
  });

  it("makes zero network calls during preflight", () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Network call attempted during preflight");
    }) as typeof fetch;

    try {
      const res = runPreflight({
        env: {
          LLM_PROVIDER: "anthropic",
          LLM_API_KEY: "sk-ant-test-key",
          GITHUB_TOKEN: "ghp_test_token",
          GITHUB_OWNER: "devnight-org",
          GITHUB_REPO: "target-repo",
          DEVNIGHT_DRY_RUN: "true",
        },
      });
      assert.equal(res.ok, true);
      assert.equal(fetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
