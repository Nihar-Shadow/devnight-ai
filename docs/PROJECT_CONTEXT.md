# Project Context — DevNight AI

## Overview
- **Project Name:** DevNight AI
- **Hackathon Challenge:** Night Shift — Your Agents Take the Night Shift
- **Objective:** Build a team of autonomous AI agents that independently perform repetitive developer tasks overnight.
- **Proposed Application:** An autonomous GitHub maintenance platform with two cooperating agents (**Night Operator** and **Quality Guardian**) running on **Omega**.

## Cooperating Agents

### Agent 1 — Night Operator
- Discover new GitHub issues.
- Classify and label issues.
- Detect duplicate issues.
- Inspect outdated dependencies.
- Propose code fixes.
- Generate task reports.

### Agent 2 — Quality Guardian
- Independently review proposed changes.
- Execute automated tests.
- Check security and code quality.
- Reject unsafe changes.
- Approve safe operations.
- Generate a morning report.

## Omega Runtime Requirements
- Run agents for at least **6 hours** continuously.
- Maintain **persistent checkpoints** after completed supersteps.
- **Recover** after process interruption (`SIGKILL` / restart).
- **Resume** from the last completed step.
- **Prevent duplicate operations** (idempotency).
- Maintain **timestamped execution logs**.

## Required Hackathon Technologies
1. **Tirion** — AI-assisted development and Sonar Vortex integration.
2. **Omega** (`future-agi/omega`) — Autonomous, crash-safe agent execution.
3. **SonarQube Cloud** — Code quality, security hotspots, and quality gate verification.

## Constraints & Non-Negotiables
- Never silently change agreed requirements.
- Never claim a test passed unless executed after the final edit.
- Never commit secrets or auto-merge pull requests.
- Current Phase: **Environment Setup Complete** — application code must NOT be written until explicit user approval.
