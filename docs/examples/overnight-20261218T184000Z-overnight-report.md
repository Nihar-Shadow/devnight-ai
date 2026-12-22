# DevNight AI overnight intelligence report

**3 of 7 slots succeeded**

Figures are measured from saved records unless marked inferred or not recorded.

## 1. Executive briefing

Records span 19 h 40 min and show 23 min of activity. This evidence does not show a continuous six-hour run. 1 unique issue discovered, 1 triaged, with 3 Guardian decisions.

- **Most important finding:** API error at discover\_issues stopped slot nightly-20261218T184402Z.
- **Unresolved problem:** The service wrote nothing for 18 h 45 min. Check whether these stops were intended, and keep the service running for overnight runs.
- **Report ID:** `overnight-20261218T184000Z`
- **Reporting period:** 2026-12-18 18:40:00 UTC to 2026-12-19 15:00:00 UTC
- **First and last record:** 2026-12-18 18:43:47 UTC to 2026-12-19 14:23:59 UTC
- **Repository:** `Nihar-Shadow/Multi_Agent-Research-Engine`
- **Mode:** Dry run

| Measure | Value | Notes |
| :--- | :--- | :--- |
| Slots succeeded | 3 of 7 | 4 failed |
| Elapsed time | 19 h 40 min | First to last record |
| Observed activity | 23 min | Time covered by records close enough to prove the service was alive |
| Longest continuous stretch | 4 min |  |
| Time running slots | 27.5 s | Time inside attempts, without waits between them |
| Issues discovered | 1 | Unique issues across all slots |
| Guardian decisions | 3 | 3 approved, 0 rejected, 0 for human review |
| Incidents | 7 | 2 unresolved |
| GitHub changes made | 0 | Counted from the execution ledger |

### Activity

| From | To | Length | State |
| :--- | :--- | :--- | :--- |
| 2026-12-18 18:43:47 UTC | 2026-12-18 18:46:34 UTC | 2 min | Active |
| 2026-12-18 18:46:34 UTC | 2026-12-19 11:44:31 UTC | 16 h 57 min | Silent, cause not recorded |
| 2026-12-19 11:44:31 UTC | 2026-12-19 11:47:19 UTC | 2 min | Active |
| 2026-12-19 11:47:19 UTC | 2026-12-19 12:08:22 UTC | 21 min | Silent, cause not recorded |
| 2026-12-19 12:08:22 UTC | 2026-12-19 12:11:24 UTC | 3 min | Active |
| 2026-12-19 12:11:24 UTC | 2026-12-19 12:25:29 UTC | 14 min | Silent, cause not recorded |
| 2026-12-19 12:25:29 UTC | 2026-12-19 12:28:34 UTC | 3 min | Active |
| 2026-12-19 12:28:34 UTC | 2026-12-19 12:41:09 UTC | 12 min | Silent, cause not recorded |
| 2026-12-19 12:41:09 UTC | 2026-12-19 12:43:21 UTC | 2 min | Active |
| 2026-12-19 12:43:21 UTC | 2026-12-19 12:43:40 UTC | 18.9 s | Silent, cause not recorded |
| 2026-12-19 12:43:40 UTC | 2026-12-19 12:44:44 UTC | 1 min | Active |
| 2026-12-19 12:44:44 UTC | 2026-12-19 13:32:29 UTC | 47 min | Silent, cause not recorded |
| 2026-12-19 13:32:29 UTC | 2026-12-19 13:35:17 UTC | 2 min | Active |
| 2026-12-19 13:35:17 UTC | 2026-12-19 14:06:19 UTC | 31 min | Stopped cleanly |
| 2026-12-19 14:06:19 UTC | 2026-12-19 14:10:23 UTC | 4 min | Active |
| 2026-12-19 14:10:23 UTC | 2026-12-19 14:22:10 UTC | 11 min | Silent, cause not recorded |
| 2026-12-19 14:22:10 UTC | 2026-12-19 14:23:59 UTC | 1 min | Active |

### Slots

| Slot | Status | Started | Duration | Late by | Steps | Attempts |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `nightly-20261218T184402Z` | failed at discover\_issues | 2026-12-18 18:44:02 UTC | 0.7 s | 0.9 s | 0 of 5 | 1 |
| `nightly-20261219T114446Z` | failed at issue\_analyst | 2026-12-19 11:44:46 UTC | 2.2 s | 0.5 s | 1 of 5 | 1 |
| `nightly-20261219T120837Z` | failed at issue\_analyst | 2026-12-19 12:08:37 UTC | 1.5 s | 0.1 s | 1 of 5 | 1 |
| `nightly-20261219T122544Z` | failed at execute\_safe\_actions | 2026-12-19 12:25:44 UTC | 3.6 s | 0.9 s | 3 of 5 | 1 |
| `nightly-20261219T124209Z` | succeeded | 2026-12-19 12:42:09 UTC | 12.1 s | 0.2 s | 5 of 5 | 1 |
| `nightly-20261219T124409Z` | succeeded | 2026-12-19 12:44:40 UTC | 3.7 s | 31.4 s | 5 of 5 | 1 |
| `nightly-20261219T140719Z` | succeeded | 2026-12-19 14:07:19 UTC | 3.4 s | 0.8 s | 5 of 5 | 1 |

## 2. Agent performance

### Issue Analyst

Classifies issues and proposes labels.

| Measure | Value | Notes |
| :--- | :--- | :--- |
| Tasks attempted | 6 | One task per attempt that reached this agent |
| Tasks completed | 4 |  |
| Step errors | 2 |  |
| Average time per task | 1.8 s |  |
| Valid proposals | 3 |  |
| Flagged for human review | 0 |  |
| Outputs rejected as invalid | 1 |  |
| Provider retries | Not recorded | Retries inside the model provider are not logged |

Evidence: `data/checkpoints/nightly-20261218T184402Z.json`, `data/checkpoints/nightly-20261219T114446Z.json`, `data/checkpoints/nightly-20261219T120837Z.json`, `data/checkpoints/nightly-20261219T122544Z.json`, `data/checkpoints/nightly-20261219T124209Z.json`, `data/checkpoints/nightly-20261219T124409Z.json`, `data/checkpoints/nightly-20261219T140719Z.json`

### Quality Guardian

Independently approves or blocks proposals.

| Measure | Value | Notes |
| :--- | :--- | :--- |
| Tasks attempted | 4 | One task per attempt that reached this agent |
| Tasks completed | 4 |  |
| Step errors | 0 |  |
| Average time per task | 2.4 s |  |
| Approved | 3 |  |
| Rejected | 0 |  |
| Sent to human review | 0 |  |
| Outputs rejected as invalid | 1 |  |
| Provider retries | Not recorded | Retries inside the model provider are not logged |

Evidence: `data/checkpoints/nightly-20261218T184402Z.json`, `data/checkpoints/nightly-20261219T114446Z.json`, `data/checkpoints/nightly-20261219T120837Z.json`, `data/checkpoints/nightly-20261219T122544Z.json`, `data/checkpoints/nightly-20261219T124209Z.json`, `data/checkpoints/nightly-20261219T124409Z.json`, `data/checkpoints/nightly-20261219T140719Z.json`

### Omega Orchestrator

Runs, checkpoints and resumes the workflow.

| Measure | Value | Notes |
| :--- | :--- | :--- |
| Slots attempted | 7 |  |
| Slots completed | 3 |  |
| Workflow steps succeeded | 20 of 24 run |  |
| Step errors | 4 |  |
| Slot retries | 0 | Extra attempts of the same slot |
| Resumes from checkpoint | 0 |  |
| Checkpoints saved | 37 |  |

Evidence: `data/schedule-state.json`, `data/tool-journal.jsonl`, `runs/nightly-20261218T184402Z.jsonl`, `runs/nightly-20261219T114446Z.jsonl`, `runs/nightly-20261219T120837Z.jsonl`, `runs/nightly-20261219T122544Z.jsonl`, `runs/nightly-20261219T124209Z.jsonl`, `runs/nightly-20261219T124409Z.jsonl`, `runs/nightly-20261219T140719Z.jsonl`

## 3. GitHub issue intelligence

| Measure | Value | Notes |
| :--- | :--- | :--- |
| Issues discovered | 1 | Unique issues across all slots |
| Issues triaged | 1 | Issues with a verified Guardian decision |
| With duplicate candidates | 0 |  |
| Possibly related | 0 | Inferred. Text overlap below the duplicate threshold, computed by this report |
| Awaiting a human | 1 |  |

- **Categories:** bug: 1
- **Priorities:** P2: 1

### Issue #9: \[DevNight AI Test\] Login page validation error

- **Link:** https://github.com/Nihar-Shadow/Multi_Agent-Research-Engine/issues/9
- **Category and priority:** bug, P2 (confidence 0.95)
- **Proposed labels:** bug
- **Approved labels:** bug
- **Rejected labels:** None
- **Pending labels:** None
- **Latest Guardian decision:** Approved (reviewed 3 times, latest in `nightly-20261219T140719Z`). The proposal correctly identifies the issue as a bug matching the available label bug, and the rationale is well supported by the issue body.
- **Duplicate candidates:** None found
- **Possibly related (inferred):** None found
- **Awaiting a human:** Approved, but not applied because the service ran in dry-run mode.

## 4. Failures and incidents

### INC-1: API error at discover\_issues stopped slot nightly-20261218T184402Z

- **Severity:** high
- **What happened:** GitHub API error (404): Not Found - https:​//docs.github.com/rest/issues/labels\#list-labels-for-a-repository
- **When:** 2026-12-18 18:44:03 UTC
- **Impact:** 0 of 5 workflow steps completed.
- **Recovery:** Later slot succeeded. This slot never completed. A later slot (nightly-20261219T124209Z) succeeded.
- **Recommended next action (inferred):** Check the configured repository owner and name, and that the token can read that repository.
- **Evidence:** `runs/nightly-20261218T184402Z.jsonl`, `data/checkpoints/nightly-20261218T184402Z.json`, `data/schedule-state.json`

### INC-2: API error at issue\_analyst stopped slot nightly-20261219T114446Z

- **Severity:** high
- **What happened:** Model provider anthropic:claude-opus-5-5 failed: 400 {"type":"error","error":{"type":"invalid\_request\_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."},"request\_id":"req\_011CiB2XiRA6SFBhK1…
- **When:** 2026-12-19 11:44:48 UTC
- **Impact:** 1 of 5 workflow steps completed.
- **Recovery:** Later slot succeeded. This slot never completed. A later slot (nightly-20261219T124209Z) succeeded.
- **Recommended next action (inferred):** Top up the model provider account, or select another supported provider.
- **Evidence:** `runs/nightly-20261219T114446Z.jsonl`, `data/checkpoints/nightly-20261219T114446Z.json`, `data/schedule-state.json`

### INC-3: API error at issue\_analyst stopped slot nightly-20261219T120837Z

- **Severity:** high
- **What happened:** Model provider google:gemini-2.5-flash failed: 404 \[{ "error": { "code": 404, "message": "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite for the latest features and improvements. We recommend yo…
- **When:** 2026-12-19 12:08:38 UTC
- **Impact:** 1 of 5 workflow steps completed.
- **Recovery:** Later slot succeeded. This slot never completed. A later slot (nightly-20261219T124209Z) succeeded.
- **Recommended next action (inferred):** Configure a model that the provider still offers.
- **Evidence:** `runs/nightly-20261219T120837Z.jsonl`, `data/checkpoints/nightly-20261219T120837Z.json`, `data/schedule-state.json`

### INC-4: Invalid model output at execute\_safe\_actions stopped slot nightly-20261219T122544Z

- **Severity:** high
- **What happened:** Invalid recommendedLabels for issue \#9.
- **When:** 2026-12-19 12:25:48 UTC
- **Impact:** 3 of 5 workflow steps completed.
- **Recovery:** Later slot succeeded. This slot never completed. A later slot (nightly-20261219T124209Z) succeeded.
- **Recommended next action (inferred):** Compare the agent's saved output in the checkpoint with its output schema, then adjust the schema or prompt.
- **Evidence:** `runs/nightly-20261219T122544Z.jsonl`, `data/checkpoints/nightly-20261219T122544Z.json`, `data/schedule-state.json`

### INC-5: The service wrote nothing for 18 h 45 min

- **Severity:** high
- **What happened:** 7 silent periods with no proof that the service was running. 7 ended with a new service start, so the earlier process had stopped. The cause was not recorded.
- **When:** 2026-12-18 18:46:34 UTC to 2026-12-19 11:44:31 UTC (16 h 57 min); 2026-12-19 11:47:19 UTC to 2026-12-19 12:08:22 UTC (21 min); 2026-12-19 12:11:24 UTC to 2026-12-19 12:25:29 UTC (14 min); 2026-12-19 12:28:34 UTC to 2026-12-19 12:41:09 UTC (12 min); 2026-12-19 12:43:21 UTC to 2026-12-19 12:43:40 UTC (18.9 s); 2026-12-19 12:44:44 UTC to 2026-12-19 13:32:29 UTC (47 min); 2026-12-19 14:10:23 UTC to 2026-12-19 14:22:10 UTC (11 min)
- **Impact:** Continuous operation cannot be shown for these periods.
- **Recovery:** Unresolved. Records resumed after each silent period, but nothing prevents it from happening again.
- **Recommended next action (inferred):** Check whether these stops were intended, and keep the service running for overnight runs.
- **Evidence:** `runs/devnight-service.jsonl`, `data/schedule-state.json`

### INC-6: 7 service sessions ended without a recorded stop

- **Severity:** low
- **What happened:** The service log has no service.stop event where a session ended. How it ended was not recorded.
- **When:** Last events: 2026-12-18 18:46:34 UTC; 2026-12-19 11:47:19 UTC; 2026-12-19 12:11:24 UTC; 2026-12-19 12:28:34 UTC; 2026-12-19 12:43:21 UTC; 2026-12-19 12:44:44 UTC; 2026-12-19 14:10:23 UTC
- **Impact:** A clean shutdown cannot be confirmed.
- **Recovery:** Contained. State is checkpointed, so an unclean stop does not lose completed steps.
- **Recommended next action (inferred):** Stop the service with a single Ctrl+C so that it records a clean stop.
- **Evidence:** `runs/devnight-service.jsonl`

### INC-7: 3 failed slots still marked as running

- **Severity:** low
- **What happened:** The per-run state file says running, but the scheduler and checkpoint record a failure.
- **When:** 2026-12-19 11:44:48 UTC; 2026-12-19 12:08:38 UTC; 2026-12-19 12:25:48 UTC
- **Impact:** Tools that read only the state file would show the wrong status. This report uses the scheduler record.
- **Recovery:** Unresolved. The state files are unchanged.
- **Recommended next action (inferred):** Make the workflow save a failed status when a slot fails.
- **Evidence:** `data/runs/nightly-20261219T114446Z.json`, `data/runs/nightly-20261219T120837Z.json`, `data/runs/nightly-20261219T122544Z.json`

## 5. Reliability and recovery

| Measure | Value | Notes |
| :--- | :--- | :--- |
| Checkpoints | 4 failed, 3 finished | Final saved phase of each slot |
| Slots that completed all steps | 3 of 7 |  |
| Execution ledger | 3 succeeded | Dry-run actions are also recorded here |
| Omega journal | 28 records, 0 without an outcome |  |
| Steps executed twice | 0 | Journaled tool steps that succeeded more than once in the same slot |
| Duplicate actions prevented | 0 | The safeguard was not triggered in this window |
| Scheduler | idle, every 1 h 0 min | State when this report was generated |
| Scheduler checks logged | 54 |  |
| Service starts | 9 |  |
| Memory used | 114 to 303 MB | 65 samples |

## 6. Morning action plan

Priorities and actions are inferred from the evidence listed with each one.

| Priority | Action | Why | Evidence |
| :--- | :--- | :--- | :--- |
| high | Check whether these stops were intended, and keep the service running for overnight runs. | INC-5: The service wrote nothing for 18 h 45 min | `runs/devnight-service.jsonl`, `data/schedule-state.json` |
| medium | Review issue \#9 and apply the approved label (bug) if you agree. | Approved, but not applied because the service ran in dry-run mode. Priority: P2. | https://github.com/Nihar-Shadow/Multi_Agent-Research-Engine/issues/9 |
| low | Check the configured repository owner and name, and that the token can read that repository. | INC-1: API error at discover\_issues stopped slot nightly-20261218T184402Z | `runs/nightly-20261218T184402Z.jsonl`, `data/checkpoints/nightly-20261218T184402Z.json`, `data/schedule-state.json` |
| low | Top up the model provider account, or select another supported provider. | INC-2: API error at issue\_analyst stopped slot nightly-20261219T114446Z | `runs/nightly-20261219T114446Z.jsonl`, `data/checkpoints/nightly-20261219T114446Z.json`, `data/schedule-state.json` |
| low | Configure a model that the provider still offers. | INC-3: API error at issue\_analyst stopped slot nightly-20261219T120837Z | `runs/nightly-20261219T120837Z.jsonl`, `data/checkpoints/nightly-20261219T120837Z.json`, `data/schedule-state.json` |
| low | Compare the agent's saved output in the checkpoint with its output schema, then adjust the schema or prompt. | INC-4: Invalid model output at execute\_safe\_actions stopped slot nightly-20261219T122544Z | `runs/nightly-20261219T122544Z.jsonl`, `data/checkpoints/nightly-20261219T122544Z.json`, `data/schedule-state.json` |
| low | Stop the service with a single Ctrl+C so that it records a clean stop. | INC-6: 7 service sessions ended without a recorded stop | `runs/devnight-service.jsonl` |
| low | Make the workflow save a failed status when a slot fails. | INC-7: 3 failed slots still marked as running | `data/runs/nightly-20261219T114446Z.json`, `data/runs/nightly-20261219T120837Z.json`, `data/runs/nightly-20261219T122544Z.json` |

## 7. Audit trail

- **Report generated:** 2026-12-22 14:34:59 UTC
- **Run IDs:** `nightly-20261218T184402Z`, `nightly-20261219T114446Z`, `nightly-20261219T120837Z`, `nightly-20261219T122544Z`, `nightly-20261219T124209Z`, `nightly-20261219T124409Z`, `nightly-20261219T140719Z`

| Slot | Checkpoint | Saved | Workflow run | Model |
| :--- | :--- | :--- | :--- | :--- |
| `nightly-20261218T184402Z` | failed | 2026-12-18 18:44:03 UTC | `workflow_run_3e6fd262-b4b8-402e-ad72-4e9b1fccf1d3` | anthropic:claude-opus-5-5 |
| `nightly-20261219T114446Z` | failed | 2026-12-19 11:44:48 UTC | `workflow_run_0e6566f7-bc26-4c46-ab56-c46aade51102` | anthropic:claude-opus-5-5 |
| `nightly-20261219T120837Z` | failed | 2026-12-19 12:08:38 UTC | `workflow_run_e6e89548-4033-4da1-abec-ba7984e4af8f` | google:gemini-2.5-flash |
| `nightly-20261219T122544Z` | failed | 2026-12-19 12:25:48 UTC | `workflow_run_45cca185-6141-4a5f-800f-f3101c33993f` | google:gemini-3.5-flash-lite |
| `nightly-20261219T124209Z` | finished | 2026-12-19 12:42:21 UTC | `workflow_run_a47c2eb3-001c-442d-b2ff-adda8604bb09` | google:gemini-3.5-flash-lite |
| `nightly-20261219T124409Z` | finished | 2026-12-19 12:44:44 UTC | `workflow_run_c8dcd868-6f6b-4097-a522-c8d6966065b1` | google:gemini-3.5-flash-lite |
| `nightly-20261219T140719Z` | finished | 2026-12-19 14:07:23 UTC | `workflow_run_333a11f0-f06f-4c44-b79e-9cca11ab059c` | google:gemini-3.5-flash-lite |

**Data sources**

| File | State | Records |
| :--- | :--- | :--- |
| `runs/devnight-service.jsonl` | read | 158 |
| `data/schedule-state.json` | read | 1 |
| `data/idempotency-ledger.json` | read | 10 |
| `data/tool-journal.jsonl` | read | 70 |
| `data/checkpoints/nightly-20261218T184402Z.json` | read | 1 |
| `runs/nightly-20261218T184402Z.jsonl` | read | 5 |
| `data/runs/nightly-20261218T184402Z.json` | missing | 0 |
| `data/checkpoints/nightly-20261219T114446Z.json` | read | 1 |
| `runs/nightly-20261219T114446Z.jsonl` | read | 7 |
| `data/runs/nightly-20261219T114446Z.json` | read | 1 |
| `data/checkpoints/nightly-20261219T120837Z.json` | read | 1 |
| `runs/nightly-20261219T120837Z.jsonl` | read | 7 |
| `data/runs/nightly-20261219T120837Z.json` | read | 1 |
| `data/checkpoints/nightly-20261219T122544Z.json` | read | 1 |
| `runs/nightly-20261219T122544Z.jsonl` | read | 9 |
| `data/runs/nightly-20261219T122544Z.json` | read | 1 |
| `data/checkpoints/nightly-20261219T124209Z.json` | read | 1 |
| `runs/nightly-20261219T124209Z.jsonl` | read | 14 |
| `data/runs/nightly-20261219T124209Z.json` | read | 1 |
| `data/checkpoints/nightly-20261219T124409Z.json` | read | 1 |
| `runs/nightly-20261219T124409Z.jsonl` | read | 14 |
| `data/runs/nightly-20261219T124409Z.json` | read | 1 |
| `data/checkpoints/nightly-20261219T140719Z.json` | read | 1 |
| `runs/nightly-20261219T140719Z.jsonl` | read | 14 |
| `data/runs/nightly-20261219T140719Z.json` | read | 1 |

**Not recorded by DevNight AI**

- Model token usage and cost.
- Retries made inside the model provider.
- Why a process exited or stopped logging.
- Issues beyond the per-slot discovery limit.
