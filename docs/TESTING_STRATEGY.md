# Testing Strategy — DevNight AI

Runner: Node's built-in `node:test` via `tsx` (unit, integration, recovery) and Playwright (E2E). External HTTP (Octokit) and LLM calls are always mocked or scripted (`liveOrScripted`). **Tests never perform real GitHub mutations.** "Live mode" tests use `dryRun: false` against a mock Octokit that counts every write call.

## Commands

| Command | Scope | Last verified result (2026-12-18) |
| :--- | :--- | :--- |
| `npm run typecheck` | `tsc --noEmit` | exit 0 |
| `npm run build` | `tsc` → `dist/` | exit 0 |
| `npm test` | unit + integration + recovery | 59 / 59 pass |
| `npm run test:recovery` | recovery only | 19 / 19 pass |
| `npm run test:coverage` | LCOV → `coverage/lcov.info` | exit 0; src 97.4 % lines / 86.0 % branches |
| `npm run test:e2e` | Playwright | 1 / 1 pass (smoke only, TEST-001) |

## Test Inventory

### Unit (`tests/unit/`)
- `environment.test.ts`: env validation, placeholders, redaction, `assertSafeId` path traversal.
- `execution-store.test.ts`: atomic JSON writes, idempotency ledger, run state.
- `github.test.ts`: discovery (PR filtering, sanitization), token-safe 401/429 errors, label recommendation, dry-run/unapproved non-mutation, duplicate scoring.
- `run-logger.test.ts`: timestamped JSONL and redaction.
- `agents.test.ts`: invalid JSON, low confidence → human review, nonexistent labels, unsupported duplicates, unsafe actions, Guardian disagreement.
- `verification-hardening.test.ts` (Phase E):
  - Fail-closed handling of a missing Guardian review.
  - Action allowlist.
  - Conflicting reviews resolve to the most restrictive.
  - Agents have zero tools.
  - Malformed Analyst/Guardian output: fenced JSON, wrong shapes, invalid types, enums and ranges.
  - Redaction of `ghs_`/`ghu_`/`ghr_`/`sq*_` tokens and JSON-escaped known secrets.
  - Dry-run stays on for every value except `false`.
  - Checkpoint runId tampering.
  - Corrupt checkpoints are skipped during detection.

### Integration (`tests/integration/`)
- `triage-workflow.test.ts`: full two-agent Omega workflow in dry-run; rejected proposals are blocked.
- `safety-and-failures.test.ts` (Phase E, live mode with mock GitHub):
  - Prompt injection with **both** models compromised → 0 mutations.
  - Malformed Analyst output → run fails with 0 mutations.
  - GitHub 429 → run fails, and the token is absent from the output and from every file under `data/` and `runs/`.
  - Uncertain outcome (crash after dispatch) → only the missing labels are applied, and a second resume makes no call.
  - GitHub 403 on mutation → ledger `failed`, error sanitized, safe retry.
  - Dry-run executor makes 0 write calls even for approved proposals.

### Durability & Crash Recovery (`tests/recovery/`)
- `sigkill-recovery.test.ts`: real child process killed mid-step (`SIGKILL` on POSIX, `TerminateProcess` on Windows).
  - Checkpoint persisted.
  - `detectInterruptedRuns` finds the run.
  - `resumeFromCheckpoint` completes without repeating `step_one`.
  - The persistent Omega tool journal exists.
- `durability-and-schedule.test.ts`: label reconciliation, corrupt checkpoint rejection, run-lock contention, `lastRunAt` advancing only on success, one-slot catch-up, morning report output, `already_running`, daemon stop, runtime health.
- `scheduler-and-locks.test.ts` (Phase E):
  - Overlapping ticks run a slot exactly once.
  - A dead owner's `activeRunId` is cleared and recorded `interrupted`.
  - A live owner keeps blocking.
  - A run lock older than 30 s is **not** stolen from a live owner.
  - Dead-pid run and schedule locks are reclaimed.
  - The daemon backs off after a failure.
  - The daemon survives tick errors.
  - Graceful `stop()` waits for the in-flight run, removes signal listeners, and a restart does not repeat the slot.

### Application Readiness (`tests/recovery/app-startup.test.ts`, `tests/unit/llm-provider.test.ts`)
These use the real app, the real Omega Anthropic provider against a local fake of the Messages API (JSON and SSE), the real scheduler and a mock GitHub.
- **Startup:** startup initializes every service. A slot runs and produces a finished checkpoint, the tool journal, a run log, a morning report and health samples. Requests carry `x-api-key` and model `claude-opus-5-5`. No secret appears in any written file.
- **Crash recovery:** a child app is killed inside the Guardian LLM call. On restart, `recovery.detected` names the slot, and it resumes under the same epoch: discovery and Analyst run once, the Guardian twice. History is `interrupted` → `succeeded`.
- **Overlap:** two app instances on the same state produce exactly one execution, and the other observes `already_running`.
- **Shutdown:** graceful stop waits for the in-flight run, is idempotent, and logs `service.stop` last.
- **Entrypoint:** `src/main.ts` with missing `LLM_API_KEY` exits 1 with a clear message and no secret.
- **Provider:** it initializes with credentials. Missing or unsupported provider, missing key and an invalid model fail clearly without echoing the key. Interval validation. An interrupted slot reuses its epoch with no backoff; a failed slot backs off.

### E2E (`tests/e2e/`)
`dashboard.spec.ts` opens a generated dashboard built from hostile, failed synthetic data at 1280 px and 375 px: content is visible, no script or image is created, nothing is requested over the network, and the page does not scroll sideways.

### Overnight Report (`tests/unit/overnight-report.test.ts`, `tests/recovery/overnight-report-app.test.ts`)
All nights in these tests are synthetic (`tests/fixtures/overnight-fixture.ts`) and labelled as such in the output.
- **Outcomes:** succeeded, failed, partly completed, interrupted, and recovered runs, with figures checked against the underlying records.
- **Honesty:** silent periods, the six-hour claim, unclean stops, missing files shown as unavailable, damaged files shown as incidents.
- **Safety:** redaction in all four formats, HTML and Markdown escaping, evidence files unchanged.
- **Review regressions (`tests/unit/overnight-report-review.test.ts`):** one test or more for each finding of the 2026-12-22 review: secret fragments at many cut positions, shared terms, six-hour proof, label provenance, early service death, retries, malformed records, links. Tests named R1 to R20 and S1 to S4 cover the second review and its re-check, which attacked those fixes.
- **Redaction against ordinary words (`tests/unit/duplicate-redaction.test.ts`):** `sk-` keys are hidden but words such as "Disk-usage" are not; duplicate scores and terms for three reported examples; the evidence the Guardian receives in a dry run; no credential used as a shared term.
- **Real app:** a failed slot produces all four files, a blocked reports folder does not fail the run, and the command line works without credentials.

## Not Yet Covered
- The real Anthropic API (needs a key and approval): JSON compliance of real model output (RUN-005).
- `main.ts` OS-signal handling (RUN-006; Windows cannot send SIGINT to a child).
- A continuous six-hour run (Phase F, RUN-008).

## Verification Honesty Rule
Never report any test suite or quality gate as passing unless it was executed after the final edit with all assertions observed passing. The last reported SonarQube Cloud result (2026-12-20) is **PASSED**: Security A, Reliability A, Maintainability A, 96.3% coverage. The overnight report code added on 2026-12-22 has **not been scanned**, so the gate for the current code is unknown.
