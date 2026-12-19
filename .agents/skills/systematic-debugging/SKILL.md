---
name: systematic-debugging
description: >-
  Diagnose bugs, crashes, and flaky tests methodically using evidence and root-cause analysis.
  Use when investigating runtime errors, test failures, or unexpected agent behavior.
---

# Skill: Systematic Debugging

## Description
Replaces guesswork with a disciplined reproduce -> isolate -> root-cause -> fix -> verify loop.

## When to Use
- A test fails, an Omega workflow stalls/crashes, or an agent produces unexpected output.
- Investigating integration failures with GitHub, Tirion, or SonarQube Cloud.

## Required Workflow
1. **Reproduce:** Capture the exact command, inputs, environment, and full error output/logs.
2. **Isolate:** Narrow down the failing layer (input parsing, state/checkpoint, external API, or assertion).
3. **Form Hypothesis:** Identify the specific root cause in code or configuration.
4. **Write Regression Test:** Add a test that fails under the buggy condition.
5. **Fix & Verify:** Apply the minimal fix, run the regression test and full suite, and confirm resolution.
6. **Document:** If the issue reveals a systemic gap or unresolved blocker, record it in `docs/KNOWN_ISSUES.md`.

## Best Practices
- Read timestamped Omega execution logs and stack traces in full before changing code.
- Change one variable at a time when isolating root causes.
- Check environment variables and Windows PowerShell 5.1 quoting/path behavior early.

## Common Mistakes
- Applying blind patches or suppressing errors (`try/catch` swallowing) without finding the root cause.
- Retrying flaky tests until they pass without fixing the underlying race or state leak.

## Verification Checklist
- [ ] Root cause identified and verified with evidence.
- [ ] Regression test added and observed failing before the fix.
- [ ] Fix verified with full test run after final edit.
- [ ] `docs/KNOWN_ISSUES.md` updated if needed.

## Relevant References
- `AGENTS.md`
- `docs/KNOWN_ISSUES.md`
- Reference: Everything Claude Code (`affaan-m/ECC`) debugging patterns
