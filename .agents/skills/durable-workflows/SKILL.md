---
name: durable-workflows
description: >-
  Build fault-tolerant, checkpointed workflows that survive 6+ hour runs without losing progress.
  Use when designing state persistence, superstep boundaries, or retry policies.
---

# Skill: Durable Workflows

## Description
Ensures overnight workflows persist progress after every completed step and handle transient failures gracefully.

## When to Use
- Implementing any multi-step workflow expected to run unattended for hours.
- Adding external API calls, LLM calls, or file/git mutations to a workflow.

## Required Workflow
1. Partition the workflow into discrete, resumable supersteps.
2. Persist a checkpoint (step name, inputs/outputs hash, status, timestamp) immediately after each superstep completes.
3. Separate side-effect-free planning steps from external mutation steps.
4. Configure bounded retries with exponential backoff for transient network/API errors; fail fast on auth/permission errors.
5. Write timestamped structured logs for step start, completion, retry, and failure.

## Best Practices
- Make checkpoint writes atomic (write temp file + rename, or transactional DB commit).
- Include schema versions in checkpoint payloads to handle upgrades cleanly.

## Common Mistakes
- Grouping multiple irreversible external calls into a single uncheckpointed step.
- Infinite retry loops on permanent 401/403/404 errors.

## Verification Checklist
- [ ] Checkpoints persisted atomically after each superstep.
- [ ] Transient vs. permanent errors handled differently.
- [ ] Timestamped execution logs emitted.
- [ ] Tested against simulated mid-step failure.

## Relevant References
- `.agents/skills/omega-orchestration/SKILL.md`
- `.agents/skills/crash-recovery/SKILL.md`
- `.agents/skills/idempotency/SKILL.md`
