# Current Status — DevNight AI

- **Last Updated:** 2026-12-22
- **Current Phase:** Phase F — in progress. The overnight dry run (`2026-12-20T19:50:02.317Z` → `2026-12-21T03:50:45.118Z`, `pid=15008`) had 7/7 slots succeed with 0 restarts and 0 GitHub mutations. Its records show only 1 h 19 min of activity in 8 h 0 min, so **continuous six-hour operation is not demonstrated**. See the correction in `docs/SIX_HOUR_RUN_LOG.md`.
- **Latest Milestone (2026-12-22, committed locally, not pushed):** overnight intelligence report (ADR-008), with the findings of two independent reviews fixed, except those listed as accepted in KNOWN_ISSUES. `npm run typecheck`, `npm run build`, `npm test` (184/184), `npm run test:recovery` (22/22) and `npm run test:e2e` (3/3) pass. Example reports are in `docs/examples/`. Duplicate detection now processes each issue's text once per batch: 25 crafted issues went from 10,950 ms to 370 ms, and 25 ordinary issues from 132 ms to 8 ms (medians on one machine), with identical results. The redaction patterns are still slow on crafted text, at roughly 15 to 35 ms per issue (PERF-001). Next: user approval to push. After that, repeat the endurance run on a host that stays awake (needs approval).
- **Previous Milestones (counts at that time):** Tests (71/71), recovery tests (19/19), live Gemini dry-run (Trial 3, 2/2 slots), manual Ctrl+C shutdown (RUN-006), and SonarQube Cloud Quality Gate (**PASSED**: Security A, Reliability A, Maintainability A, 96.3% coverage) are complete.

## LLM Provider Configuration

| Provider | `LLM_PROVIDER` | Key variable | Default model | Status |
| :--- | :--- | :--- | :--- | :--- |
| Google Gemini | `google` | `GEMINI_API_KEY` | `gemini-3.5-flash-lite` | **Currently configured and live-tested** (Trial 3, 2026-12-19) |
| Anthropic | `anthropic` | `LLM_API_KEY` | `claude-opus-5-5` | Supported alternative. Tested against a local fake Messages API only. The one live attempt (2026-12-19) failed on account credit, not code |

- Both are built through Omega `createProviderFromModel("<provider>:<model>")` (`src/llm/provider.ts`). `LLM_MODEL` overrides the default. The code never switches provider or model automatically.
- **Structured output:** both agents carry their JSON Schema (`ISSUE_ANALYST_OUTPUT_SCHEMA`, `QUALITY_GUARDIAN_OUTPUT_SCHEMA`) in `metadata.omega.framework.output.schema`. Omega sends it as the vendor's native structured-output field. For `google:` that is `response_format: { type: "json_schema", strict: true }` on the Gemini OpenAI-compatible endpoint, asserted for both agents in `tests/unit/llm-provider.test.ts`. The parsers (`parseAnalystProposals`, `parseGuardianReviews`) still validate every field after the call. Validation was not weakened.

## Live Trial History (all records kept)

| # | Date (UTC) | Epoch | Provider:model | Result | Cause |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 0 | 2026-12-18 18:44 | `nightly-20261218T184402Z` | n/a (failed before any LLM step) | failed | `discover_issues`: GitHub 404 on list-labels (repo/token configuration at the time) |
| 1 | 2026-12-19 11:44 | `nightly-20261219T114446Z` | `anthropic:claude-opus-5-5` | failed | Anthropic 400: account credit balance too low |
| 2a | 2026-12-19 12:08 | `nightly-20261219T120837Z` | `google:gemini-2.5-flash` | failed | Gemini 404: model no longer available to new users |
| 2b | 2026-12-19 12:25 | `nightly-20261219T122544Z` | `google:gemini-3.5-flash-lite` | failed (fail-safe, no mutation) | `execute_safe_actions`: `Invalid recommendedLabels for issue #9`. The Analyst returned `labels` instead of `recommendedLabels` and `proposedActions` as objects, with no `rationale` or `duplicateEvidence`. The parser correctly rejected it. This happened before the output schemas were wired into the agent specs |
| **3** | 2026-12-19 12:42 | `nightly-20261219T124209Z` | `google:gemini-3.5-flash-lite` | **succeeded** | — |
| **3** | 2026-12-19 12:44 | `nightly-20261219T124409Z` | `google:gemini-3.5-flash-lite` | **succeeded** | — |

All failed runs failed closed: the slot was recorded `failed`, no GitHub mutation happened, and the 15-min retry backoff applied. The checkpoints, logs and ledgers for every run are still in `data/` and `runs/`.

## Live Gemini Dry-Run Trial 3 (2026-12-19)

Config: `LLM_PROVIDER=google`, model `google:gemini-3.5-flash-lite` (default, no `LLM_MODEL`), `DEVNIGHT_DRY_RUN=true`, `npm run preflight` → `ok: true`. Started at 12:41Z, after the 15-min backoff from run 2b expired. Earlier artifacts were preserved and a copy was taken before the start. Target: `Nihar-Shadow/Multi_Agent-Research-Engine`, 1 open issue (#9), 14 labels.

| Slot | Run ID (epoch) | Duration | Analyst output | Guardian output | `execute_safe_actions` | Morning report |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `nightly-20261219T124209Z` | 12.2 s | Raw JSON, no fences. 0 errors vs `ISSUE_ANALYST_OUTPUT_SCHEMA`. Parser OK. #9 → `bug`, `P2`, 0.95, labels `["bug"]` | 0 errors vs `QUALITY_GUARDIAN_OUTPUT_SCHEMA`. Parser OK. `approve`, `["bug"]` | completed: #9 `dry_run` | `runs/reports/nightly-20261219T124209Z-morning-report.{md,json}` |
| 2 | `nightly-20261219T124409Z` | 3.7 s | Same result. A newly written rationale shows it was a fresh call | Same result | completed: #9 `dry_run` | `runs/reports/nightly-20261219T124409Z-morning-report.{md,json}` |

- **Real API calls:** each agent node has its own Omega trace ID per slot, and the Analyst/Guardian steps took 3–7 s. No mock or fake fetch was configured.
- **Checkpoint persistence:** `data/checkpoints/<epoch>.json` reached phase `finished`, superstep 6, with every node completed. The `.jsonl` history holds 8 checkpoints per run.
- **Execution ledger:** `data/runs/<epoch>.json` is `status: completed` with 5 completed steps, 0 pending, and `approvedCount: 1`.
- **Omega tool journal:** `data/tool-journal.jsonl` has 6 records per run. Each of `discover_issues`, `execute_safe_actions` and `generate_morning_report` was `started` and `succeeded` once. There were no duplicates.
- **Zero GitHub mutations:** every action had status `dry_run`, and no write call appears in the journal. There were no commits or pushes.
- **Secrets:** a scan of every log, checkpoint, journal and stdout file found no Gemini, GitHub or Sonar secret value.
- **Token usage and cost: NOT recorded.** The provider receives `usage` from the API, but neither the app's run logs nor the Omega journal store it. Cost can only be read from the Google AI Studio console for now. See OBS-001.
- **Shutdown:** both daemon processes were stopped by terminating the process while idle, not with Ctrl+C. The schedule state was clean afterwards (no active run, no lock). RUN-006 stays open.
- **Correction (2026-12-19):** the original Trial 3 note said slot 2 needed a restart because `.env` sets no interval (so the 24 h default applies). That was wrong. The cadence comes from the `intervalMs` persisted in `data/schedule-state.json`, which was already `120000`, so slot 2 would have run without the restart. See "Schedule Cadence" and SCH-003.

## Schedule Cadence (actual behavior, verified in `src/scheduler/nightly-runner.ts`)

1. The daemon polls every `DEVNIGHT_POLL_INTERVAL_MS` (default 60 s). The first poll happens one poll interval after start. **Each poll runs at most one slot.**
2. **The interval comes from `data/schedule-state.json` → `intervalMs`, not from `.env`.** `DEVNIGHT_SCHEDULE_INTERVAL_MS` (default 24 h) is used only when that file is first created. Today the file holds `intervalMs: 120000` (2 min) and `lastRunAt: 2026-12-19T12:44:09.212Z`. The `scheduleIntervalMs` in the `service.start` log line shows the env value, which may not be the one in effect (SCH-003).
3. A slot is due when `lastRunAt` is null or `now − lastRunAt ≥ intervalMs`.
4. On success, `lastRunAt` advances by **exactly one interval**, not to "now". After any downtime the daemon **catches up missed slots one per poll, oldest first** (each with its own epoch), until `lastRunAt` is within one interval of now.
5. On failure, `lastRunAt` does not advance, and the daemon waits 15 min before retrying. An interrupted run (owner process died) is retried at once under its own epoch and resumes its checkpoint.
6. Only one run at a time (`activeRunId` + owner pid).

### Implications for the six-hour window
Each slot makes 2 Gemini calls (Analyst + Guardian) and took 4–12 s with 1 issue. Let **G** be the gap between `lastRunAt` (currently 12:44:09Z) and the daemon start. The example below assumes the run starts at 20:00Z tonight, so G ≈ 7.3 h.

| Interval | Steady state (6 h) | Catch-up burst at start if `lastRunAt` is left as is | Notes |
| :--- | :--- | :--- | :--- |
| **2 min** (current persisted value) | ~180 slots, ~360 Gemini calls | G/2 min ≈ 218 missed slots. They run one per 60-s poll while new ones accrue every 2 min, so the backlog clears at 0.5 slot/min and would take about 7 h. **The whole six-hour run would execute about one slot per minute: ~360 slots, ~720 Gemini calls** | Most checkpoints and the most evidence. Highest cost and the most quota/rate-limit exposure. Re-triages the same issues each slot (dry-run harmless; live mode re-applies the same labels, DUR-004). ~360 checkpoint and log files |
| **30 min** | ~12 slots, ~24 calls | ≈ 14 missed slots → about 14 back-to-back runs in the first ~15 min, then every 30 min | Good demo balance: regular checkpoints, low cost |
| **1 h** | ~6 slots, ~12 calls | ≈ 7 missed slots in the first ~7 min, then hourly | Fewer checkpoints and less to show in the morning report |
| **24 h** (env default) | 1 slot per day | **No slot runs during the whole window** if `lastRunAt` stays at 12:44:09Z: the next slot is due 2026-12-20T12:44:09Z. With a fresh state file, 1 slot runs at start and the daemon then idles for the rest of the 6 h | Production nightly cadence. It shows uptime and health sampling, not repeated work |

**1-hour configuration: APPLIED 2026-12-19 ~13:29Z (approved).** Pre-checks: no node process running, no lock file, every checkpoint `failed`/`finished`, and the live state was byte-identical to the backup. After applying: `data/schedule-state.json` = the proposed file (SHA-256 `7c4710fc…`), `intervalMs: 3600000`, `lastRunAt: null`, `timeZone: UTC`, active-run fields null, 6 history records kept. `.env` gained `DEVNIGHT_SCHEDULE_INTERVAL_MS=3600000` (one line appended, nothing else changed), so the env interval now equals the persisted one. Read-only check with production code: `evaluateScheduleDue` → `due: true, reason: never_run, missedIntervals: 1`, so the first slot runs on the first poll after start, then hourly. The daemon was not started.

Original proposal (for reference):
- Backup of the live state: `data/backups/schedule-state.20261219T-pre-1h-proposal.json` (SHA-256 `5a6b93cc…6daa`, identical to the live file).
- Proposed file: `data/backups/schedule-state.proposed-1h.json`. It differs from the live state in two fields only: `"lastRunAt": "2026-12-19T12:44:09.212Z"` → `null`, and `"intervalMs": 120000` → `3600000`. The history (6 records) and the null active-run fields are unchanged.
- Effect, simulated with the production `evaluateScheduleDue` for a 20:00Z start: the first slot runs on the first poll (`never_run`, ~20:01Z) and then hourly. That is **6 slots / ~12 Gemini calls in 6 h, with no catch-up**. The current state would run 360 catch-up slots (~720 calls).
- To apply (after approval, daemon stopped): copy the proposed file over `data/schedule-state.json`. Optionally set `DEVNIGHT_SCHEDULE_INTERVAL_MS=3600000` in `.env` so the `service.start` log shows the interval in effect. To roll back, copy the backup file back.

**Changing the cadence in general:** with the daemon stopped, either (a) edit `intervalMs`, and if you want no catch-up burst, `lastRunAt`, in `data/schedule-state.json`, or (b) move that file aside so the next start creates it from `DEVNIGHT_SCHEDULE_INTERVAL_MS`. Option (b) resets the history, which is preserved only in the moved file. The production default in code remains 24 h.

## SonarQube Cloud Readiness (checked 2026-12-19, read-only; no scan run, no settings changed)

| Item | Finding |
| :--- | :--- |
| `SONAR_TOKEN` (`.env`) | Present. The SonarQube Cloud API `authentication/validate` returns `valid: true`. Admin rights on org `nihar-shadow`. Value never printed |
| `SONAR_ORGANIZATION` (`.env`) | `nihar-shadow`. The org exists |
| `SONAR_PROJECT_KEY` (`.env`) | `Nihar-Shadow_Multi_Agent-Research-Engine`. This is the **target repo's** SonarQube Cloud project (analyzed once 2026-12-18, gate `NONE`), **not DevNight AI**. Nothing in `src/` reads it, and the scanner does not read it either |
| `sonar-project.properties` | At the 2026-12-19 check: `sonar.organization=your-sonar-org-key` (placeholder) and `sonar.projectKey=devnight-ai` (404 on SonarQube Cloud). **Fixed the same day (approved)** to `nihar-shadow` / `Nihar-Shadow_devnight-ai`. Host, sources, tests and lcov path are correct |
| DevNight project on SonarQube Cloud | **Exists as `Nihar-Shadow_devnight-ai`**: public, `main` is the main branch, quality gate "Sonar way" (default), **0 analyses**, gate status `NONE` |
| Code connected? | **No.** Never analyzed. No git remote, 0 commits, no CI workflow, Tirion Vortex `disabled`, no `sonar-scanner`, `@sonar/scan` not installed (npx would download it) |
| Coverage input | `coverage/lcov.info` exists but is from 2026-12-18. Regenerate with `npm run test:coverage` before a scan. Paths are relative (`src\...`) |

What a real scan and a passing main-branch gate need is listed under "Blockers Requiring User Action" below.

## Phase E Verification Results (all commands run after the final code edit, 2026-12-18)

| Command | Exit | Result |
| :--- | :--- | :--- |
| `npm run typecheck` | 0 | `tsc --noEmit` clean |
| `npm run build` | 0 | `tsc` clean |
| `npm test` | 0 | **49 / 49 passed**, 19 suites, 0 failed, 0 skipped |
| `npm run test:recovery` | 0 | **14 / 14 passed**, 3 suites |
| `npm run test:coverage` | 0 | `coverage/lcov.info` (34,953 bytes). `src/`: **98.1 % lines (2326/2372), 85.9 % branches (358/417)** |
| `npm run test:e2e` | 0 | **1 / 1 passed**. This is only a Playwright smoke check: the project has no UI (see TEST-001) |

SIGKILL test follow-up (2026-12-18): the recovery test now always runs the fixture source through `tsx` (no `dist/` dependency). Re-verified: typecheck 0, build 0, `test:recovery` 14/14, `npm test` 49/49, 3 consecutive passes, and 1 pass with `dist/` absent.

Baseline before Phase E changes: 23/23, 6/6 and 1/1 passing. The new tests (26 cases) produced **13 real failures**, and all were fixed in source. No existing test was weakened or deleted. One assertion was **added** to the SIGKILL test: the persistent tool journal must exist after the kill and resume.

**Re-verified 2026-12-19 (after the Gemini provider and structured-output schema changes):** `npm run typecheck` exit 0. `npm test` **70 / 70 passed**, 24 suites, 0 failed, 0 skipped. Coverage, recovery-only and e2e were not re-run on this date.

## Defects Found and Fixed in Phase E

| # | Area | Defect | Fix |
| :--- | :--- | :--- | :--- |
| 1 | Separation of duties | `enforceGuardianPolicies` **approved** any proposal the Guardian model never reviewed (fail-open) | Missing review → `needs_human_review` |
| 2 | Separation of duties | Conflicting Guardian reviews for one issue: the last one won (approve could override reject) | Most restrictive decision wins |
| 3 | Unsafe model actions | Actions were checked against a **denylist** of 5 names, so unknown actions (e.g. `transfer_issue`) were "approved" | Allowlist: only `apply_labels` |
| 4 | Malformed model output | `duplicateOf` accepted non-integer or negative numbers | Must be a positive integer |
| 5 | Secret redaction | `ghs_`/`ghu_`/`ghr_` GitHub tokens and `sqp_`/`squ_`/`sqa_` Sonar tokens were not redacted. Known secrets containing `"` or `\` escaped redaction after JSON serialization | Patterns added; JSON-escaped form also redacted |
| 6 | Checkpoint tampering | A checkpoint file could embed a different `runId` and still be resumed | `loadWorkflowCheckpoint` rejects a mismatch |
| 7 | Checkpoint corruption | One corrupt checkpoint made `listIncompleteCheckpoints`/`detectInterruptedRuns` throw, which blocked recovery of every run | Corrupt files are skipped and reported via `onInvalid` |
| 8 | Lock cleanup after crash | A crash mid-run left `activeRunId` set **forever**, so every later tick returned `already_running` | Owner pid persisted. A dead owner's slot is recorded `interrupted` and released |
| 9 | Long-run locking | Omega `withFileLock` has no heartbeat. Run and schedule locks older than 30 s could be **stolen from a live owner** | `withRunLock` `staleMs` = 24 h with dead-owner reclaim. The schedule lock is no longer held during the run (ADR-005) |
| 10 | Daemon robustness | A tick error (corrupt state, lock timeout) became an **unhandled rejection** that crashed the daemon | Errors are caught and sent to `onError`, and polling continues |
| 11 | Graceful shutdown | `stop()` did not wait for the in-flight run and left SIGINT/SIGTERM listeners attached | `stop()` returns a Promise that waits for the in-flight run and removes the listeners |
| 12 | Rate limits | A failed run was retried on every poll (60 s), a retry storm under GitHub 429/403 | Daemon backs off 15 min after a failed or interrupted run |
| 13 | Secret hygiene | `.gitignore` did not cover `data/tool-journal.jsonl` (untrusted issue text), `data/runs/`, `schedule.lock` or `reports/`, and it ignored the `.gitkeep` placeholders | Rules rewritten and verified with `git check-ignore` |
| 14 | Least privilege (docs) | `SECURITY_MODEL.md` told operators to grant `pull_requests:write` and `contents:write`, which the code never uses | Corrected to Issues R/W + Metadata R |

## Manual Graceful-Shutdown Verification — RUN-006 (2026-12-19, PASS / Resolved)

Preflight (`npm run preflight`) returned `ok: true`, `envFileLoaded: true`, `dryRun: true` with `LLM_PROVIDER=google`, model `gemini-3.5-flash-lite` (default for `google`), `DEVNIGHT_DRY_RUN=true`, and schedule interval `3600000` ms. The daemon was started interactively in PowerShell and stopped by pressing **manual `Ctrl+C` once** (no automated kill or simulated signal).

- **`service.start`:** `2026-12-19T14:22:10.722Z` (`pid: 22640`, `repository: "Nihar-Shadow/Multi_Agent-Research-Engine"`, `dryRun: true`, `model: "google:gemini-3.5-flash-lite"`, `scheduleIntervalMs: 3600000`, `pollIntervalMs: 60000`) in `runs/devnight-service.jsonl`.
- **Tick while running:** `2026-12-19T14:23:10.809Z` (`executed: false`, `reason: "not_due"`, `epoch: "nightly-20261219T142310Z"`).
- **`service.stop`:** `2026-12-19T14:23:59.957Z` (`rssBytes: 152018944`, `heapUsedBytes: 87040360`, `dataDirBytes: 204018`, `logDirBytes: 51919`, `fileCount: 41`).
- **Processes & locks:** 0 orphan `node` processes (`Get-Process -Name node` empty), 0 stale `*.lock` files under `data/`.
- **Checkpoints (`data/checkpoints/`):** 7/7 JSON files valid with `idMatch: true` (4 historical `failed` at supersteps 1/2/2/4; 3 `finished` at superstep 6: `124209Z`, `124409Z`, `140719Z`).
- **Tool journal (`data/tool-journal.jsonl`):** 28/28 valid JSON lines, 0 invalid.
- **Run ledgers (`data/runs/`):** 6/6 JSON files valid (`124209Z`, `124409Z`, `140719Z` `completed`, 5 completed / 0 pending; 3 earlier failed trials remain at 1 completed / 4 pending).
- **Scheduler state (`data/schedule-state.json`):** `intervalMs: 3600000`, `timeZone: "UTC"`, `lastRunAt: "2026-12-19T14:07:19.883Z"`, `activeRunId: null`, `activeRunPid: null`, `activeRunEpoch: null`, `activeRunStartedAt: null`, 7 history entries intact.
- **Recovery test suite (`npm run test:recovery`):** **19 / 19 passed** (4 suites, 0 failed, 0 skipped, exit 0).

## Six-Hour Readiness Audit (updated 2026-12-19)

| Check | Status | Evidence |
| :--- | :--- | :--- |
| Persistent workflow checkpoints | PASS | `sigkill-recovery.test.ts`, `app-startup.test.ts`; live Trial 3 |
| Persistent Omega tool journal | PASS | `data/tool-journal.jsonl` asserted (both tests); live Trial 3 |
| Restart recovery (production path) | PASS | Child app killed in the Guardian call → restart resumes the same epoch |
| No duplicate completed steps | PASS | Discovery and Analyst run once across kill + restart; live journal shows each tool node once |
| Idempotent label reconciliation | PASS | `safety-and-failures.test.ts` |
| Persistent scheduler state | PASS | `schedule-state.json`; history `interrupted` → `succeeded` |
| Lock cleanup after crashes | PASS | `scheduler-and-locks.test.ts`, `app-startup.test.ts` |
| Timestamped run logs | PASS | `runs/<epoch>.jsonl` + `runs/devnight-service.jsonl` |
| Morning report generation | PASS | Live: `runs/reports/nightly-20261219T1242…/1244…-morning-report.md` |
| Graceful shutdown | **PASS (app & manual OS signal)** | `app.stop()` tested; manual Ctrl+C (RUN-006) verified 2026-12-19 (`service.stop` logged, 0 orphans, 0 locks) |
| Memory and disk monitoring | PASS | Health sample on `service.start`, every `schedule.tick`, `service.stop` |
| Runnable process | PASS | `npm start` / `node dist/src/main.js` ran live twice |
| Live LLM provider | **PASS (Gemini, real API)** / mocked only (Anthropic) | Trial 3: 2/2 slots, schema-valid output from both agents |
| Schedule cadence for the six-hour run | PASS (configured) | 1 h, clean start (`lastRunAt: null`), env and state agree. Verified read-only 2026-12-19 |
| Token usage / cost telemetry | NOT AVAILABLE | OBS-001 |
| SonarQube Cloud quality gate | **PASS** (last reported 2026-12-20) | The last reported SonarQube Cloud result (2026-12-20) is **PASSED**: Security A, Reliability A, Maintainability A, 96.3% coverage. The code added on 2026-12-22 (overnight report and faster duplicate detection) has **not been scanned**, so the gate for the current code is unknown. |

## Blockers Requiring User Action
1. ~~Schedule cadence~~ **Done 2026-12-19:** 1-hour clean start applied (see Schedule Cadence). To roll back, copy `data/backups/schedule-state.20261219T-pre-1h-proposal.json` back with the daemon stopped.
2. **SonarQube Cloud (manual; nothing done yet):**
   1. ~~Set `sonar.organization` and `sonar.projectKey`~~ **Done 2026-12-19 (approved):** `sonar.organization=nihar-shadow`, `sonar.projectKey=Nihar-Shadow_devnight-ai`.
   2. Optionally set `SONAR_PROJECT_KEY=Nihar-Shadow_devnight-ai` in `.env` so it no longer points at the target repo's project.
   3. Make an initial commit on `main` (the git rules require your approval). The scanner needs SCM data for blame and new-code detection.
   4. Confirm on sonarcloud.io that **Automatic Analysis is off** for `Nihar-Shadow_devnight-ai`. A CLI scan is rejected while it is on.
   5. **Decide on visibility:** the project is **public**, so the first scan publishes the analyzed source and docs on sonarcloud.io.
   6. Run `npm run test:coverage`, then `npx @sonar/scan` with `SONAR_TOKEN` exported in the shell. `.env` is not read by the scanner.
   7. Pass the "Sonar way" gate on `main`. Its conditions apply to new code: coverage ≥ 80 % (current `src/` line coverage is about 97 %), duplicated lines ≤ 3 %, reliability, security and maintainability rating A, and **100 % of Security Hotspots reviewed** (done by hand in the SonarQube Cloud UI). On the very first analysis there is no new-code baseline yet. Expect the gate result to become meaningful from the second analysis on `main`, and verify this when the first scan runs.
   8. Optionally, after the scan: `$env:SONAR_TOKEN | tirion vortex setup --cloud eu --organization nihar-shadow --project Nihar-Shadow_devnight-ai`.
3. ~~RUN-006~~ **Done 2026-12-19:** manual Ctrl+C verified (`service.stop` at `2026-12-19T14:23:59.957Z`, 0 orphan `node` processes, 0 stale locks, checkpoints/journal/ledgers intact, `npm run test:recovery` 19/19 passed).

## Next Exact Task
Get approval to push the three local commits (`bbb55b9`, `302edb6` and `986a260`) and the documentation update that follows them. Then, with approval, repeat the six-hour run with host sleep disabled and generate its report.

**Files in `bbb55b9`:** `src/reports/{evidence,overnight-report,render-text,render-html,generate}.ts`, `src/report.ts` (new); `src/app.ts`, `src/index.ts`, `src/config/environment.ts`, `src/github/duplicates.ts`, `src/logging/run-logger.ts`, `src/omega/workflow.ts`, `src/scheduler/nightly-runner.ts`, `package.json`, `tsconfig.json`; tests in `tests/unit/overnight-report.test.ts`, `tests/unit/overnight-report-review.test.ts`, `tests/unit/duplicate-redaction.test.ts`, `tests/recovery/overnight-report-app.test.ts`, `tests/e2e/dashboard.spec.ts`, `tests/fixtures/overnight-fixture.ts`; docs.

**Files in `302edb6`:** `docs/examples/` (eight report files built from real saved records of two nights, four dashboard screenshots and an index), `docs/CURRENT_STATUS.md`, `docs/KNOWN_ISSUES.md`. No source or configuration changes.

**Files in `986a260`:** `src/github/duplicates.ts`, `src/omega/workflow.ts`, `src/reports/overnight-report.ts`, `tests/unit/duplicate-performance.test.ts`, `docs/KNOWN_ISSUES.md`.

### Earlier task list (historical)
Wait for review. Then: (a) ~~apply the 1-hour schedule~~ (done), (b) ~~manual Ctrl+C check RUN-006~~ (done), (c) SonarQube Cloud initial commit, scan, and quality-gate check. Phase F (six-hour run) starts only after SONAR-001 and explicit approval.

## Changed Files
- 2026-12-19 (approved config, second pass): `.env.example` (restored, placeholders only), `sonar-project.properties` (org and project key), `data/backups/` (state backup + proposal; git-ignored, not applied). After these changes: `npm run typecheck` exit 0, `npm test` 70/70.
- 2026-12-19 (docs only): `docs/CURRENT_STATUS.md`, `docs/KNOWN_ISSUES.md`, `docs/DECISIONS.md` (ADR-007), `docs/ARCHITECTURE.md` (provider line).
- Phase E: `src/agents/issue-analyst.ts`, `src/agents/quality-guardian.ts`, `src/config/environment.ts`, `src/omega/checkpoint.ts`, `src/omega/recovery.ts`, `src/scheduler/nightly-runner.ts`
- Readiness (2026-12-18): `src/app.ts`, `src/main.ts`, `src/llm/provider.ts` (new); `src/config/environment.ts`, `src/omega/workflow.ts`, `src/scheduler/nightly-runner.ts`, `src/index.ts`, `package.json` (`start`/`prestart`), `.env.example` (recreated); `tests/recovery/app-startup.test.ts`, `tests/recovery/app-fixture.ts`, `tests/unit/llm-provider.test.ts` (new); `docs/ARCHITECTURE.md` §6, `docs/DECISIONS.md` ADR-006, `docs/IMPLEMENTATION_PLAN.md`
- `tests/unit/verification-hardening.test.ts` (new), `tests/integration/safety-and-failures.test.ts` (new), `tests/recovery/scheduler-and-locks.test.ts` (new), `tests/recovery/sigkill-recovery.test.ts` (assertion added)
- `.gitignore`, `README.md`, `docs/CURRENT_STATUS.md`, `docs/KNOWN_ISSUES.md`, `docs/TESTING_STRATEGY.md`, `docs/SECURITY_MODEL.md`, `docs/DECISIONS.md` (ADR-005)
