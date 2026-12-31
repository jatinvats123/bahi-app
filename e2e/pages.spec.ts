import { expect, test } from "@playwright/test";
import { horizontalOverflow, watchConsole } from "./helpers";

const PAGES = [
  { path: "/", heading: "What should I do?" },
  { path: "/ledger", heading: "Ledger" },
  { path: "/activity", heading: "Activity" },
  { path: "/trust", heading: "Trust" },
  { path: "/settings", heading: "Settings" },
  { path: "/status", heading: "Status" },
];

test.describe("every page", () => {
  for (const p of PAGES) {
    test(`${p.path} loads with zero console errors`, async ({ page }) => {
      const console = watchConsole(page);
      await page.goto(p.path);
      await expect(page.getByRole("heading", { level: 1, name: p.heading })).toBeVisible();
      await page.waitForLoadState("networkidle");
      console.check();
    });
  }

  test("a run replay page loads with zero console errors", async ({ page }) => {
    const console = watchConsole(page);
    await page.goto("/activity");
    const first = page.getByRole("link", { name: "Watch the replay" }).first();
    await first.click();
    await expect(page).toHaveURL(/\/activity\/.+/);
    await expect(page.locator("#run-title")).toBeVisible();
    await page.waitForLoadState("networkidle");
    console.check();
  });

  test("mode badges say mock data and recorded runs", async ({ page }) => {
    await page.goto("/");
    const sidebar = page.locator("aside").first();
    await expect(sidebar.getByText("Mock data")).toBeVisible();
    await expect(sidebar.getByText("Recorded", { exact: true })).toBeVisible();
  });
});

test.describe("mobile 360 px", () => {
  test.use({ viewport: { width: 360, height: 844 }, hasTouch: true, isMobile: true });

  test("bottom bar navigates between pages", async ({ page }) => {
    await page.goto("/");
    const bar = page.getByRole("navigation", { name: "Main" }).last();
    await expect(bar).toBeVisible();
    await bar.getByRole("link", { name: /Ledger/ }).click();
    await expect(page).toHaveURL(/\/ledger$/);
    await expect(page.getByRole("heading", { level: 1, name: "Ledger" })).toBeVisible();
    await bar.getByRole("link", { name: /Activity/ }).click();
    await expect(page).toHaveURL(/\/activity$/);
    await bar.getByRole("link", { name: /Settings/ }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await bar.getByRole("link", { name: /Command/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "What should I do?" })).toBeVisible();
  });

  for (const path of ["/", "/ledger", "/activity", "/trust", "/settings", "/pricing", "/status", "/attack"]) {
    test(`${path} has no horizontal overflow`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    });
  }

  test("a finished run has no horizontal overflow", async ({ page }) => {
    await page.goto("/?demo=S2");
    await expect(page.getByTestId("run-stamp").locator("[data-stamp=approved]")).toBeVisible({ timeout: 30_000 });
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
});

test.describe("ledger", () => {
  test("status filters and search narrow the rows", async ({ page }) => {
    await page.goto("/ledger");
    const rows = page.locator("table tbody tr");
    const all = await rows.count();
    expect(all).toBeGreaterThan(3);

    const filters = page.getByRole("group", { name: "Status filter" });
    await filters.getByRole("button", { name: /^Late/ }).click();
    await expect(filters.getByRole("button", { name: /^Late/ })).toHaveAttribute("aria-pressed", "true");
    const late = await rows.count();
    expect(late).toBeGreaterThan(0);
    expect(late).toBeLessThan(all);
    for (const status of await rows.locator("td:nth-child(5)").allInnerTexts()) expect(status).toMatch(/Late/);

    await filters.getByRole("button", { name: /^All/ }).click();
    await page.getByLabel("Search", { exact: true }).fill("Sharma");
    await expect(rows.first()).toContainText("Sharma");
    for (const client of await rows.locator("td:nth-child(2)").allInnerTexts()) expect(client).toMatch(/Sharma/);

    await page.getByLabel("Search", { exact: true }).fill("no such client");
    await expect(rows).toHaveCount(0);
    await expect(page.getByText(/no invoice|nothing/i).first()).toBeVisible();
  });
});

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const width of [1440, 360]) {
    test(`the landing page at ${width} px leads to the demo and the attack lab`, async ({ page }) => {
      const console = watchConsole(page);
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Get paid. Skip the chasing.");
      await expect(page.getByRole("link", { name: "Try the live demo" })).toHaveAttribute("href", "/live");
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
      await page.getByRole("button", { name: "Pause the animation" }).click();
      await expect(page.getByRole("button", { name: "Play the animation" })).toBeVisible();
      await page.getByRole("link", { name: "Send it a fake refund" }).click();
      await expect(page).toHaveURL(/\/attack$/);
      console.check();
    });
  }

  test("every link on the landing page opens the page it names", async ({ page }) => {
    await page.goto("/");
    const hrefs = await page.locator('a[href^="/"]').evaluateAll((links) => [...new Set(links.map((a) => a.getAttribute("href")!))]);
    expect(hrefs).toContain("/live");
    for (const href of hrefs) {
      await page.goto(href);
      expect(new URL(page.url()).pathname, href).toBe(href);
    }
  });
});

test.describe("shell", () => {
  test("theme toggle flips light and dark, and remembers it", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/ledger");
    const html = page.locator("html");
    const before = await html.getAttribute("data-theme");
    await page.locator("aside").first().getByRole("button", { name: "Switch between light and dark" }).click();
    const after = await html.getAttribute("data-theme");
    expect(after).not.toBe(before);
    await page.reload();
    await expect(html).toHaveAttribute("data-theme", after ?? "");
  });

  test("offline banner appears and clears", async ({ page, context }) => {
    await page.goto("/ledger");
    await context.setOffline(true);
    await expect(page.getByTestId("offline-banner")).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByTestId("offline-banner")).toBeHidden();
  });
});
