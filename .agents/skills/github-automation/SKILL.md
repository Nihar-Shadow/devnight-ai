---
name: github-automation
description: >-
  Integrate safely with the GitHub API via Octokit (@octokit/rest) for issue triage, labeling, duplicate detection, and PRs.
  Use when implementing Night Operator or Quality Guardian GitHub interactions.
---

# Skill: GitHub Automation

## Description
Standardizes GitHub REST API usage with `@octokit/rest`, rate-limit handling, pagination, and safe repository mutations.

## When to Use
- Fetching new issues, classifying/labeling, detecting duplicates, or creating fix branches/PRs.
- Handling GitHub API pagination, rate limits, and authentication.

## Required Workflow
1. Authenticate using least-privilege environment credentials (`GITHUB_TOKEN`)—never hardcode tokens.
2. Use `@octokit/rest` pagination helpers (`octokit.paginate`) instead of assuming single-page results.
3. Respect rate-limit headers (`x-ratelimit-remaining`, `retry-after`) with exponential backoff.
4. Sanitize all issue/PR text before passing to LLMs, filenames, or git branch names.
5. Enforce idempotency before applying labels, comments, or opening PRs. Never auto-merge.

## Best Practices
- Test against recorded fixtures or mocked Octokit responses in unit/integration tests.
- Keep branch names deterministic and scoped (e.g., `devnight/issue-<number>-<short-slug>`).

## Common Mistakes
- Exceeding GitHub secondary rate limits by firing unbounded concurrent mutations.
- Ignoring pagination and missing issues beyond page 1.
- Auto-merging PRs or pushing directly to `main`.

## Verification Checklist
- [ ] Least-privilege token and zero token logging verified.
- [ ] Pagination and rate-limit handling implemented.
- [ ] Idempotent labels/comments/PRs verified.
- [ ] No auto-merge or direct `main` push paths.

## Relevant References
- `references/REPOSITORIES.md` (`octokit/rest.js`)
- `.agents/rules/security.md`
- `.agents/rules/git-workflow.md`
