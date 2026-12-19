import { Octokit } from "@octokit/rest";
import { redactSecrets } from "../config/environment.js";

const REPO_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;

export interface GitHubClientConfig {
  readonly token: string;
  readonly owner: string;
  readonly repo: string;
  readonly dryRun?: boolean;
  readonly octokit?: Octokit;
}

export interface GitHubContext {
  readonly octokit: Octokit;
  readonly owner: string;
  readonly repo: string;
  readonly dryRun: boolean;
  readonly sanitizeError: (error: unknown) => Error;
}

export function validateRepoSegment(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed || !REPO_SEGMENT_RE.test(trimmed)) {
    throw new Error(`Invalid GitHub ${field} identifier.`);
  }
  return trimmed;
}

/**
 * Sanitizes GitHub API errors to prevent token leakage and surface rate-limit or permission issues.
 */
export function sanitizeGitHubError(error: unknown, token: string): Error {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const safeMessage = redactSecrets(rawMessage, [token]);

  const status =
    typeof error === "object" && error !== null && "status" in error
      ? Number((error as { status?: unknown }).status)
      : undefined;

  if (status === 401) {
    return new Error(`GitHub authentication failed (401): ${safeMessage}`);
  }
  if (status === 403 || status === 429) {
    return new Error(`GitHub rate limit or permission error (${status}): ${safeMessage}`);
  }
  return new Error(`GitHub API error${status ? ` (${status})` : ""}: ${safeMessage}`);
}

export function createGitHubContext(config: GitHubClientConfig): GitHubContext {
  const owner = validateRepoSegment(config.owner, "owner");
  const repo = validateRepoSegment(config.repo, "repo");
  const token = config.token.trim();
  if (!token) {
    throw new Error("GitHub token must be non-empty.");
  }

  const octokit = config.octokit ?? new Octokit({ auth: token });
  return {
    octokit,
    owner,
    repo,
    dryRun: config.dryRun ?? true,
    sanitizeError: (error: unknown) => sanitizeGitHubError(error, token),
  };
}
