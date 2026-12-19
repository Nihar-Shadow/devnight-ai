---
name: crash-recovery
description: >-
  Recover Omega agent workflows cleanly after process interruption, SIGKILL, or host restart.
  Use when implementing or testing resume-from-checkpoint behavior.
---

# Skill: Crash Recovery

## Description
Guarantees that an interrupted overnight run resumes from the last completed superstep without corrupting state or repeating finished side effects.

## When to Use
- Implementing workflow startup/resume logic.
- Testing process kill (`SIGKILL` / forced termination) and restart recovery.

## Required Workflow
1. On startup, check the durable checkpoint store for an incomplete run ID.
2. Validate checkpoint integrity (schema version, checksum/completeness).
3. Skip all supersteps already marked `completed` and load their persisted outputs.
4. Resume execution from the next incomplete superstep using idempotency checks for any external side effects.
5. Emit a clear recovery log entry recording the resumed run ID, last completed step, and resume timestamp.

## Best Practices
- Never delete or overwrite a valid checkpoint until the replacement checkpoint is safely persisted.
- Test recovery by killing the worker process mid-flight in an automated test (modeled on Omega `39-crash-safe-workflow`).

## Common Mistakes
- Assuming a crashed step did *not* execute its external API call (it may have succeeded right before the crash—always pair with idempotency).
- Leaving stale lock files that block restart after an unclean shutdown.

## Verification Checklist
- [ ] Startup detects and loads incomplete runs.
- [ ] Completed supersteps are skipped cleanly.
- [ ] Mid-flight crash test passes without duplicate side effects.
- [ ] Recovery event is logged with timestamp.

## Relevant References
- `references/REPOSITORIES.md` (Omega `39-crash-safe-workflow`)
- `.agents/skills/durable-workflows/SKILL.md`
- `.agents/skills/idempotency/SKILL.md`
