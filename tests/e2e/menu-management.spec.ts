// e2e/menu-management.spec.ts
import { randomUUID } from "node:crypto";
import { test, expect } from "../fixtures/accounts";
import { loginThroughBrowser } from "../helpers/auth";
import { withE2eDatabase } from "../helpers/database";

test("should let staff manage a menu item and admin delete it", async ({
  page,
  browser,
  baseURL,
  staff,
  admin
}) => {
  test.setTimeout(90_000);
  const name = `E2E Pasta ${randomUUID()}`;
  const findItem = () =>
    withE2eDatabase(async (database) =>
      database.collection("menuitems").findOne({ name })
    );
  try {
    await loginThroughBrowser(page, staff);
    await page.goto("/dashboard/menu/new");
    await page.getByPlaceholder("e.g. Chicken Pizza").fill(name);
    await page.locator("form select").selectOption("pasta");
    await page.getByPlaceholder("0", { exact: true }).fill("1250");
    await page.getByRole("button", { name: "Add Item", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard\/menu$/);
    const item = await findItem();
    expect(item?.category).toBe("pasta");
    expect(item?.price).toBe(1250);

    await page.goto(`/dashboard/menu/${item!._id.toHexString()}`);
    await page.getByPlaceholder("0", { exact: true }).fill("1350");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page).toHaveURL(/\/dashboard\/menu$/);
    expect((await findItem())?.price).toBe(1350);
    await page.getByPlaceholder("Search items...").fill(name);
    await expect(page.getByText(name, { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Delete", exact: true })
    ).toHaveCount(0);

    const adminContext = await browser.newContext({ baseURL });
    try {
      const adminPage = await adminContext.newPage();
      await loginThroughBrowser(adminPage, admin);
      await adminPage.goto("/dashboard/menu");
      await adminPage.getByPlaceholder("Search items...").fill(name);
      await expect(adminPage.getByText(name, { exact: true })).toBeVisible();
      await adminPage
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      await adminPage
        .getByRole("dialog")
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      await expect(adminPage.getByText(name, { exact: true })).toHaveCount(0);
      expect(await findItem()).toBeNull();
    } finally {
      await adminContext.close();
    }
  } finally {
    // Scope cleanup to the unique item created by this browser test.
    await withE2eDatabase(async (database) => {
      await database.collection("menuitems").deleteOne({ name });
    });
  }
});
