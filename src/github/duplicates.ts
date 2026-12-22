import { redactSecrets } from "../config/environment.js";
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

/**
 * Tells random text, such as an unlabelled key, from words and code names such as getUserAccountSettings2.
 * A name is built from a few long parts. Random text switches between cases and digits every character or two.
 */
function looksRandom(word: string): boolean {
  if (word.length < 8) {
    return false;
  }
  const parts = word.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [];
  const numbers = parts.filter((part) => /\d/.test(part)).length;
  const singleCase = word === word.toLowerCase() || word === word.toUpperCase();
  if (word.length < 16) {
    return word.length / parts.length < 2.5;
  }
  // A longer word is judged more strictly: it is more likely to be a key, and would expose more of one.
  return word.length / parts.length < 3 || (singleCase && numbers >= 2) || (word.length >= 20 && word === word.toUpperCase());
}

function tokenize(text: string): Set<string> {
  const words = text.toLowerCase().split(/[^a-z0-9]+/);
  return new Set(words.filter((w) => w.length >= 3 && !STOP_WORDS.has(w)));
}

/** The words that may be shown: those left after redaction that do not look like part of a key. */
function showableWords(text: string): Set<string> {
  // Redact first: lowercasing and splitting would destroy the prefixes that identify a credential.
  const words = redactSecrets(text).replaceAll("[REDACTED]", " ").split(/[^A-Za-z0-9]+/);
  return new Set(words.filter((w) => !looksRandom(w)).map((w) => w.toLowerCase()));
}

type IssueText = Pick<GitHubIssue, "number" | "title" | "body">;

interface MatchOptions {
  readonly minScore?: number;
  readonly minSharedKeywords?: number;
}

interface PreparedText {
  readonly tokens: ReadonlySet<string>;
  /** Worked out on first use: redaction is the slow part, and most issues match nothing. */
  readonly showable: () => ReadonlySet<string>;
}

function prepareText(issue: IssueText): PreparedText {
  const text = `${issue.title} ${issue.body}`;
  let showable: ReadonlySet<string> | undefined;
  return { tokens: tokenize(text), showable: () => (showable ??= showableWords(text)) };
}

/**
 * Returns a function that finds the duplicates of one issue among `candidates`. Use one finder for a whole batch:
 * it processes each issue's text once, however many issues it is compared with. Issues must not change meanwhile.
 */
export function createDuplicateFinder(
  candidates: readonly IssueText[]
): (target: IssueText, options?: MatchOptions) => DuplicateCandidate[] {
  // Keyed by object, not by number, so two versions of one issue are never mixed up.
  const prepared = new Map<IssueText, PreparedText>();
  const prepare = (issue: IssueText): PreparedText => {
    const text = prepared.get(issue) ?? prepareText(issue);
    prepared.set(issue, text);
    return text;
  };
  return (target, options = {}) => matchIssue(target, candidates, prepare, options);
}

/**
 * Finds potential duplicate issues using Jaccard token similarity and explicit keyword evidence.
 * Every word counts towards the score. Words that may be credentials are counted but not shown.
 */
export function findDuplicateCandidates(
  target: IssueText,
  candidates: readonly IssueText[],
  options: MatchOptions = {}
): DuplicateCandidate[] {
  return createDuplicateFinder(candidates)(target, options);
}

function matchIssue(
  target: IssueText,
  candidates: readonly IssueText[],
  prepare: (issue: IssueText) => PreparedText,
  options: MatchOptions
): DuplicateCandidate[] {
  const minScore = options.minScore ?? 0.3;
  const minSharedKeywords = options.minSharedKeywords ?? 2;
  const { tokens: targetTokens, showable } = prepare(target);

  if (targetTokens.size === 0) {
    return [];
  }

  const results: DuplicateCandidate[] = [];

  for (const candidate of candidates) {
    if (candidate.number === target.number) {
      continue;
    }

    const { tokens: candidateTokens, showable: candidateShowable } = prepare(candidate);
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
      const shown = sharedKeywords.filter((w) => showable().has(w) && candidateShowable().has(w));
      const withheld = sharedKeywords.length - shown.length;
      shown.sort((a, b) => a.localeCompare(b));
      results.push({
        issueNumber: candidate.number,
        title: candidate.title,
        score,
        sharedKeywords: shown,
        evidence: `Jaccard similarity ${score} based on shared terms: ${shown.slice(0, 6).join(", ") || "none shown"}${
          withheld > 0 ? ` (${withheld} more withheld as possible credentials)` : ""
        }`,
      });
    }
  }

  return results.sort((a, b) => b.score - a.score);
}
