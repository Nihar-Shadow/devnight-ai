import type { GitHubContext } from "./client.js";

export interface GitHubIssue {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly state: "open" | "closed";
  readonly labels: readonly string[];
  readonly author: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly url: string;
}

export interface DiscoverIssuesOptions {
  readonly state?: "open" | "closed" | "all";
  readonly perPage?: number;
  readonly maxIssues?: number;
  readonly since?: string;
}

const MAX_BODY_CHARS = 4000;
const MAX_TITLE_CHARS = 300;

/**
 * Normalizes and bounds untrusted GitHub issue text before agent inspection.
 */
export function sanitizeIssueText(text: string | null | undefined, maxChars: number): string {
  if (!text) {
    return "";
  }
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, maxChars);
}

/**
 * Discovers repository issues with pagination, excluding pull requests.
 */
export async function discoverIssues(
  ctx: GitHubContext,
  options: DiscoverIssuesOptions = {}
): Promise<GitHubIssue[]> {
  const state = options.state ?? "open";
  const perPage = Math.min(Math.max(options.perPage ?? 50, 1), 100);
  const maxIssues = Math.max(options.maxIssues ?? 50, 1);

  try {
    const items = await ctx.octokit.paginate(ctx.octokit.rest.issues.listForRepo, {
      owner: ctx.owner,
      repo: ctx.repo,
      state,
      per_page: perPage,
      ...(options.since ? { since: options.since } : {}),
    });

    const issues: GitHubIssue[] = [];
    for (const item of items) {
      if (item.pull_request) {
        continue;
      }

      const labelNames = (item.labels ?? [])
        .map((l) => (typeof l === "string" ? l : l.name ?? ""))
        .filter((name) => name.length > 0);

      issues.push({
        number: item.number,
        title: sanitizeIssueText(item.title, MAX_TITLE_CHARS),
        body: sanitizeIssueText(item.body, MAX_BODY_CHARS),
        state: item.state === "closed" ? "closed" : "open",
        labels: labelNames,
        author: item.user?.login ?? "unknown",
        createdAt: item.created_at,
        updatedAt: item.updated_at,
        url: item.html_url,
      });

      if (issues.length >= maxIssues) {
        break;
      }
    }

    return issues;
  } catch (error) {
    throw ctx.sanitizeError(error);
  }
}
