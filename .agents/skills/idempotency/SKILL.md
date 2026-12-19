---
name: idempotency
description: >-
  Prevent duplicate GitHub issues, labels, comments, branches, or PRs across retries and crash recovery.
  Use when implementing any external mutation or side-effecting agent action.
---

# Skill: Idempotency

## Description
Ensures repeated execution of any Night Operator or Quality Guardian step produces the same final state without duplicate operations.

## When to Use
- Labeling issues, posting comments, opening branches/PRs, or writing reports.
- Designing retry and crash-recovery logic for external APIs.

## Required Workflow
1. Compute a deterministic idempotency key for each logical operation (e.g., `runId:repo:issueNumber:action:payloadHash`).
2. Record/check the idempotency ledger before performing an external mutation, *and* query remote state (e.g., existing labels, open PRs for branch, marker comment tag) when possible.
3. Make mutations naturally idempotent where supported (e.g., `PUT`/set labels rather than blind append, deterministic branch names).
4. Record completion in the idempotency store immediately after the remote call succeeds.

## Best Practices
- Embed a machine-readable marker (e.g., `<!-- devnight-idempotency:KEY -->`) in automated comments/PR descriptions as a secondary remote guard.
- Keep idempotency checks inside the same boundary as checkpointing.

## Common Mistakes
- Using random UUIDs or timestamps as idempotency keys (which defeats deduplication on retry).
- Checking idempotency only in memory (lost on crash).

## Verification Checklist
- [ ] Deterministic idempotency key defined for every side effect.
- [ ] Ledger persisted across process restarts.
- [ ] Double-execution test confirms zero duplicate comments, labels, or PRs.

## Relevant References
- `.agents/rules/architecture.md`
- `.agents/skills/crash-recovery/SKILL.md`
- `docs/ARCHITECTURE.md`
