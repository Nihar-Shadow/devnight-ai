---
name: omega-orchestration
description: >-
  Design, configure, and run long-lived autonomous agent workflows using Omega (future-agi/omega).
  Use when building Night Operator, Quality Guardian, or 6+ hour scheduled/checkpointed runs.
---

# Skill: Omega Orchestration

## Description
Guides the integration of the Omega runtime for 6+ hour autonomous execution, superstep checkpointing, and worker scheduling.

## When to Use
- Defining Omega workflows (`defineWorkflow`), agent specs (`omega.agent.json`), or worker queues.
- Configuring nightly schedules and long-running execution loops.

## Required Workflow
1. Inspect the official Omega cookbook examples (`39-crash-safe-workflow`, `41-nightly-scheduled-agent`, `45-triage-desk`) for exact APIs and dependencies.
2. Model each overnight pipeline as explicit supersteps with persisted checkpoints after every step.
3. Configure structured, timestamped logging and bounded retries with backoff.
4. Separate worker execution (`omega worker`) from scheduling triggers.
5. Test workflow execution locally with simulated interruptions before long runs.

## Best Practices
- Keep each superstep small, deterministic where possible, and idempotent.
- Persist checkpoint state outside ephemeral process memory (disk/SQLite/durable store).
- Enforce explicit timeouts and circuit breakers on external API calls.

## Common Mistakes
- Treating an Omega cookbook example as production-ready without inspecting its error handling and dependencies.
- Holding critical workflow state only in memory across a 6+ hour run.

## Verification Checklist
- [ ] Workflow supersteps and checkpoint boundaries defined.
- [ ] Timestamped logging enabled.
- [ ] Worker/scheduler configuration tested.
- [ ] Crash recovery and idempotency verified.

## Relevant References
- `references/REPOSITORIES.md` (Omega cookbook 39, 41, 45)
- `docs/ARCHITECTURE.md`
- `.agents/skills/durable-workflows/SKILL.md`
