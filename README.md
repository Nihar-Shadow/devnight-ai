# DevNight AI

**Challenge:** Night Shift — Your Agents Take the Night Shift\
**Current Stage:** Phase F — Complete. **8 h 0 m 42 s unattended dry-run PASSED** (7/7 scheduled hourly slots succeeded, single PID `15008`, zero restarts, zero errors, zero GitHub mutations). Tests (71/71), recovery tests (19/19), manual Ctrl+C shutdown (RUN-006), and SonarQube Cloud Quality Gate (**PASSED**: Security A, Reliability A, Maintainability A, 96.3% coverage) are complete. See `docs/SIX_HOUR_RUN_LOG.md` and `runs/endurance-run-20261220.jsonl`.

DevNight AI is an autonomous GitHub issue triage platform powered by two cooperating AI agents (**Issue Analyst** and **Quality Guardian**) running on **Omega** (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`), developed with **Tirion**, and quality-gated with **SonarQube Cloud**.

## Architecture

- **Issue Analyst (Agent 1):** Discovers new GitHub issues, analyzes titles/descriptions, classifies type and priority, recommends labels, detects potential duplicates, and proposes actions.
- **Quality Guardian (Agent 2):** Independently verifies classifications, evaluates duplicate evidence, checks proposed labels, rejects uncertain/unsupported actions, records verification results, and approves safe actions.
- **Omega Durable Runtime:** Superstep checkpointing (`data/checkpoints/`), persistent idempotency ledger (`data/`), timestamped secret-redacted JSONL run logs (`runs/`), and scheduled nightly execution.

## Prerequisites

- **Node.js:** `>= 22.18.0` (verified on `v26.13.1`)
- **npm:** `11.x`
- **Git:** `2.x`
- **Tirion CLI:** `tirion` (for Sonar Vortex integration)
- **Optional:** `sonar-scanner` CLI (for local SonarQube Cloud scans), Docker, GitHub CLI (`gh`)

## Installation & Environment Setup

1. Install dependencies:
   ```powershell
   npm install
   ```
2. Copy `.env.example` to `.env` and populate your local credentials (never commit `.env`):
   - `GITHUB_TOKEN`: a fine-grained PAT for the target repository only, with **Issues: Read-only** for dry-run or **Read and write** for live, plus Metadata: Read. Grant nothing else (see `docs/SECURITY_MODEL.md`).
   - `GITHUB_OWNER` & `GITHUB_REPO`
   - `DEVNIGHT_DRY_RUN=true` (safe default; read-only/dry-run until explicitly enabled)
   - `LLM_PROVIDER`: `"anthropic"` (uses `LLM_API_KEY`, default `LLM_MODEL=claude-opus-5-5`) or `"google"` (uses `GEMINI_API_KEY`, default `LLM_MODEL=gemini-3.5-flash-lite`)
   - Optional: `DEVNIGHT_SCHEDULE_INTERVAL_MS` (default 24h), `DEVNIGHT_POLL_INTERVAL_MS` (default 60s)
   - `OMEGA_DATA_DIR=data`, `OMEGA_LOG_DIR=runs`
   - `SONAR_TOKEN`, `SONAR_PROJECT_KEY`, `SONAR_ORGANIZATION`

### Safety Defaults & Enabling GitHub Writes

DevNight AI runs in **dry-run (read-only) mode by default**: `DEVNIGHT_DRY_RUN` stays `true` unless set to the exact literal `false`. In dry-run mode, zero GitHub write API calls are made (`applyLabelsSafe` and label reconciliation both skip mutations).

To enable approved GitHub write operations (currently limited to `issues.addLabels` for Quality Guardian–approved labels that already exist in the repository):
1. Grant the fine-grained `GITHUB_TOKEN` **Issues: Read and write** + **Metadata: Read-only** on the single target repository (never Contents, Pull requests, Administration, or Workflows; see `docs/SECURITY_MODEL.md`).
2. Explicitly set `DEVNIGHT_DRY_RUN=false` in your local `.env`.
3. Run `npm start` only after verifying dry-run behavior and obtaining approval.

## Testing & Verification

```powershell
npm run typecheck     # TypeScript strict check
npm run build         # Compile to dist/
npm test              # Unit, integration, and recovery tests (71 tests)
npm run test:recovery # Crash-recovery, lock, schedule, and app-startup tests (19 tests)
npm run test:coverage # Generate LCOV coverage (coverage/lcov.info)
npm run test:e2e      # Playwright smoke test (no UI exists yet)
```

Last verified run (2026-12-20): `typecheck`, `build`, `test` (71/71), `test:recovery` (19/19), and `test:coverage` exit 0. Tests never call real GitHub. "Live mode" tests use a mock Octokit that counts write calls. **Autonomous endurance run PASSED (2026-12-20T19:50:02Z → 2026-12-21T03:50:45Z, 8 h 0 m 42 s, 7/7 slots succeeded)** — see [`runs/endurance-run-20261220.jsonl`](runs/endurance-run-20261220.jsonl) and [`docs/SIX_HOUR_RUN_LOG.md`](docs/SIX_HOUR_RUN_LOG.md).

## AI Tools Used

Besides **Tirion** (development & Sonar Vortex integration), this project uses:
- **Google Antigravity** — agentic coding assistant used during planning, implementation, debugging, testing, and documentation review.
- **Google Gemini (`gemini-3.5-flash-lite`)** — live LLM provider powering **Issue Analyst** and **Quality Guardian** via Omega native structured output (`response_format: json_schema, strict: true`).
- **Anthropic Claude (`claude-opus-5-5`)** — supported optional alternative provider (verified with local mock; no automatic provider switching).
- **Omega (`@future-agi/omega-core`, `omega-sdk`, `omega-memory`)** — durable agent workflow runtime, checkpointing, and tool journal.

## Crash Recovery & Nightly Scheduling

- **Durable Tool Journal & Checkpoints:** `AgentWorkflowRunner` uses `FileOmegaDurableTaskJournalStore` (`data/tool-journal.jsonl`) and atomic checkpoints (`data/checkpoints/<runId>.json`), serialized across processes via `withFileLock`.
- **Reproducing the SIGKILL Test:** Run `npm run build; npm run test:recovery` to spawn a child workflow process, kill it mid-execution with `SIGKILL`, and verify `resumeFromCheckpoint` finishes without repeating completed steps.
- **Nightly Schedule:** `src/scheduler/nightly-runner.ts` persists `lastRunAt` in `data/schedule-state.json`, advances it only on success, and catches up missed intervals one slot at a time.
  - Overlap is prevented by a persisted `activeRunId` + owner pid. A slot left by a crashed process is recorded as `interrupted` and released.
  - The daemon backs off 15 min after a failure, survives tick errors, and `await daemon.stop()` waits for the in-flight run (ADR-005).
## Running (production)

```powershell
npm start   # builds, loads .env if present, starts the daemon (dry-run unless DEVNIGHT_DRY_RUN=false)
```

- Logs go to `runs/devnight-service.jsonl` (service events and health) and `runs/<epoch>.jsonl` (each run). Reports go to `runs/reports/<epoch>-morning-report.md`.
- On restart, an interrupted slot resumes from its checkpoint under the same epoch.
- Ctrl+C once stops polling, lets the in-flight run finish, and exits. Pressing it again exits at once, and the slot resumes on the next start.
- Architecture: `docs/ARCHITECTURE.md` §6.

## SonarQube Cloud & Tirion Vortex

Configuration lives in `sonar-project.properties` (`sonar.projectKey=nihar-shadow_devnight-ai`, `sonar.organization=nihar-shadow`, `sonar.sources=src`, `sonar.tests=tests`, `sonar.javascript.lcov.reportPaths=coverage/lcov.info`).

**Status:** SonarQube Cloud Quality Gate **PASSED** (reported ratings: Security A, Reliability A, Maintainability A; coverage 96.3%). The `src/github/duplicates.ts` line 89 `localeCompare()` reliability fix has been applied locally.

1. In SonarQube Cloud (sonarcloud.io), create or choose an organization and create project `nihar-shadow_devnight-ai` (manual / other-CI analysis).
2. Set `sonar.organization` in `sonar-project.properties` to your organization key.
3. Set the token in your **local** shell only (never commit it or paste it into chat), then connect Tirion Vortex. Tirion reads the token from stdin; `eu` is sonarcloud.io:
   ```powershell
   # $env:SONAR_TOKEN must already be set in this shell (e.g. from your password manager)
   $env:SONAR_TOKEN | tirion vortex setup --cloud eu --organization nihar-shadow --project nihar-shadow_devnight-ai
   tirion vortex status
   ```
4. Generate coverage and run the scan:
   ```powershell
   npm run test:coverage
   npx @sonar/scan
   ```

## Workspace Structure

```text
.
├── AGENTS.md                 # Primary engineering instructions
├── GEMINI.md                 # Antigravity-specific workspace guidance
├── sonar-project.properties  # SonarQube Cloud configuration
├── playwright.config.ts      # Playwright test configuration
├── src/
│   ├── agents/
│   │   ├── issue-analyst.ts    # Agent 1: classify, recommend labels, detect duplicates
│   │   └── quality-guardian.ts # Agent 2: independent verification & policy enforcement
│   ├── config/environment.ts   # Env validation & secret redaction
│   ├── github/                 # @octokit/rest client, issues, labels, duplicates (dry-run default)
│   ├── logging/run-logger.ts   # Timestamped JSONL logger -> runs/
│   ├── omega/                  # OmegaRuntime, AgentWorkflowRunner, defineWorkflow
│   └── storage/execution-store.ts # Atomic JSON state & idempotency ledger
├── tests/
│   ├── unit/                   # Unit tests (node:test)
│   ├── integration/            # Two-agent Omega workflow integration tests
│   └── e2e/                    # Playwright browser tests
├── data/checkpoints/         # Atomic Omega workflow checkpoints
├── runs/                     # Timestamped JSONL run logs
├── docs/                     # Persistent project memory & ADRs
└── references/REPOSITORIES.md
```
