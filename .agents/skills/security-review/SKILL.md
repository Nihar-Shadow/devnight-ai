---
name: security-review
description: >-
  Audit code, configs, and agent workflows for secrets, injection, privilege escalation, and unsafe operations.
  Use when reviewing PRs, GitHub API integrations, shell calls, or credential handling.
---

# Skill: Security Review

## Description
Security gate aligned with Quality Guardian's mandate to reject unsafe changes and protect credentials and repositories.

## When to Use
- Adding or modifying GitHub API calls, shell/process execution, file I/O, or credential loading.
- Before committing changes or approving Night Operator proposals.

## Required Workflow
1. Scan diff and configs for hardcoded secrets, tokens, or `.env` leaks.
2. Verify GitHub token scopes follow least privilege and are never logged.
3. Check all untrusted inputs (GitHub issue titles/bodies, PR comments, dependency metadata) for prompt injection, command injection, or path traversal.
4. Confirm no auto-merge, force-push, or unapproved destructive Git operations exist.
5. Verify Quality Guardian's rejection path triggers cleanly on unsafe proposals.

## Best Practices
- Prefer parameterized APIs over shell string interpolation.
- Sanitize and bound external text before passing it to LLM prompts or filesystem paths.
- Redact `Authorization`, `Bearer`, and token patterns from all logs and morning reports.

## Common Mistakes
- Logging full HTTP request/response headers during debugging.
- Passing raw GitHub issue text into shell commands.
- Assuming an internal agent output is trusted without schema validation.

## Verification Checklist
- [ ] Zero secrets in code, tests, logs, or docs.
- [ ] Untrusted inputs validated/sanitized at trust boundaries.
- [ ] Least-privilege permissions and no auto-merge verified.
- [ ] SonarQube security hotspots/vulnerabilities checked.

## Relevant References
- `.agents/rules/security.md`
- `docs/SECURITY_MODEL.md`
- `.gitignore`, `.env.example`
