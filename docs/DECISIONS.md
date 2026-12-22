# Architectural Decision Records (DECISIONS)

## ADR-001: Antigravity-Native Rules & Skills Layout
- **Date:** 2026-12-17
- **Status:** Accepted
- **Context:** Multiple reference repositories (`ECC`, `ponytail`, `anthropics/skills`) exist with different agent target formats (`.claude/`, `.cursor/`, `.agents/`).
- **Decision:** Standardize on Antigravity's native `.agents/rules/` and `.agents/skills/` structure with `AGENTS.md` as the primary engineering instruction file and `GEMINI.md` for Antigravity-specific guidance. Do not blindly copy conflicting `.claude/` or `.cursor/` configs.
- **Consequences:** Clean, deduplicated Antigravity discovery within the 24 KB per-file / 20,000-token rules budget.

## ADR-002: Selective Integration of Reference Repositories
- **Date:** 2026-12-17
- **Status:** Accepted
- **Context:** Needed engineering discipline (Ponytail), workflows (ECC), durable orchestration (Omega), skills patterns (Anthropic Skills), E2E testing (Playwright), and GitHub API (`@octokit/rest`).
- **Decision:** Document and selectively adapt patterns into project-local skills and `references/REPOSITORIES.md` during environment setup rather than cloning full external repos or installing unverified global configs.
- **Consequences:** Zero config conflicts, clean workspace, and explicit license/compatibility tracking.

## ADR-003: Separation of Duties Between Night Operator and Quality Guardian
- **Date:** 2026-12-17
- **Status:** Accepted
- **Context:** Autonomous overnight code changes carry high risk of regressions, security issues, or duplicate GitHub mutations.
- **Decision:** Enforce strict handoff boundaries where Night Operator proposes and Quality Guardian independently reviews, tests, and runs security/Sonar checks—with no auto-merge capability.
- **Consequences:** Safer overnight operation; requires explicit handoff schemas and idempotency keys.

## ADR-004: TypeScript on Node.js v26.13.1 as Primary Runtime Architecture
- **Date:** 2026-12-17
- **Status:** Accepted
- **Context:** `@future-agi/omega-core` (`1.4.2`) requires Node.js `>=22.18.0`, and both `@octokit/rest` (`22.0.1`) and `@playwright/test` (`1.66.0`) are native Node.js/TypeScript packages.
- **Decision:** Use ESM TypeScript (`NodeNext`) on Node.js `v26.13.1` as the primary runtime, with Node's built-in `node:test` runner (`node --import tsx --test`) for unit/integration tests and Playwright for browser tests.
- **Consequences:** Zero extra unit-test framework bloat (Ponytail minimalism), native Omega `defineWorkflow` support, and unified TypeScript tooling for SonarQube Cloud.


## ADR-005: Scheduler Overlap Guard Uses Persisted Owner PID, Not a Long-Held File Lock
- **Date:** 2026-12-18
- **Status:** Accepted
- **Context:** Omega's `withFileLock` has no heartbeat: a lock whose file is older than `staleMs` (default 30 s) is taken over even if its owner is alive. Holding `schedule.lock` or a run lock for a multi-hour run therefore did not exclude a second process. Separately, a crash mid-run left `activeRunId` set forever, blocking every later tick (`already_running`).
- **Decision:** `runNightlyTick` holds `schedule.lock` only while claiming and finalizing a slot. The claim persists `activeRunId` + `activeRunPid` (+ epoch/start time); a later tick that finds a dead owner pid records the slot as `interrupted` and releases it. State without a pid (legacy) stays blocked (fail-safe). `withRunLock` uses `staleMs = 24h` and relies on Omega's dead-owner detection to reclaim locks from crashed processes. The daemon applies a 15-minute retry backoff after a failed/interrupted run.
- **Consequences:** Crash-safe lock cleanup and no lock theft during long runs. Residual: pid reuse (e.g. container restarts with a fresh pid namespace) can make a dead owner look alive; the slot then stays blocked until manually cleared (documented in `KNOWN_ISSUES.md` as SCH-002).

## ADR-006: Single Composition Root; Live Provider via Omega `createProviderFromModel` (Anthropic)
- **Date:** 2026-12-18
- **Status:** Accepted
- **Context:** No production entrypoint existed, and `LLM_PROVIDER`/`LLM_API_KEY` were never used. Both agents run inside Omega's `AgentWorkflowRunner`, so the model must be an Omega `ModelProvider`.
- **Decision:**
  - `src/app.ts` `startDevNight()` is the only place services start: validate env → model → GitHub context → `ExecutionStore` → service log → `detectInterruptedRuns` (report only) → `startNightlyDaemon`.
  - Recovery is not initialized separately. A crashed slot is recorded `interrupted` by the scheduler and retried under **its own epoch**. Because `runScheduledSlot` uses the epoch as the workflow runId, it resumes that checkpoint with the same idempotency keys.
  - `src/main.ts` is the CLI (`npm start`).
  - The live model is built with Omega's `createProviderFromModel("anthropic:<LLM_MODEL>", { apiKey, env: {} })`, which uses AnthropicMessagesProvider with built-in 429/5xx retry. Default model: `claude-opus-5-5`.
- **Consequences:** One startup path and one recovery path. The Anthropic SDK is not used directly, because that would bypass Omega's journal, retries and secret masking. Only `anthropic` is accepted until another provider is tested.

## ADR-007: Gemini as the Live-Tested Provider; Native Structured Output; Anthropic Kept as an Alternative
- **Date:** 2026-12-19
- **Status:** Accepted. Extends ADR-006, whose last sentence ("Only `anthropic` is accepted…") is superseded.
- **Context:** The Anthropic live attempt failed on account credit. `gemini-2.5-flash` is no longer offered to new users. A Gemini run without output schemas failed closed on a wrongly shaped Analyst answer (`labels` instead of `recommendedLabels`).
- **Decision:**
  - `LLM_PROVIDER` accepts `google` (`GEMINI_API_KEY`, default `gemini-3.5-flash-lite`) and `anthropic` (`LLM_API_KEY`, default `claude-opus-5-5`). Both go through Omega `createProviderFromModel`. The code never switches provider or model automatically.
  - Each agent spec declares its output JSON Schema in `metadata.omega.framework.output.schema`, which Omega sends as the vendor's native structured-output field. The deterministic parsers and Guardian policies stay in place as the authoritative validation.
- **Consequences:** Gemini Trial 3 passed 2/2 slots with schema-valid output from both agents. Anthropic stays supported but has no live verification. Token usage is not recorded yet (OBS-001).

## ADR-008: Overnight Report Is Rebuilt From Saved Evidence After Each Slot
- **Date:** 2026-12-22
- **Status:** Accepted
- **Context:** The morning report is written by the last workflow step. A failed slot therefore had no report, and a successful one was reported before its final checkpoint and scheduler result existed. A failed report write could also fail the run.
- **Decision:**
  - The overnight report is generated outside the workflow, in the scheduler's `onTick`, once the slot's result has been saved. Errors are logged as `report.failed` and swallowed. The existing workflow step now swallows its own report-writing errors too.
  - All formats print one model. Each figure is marked `measured`, `inferred` or `unavailable`. Recommendations are always `inferred`.
  - Elapsed time and observed activity are separate. Only the moment of each saved record proves activity, so a long slot proves nothing about the time between its records. A gap longer than three poll intervals (at least 2 and at most 15 minutes) counts as silent. Every service start or stop ends a continuous stretch. A six-hour claim needs one unbroken six-hour stretch and a complete service log: a damaged line could hide a restart.
  - A service that goes quiet before the window ends, with no `service.stop`, is an unresolved incident. This includes one that was already dead when the window opened, and one whose death only later records prove. A live process id counts for at most 15 minutes of silence, because ids are reused. A night with silent or lost time is reported as partial even when every slot succeeded.
  - All evidence is untrusted. The collector redacts it before anything is shortened, decoding nested JSON first, and drops malformed records but reports them as an incident. The run logger uses the same redaction. Duplicate and related issues show only words that appear in both titles. In the workflow, duplicate scores compare every word, and words that may be credentials are left out of the shown terms.
  - Approved, rejected, pending and proposed labels are separate. "Approved" always comes from the Guardian's latest decision.
  - The dashboard has no script and a CSP that blocks scripts and remote content, because issue text is untrusted.
  - The per-slot `*-morning-report.*` files keep their name and format. A service session gets one overnight report per 24 hours of uptime.
- **Consequences:** Reports can be rebuilt for past nights. A report describes the files as they are when it is generated, so scheduler state in a report about an old window is current, not historical. The live report is refreshed only after a slot, so run `npm run report` for the latest state.
