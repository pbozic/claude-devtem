// Quality gates: accessibility (axe, WCAG 2.2 AA), no console errors, visual snapshot per page and viewport.
// Run: npx playwright test tests/quality   (BASE_URL defaults to http://localhost:8080)
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:8080";
const PAGES = ["/"]; // key pages, from docs/03-design-specification.md page inventory
const VIEWPORTS = { mobile: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } };

for (const path of PAGES) {
  for (const [name, viewport] of Object.entries(VIEWPORTS)) {
    test(`${path} @${name}`, async ({ page }) => {
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      await page.setViewportSize(viewport);
      await page.goto(BASE + path, { waitUntil: "networkidle" });

      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      expect(axe.violations.map((v) => `${v.id}: ${v.nodes.length} node(s)`)).toEqual([]);

      expect(errors).toEqual([]);

      await expect(page).toHaveScreenshot(`${path.replace(/\W+/g, "_") || "home"}-${name}.png`, { fullPage: true, maxDiffPixelRatio: 0.02 });
    });
  }
}
