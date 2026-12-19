---
name: dependency-management
description: >-
  Inspect outdated dependencies, evaluate upgrade risk, and propose minimal safe updates.
  Use when Night Operator audits project dependencies or when adding/updating packages.
---

# Skill: Dependency Management

## Description
Provides a disciplined workflow for detecting outdated or vulnerable dependencies and proposing safe, test-verified updates.

## When to Use
- Night Operator inspects outdated dependencies in target repositories.
- Evaluating whether to add or upgrade a dependency in DevNight AI itself.

## Required Workflow
1. Run read-only inspection first (`npm outdated`, `npm audit --json`, `pip list --outdated`).
2. Classify updates by risk: patch/minor security fixes vs. breaking major upgrades.
3. Check Ponytail discipline before adding any new dependency to DevNight AI: is it truly needed?
4. Propose dependency updates in an isolated branch with lockfile consistency and full test execution via Quality Guardian.
5. Never blindly auto-upgrade major versions without changelog/breaking-change checks and passing tests.

## Best Practices
- Pin exact or lockfile-verified versions for reproducible overnight builds.
- Prioritize security advisories over cosmetic version bumps.

## Common Mistakes
- Running `npm audit fix --force` unattended (introduces breaking major versions).
- Modifying `package.json` without updating the lockfile.

## Verification Checklist
- [ ] Outdated/vulnerable packages identified with exact current vs. target versions.
- [ ] Risk level (patch/minor/major) classified.
- [ ] Lockfile kept consistent.
- [ ] Automated tests executed after update proposal.

## Relevant References
- `.agents/skills/ponytail-engineering/SKILL.md`
- `.agents/skills/security-review/SKILL.md`
