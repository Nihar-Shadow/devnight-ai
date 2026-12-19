---
name: ponytail-engineering
description: >-
  Apply Ponytail minimal-change engineering discipline to avoid over-engineering and bloat.
  Use when designing, writing, or refactoring any code in DevNight AI.
---

# Skill: Ponytail Engineering

## Description
Enforces strict minimalism ("the best code is the code never written") while remaining thorough about correctness, callers, tests, and security boundaries.

## When to Use
- Designing or implementing any new module, helper, or agent step.
- Refactoring existing code or reviewing diffs for unnecessary complexity.

## Required Workflow
1. Evaluate the **Ponytail Decision Ladder** and stop at the first rung that works:
   - Does this need to exist? (Skip if not requested.)
   - Is it already in this codebase? (Reuse existing helpers.)
   - Does the standard library do it? (Use built-in Node/Python APIs.)
   - Is there an already-installed dependency? (Do not add heavy packages for trivial logic.)
   - Can it be written simply and directly without extra wrapper classes?
2. Map all callers, tests, fixtures, and configs touched by the change.
3. Implement the smallest complete change—never leave broken callers or missing tests.
4. Preserve all security checks, trust-boundary validations, and error handling.

## Best Practices
- Prefer flat control flow with early returns over deep nesting.
- Parameterize repeated logic into one shared helper instead of copy-pasting blocks.
- Delete dead code rather than commenting it out.

## Common Mistakes
- Creating premature plugin architectures, factories, or single-use abstractions.
- Adding a new npm/pip dependency for a 5-line utility.
- Being "lazy" about tests or edge-case validation (minimalism applies to code bloat, never to correctness).

## Verification Checklist
- [ ] Every new file, function, and dependency is strictly necessary.
- [ ] Existing repo helpers and standard library APIs were checked first.
- [ ] All callers and tests are updated and passing.
- [ ] Trust boundaries and error handling remain intact.

## Relevant References
- `.agents/rules/coding-standards.md`
- Reference: Ponytail (`https://github.com/DietrichGebert/ponytail`)
