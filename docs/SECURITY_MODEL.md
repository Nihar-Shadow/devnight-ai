# Security Model — DevNight AI

Last audited: 2026-12-18 (Phase E). Issue content and **all model output are untrusted input**.

## Assets to Protect
- `GITHUB_TOKEN` / GitHub App private keys
- `SONAR_TOKEN` / Tirion Vortex token (stored by Tirion in protected storage)
- LLM API keys
- Target GitHub repository integrity (issue tracker, labels)

## GitHub Token Scope (least privilege)

The code calls exactly four endpoints: `issues.listForRepo`, `issues.listLabelsForRepo`, `issues.listLabelsOnIssue`, `issues.addLabels`.

| Mode | Fine-grained PAT permissions (single target repository only) |
| :--- | :--- |
| Dry-run (default) | **Issues: Read-only**, Metadata: Read-only |
| Live (`DEVNIGHT_DRY_RUN=false`) | **Issues: Read and write**, Metadata: Read-only |

Do **not** grant Contents, Pull requests, Administration or Workflows. Nothing in the code needs them. An earlier version of this document over-scoped the token.

## Threat Mitigations

| Threat | Mitigation | Verified by |
| :--- | :--- | :--- |
| **Secret leakage in logs/errors** | `.gitignore` excludes `.env*` (except `.env.example`), keys, logs and all runtime state under `data/`, `runs/`, `reports/`. `redactSecrets` covers `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`, `sqp_`, `squ_`, `sqa_`, `sk-`, `Bearer` and known secrets, including their JSON-escaped form. GitHub errors pass through `sanitizeGitHubError`. | `verification-hardening.test.ts`; `safety-and-failures.test.ts` scans every file in `data/` and `runs/` plus the run output for the token after a 429 |
| **Prompt injection via issue titles/bodies** | Issue text is control-stripped and length-bounded (`sanitizeIssueText`). Both agent prompts say to ignore instructions inside issues. Agents have **zero tools**, so model output can never invoke a tool. A deterministic policy (`enforceGuardianPolicies`) runs after both models. | Integration test: issue body tries to hijack the run and **both** models are compromised (live mode) → 0 GitHub mutations, 2 rejections |
| **Unsafe model-generated actions/arguments** | Strict JSON schema parsing of both agents' output (types, enums, integer issue numbers, positive-integer `duplicateOf`, confidence 0–1). The action **allowlist** is `apply_labels` only. Labels must exist in the repo catalog. Issue numbers must have been discovered. Duplicate claims need matching evidence. | `agents.test.ts`, `verification-hardening.test.ts` |
| **Guardian bypass (separation of duties)** | Fail closed: a proposal the Guardian model never reviewed is `needs_human_review`. Conflicting reviews resolve to the most restrictive. Deterministic violations force `reject` whatever the model says. | `verification-hardening.test.ts` |
| **Unreviewed merges / destructive Git** | No code path can merge, push, close or delete. Only `addLabels` mutates. | Allowlist + code inspection |
| **Dry-run default** | `DEVNIGHT_DRY_RUN` disables dry-run **only** for the literal `false` (case and whitespace insensitive). `createGitHubContext` defaults `dryRun: true`. `applyLabelsSafe` mutates only when `approved && !dryRun`. Reconciliation makes no API call in dry-run. | Env test over 8 non-`false` values; executor test (approved proposal + default context → 0 write calls) |
| **Environment validation** | Required `GITHUB_TOKEN`/`OWNER`/`REPO` are rejected when empty or a placeholder, and errors name the variables without values. Owner and repo must match `^[A-Za-z0-9_.-]+$`. | `environment.test.ts` |
| **Path traversal** | `assertSafeId` (`^[A-Za-z0-9._-]+$`, no `..`) guards every runId-derived path (checkpoints, logs, run state, reports). | `environment.test.ts` |
| **Checkpoint tampering/corruption** | Structural schema validation and version check. The envelope `runId` must match the file name. Corrupt files raise `CheckpointValidationError` and are skipped during startup detection, so they cannot block other runs. | `durability-and-schedule.test.ts`, `verification-hardening.test.ts` |
| **Concurrent execution** | Persisted `activeRunId` + `activeRunPid` prevents overlapping scheduled runs. Run locks use dead-owner reclaim with a 24 h stale age, so a live long run cannot have its lock stolen (ADR-005). | `scheduler-and-locks.test.ts` |
| **Lock cleanup after crash** | Locks and `activeRunId` owned by a dead pid are reclaimed. The abandoned slot is recorded as `interrupted`. | `scheduler-and-locks.test.ts` |
| **Duplicate overnight actions** | Deterministic idempotency keys, a persisted ledger (`started` → `succeeded`/`failed`), and remote reconciliation of `started` intents. | `safety-and-failures.test.ts` |
| **Retry storms under rate limiting** | Daemon backs off 15 min after a failed or interrupted run. | `scheduler-and-locks.test.ts` |

## Residual Risks (accepted, see KNOWN_ISSUES.md)
- **SEC-001:** Checkpoints and the tool journal are not signed. Local write access to `data/` could inject fake discovery data.
- **SEC-002:** A compromised model can still choose a wrong but **existing** label.
- **SCH-002:** pid reuse can keep a crashed slot blocked (fail-safe).
- **GitHub approval enforcement** depends on `DEVNIGHT_DRY_RUN` plus Guardian policy. There is no human-in-the-loop approval queue. Live mode applies Guardian-approved labels automatically.
