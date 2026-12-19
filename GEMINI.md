# DevNight AI — Antigravity Workspace Guide

This file provides Antigravity-specific configuration and discovery guidance.
All core engineering standards are defined in `AGENTS.md` (do not duplicate them here).

## Workspace Discovery

- **Rules:** `.agents/rules/*.md` (architecture, coding-standards, security, testing, git-workflow, context-management).
- **Skills:** `.agents/skills/<skill-name>/SKILL.md` (17 specialized project skills loaded on demand).
- **Persistent Memory:** `docs/*.md` (read `docs/PROJECT_CONTEXT.md` and `docs/CURRENT_STATUS.md` at session start).
- **External References:** `references/REPOSITORIES.md`.

## Operating Environment Notes (Windows / PowerShell 5.1)

- Shell commands run in **Windows PowerShell 5.1** (`;` instead of `&&`, PowerShell cmdlets instead of POSIX flags).
- Installed core runtimes: Git, Node.js, npm, Python, pip, Tirion CLI.
- Missing optional/required external tools (see `docs/ENVIRONMENT_SETUP.md`): GitHub CLI (`gh`), Docker, `sonar-scanner`.

## Antigravity Skill Activation

Activate the matching project skill from `.agents/skills/` before executing specialized workflows:
- Planning & context: `project-planning`, `context-preservation`, `documentation`
- Engineering & quality: `ponytail-engineering`, `tdd-workflow`, `systematic-debugging`, `code-review`, `security-review`, `sonar-quality-gate`
- Agent & runtime durability: `omega-orchestration`, `multi-agent-coordination`, `durable-workflows`, `crash-recovery`, `idempotency`
- Integrations & testing: `github-automation`, `dependency-management`, `playwright-testing`
