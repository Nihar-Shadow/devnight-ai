---
name: documentation
description: >-
  Maintain accurate, concise project documentation, ADRs, and task/morning reports.
  Use when updating docs/, README.md, or designing agent report formats.
---

# Skill: Documentation

## Description
Keeps project documentation synchronized with actual verified code, decisions, and environment state.

## When to Use
- After architectural decisions, milestone completions, or environment changes.
- Designing Night Operator task reports and Quality Guardian morning reports.

## Required Workflow
1. Verify all file paths, symbol names, commands, and statuses directly against the current workspace before writing.
2. Update the exact canonical doc (`DECISIONS.md` for ADRs, `KNOWN_ISSUES.md` for blockers, `CURRENT_STATUS.md` for state) rather than duplicating info across files.
3. Keep formatting scannable (tables, checklists, clickable file links).
4. Never document unimplemented features or unrun tests as complete.

## Best Practices
- Write concise, high-signal entries with timestamps/dates.
- Link related docs rather than copying paragraphs.

## Common Mistakes
- Letting `README.md` or `ARCHITECTURE.md` drift from the actual codebase.
- Recording planned work as completed.

## Verification Checklist
- [ ] All cited paths, commands, and behaviors verified in workspace.
- [ ] Canonical doc updated without duplicating across files.
- [ ] Statuses accurately reflect verified reality.

## Relevant References
- `docs/PROJECT_CONTEXT.md`
- `docs/DECISIONS.md`
- `.agents/rules/context-management.md`
