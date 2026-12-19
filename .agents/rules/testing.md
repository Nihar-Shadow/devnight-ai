---
description: Testing standards covering TDD, Playwright, crash recovery, and honest verification.
---

# Testing Rules

1. **Test-Driven Workflow:**
   - Write or update tests before or alongside implementation changes.
   - Cover happy paths, edge cases, invalid inputs, and failure/retry paths.

2. **Required Verification Layers:**
   - **Unit Tests:** Pure logic, classifiers, idempotency key generation, report formatters.
   - **Integration Tests:** GitHub API (mocked/sandboxed), Omega workflow checkpoints.
   - **Durability / Crash-Recovery Tests:** Simulate interruption (`SIGKILL` / restart) mid-workflow and verify resumption without duplicate side effects.
   - **E2E / UI Tests:** Playwright for any dashboard or web UI components.
   - **Static Analysis:** Linting and SonarQube Cloud quality gate checks.

3. **Verification Honesty:**
   - Never claim a test or check passed unless you executed it after the final edit and observed all assertions pass.
   - Clearly distinguish mocked/filtered runs from full live runs.
