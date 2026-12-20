import type { GitHubIssue } from "./issues.js";

export interface DuplicateCandidate {
  readonly issueNumber: number;
  readonly title: string;
  readonly score: number;
  readonly sharedKeywords: readonly string[];
  readonly evidence: string;
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "when",
  "into",
  "not",
  "are",
  "was",
  "were",
  "have",
  "has",
  "had",
  "but",
  "can",
  "will",
  "does",
  "did",
  "issue",
  "error",
]);

function tokenize(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return new Set(words);
}

/**
 * Finds potential duplicate issues using Jaccard token similarity and explicit keyword evidence.
 */
export function findDuplicateCandidates(
  target: Pick<GitHubIssue, "number" | "title" | "body">,
  candidates: readonly Pick<GitHubIssue, "number" | "title" | "body">[],
  options: { readonly minScore?: number; readonly minSharedKeywords?: number } = {}
): DuplicateCandidate[] {
  const minScore = options.minScore ?? 0.3;
  const minSharedKeywords = options.minSharedKeywords ?? 2;
  const targetTokens = tokenize(`${target.title} ${target.body}`);

  if (targetTokens.size === 0) {
    return [];
  }

  const results: DuplicateCandidate[] = [];

  for (const candidate of candidates) {
    if (candidate.number === target.number) {
      continue;
    }

    const candidateTokens = tokenize(`${candidate.title} ${candidate.body}`);
    if (candidateTokens.size === 0) {
      continue;
    }

    const sharedKeywords: string[] = [];
    for (const token of targetTokens) {
      if (candidateTokens.has(token)) {
        sharedKeywords.push(token);
      }
    }

    const unionSize = targetTokens.size + candidateTokens.size - sharedKeywords.length;
    const score = Number((sharedKeywords.length / unionSize).toFixed(3));

    if (score >= minScore && sharedKeywords.length >= minSharedKeywords) {
      results.push({
        issueNumber: candidate.number,
        title: candidate.title,
        score,
        sharedKeywords: sharedKeywords.sort((a, b) => a.localeCompare(b)),
        evidence: `Jaccard similarity ${score} based on shared terms: ${sharedKeywords
          .slice(0, 6)
          .join(", ")}`,
      });
    }
  }

  return results.sort((a, b) => b.score - a.score);
}
