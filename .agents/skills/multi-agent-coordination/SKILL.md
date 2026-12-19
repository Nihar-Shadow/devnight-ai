---
name: multi-agent-coordination
description: >-
  Coordinate handoffs, policies, and contracts between Night Operator and Quality Guardian.
  Use when designing inter-agent messages, approval gates, or escalation flows.
---

# Skill: Multi-Agent Coordination

## Description
Defines safe, auditable handoffs between Night Operator (proposer) and Quality Guardian (reviewer/approver) modeled on Omega's triage/handoff patterns.

## When to Use
- Designing schemas for task proposals, review verdicts, or morning/task reports.
- Configuring handoff policies and approval/rejection guardrails.

## Required Workflow
1. Define strict, versioned JSON/TypeScript schemas for handoff payloads (issue context, proposed patch, test results, risk level).
2. Enforce separation of duties: Night Operator cannot approve or merge its own proposals.
3. Configure explicit handoff policies (e.g., `requireApproval` / rejection gates for security-sensitive or failing changes).
4. Log every handoff with timestamp, correlation/run ID, and agent identity.
5. Ensure Quality Guardian's rejection produces actionable feedback without mutating protected branches.

## Best Practices
- Keep handoff payloads minimal and self-contained so either agent can resume after a crash.
- Include idempotency/correlation IDs in every handoff record.

## Common Mistakes
- Sharing mutable global state between agents without locking or step boundaries.
- Allowing Night Operator to bypass Quality Guardian on "trivial" changes.

## Verification Checklist
- [ ] Handoff schema validated at both sender and receiver.
- [ ] Separation of duties enforced.
- [ ] Rejection path tested end-to-end.
- [ ] Handoffs logged with correlation IDs.

## Relevant References
- `.agents/rules/architecture.md`
- `references/REPOSITORIES.md` (Omega `45-triage-desk`)
- `docs/ARCHITECTURE.md`
