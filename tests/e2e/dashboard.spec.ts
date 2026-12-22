import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { generateOvernightReport } from "../../src/reports/generate.js";
import { issue, NIGHT, NIGHT_NOW, SYNTHETIC_NOTICE, writeNight } from "../fixtures/overnight-fixture.js";

for (const [name, width] of [["desktop", 1280], ["mobile", 375]] as const) {
  test(`dashboard renders hostile and failed data safely at ${name} width`, async ({ page }) => {
    const dir = mkdtempSync(join(tmpdir(), "devnight-dashboard-"));
    try {
      const { htmlPath } = generateOvernightReport({
        ...writeNight(dir, {
          slots: [
            { minute: 60, fail: { step: "issue_analyst", error: "Model provider synthetic:model failed: 429 quota" } },
            { minute: 120, issues: [issue(1, { title: `<img src=x onerror="document.title='owned'"> ${"long".repeat(35)}` })] },
          ],
        }),
        ...NIGHT,
        outputDir: join(dir, "out"),
        now: NIGHT_NOW,
        syntheticNotice: SYNTHETIC_NOTICE,
      });
      const requests: string[] = [];
      page.on("request", (r) => requests.push(r.url()));
      await page.setViewportSize({ width, height: 800 });
      await page.goto(pathToFileURL(htmlPath).href);

      await expect(page.getByText("1 of 2 slots succeeded").first()).toBeVisible();
      await expect(page.getByText(SYNTHETIC_NOTICE)).toBeVisible();
      await expect(page.getByRole("heading", { name: "Failures and incidents" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Morning action plan" })).toBeVisible();
      await expect(page).toHaveTitle(/overnight report/);
      expect(await page.locator("img, script").count()).toBe(0);
      expect(requests).toHaveLength(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
