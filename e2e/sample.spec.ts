import { expect, test } from "@playwright/test";
import { horizontalOverflow, watchConsole } from "./helpers";

/** A judge or a curious visitor: no account yet, no Razorpay, three clicks to a full shop. */
test.use({ storageState: { cookies: [], origins: [] } });

for (const width of [1440, 390]) {
  test(`a new person explores a sample shop without Razorpay at ${width} px`, async ({ page }) => {
    const console = watchConsole(page);
    await page.setViewportSize({ width, height: 860 });
    await page.goto("/login?new=1");
    if (!(await page.getByLabel("Your name").isVisible())) await page.getByRole("button", { name: /create|new account|sign up/i }).first().click();
    await page.getByLabel("Your name").fill("Judge");
    await page.getByLabel("Email").fill(`judge-${width}-${Date.now()}@check.example`);
    await page.getByLabel("Password").fill("a-long-test-password");
    await page.locator("form button[type=submit]").click();
    await expect(page).toHaveURL(/\/onboarding$/);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: "Explore with sample data" }).click();

    await expect(page.getByTestId("sample-banner")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("money-calendar")).toContainText("Verma Sweets");
    await expect(page.getByText("Did the money arrive? Khanna Tailors", { exact: false })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.goto("/ledger");
    await expect(page.getByTestId("sample-banner")).toBeVisible();
    await expect(page.getByText("Iyer Caterers").filter({ visible: true }).first()).toBeVisible();
    console.check();
  });
}
