---
name: project-planning
description: >-
  Plan features, milestones, and refactors for DevNight AI before writing code.
  Use when starting a new feature, scoping a milestone, or breaking down complex requirements.
---

# Skill: Project Planning

## Description
Structured planning workflow that aligns implementation tasks with `docs/PROJECT_CONTEXT.md`, `docs/ARCHITECTURE.md`, and `docs/CURRENT_STATUS.md` before any code is edited.

## When to Use
- Starting a new milestone or feature in DevNight AI.
- Breaking down multi-file or multi-agent changes.
- Evaluating trade-offs, risks, and dependencies before implementation.

## Required Workflow
1. Read `docs/PROJECT_CONTEXT.md`, `docs/ARCHITECTURE.md`, and `docs/CURRENT_STATUS.md`.
2. Inspect relevant existing files and callers; never plan from assumptions.
3. Define exact scope, non-goals, affected files, and exit criteria.
4. Identify risks (security, idempotency, crash recovery, API rate limits) and dependencies.
5. Break work into small, testable vertical slices and update `docs/IMPLEMENTATION_PLAN.md` if scope changes.
6. Record architectural choices in `docs/DECISIONS.md`.

## Best Practices
- Keep plans minimal and focused on the requested slice (YAGNI).
- Define concrete verification commands (tests, linters, Sonar checks) as part of the plan.
- Explicitly note trust boundaries and failure modes for overnight autonomous execution.

## Common Mistakes
- Planning without reading `docs/CURRENT_STATUS.md` and duplicating or contradicting prior work.
- Designing speculative abstractions or future-proofing not needed for the current milestone.
- Omitting rollback, retry, or crash-recovery behavior from the plan.

## Verification Checklist
- [ ] `PROJECT_CONTEXT.md` and `CURRENT_STATUS.md` reviewed.
- [ ] Affected files and callers identified.
- [ ] Risks, dependencies, and test criteria documented.
- [ ] Scope excludes unrequested features.

## Relevant References
- `AGENTS.md` (11-step engineering workflow)
- `docs/IMPLEMENTATION_PLAN.md`
- `docs/DECISIONS.md`
- Reference: Everything Claude Code (`affaan-m/ECC`) planning patterns
