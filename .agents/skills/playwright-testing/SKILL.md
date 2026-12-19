---
name: playwright-testing
description: >-
  Write and run end-to-end browser tests using Playwright (microsoft/playwright).
  Use when testing web UIs, dashboards, or visual morning-report views.
---

# Skill: Playwright Testing

## Description
Establishes reliable, non-flaky E2E browser testing with Playwright for any frontend or reporting UI in DevNight AI.

## When to Use
- Testing rendered UI flows, dashboards, or interactive components in a real browser.
- Capturing screenshots or console/network diagnostics on failure.

## Required Workflow
1. Ensure Playwright and browser binaries are installed (`npx playwright install` when setting up the app).
2. Write tests using resilient user-facing locators (`getByRole`, `getByLabel`, `getByText`) rather than brittle CSS/XPath selectors.
3. Use Playwright's built-in auto-waiting assertions (`await expect(locator).toBeVisible()`) instead of arbitrary `waitForTimeout`.
4. Mock or isolate external GitHub/LLM APIs in deterministic E2E suites.
5. Run tests headless (`npx playwright test`) and inspect traces/screenshots on failure.

## Best Practices
- Keep E2E tests focused on critical user journeys; cover edge cases in faster unit/integration tests.
- Clean up test artifacts or run against isolated test state.

## Common Mistakes
- Using `page.waitForTimeout(...)` causing slow, flaky tests.
- Coupling tests to generated CSS class names.

## Verification Checklist
- [ ] Resilient locators and web-first assertions used.
- [ ] External dependencies deterministically handled.
- [ ] `npx playwright test` executed and all cases observed passing.

## Relevant References
- `references/REPOSITORIES.md` (`microsoft/playwright`)
- `.agents/rules/testing.md`
- `docs/TESTING_STRATEGY.md`
