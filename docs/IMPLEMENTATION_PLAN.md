# Implementation Plan — DevNight AI

> **Current Stage (2026-12-22):** Phases A–D complete. Phase E: verification, security hardening, readiness and the live-credential rehearsal are done. Phase F is in progress: the overnight dry run of 2026-12-20 had 7/7 slots succeed, but did not show six continuous hours (RUN-008). It must be repeated, with approval. The last reported SonarQube Cloud result predates the overnight report code, which has not been scanned.

## Phase A — Plan (Complete)
- Inspected `@future-agi/omega-core@1.4.2` exports and verified `@future-agi/omega-sdk@1.4.2` & `@future-agi/omega-memory@1.4.2` compatibility with Node.js `v26.13.1`.
- Inspected official Omega cookbooks `39-crash-safe-workflow` and `41-nightly-scheduled-agent`.
- Defined modular architecture in `docs/ARCHITECTURE.md` and risk register below.

### Identified Risks & Mitigations
- **Omega API drift:** Verified exact imports (`AgentWorkflowRunner`, `defineWorkflow`, `OmegaRuntime`, `ToolRegistry`, `ProviderRegistry`, `tool`, `liveOrScripted`).
- **Duplicate GitHub mutations on crash:** Mitigated by atomic superstep checkpoints + persistent idempotency ledger + default dry-run mode.
- **Secret exposure in logs/reports:** Mitigated by centralized redaction in `run-logger.ts` and `environment.ts`.
- **Overlapping nightly runs:** Mitigated by persisted schedule state (`lastRunAt`) and run lock.

## Phase B — Foundation
- Install `@future-agi/omega-sdk` and `@future-agi/omega-memory` (alongside `@future-agi/omega-core` and `@octokit/rest`).
- Update `.env.example` with all required placeholders (`GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO`, `LLM_API_KEY`, `LLM_PROVIDER`, `OMEGA_DATA_DIR`, `OMEGA_LOG_DIR`, `SONAR_TOKEN`, `SONAR_PROJECT_KEY`, `SONAR_ORGANIZATION`).
- Implement `src/config/environment.ts`, `src/logging/run-logger.ts`, `src/storage/execution-store.ts`, `runs/`, and `data/checkpoints/`.
- Verify build and foundation unit tests.

## Phase C — Agents & GitHub Integration
- Implement `src/github/{client,issues,labels,duplicates}.ts` using `@octokit/rest` (read-only + dry-run default, explicit approval policy for writes).
- Implement `src/agents/issue-analyst.ts` (Agent 1) and `src/agents/quality-guardian.ts` (Agent 2).
- Integrate both in `src/omega/runtime.ts` and `src/omega/workflow.ts`.

## Phase D — Durability & Scheduling
- Implement `src/omega/checkpoint.ts` and `src/omega/recovery.ts` (modeled on cookbook `39-crash-safe-workflow`).
- Implement `src/scheduler/nightly-runner.ts` (modeled on cookbook `41-nightly-scheduled-agent`) and `src/reports/morning-report.ts`.

## Phase E — Verification
- Unit tests (`tests/unit/`), integration tests (`tests/integration/`), real `SIGKILL`/restart crash-recovery test (`tests/recovery/`), Playwright tests (`tests/e2e/`), and SonarQube Cloud quality gate check.

## Phase F — Documentation & Demonstration
- Update `README.md` with full setup, permissions, scheduling, crash recovery, and SonarQube instructions.
- Execute a real autonomous run, demonstrate process interruption + recovery, generate a morning report, and support 6+ hour endurance execution.

## Phase E/F Readiness Additions (2026-12-18)
- [x] Production composition root `src/app.ts` + CLI `src/main.ts`, `npm start` (ADR-006).
- [x] Live LLM provider `src/llm/provider.ts` (Anthropic via Omega `createProviderFromModel`, default `claude-opus-5-5`).
- [x] Startup recovery through the scheduler: interrupted slot → same epoch → `resumeFromCheckpoint`.
- [x] Morning report file per slot; memory/disk health sampled per tick.
- [x] Readiness tests (`tests/recovery/app-startup.test.ts`, `tests/unit/llm-provider.test.ts`).
- [ ] **Manual:** SonarQube Cloud org/token → live scan and quality gate (SONAR-001).
- [ ] **Manual + approval:** live-credential dry-run rehearsal (one short slot, `DEVNIGHT_DRY_RUN=true`) to verify RUN-005 and the Ctrl+C path (RUN-006).
- [x] Overnight intelligence report: Markdown, JSON, HTML and chat, for successful and failed slots (ADR-008).
- [ ] **Phase F (approval required):** six-hour endurance run. The 2026-12-20 attempt had 7/7 slots succeed but only 1 h 19 min of observed activity, so it must be repeated.
