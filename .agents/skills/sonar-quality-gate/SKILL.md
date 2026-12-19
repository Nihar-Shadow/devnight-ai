---
name: sonar-quality-gate
description: >-
  Configure and run SonarQube Cloud and Tirion Sonar Vortex quality/security checks.
  Use when setting up static analysis, verifying code quality gates, or reviewing Sonar findings.
---

# Skill: Sonar Quality Gate

## Description
Integrates SonarQube Cloud (`sonar-project.properties`) and Tirion (`tirion vortex`) into the Quality Guardian and CI verification loop.

## When to Use
- Configuring static analysis for DevNight AI.
- Running quality/security checks before approving changes or completing a milestone.

## Required Workflow
1. Ensure `sonar-project.properties` is configured with `sonar.projectKey`, `sonar.organization`, `sonar.host.url=https://sonarcloud.io`, and accurate `sonar.sources` / `sonar.tests` paths.
2. Authenticate via environment variables (`SONAR_TOKEN` or `TIRION_VORTEX_TOKEN`)—never commit tokens.
3. Verify Tirion Vortex status (`tirion vortex status`) or run `sonar-scanner` when installed.
4. Inspect any reported bugs, vulnerabilities, security hotspots, or code smells.
5. Quality Guardian must reject changes that fail the SonarQube Quality Gate.

## Best Practices
- Exclude generated artifacts (`node_modules`, `dist`, coverage outputs) in `sonar-project.properties`.
- Fix root causes of Sonar findings rather than suppressing rules indiscriminately.

## Common Mistakes
- Committing `sonar.login` or `SONAR_TOKEN` into `sonar-project.properties`.
- Assuming SonarQube Cloud passed without running a scan or checking Vortex status.

## Verification Checklist
- [ ] `sonar-project.properties` has no secrets and accurate source/test paths.
- [ ] `tirion vortex status` / `sonar-scanner` verified.
- [ ] Quality Gate status checked and reported honestly.

## Relevant References
- `docs/ENVIRONMENT_SETUP.md`
- `docs/SECURITY_MODEL.md`
- `.agents/rules/architecture.md`
