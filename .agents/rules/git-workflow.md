---
description: Safe Git operations, branching, commits, and pull request rules.
---

# Git Workflow Rules

1. **Safe Operations Only:**
   - Never run destructive Git commands (`git reset --hard`, `git push --force`, `git clean -fd`, `git branch -D`) without explicit user approval.
   - Never rewrite shared commit history.

2. **Branching & Commits:**
   - Work on descriptive feature/fix branches (e.g., `feat/night-operator-triage`, `fix/checkpoint-resume`).
   - Keep commits atomic, scoped to one logical change, with clear imperative messages.

3. **Pull Requests & Merges:**
   - Autonomous agents may open draft/review PRs when explicitly configured, but **never auto-merge**.
   - All merges require Quality Guardian approval and human review.
