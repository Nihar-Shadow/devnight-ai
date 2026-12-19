import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertSafeId, redactSecrets, validateEnvironment } from "../../src/config/environment.js";

describe("validateEnvironment", () => {
  it("returns normalized config with safe defaults", () => {
    const config = validateEnvironment({
      GITHUB_TOKEN: "ghp_test_token_value",
      GITHUB_OWNER: "devnight-org",
      GITHUB_REPO: "target-repo",
    });

    assert.equal(config.githubToken, "ghp_test_token_value");
    assert.equal(config.githubOwner, "devnight-org");
    assert.equal(config.githubRepo, "target-repo");
    assert.equal(config.dryRun, true);
    assert.equal(config.omegaDataDir, "data");
    assert.equal(config.omegaLogDir, "runs");
  });

  it("allows explicit opt-out of dryRun and custom directories", () => {
    const config = validateEnvironment({
      GITHUB_TOKEN: "ghp_test_token_value",
      GITHUB_OWNER: "devnight-org",
      GITHUB_REPO: "target-repo",
      DEVNIGHT_DRY_RUN: "false",
      OMEGA_DATA_DIR: "custom-data",
      OMEGA_LOG_DIR: "custom-runs",
      LLM_PROVIDER: "google",
      GEMINI_API_KEY: "  AIzaSyUnitTestGeminiKey1234567890  ",
    });

    assert.equal(config.dryRun, false);
    assert.equal(config.omegaDataDir, "custom-data");
    assert.equal(config.omegaLogDir, "custom-runs");
    assert.equal(config.llmProvider, "google");
    assert.equal(config.geminiApiKey, "AIzaSyUnitTestGeminiKey1234567890");
  });

  it("throws an error listing missing variable names without leaking values", () => {
    assert.throws(
      () =>
        validateEnvironment({
          GITHUB_TOKEN: "ghp_secret_must_not_appear",
          GITHUB_OWNER: "",
          GITHUB_REPO: undefined,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /GITHUB_OWNER/);
        assert.match(err.message, /GITHUB_REPO/);
        assert.doesNotMatch(err.message, /ghp_secret_must_not_appear/);
        return true;
      }
    );
  });

  it("rejects placeholder values", () => {
    assert.throws(
      () =>
        validateEnvironment({
          GITHUB_TOKEN: "ghp_replace_with_least_privilege_token",
          GITHUB_OWNER: "your-github-org-or-username",
          GITHUB_REPO: "your-target-repository",
        }),
      /GITHUB_TOKEN/
    );
  });
});

describe("redactSecrets", () => {
  it("redacts known secrets and common token formats", () => {
    const raw =
      "Auth Bearer abc.def.ghi failed with ghp_1234567890abcdef and sk-testsecret99 and AIzaSyUnitTestGeminiKey1234567890 and myCustomKey!";
    const sanitized = redactSecrets(raw, ["myCustomKey!"]);

    assert.doesNotMatch(sanitized, /abc\.def\.ghi/);
    assert.doesNotMatch(sanitized, /ghp_1234567890abcdef/);
    assert.doesNotMatch(sanitized, /sk-testsecret99/);
    assert.doesNotMatch(sanitized, /AIzaSyUnitTestGeminiKey1234567890/);
    assert.doesNotMatch(sanitized, /myCustomKey!/);
    assert.match(sanitized, /\[REDACTED\]/);
  });
});

describe("assertSafeId", () => {
  it("rejects path traversal and unsafe characters", () => {
    assert.equal(assertSafeId("run-2026_01.ok"), "run-2026_01.ok");
    assert.throws(() => assertSafeId("../etc/passwd"), /Invalid runId/);
    assert.throws(() => assertSafeId("run/nested"), /Invalid runId/);
    assert.throws(() => assertSafeId("..\\windows"), /Invalid runId/);
    assert.throws(() => assertSafeId(""), /Invalid runId/);
  });
});
