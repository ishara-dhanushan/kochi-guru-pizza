// e2e/menu.spec.ts
import { test, expect } from "../fixtures/menu";
import {
  clickListTargetAndReadPosition,
  expectRestoredPosition,
  readSavedRestoration,
  scrollToListTarget
} from "../helpers/scrollRestoration";

test.describe("Menu browsing browser workflows", () => {
  test("should filter seeded menu items through search", async ({
    page,
    menuItem
  }) => {
    await page.goto("/menu");

    // Confirm that the product created through the real API reaches the public menu.
    const heading = page.getByRole("heading", {
      name: menuItem.name,
      exact: true
    });

    await expect(heading).toBeVisible();

    const search = page.getByPlaceholder("Search menu items...");

    await search.fill(menuItem.name);

    await expect(heading).toBeVisible();

    // An unmatched query should show the empty-result state.
    await search.fill(`unknown-${menuItem.id}`);

    await expect(page.getByText("No items found")).toBeVisible();

    await search.clear();

    await expect(heading).toBeVisible();
  });

  test("should update visible prices when pizza sizes change", async ({
    page,
    menuItem
  }) => {
    await page.goto("/menu");

    // Scope the price and size assertions to the seeded product card.
    const card = page.locator("div.group").filter({
      has: page.getByRole("heading", {
        name: menuItem.name,
        exact: true
      })
    });

    await expect(card).toBeVisible();

    const sizeSelect = card.getByRole("combobox", {
      name: `Size for ${menuItem.name}`
    });

    // Wait until the hydrated size selector is interactive.
    await expect(sizeSelect).toBeEnabled();

    // The existing menu component selects the large variant by default.
    await expect(sizeSelect).toHaveValue("large");

    await expect(card.getByText("Rs. 1,900", { exact: true })).toBeVisible();

    await sizeSelect.selectOption("medium");

    await expect(sizeSelect).toHaveValue("medium");
    await expect(card.getByText("Rs. 1,450", { exact: true })).toBeVisible();

    await sizeSelect.selectOption("small");

    await expect(sizeSelect).toHaveValue("small");
    await expect(card.getByText("Rs. 1,000", { exact: true })).toBeVisible();
  });
});

test.describe("Public menu scroll and filter restoration", () => {
  test.describe.configure({ timeout: 120_000 });

  const viewports = [
    { name: "desktop", width: 1280, height: 720 },
    { name: "tablet", width: 820, height: 700 },
    { name: "mobile", width: 390, height: 640 }
  ];

  for (const { name, width, height } of viewports) {
    test(`should restore the filtered menu after details on ${name}`, async ({
      page,
      restorationMenu
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto("/menu");
      const item = restorationMenu.pizzas[restorationMenu.pizzas.length - 1];
      // Wait for hydration before interacting with client-owned list filters.
      await expect(
        page.getByRole("combobox", { name: `Size for ${item.name}` })
      ).toBeEnabled();
      const search = page.getByPlaceholder("Search menu items...");
      await search.fill(restorationMenu.query);
      const pasta = page.getByRole("heading", {
        name: restorationMenu.pasta.name,
        exact: true
      });
      await expect(pasta).toBeVisible();
      await page.getByRole("button", { name: /^Pizza\s+\d+$/ }).click();
      await expect(pasta).toHaveCount(0);
      const heading = page.getByRole("heading", {
        name: item.name,
        exact: true
      });
      const link = page
        .getByRole("link", { name: item.name, exact: true })
        .filter({
          has: heading
        });
      const before = await clickListTargetAndReadPosition(page, link);
      await expect(page).toHaveURL(new RegExp(`/menu/${item.id}$`));
      await expect
        .poll(() => readSavedRestoration(page))
        .toMatchObject({
          listPath: "/menu",
          childPath: `/menu/${item.id}`,
          filters: { category: "pizza", search: restorationMenu.query },
          ownerId: null
        });
      const record = await readSavedRestoration(page);
      expect(record).not.toBeNull();
      expect(Math.abs(record!.scrollY - before)).toBeLessThanOrEqual(20);

      await page.getByRole("link", { name: "Back to Menu" }).click();
      await expect(page).toHaveURL(/\/menu$/);
      await expect(search).toHaveValue(restorationMenu.query);
      await expect(heading).toBeVisible();
      await expect(pasta).toHaveCount(0);
      await expectRestoredPosition(page, record!.scrollY);

      if (name === "desktop") {
        // A fresh detail visit and native Back/Forward use the actual history.
        const beforeBack = await clickListTargetAndReadPosition(page, link);
        await expect(page).toHaveURL(new RegExp(`/menu/${item.id}$`));
        const backRecord = await readSavedRestoration(page);
        expect(backRecord).not.toBeNull();
        expect(Math.abs(backRecord!.scrollY - beforeBack)).toBeLessThanOrEqual(
          20
        );
        await page.goBack();
        await expect(page).toHaveURL(/\/menu$/);
        await expect(search).toHaveValue(restorationMenu.query);
        await expectRestoredPosition(page, backRecord!.scrollY);
        await page.goForward();
        await expect(page).toHaveURL(new RegExp(`/menu/${item.id}$`));
        await expect
          .poll(() => readSavedRestoration(page))
          .toMatchObject({
            childPath: `/menu/${item.id}`,
            filters: { category: "pizza", search: restorationMenu.query }
          });
        await page.getByRole("link", { name: "Back to Menu" }).click();
        await expect(page).toHaveURL(/\/menu$/);
        await expect(search).toHaveValue(restorationMenu.query);
        await expect.poll(() => readSavedRestoration(page)).toBeNull();
      }
    });
  }

  test("should discard a saved record on unrelated navigation and reset filters", async ({
    page,
    menuItem
  }) => {
    await page.goto("/menu");
    const search = page.getByPlaceholder("Search menu items...");
    await expect(
      page.getByRole("combobox", { name: `Size for ${menuItem.name}` })
    ).toBeEnabled();
    await search.fill(menuItem.name);
    const link = page
      .getByRole("link", { name: menuItem.name, exact: true })
      .filter({
        has: page.getByRole("heading", { name: menuItem.name, exact: true })
      });
    await scrollToListTarget(page, link);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/menu/${menuItem.id}$`));
    await expect.poll(() => readSavedRestoration(page)).not.toBeNull();
    await page
      .locator("footer")
      .getByRole("link", { name: "Contact", exact: true })
      .click();
    await expect(page).toHaveURL(/\/contact$/);
    await expect.poll(() => readSavedRestoration(page)).toBeNull();
    await page
      .locator("header")
      .getByRole("link", { name: "Menu", exact: true })
      .click();
    await expect(page).toHaveURL(/\/menu$/);
    await expect(search).toHaveValue("");
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeLessThanOrEqual(10);

    await page
      .locator("footer")
      .getByRole("link", { name: "About Us", exact: true })
      .click();
    await expect(page).toHaveURL(/\/about$/);
    await page
      .locator("header")
      .getByRole("link", { name: "Menu", exact: true })
      .click();
    await expect(page).toHaveURL(/\/menu$/);
    await expect(search).toHaveValue("");
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeLessThanOrEqual(10);
  });

  test("should open an unfiltered menu from a directly visited item", async ({
    page,
    menuItem
  }) => {
    await page.goto(`/menu/${menuItem.id}`);
    await expect.poll(() => readSavedRestoration(page)).toBeNull();
    await page.getByRole("link", { name: "Back to Menu" }).click();
    await expect(page).toHaveURL(/\/menu$/);
    await expect(page.getByPlaceholder("Search menu items...")).toHaveValue("");
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeLessThanOrEqual(10);
    await expect.poll(() => readSavedRestoration(page)).toBeNull();
  });
});
