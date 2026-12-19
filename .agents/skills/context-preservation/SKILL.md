---
name: context-preservation
description: >-
  Enforce the mandatory 12-rule persistent project memory protocol across sessions.
  Use at the start and end of every work session and after every major milestone.
---

# Skill: Context Preservation

## Description
Prevents context loss across sessions by treating `docs/` as the sole source of truth instead of chat history.

## When to Use
- At the beginning of every session or major task.
- After completing any milestone, architectural decision, or bug discovery.
- Before ending a session.

## Required Workflow
1. **Session Start:** Read `docs/PROJECT_CONTEXT.md`, `docs/CURRENT_STATUS.md`, and (if touching architecture) `docs/ARCHITECTURE.md`.
2. **During Work:**
   - Record architectural decisions in `docs/DECISIONS.md`.
   - Record unresolved bugs, missing tools, or blockers in `docs/KNOWN_ISSUES.md`.
   - Never silently alter agreed requirements.
3. **Session End / Milestone:**
   - Update `docs/CURRENT_STATUS.md` with completed work, changed files, executed tests/results, errors/blockers, and the **next exact task**.
   - Ensure the workspace is at a clean, resumable checkpoint.

## Best Practices
- Write `CURRENT_STATUS.md` so a brand-new agent with zero chat history can resume in under 2 minutes.
- State exact commands and outputs for any verification performed.

## Common Mistakes
- Assuming the next session remembers prior chat messages.
- Ending a session without recording the exact next step or known blockers.

## Verification Checklist
- [ ] `PROJECT_CONTEXT.md` and `CURRENT_STATUS.md` read at start.
- [ ] `DECISIONS.md` and `KNOWN_ISSUES.md` updated as needed.
- [ ] `CURRENT_STATUS.md` updated with completed work, changed files, tests, blockers, and next exact task.

## Relevant References
- `.agents/rules/context-management.md`
- `docs/CURRENT_STATUS.md`
