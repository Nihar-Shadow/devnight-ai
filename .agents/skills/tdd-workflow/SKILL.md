---
name: tdd-workflow
description: >-
  Execute Test-Driven Development (Red-Green-Refactor) for DevNight AI features and bugfixes.
  Use when implementing new logic, fixing bugs, or verifying agent state transitions.
---

# Skill: TDD Workflow

## Description
Ensures every behavior change is driven by a failing test first, implemented minimally, and verified honestly.

## When to Use
- Implementing new features in Night Operator, Quality Guardian, or Omega workflows.
- Fixing bugs (write a regression test that reproduces the bug first).

## Required Workflow
1. **Red:** Write a focused test asserting the desired behavior or reproducing the bug.
2. Run the test suite and confirm the new test fails for the expected reason.
3. **Green:** Write the smallest code change needed to make the test pass.
4. Run the test suite and confirm all relevant tests pass.
5. **Refactor:** Clean up duplication or naming while keeping all tests green.
6. Re-run the full relevant suite after the final edit.

## Best Practices
- Test behavior and contracts, not internal implementation details.
- Include boundary cases: empty inputs, API errors, rate limits, and duplicate events.
- Keep unit tests fast and deterministic by mocking external network calls cleanly.

## Common Mistakes
- Writing tests after the code and accidentally testing the bug rather than the requirement.
- Claiming tests passed without re-running them after the final edit.
- Skipping failure-path and retry-path assertions.

## Verification Checklist
- [ ] Failing test observed before implementation (Red).
- [ ] Minimal implementation passes the test (Green).
- [ ] Refactoring preserves green status.
- [ ] Exact test command and pass/fail counts recorded.

## Relevant References
- `.agents/rules/testing.md`
- `docs/TESTING_STRATEGY.md`
- Reference: Everything Claude Code (`affaan-m/ECC`) TDD workflow
