# DevNight AI — Engineering Instructions

DevNight AI is an autonomous GitHub maintenance platform built for the **Night Shift — Your Agents Take the Night Shift** hackathon.
It pairs two cooperating agents (**Night Operator** and **Quality Guardian**) running on **Omega** for 6+ hour durable, checkpointed overnight execution, developed with **Tirion** and verified with **SonarQube Cloud**.

## 1. Source of Truth & Persistent Memory

Never rely on chat history. Always read and maintain the persistent docs in `docs/`:

- `docs/PROJECT_CONTEXT.md` — Mission, scope, agents, and constraints (read before every major task).
- `docs/ARCHITECTURE.md` — System design, Omega runtime, agent boundaries (read before modifying architecture).
- `docs/CURRENT_STATUS.md` — Verified state, checkpoints, and next exact task (read before continuing work; update after every milestone).
- `docs/IMPLEMENTATION_PLAN.md` — Phased roadmap.
- `docs/DECISIONS.md` — Architectural Decision Records (ADRs).
- `docs/KNOWN_ISSUES.md` — Unresolved bugs, blockers, and environment gaps.
- `docs/TESTING_STRATEGY.md` — Unit, integration, Playwright, and durability tests.
- `docs/SECURITY_MODEL.md` — Threat model, token scopes, and guardrails.
- `docs/ENVIRONMENT_SETUP.md` — Toolchain, dependencies, and verification status.

## 2. Standard 11-Step Engineering Workflow

Follow this sequence for every feature, bugfix, or refactor:

1. **Read project context** (`docs/PROJECT_CONTEXT.md`, `docs/CURRENT_STATUS.md`, and relevant `docs/`).
2. **Inspect existing implementation** (search before reading; never assume).
3. **Create an implementation plan** (define scope, affected callers, tests, and exit criteria).
4. **Identify risks and dependencies** (external APIs, tokens, durability, security boundaries).
5. **Write or update tests** (TDD: red -> green -> refactor).
6. **Implement the smallest necessary change** (Ponytail discipline: reuse existing helpers and standard library first).
7. **Execute tests** (never claim a test passed unless you ran it after the final edit).
8. **Run linting and static analysis** (including SonarQube Cloud / Tirion Vortex checks when configured).
9. **Perform an independent code review** (security, idempotency, crash-safety, minimal diff).
10. **Update project documentation and status** (`CURRENT_STATUS.md`, `DECISIONS.md`, `KNOWN_ISSUES.md`).
11. **Record the next checkpoint** (exact next task, changed files, and verification state).

## 3. Core Engineering Principles

- **Minimalism (Ponytail):** Do not invent speculative abstractions, wrappers, or unrequested features. Reuse existing repo utilities and platform primitives.
- **Durability & Idempotency (Omega):** Every overnight step must be checkpointed, safe to retry after `SIGKILL`/restart, and idempotent (no duplicate issues, comments, labels, or PRs).
- **Separation of Duties:** Night Operator proposes; Quality Guardian independently reviews, tests, and gates. Unsafe changes are rejected.
- **Security First:** Never commit secrets, never bypass trust boundaries, never auto-merge PRs or push unreviewed code.

## 4. Detailed Rule Modules

Detailed constraints live in `.agents/rules/`:
- `architecture.md` — Agent boundaries, Omega durability, Tirion/SonarQube integration.
- `coding-standards.md` — Ponytail minimalism, clarity, error handling.
- `security.md` — Secret hygiene, GitHub token scoping, safe Git rules.
- `testing.md` — TDD, Playwright, crash-recovery testing, verification honesty.
- `git-workflow.md` — Branching, commits, PRs, prohibited destructive actions.
- `context-management.md` — Mandatory 12-rule persistent memory protocol.
