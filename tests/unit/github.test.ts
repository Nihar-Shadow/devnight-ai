import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Octokit } from "@octokit/rest";
import { createGitHubContext } from "../../src/github/client.js";
import { findDuplicateCandidates } from "../../src/github/duplicates.js";
import { discoverIssues } from "../../src/github/issues.js";
import { applyLabelsSafe, recommendLabels } from "../../src/github/labels.js";

function makeMockOctokit(options?: {
  readonly issues?: unknown[];
  readonly labels?: unknown[];
  readonly onAddLabels?: () => void;
  readonly paginateError?: unknown;
}): Octokit {
  const listForRepo = Object.assign(() => Promise.resolve({ data: [] }), { _id: "issues" });
  const listLabelsForRepo = Object.assign(() => Promise.resolve({ data: [] }), { _id: "labels" });

  return {
    paginate: async (fn: unknown) => {
      if (options?.paginateError) {
        throw options.paginateError;
      }
      if (fn === listForRepo) {
        return options?.issues ?? [];
      }
      if (fn === listLabelsForRepo) {
        return options?.labels ?? [];
      }
      return [];
    },
    rest: {
      issues: {
        listForRepo,
        listLabelsForRepo,
        addLabels: async () => {
          options?.onAddLabels?.();
          return { data: [] };
        },
      },
    },
  } as unknown as Octokit;
}

describe("GitHub integration modules", () => {
  it("discovers issues while filtering out pull requests and sanitizing text", async () => {
    const octokit = makeMockOctokit({
      issues: [
        {
          number: 10,
          title: "Crash on login\u0007",
          body: "Throws 500 error on submit",
          state: "open",
          labels: [{ name: "triage" }],
          user: { login: "alice" },
          created_at: "2026-12-17T00:00:00Z",
          updated_at: "2026-12-17T01:00:00Z",
          html_url: "https://github.com/org/repo/issues/10",
        },
        {
          number: 11,
          title: "Fix typo PR",
          body: "",
          state: "open",
          labels: [],
          user: { login: "bob" },
          created_at: "2026-12-17T00:00:00Z",
          updated_at: "2026-12-17T01:00:00Z",
          html_url: "https://github.com/org/repo/pull/11",
          pull_request: { url: "..." },
        },
      ],
    });

    const ctx = createGitHubContext({
      token: "ghp_secret_token_123",
      owner: "org",
      repo: "repo",
      octokit,
    });

    const issues = await discoverIssues(ctx);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].number, 10);
    assert.equal(issues[0].title, "Crash on login");
  });

  it("never leaks tokens when GitHub API errors occur", async () => {
    const err = Object.assign(new Error("Bad credentials for ghp_secret_token_123"), {
      status: 403,
    });
    const ctx = createGitHubContext({
      token: "ghp_secret_token_123",
      owner: "org",
      repo: "repo",
      octokit: makeMockOctokit({ paginateError: err }),
    });

    await assert.rejects(
      () => discoverIssues(ctx),
      (thrown: unknown) => {
        assert.ok(thrown instanceof Error);
        assert.match(thrown.message, /403/);
        assert.doesNotMatch(thrown.message, /ghp_secret_token_123/);
        return true;
      }
    );

    const err401 = Object.assign(new Error("Unauthorized ghp_secret_token_123"), { status: 401 });
    const ctx401 = createGitHubContext({
      token: "ghp_secret_token_123",
      owner: "org",
      repo: "repo",
      octokit: makeMockOctokit({ paginateError: err401 }),
    });
    await assert.rejects(() => discoverIssues(ctx401), /authentication failed \(401\)/);

    const err429 = Object.assign(new Error("Rate limit exceeded ghp_secret_token_123"), {
      status: 429,
    });
    const ctx429 = createGitHubContext({
      token: "ghp_secret_token_123",
      owner: "org",
      repo: "repo",
      octokit: makeMockOctokit({ paginateError: err429 }),
    });
    await assert.rejects(() => discoverIssues(ctx429), /rate limit or permission error \(429\)/);
  });

  it("recommends only existing labels and never mutates in dry-run or unapproved mode", async () => {
    let addCalls = 0;
    const ctx = createGitHubContext({
      token: "ghp_test",
      owner: "org",
      repo: "repo",
      dryRun: true,
      octokit: makeMockOctokit({
        onAddLabels: () => {
          addCalls += 1;
        },
      }),
    });

    const recommended = recommendLabels(
      { title: "App crash with 500 error", body: "Unhandled exception", labels: [] },
      [{ name: "bug", description: "Bug", color: "d73a4a" }]
    );
    assert.deepEqual(recommended, ["bug"]);

    const rejected = await applyLabelsSafe(ctx, 10, recommended, false);
    assert.equal(rejected.status, "rejected");

    const dryRun = await applyLabelsSafe(ctx, 10, recommended, true);
    assert.equal(dryRun.status, "dry_run");
    assert.equal(addCalls, 0);
  });

  it("finds duplicate candidates with shared keyword evidence", () => {
    const candidates = findDuplicateCandidates(
      { number: 10, title: "OAuth callback fails with timeout", body: "Login redirect timeout" },
      [
        { number: 5, title: "OAuth login redirect timeout", body: "Callback fails after 30s" },
        { number: 6, title: "Update README badges", body: "Documentation polish" },
      ]
    );

    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].issueNumber, 5);
    assert.ok(candidates[0].sharedKeywords.includes("oauth"));
    assert.match(candidates[0].evidence, /Jaccard similarity/);
  });

  it("sorts sharedKeywords alphabetically across case differences, duplicates, and edge cases", () => {
    // Empty target and empty candidates return no matches.
    assert.deepEqual(
      findDuplicateCandidates(
        { number: 1, title: "", body: "" },
        [{ number: 2, title: "Zebra alpha", body: "middle" }]
      ),
      []
    );
    assert.deepEqual(
      findDuplicateCandidates(
        { number: 1, title: "Zebra alpha", body: "middle" },
        []
      ),
      []
    );

    // Self-match is skipped; repeated and mixed-case tokens are lowercased, deduplicated, and sorted.
    const candidates = findDuplicateCandidates(
      {
        number: 10,
        title: "Zebra MIDDLE alpha ALPHA",
        body: "beta zebra Beta",
      },
      [
        {
          number: 10,
          title: "Zebra MIDDLE alpha ALPHA",
          body: "beta zebra Beta",
        },
        {
          number: 20,
          title: "ALPHA beta",
          body: "middle extra1 extra2",
        },
        {
          number: 30,
          title: "beta ZEBRA alpha",
          body: "Middle zebra",
        },
      ]
    );

    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].issueNumber, 30);
    assert.deepEqual(candidates[0].sharedKeywords, ["alpha", "beta", "middle", "zebra"]);
    assert.match(
      candidates[0].evidence,
      /shared terms: alpha, beta, middle, zebra$/
    );
    assert.equal(candidates[1].issueNumber, 20);
    assert.deepEqual(candidates[1].sharedKeywords, ["alpha", "beta", "middle"]);
    assert.ok(candidates[0].score > candidates[1].score);
  });
});
