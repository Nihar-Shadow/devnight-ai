# External Repositories & Technology References

This document separates **Official Hackathon-Required Technologies** from **Optional Engineering References**.\
Nothing was blindly cloned; each repository was inspected for documentation, license, compatibility, and selective reuse.

---

## 1. Official Hackathon-Required Technologies

### A. Omega (`future-agi/omega`)
- **URL:** https://github.com/future-agi/omega
- **Purpose:** Durable, crash-safe autonomous agent runtime for 6+ hour overnight execution.
- **Relevant Directories & Official Examples:**
  - `examples/cookbook/39-crash-safe-workflow` — Checkpointed supersteps (`defineWorkflow`), `SIGKILL` crash recovery, and skipping completed steps.
  - `examples/cookbook/41-nightly-scheduled-agent` — Agent specs (`omega.agent.json`), `omega run`, `omega worker`, and scheduled background queues.
  - `examples/cookbook/45-triage-desk` (`45-triage-handoff-desk`) — Multi-agent handoffs with `handoffPolicies: requireApproval`.
- **Installation (Phase 1):** Install Omega SDK / CLI via npm in the project workspace after Phase 1 approval; inspect exact package APIs and dependencies before use.
- **Compatibility:** Node.js (v26.13.1 installed) / TypeScript (`tsx`).
- **What We Reuse:** Durable superstep checkpointing, crash recovery patterns, worker scheduling, and multi-agent handoff policies (adapted—never assume cookbook examples are production-ready as-is).
- **What We Implement Ourselves:** DevNight AI domain workflows, Night Operator & Quality Guardian prompts/tools, idempotency ledger, and morning/task report generators.

### B. Tirion & SonarQube Cloud
- **URL:** https://tirioncode.com / https://sonarcloud.io
- **Purpose:** AI-assisted development (`tirion` CLI already installed) and automated code quality/security gates via Sonar Vortex and `sonar-project.properties`.
- **Installation / Setup (Phase 1):**
  - Configure `sonar-project.properties` at project root.
  - Connect Vortex via `TIRION_VORTEX_TOKEN`, `TIRION_VORTEX_CLOUD`, `TIRION_VORTEX_ORGANIZATION`, `TIRION_VORTEX_PROJECT` (or `tirion vortex setup`).
  - Verify with `tirion vortex status`.
- **Compatibility:** `tirion.exe` verified installed on Windows; `sonar-scanner` CLI not yet installed globally (can add `sonarqube-scanner` in Phase 1).
- **What We Reuse:** SonarQube Cloud static analysis, security hotspot detection, Quality Gate status, and Tirion Vortex guideline injection.
- **What We Implement Ourselves:** `sonar-project.properties` mapping and Quality Guardian's gate check integration.

---

## 2. Engineering & Integration References

### C. Ponytail (`DietrichGebert/ponytail`)
- **URL:** https://github.com/DietrichGebert/ponytail
- **Purpose:** Anti-over-engineering discipline, minimal diffs, YAGNI, standard-library-first decision ladder, and thoroughness on tests/security.
- **License:** MIT License.
- **Compatibility:** Conceptual/instructional skill—adapted natively into `.agents/rules/coding-standards.md` and `.agents/skills/ponytail-engineering/SKILL.md`.
- **What We Reuse:** The 7-rung Ponytail decision ladder and scope-discipline review checklist.
- **What We Implement Ourselves:** Project-specific coding standards and code review gates.

### D. Everything Claude Code / ECC (`affaan-m/ECC`)
- **URL:** https://github.com/affaan-m/ECC
- **Purpose:** Structured workflows for planning, TDD, systematic debugging, code review, security review, and persistent context.
- **Installation Note:** Supports Antigravity via `node scripts/install.js --target antigravity --profile minimal` (project-local `.agents/`), or selective integration.
- **Compatibility:** Compatible with Antigravity `.agents/` layout. To avoid conflicting rules/skills, we selectively integrated its planning, TDD, debugging, review, and context patterns directly into our project-specific `.agents/skills/`.
- **What We Reuse:** TDD Red-Green-Refactor, systematic debugging, code/security review checklists, and context preservation workflows.
- **What We Implement Ourselves:** DevNight AI-specific skill instructions tailored to Omega and GitHub maintenance.

### E. Anthropic Skills (`anthropics/skills`)
- **URL:** https://github.com/anthropics/skills
- **Purpose:** Reference implementation and open specification (`spec/agent-skills-spec.md`) for portable `SKILL.md` progressive-disclosure skills.
- **Relevant Directories:** `spec/`, `template/`, `skills/` (development & testing skills).
- **License:** Apache 2.0 for example/development skills; source-available for document skills.
- **Compatibility:** `SKILL.md` YAML frontmatter (`name`, `description`) + progressive disclosure is directly compatible with Antigravity.
- **What We Reuse:** `SKILL.md` structure, progressive disclosure, and skill verification checklists.
- **What We Implement Ourselves:** All 17 DevNight AI project skills under `.agents/skills/`.

### F. Playwright (`microsoft/playwright`)
- **URL:** https://github.com/microsoft/playwright
- **Purpose:** Cross-browser end-to-end testing for any web dashboard or morning report UI.
- **License:** Apache 2.0.
- **Installation (Phase 1):** `npm init playwright@latest` or `npm install -D @playwright/test` + `npx playwright install`.
- **Compatibility:** Node.js v26.13.1 and `npx` verified available on Windows.
- **What We Reuse:** Playwright test runner, web-first assertions, and headless browser automation.
- **What We Implement Ourselves:** E2E test suites for DevNight AI UI flows.

### G. GitHub Octokit (`octokit/rest.js`)
- **URL:** https://github.com/octokit/rest.js
- **Purpose:** Official GitHub REST API client (`@octokit/rest`) for issue discovery, labeling, duplicate checks, and PR creation.
- **License:** MIT License.
- **Installation (Phase 1):** `npm install @octokit/rest`.
- **Compatibility:** Node.js v26.13.1 ready.
- **What We Reuse:** Typed REST endpoints, `octokit.paginate`, and retry/throttling plugins.
- **What We Implement Ourselves:** Issue triage, duplicate detection, dependency audit integration, and idempotency wrappers.
