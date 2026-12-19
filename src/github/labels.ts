import type { GitHubContext } from "./client.js";
import type { GitHubIssue } from "./issues.js";

export interface RepositoryLabel {
  readonly name: string;
  readonly description: string;
  readonly color: string;
}

export interface LabelApplicationResult {
  readonly issueNumber: number;
  readonly status: "dry_run" | "rejected" | "applied";
  readonly labels: readonly string[];
  readonly reason: string;
}

const LABEL_KEYWORD_RULES: ReadonlyArray<{
  readonly labelPatterns: readonly string[];
  readonly textKeywords: readonly string[];
}> = [
  {
    labelPatterns: ["bug", "defect"],
    textKeywords: ["error", "crash", "exception", "fail", "broken", "bug", "regression", "500"],
  },
  {
    labelPatterns: ["enhancement", "feature"],
    textKeywords: ["feature", "request", "support", "enhance", "add ", "improve"],
  },
  {
    labelPatterns: ["documentation", "docs"],
    textKeywords: ["doc", "readme", "typo", "example", "guide"],
  },
  {
    labelPatterns: ["security", "vulnerability"],
    textKeywords: ["security", "xss", "csrf", "injection", "token", "cve", "auth"],
  },
];

/**
 * Fetches available repository labels using paginated GitHub API calls.
 */
export async function fetchRepositoryLabels(ctx: GitHubContext): Promise<RepositoryLabel[]> {
  try {
    const raw = await ctx.octokit.paginate(ctx.octokit.rest.issues.listLabelsForRepo, {
      owner: ctx.owner,
      repo: ctx.repo,
      per_page: 100,
    });

    return raw.map((label) => ({
      name: label.name,
      description: label.description ?? "",
      color: label.color,
    }));
  } catch (error) {
    throw ctx.sanitizeError(error);
  }
}

/**
 * Recommends labels strictly from the repository's existing label catalog.
 */
export function recommendLabels(
  issue: Pick<GitHubIssue, "title" | "body" | "labels">,
  availableLabels: readonly RepositoryLabel[]
): string[] {
  const text = `${issue.title} ${issue.body}`.toLowerCase();
  const existingSet = new Set(issue.labels.map((l) => l.toLowerCase()));
  const recommendations: string[] = [];

  for (const rule of LABEL_KEYWORD_RULES) {
    const matchesText = rule.textKeywords.some((kw) => text.includes(kw));
    if (!matchesText) {
      continue;
    }

    const matchingRepoLabel = availableLabels.find((repoLabel) =>
      rule.labelPatterns.some((pattern) => repoLabel.name.toLowerCase() === pattern)
    );

    if (
      matchingRepoLabel &&
      !existingSet.has(matchingRepoLabel.name.toLowerCase()) &&
      !recommendations.includes(matchingRepoLabel.name)
    ) {
      recommendations.push(matchingRepoLabel.name);
    }
  }

  return recommendations;
}

/**
 * Applies labels only when explicitly approved AND dryRun is false.
 */
export async function applyLabelsSafe(
  ctx: GitHubContext,
  issueNumber: number,
  labels: readonly string[],
  approved: boolean
): Promise<LabelApplicationResult> {
  if (!approved) {
    return {
      issueNumber,
      status: "rejected",
      labels: [],
      reason: "Action was not approved by Quality Guardian.",
    };
  }

  if (labels.length === 0) {
    return {
      issueNumber,
      status: ctx.dryRun ? "dry_run" : "applied",
      labels: [],
      reason: "No new labels to apply.",
    };
  }

  if (ctx.dryRun) {
    return {
      issueNumber,
      status: "dry_run",
      labels: [...labels],
      reason: "Dry-run mode enabled; no GitHub mutation executed.",
    };
  }

  try {
    await ctx.octokit.rest.issues.addLabels({
      owner: ctx.owner,
      repo: ctx.repo,
      issue_number: issueNumber,
      labels: [...labels],
    });
    return {
      issueNumber,
      status: "applied",
      labels: [...labels],
      reason: "Approved labels applied to GitHub issue.",
    };
  } catch (error) {
    throw ctx.sanitizeError(error);
  }
}

/**
 * Reconciles uncertain label mutations against remote GitHub issue state before retrying.
 */
export async function reconcileIssueLabels(
  ctx: GitHubContext,
  issueNumber: number,
  expectedLabels: readonly string[]
): Promise<{ readonly alreadyApplied: boolean; readonly missingLabels: readonly string[] }> {
  if (ctx.dryRun || expectedLabels.length === 0) {
    return { alreadyApplied: false, missingLabels: [...expectedLabels] };
  }

  try {
    const response = await ctx.octokit.rest.issues.listLabelsOnIssue({
      owner: ctx.owner,
      repo: ctx.repo,
      issue_number: issueNumber,
    });
    const remoteSet = new Set(response.data.map((l) => l.name.toLowerCase()));
    const missingLabels = expectedLabels.filter((l) => !remoteSet.has(l.toLowerCase()));
    return {
      alreadyApplied: missingLabels.length === 0,
      missingLabels,
    };
  } catch (error) {
    throw ctx.sanitizeError(error);
  }
}
