import { test, expect } from "@playwright/test";

test("playwright smoke check renders inline HTML", async ({ page }) => {
  await page.setContent("<h1>DevNight AI</h1><p>Phase 1 Ready</p>");
  await expect(page.getByRole("heading", { name: "DevNight AI" })).toBeVisible();
});
