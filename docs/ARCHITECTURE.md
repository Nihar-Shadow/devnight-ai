# Architecture — DevNight AI

## 1. Overview & Verified Omega Stack
- **Primary Runtime:** TypeScript (ESM `NodeNext`) on Node.js `v26.13.1`
- **Core Packages:**
  - `@future-agi/omega-core` (`1.4.2`) — `OmegaRuntime`, `AgentWorkflowRunner`, `defineWorkflow`, `inputStep`, `toolStep`, `agentStep`, `outputStep`, `ToolRegistry`, `ProviderRegistry`, `tool`, `liveOrScripted`
  - `@future-agi/omega-sdk` (`1.4.2`) & `@future-agi/omega-memory` (`1.4.2`)
  - `@octokit/rest` (`22.0.1`) — GitHub REST API client
  - `@playwright/test` (`1.66.0`) — Browser/UI verification

## 2. Two-Agent Workflow Graph (`src/omega/workflow.ts`)

```text
[inputStep]
    |
    v
[toolStep: discover_issues]        (GitHub API via @octokit/rest, paginated)
    |
    v
[agentStep: issue_analyst]         (Agent 1: classify type/priority, labels, duplicates, proposed actions)
    |
    v
[agentStep: quality_guardian]      (Agent 2: independently verify classification, duplicate evidence, labels, policy)
    |
    v
[toolStep: execute_safe_actions]   (Dry-run by default; idempotent label/comment execution when approved)
    |
    v
[toolStep: generate_morning_report]
    |
    v
[outputStep]
```

## 3. Durability, Checkpointing & Crash Recovery (`src/omega/checkpoint.ts`, `src/omega/recovery.ts`, `src/storage/execution-store.ts`)
- **Superstep Checkpointing:** `AgentWorkflowRunner` invokes `onEvent` on `workflow.checkpointed` before starting the next superstep.
- **Atomic Persistence:** Write checkpoint payload to `<checkpoint>.tmp` and `renameSync` into `data/checkpoints/<runId>.json`, plus append checkpoint history to `data/checkpoints/<runId>.jsonl`.
- **Resume Semantics:** On restart, `recovery.ts` loads the latest incomplete checkpoint and calls `runner.resume(workflow, { input: checkpoint.state.input }, { checkpoint })`, skipping `checkpoint.completedNodeIds`.
- **Idempotency:** `execution-store.ts` maintains a persistent ledger of deterministic operation keys (`runId:owner/repo:issueNumber:action:payloadHash`) so interrupted external mutations are never duplicated on resume.

## 4. Logging, Scheduling & Reporting
- **Timestamped Run Logs (`src/logging/run-logger.ts` -> `runs/`):** Structured JSONL logs per run (`runId`, start/end timestamps, agent names, current task, completed/failed steps, checkpoint/recovery events, verification results, errors, final status) with automatic secret redaction.
- **Nightly Runner (`src/scheduler/nightly-runner.ts`):** Configurable cadence, persisted `lastRunAt` / active-run lock to prevent overlapping runs, graceful shutdown (`SIGINT`/`SIGTERM`), and 6+ hour endurance support.
- **Morning Report (`src/reports/morning-report.ts`):** Summarizes discovered issues, analyst proposals, guardian approvals/rejections, executed/dry-run actions, and recovery events.
- **Overnight Intelligence Report (`src/reports/`, ADR-008):** `evidence.ts` reads the service log, run logs, checkpoints, scheduler state, ledger and Omega journal without writing to them. `overnight-report.ts` turns that into one model. `render-text.ts` and `render-html.ts` print the model. `generate.ts` redacts and saves. The app runs it after every executed slot, and `src/report.ts` runs it on demand.

## 5. Module Layout (`src/`)
- `src/agents/` — `issue-analyst.ts`, `quality-guardian.ts`
- `src/omega/` — `runtime.ts`, `workflow.ts`, `checkpoint.ts`, `recovery.ts`
- `src/github/` — `client.ts`, `issues.ts`, `labels.ts`, `duplicates.ts`
- `src/logging/` — `run-logger.ts`
- `src/scheduler/` — `nightly-runner.ts`
- `src/storage/` — `execution-store.ts`
- `src/reports/` — `morning-report.ts`, `evidence.ts`, `overnight-report.ts`, `render-text.ts`, `render-html.ts`, `generate.ts`
- `src/config/` — `environment.ts`

## 6. Production Startup (`npm start` → `src/main.ts` → `src/app.ts`)

```text
npm start  (prestart: tsc; node --env-file-if-exists=.env dist/src/main.js)
  └─ startDevNight()
       1. validateEnvironment()              fail fast; errors name variables, never values
       2. createLlmProvider()                Omega createProviderFromModel("<google|anthropic>:<model>")
       3. createGitHubContext()              Octokit; dry-run unless DEVNIGHT_DRY_RUN=false
       4. ExecutionStore(data/)              checkpoints, ledger, run state
       5. service log runs/devnight-service.jsonl   service.start (+health)
       6. detectInterruptedRuns()            report only (corrupt checkpoints logged, skipped)
       7. startNightlyDaemon()               every poll: runNightlyTick → runScheduledSlot(epoch)
            runScheduledSlot: runId = epoch
              finished checkpoint → skip | incomplete → resumeFromCheckpoint | none → withRunLock(run)
              createTriageRunner: Omega runtime + FileOmegaDurableTaskJournalStore + checkpoints
              generate_morning_report → runs/reports/<epoch>-morning-report.{md,json}
            onTick/onError → schedule.tick / schedule.error (+ memory/disk health sample)
  SIGINT/SIGTERM #1 → app.stop(): stop polling, await in-flight run, service.stop
  SIGINT/SIGTERM #2 → exit 130; the slot resumes from its checkpoint on next start
```
