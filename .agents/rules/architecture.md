---
description: System architecture rules for DevNight AI, Omega durability, and agent separation of duties.
---

# Architecture Rules

1. **Two-Agent Separation of Duties:**
   - **Night Operator** discovers, classifies, inspects dependencies, proposes fixes, and writes task reports.
   - **Quality Guardian** independently reviews, runs tests, checks security/SonarQube quality, approves/rejects, and writes morning reports.
   - Never collapse proposal and approval into a single unverified step.

2. **Omega Durable Execution:**
   - Long-running workflows (6+ hours) must checkpoint after every completed superstep.
   - All external side effects (GitHub labels, comments, branches, PRs) must be guarded by idempotency keys so crash recovery never duplicates work.
   - Maintain structured, timestamped execution logs for every agent action.

3. **Required Hackathon Stack:**
   - **Tirion** for AI-assisted development and Sonar Vortex integration.
   - **Omega** (`future-agi/omega`) for autonomous, crash-safe agent orchestration.
   - **SonarQube Cloud** for static analysis and quality gate enforcement.

4. **Change Discipline:**
   - Read `docs/ARCHITECTURE.md` before modifying system boundaries or data flows.
   - Record every significant architectural choice in `docs/DECISIONS.md`.
