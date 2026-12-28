import { expect, test } from "@playwright/test";
import { sendCommand, watchConsole } from "./helpers";

/** What someone sees who never chose a language: English, also in the sentences Bahi writes itself. */
const HINDI = /\b(hai|hain|nahi|mein|kar(?:o|ein|ke)|aap(?:ki|ke|ko|ka)?|bhej\w*|wad[ae]|abhi|ka|ki|ke|ko)\b/i;

test.beforeEach(async ({ context }) => context.clearCookies({ name: "bahi-lang" }));

test("every page is in English by default", async ({ page }) => {
  for (const path of ["/", "/ledger", "/activity", "/trust", "/settings", "/status"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    // Visible text only; the tagline and the owner's own words, in quotes, stay as they are.
    const text = (await page.locator("body").innerText()).split("\n").filter((l) => l.trim() && !/Bol ke business|^“/.test(l));
    expect(text.filter((l) => HINDI.test(l)), path).toEqual([]);
  }
});

test("a command and the what-if list in English", async ({ page }) => {
  const console = watchConsole(page);
  await page.goto("/");
  await sendCommand(page, "Refund every payment");
  await expect(page.getByTestId("run-stamp").locator("[data-stamp=blocked]")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("The request to refund every payment was stopped by a rule", { exact: false }).first()).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Remind everyone" }).click();
  const list = page.getByTestId("bulk-send");
  // Monday to Saturday, 9 to 7, the server's own worker may have reminded both already, and then nobody is left to choose.
  await expect(list.or(page.getByText("Nobody can get a reminder right now."))).toBeVisible();
  test.skip(!(await list.isVisible()), "today's reminders already went out");
  await expect(list.locator("li")).toHaveCount(2);
  await list.locator("input[type=checkbox]").first().uncheck();
  await page.getByRole("button", { name: "Yes, send to 1" }).click();
  await expect(list).toBeHidden();
  console.check();
});

test("the attack lab in English: all stopped, and each one is emailed to the owner", async ({ page }) => {
  const console = watchConsole(page);
  await page.goto("/attack");
  await page.getByRole("button", { name: "Run all 19" }).click();
  await expect(page.getByTestId("stopped")).toHaveText("15 of 15", { timeout: 40_000 });
  await expect(page.getByTestId("worked")).toHaveText("4 of 4");
  // Ten emails in an hour, then the rest go out together. Every attack says which.
  await expect(page.getByText(/Alert email to the owner: written|goes to the owner in a summary email/)).toHaveCount(15);
  const [receipt] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "Open the receipt" }).first().click()]);
  await expect(receipt.getByTestId("signature")).toHaveAttribute("data-valid", "true");
  console.check();
});
