---
name: code-review
description: >-
  Perform an independent, senior-level code review of proposed changes before approval.
  Use when Quality Guardian reviews Night Operator patches or before committing/merging code.
---

# Skill: Code Review

## Description
Independent verification of correctness, minimalism, durability, test coverage, and adherence to DevNight AI standards.

## When to Use
- Reviewing any proposed diff (human-written or Night Operator-generated).
- Completing Step 9 of the engineering workflow.

## Required Workflow
1. Inspect the full diff and affected files/callers.
2. Check **Correctness & Edge Cases:** Are null/empty/error/rate-limit paths handled?
3. Check **Durability & Idempotency:** Is the change safe under crash/restart and repeated execution?
4. Check **Minimalism (Ponytail):** Is there any dead code, duplication, or unrequested abstraction?
5. Check **Tests & Static Analysis:** Were tests executed after the final edit? Are SonarQube/lint checks clean?
6. Output an explicit verdict (**APPROVE** or **REJECT** with concrete, actionable findings).

## Best Practices
- Review as an adversary to the happy path—look for what breaks at 3:00 AM during a 6-hour run.
- Verify that documentation (`CURRENT_STATUS.md`, `DECISIONS.md`) matches the code change.

## Common Mistakes
- Rubber-stamping diffs without reading surrounding callers or running tests.
- Nitpicking style while missing concurrency, idempotency, or security bugs.

## Verification Checklist
- [ ] Full diff and callers inspected.
- [ ] Idempotency and crash-safety verified.
- [ ] Tests and static analysis verified as executed.
- [ ] Clear APPROVE / REJECT decision recorded.

## Relevant References
- `.agents/rules/coding-standards.md`
- `.agents/rules/architecture.md`
- `docs/SECURITY_MODEL.md`
