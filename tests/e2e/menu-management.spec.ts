// e2e/menu-management.spec.ts
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/menu";
import { loginThroughBrowser, getAccountToken } from "../helpers/auth";
import { localAPI } from "../config/endpoints";
import {
  clickListTargetAndReadPosition,
  expectRestoredPosition,
  readSavedRestoration,
  scrollToListTarget
} from "../helpers/scrollRestoration";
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

function managementFilters(page: Page) {
  const list = page.locator('[data-scroll-restoration-list="/dashboard/menu"]');
  return {
    list,
    search: list.getByPlaceholder("Search items..."),
    category: list.getByRole("combobox").filter({
      has: page.locator('option[value="pizza"]')
    }),
    availability: list.getByRole("combobox").filter({
      has: page.locator('option[value="unavailable"]')
    })
  };
}

async function filterManagementList(page: Page, query: string) {
  const filters = managementFilters(page);
  await expect(filters.list).toHaveAttribute(
    "data-scroll-restoration",
    "ready"
  );
  await filters.search.fill(query);
  await filters.category.selectOption("pizza");
  await filters.availability.selectOption("available");
  return filters;
}

function editButton(page: Page, name: string) {
  return page
    .locator("div.group")
    .filter({
      has: page.getByRole("heading", { name, exact: true })
    })
    .getByRole("button", { name: "Edit", exact: true });
}

test.describe("Dashboard menu scroll and filter restoration", () => {
  test.describe.configure({ timeout: 120_000 });

  test("should restore after cancel and wait for the delayed real menu response", async ({
    page,
    staff,
    restorationMenu
  }) => {
    await page.setViewportSize({ width: 1100, height: 520 });
    await loginThroughBrowser(page, staff);
    await page.goto("/dashboard/menu");
    const filters = await filterManagementList(page, restorationMenu.query);
    const item = restorationMenu.pizzas[restorationMenu.pizzas.length - 1];
    const edit = editButton(page, item.name);
    const before = await clickListTargetAndReadPosition(page, edit);
    await expect(page).toHaveURL(new RegExp(`/dashboard/menu/${item.id}$`));
    await expect(
      page.getByRole("heading", { name: "Edit Menu Item" })
    ).toBeVisible();
    const saved = await readSavedRestoration(page);
    expect(saved).toMatchObject({
      ownerId: staff.id,
      filters: {
        category: "pizza",
        search: restorationMenu.query,
        availability: "available"
      }
    });
    expect(Math.abs(saved!.scrollY - before)).toBeLessThanOrEqual(20);

    // Gate only the actual list GET; its real response is not stubbed.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const routePattern = "**/v1/menu";
    await page.route(routePattern, async (route) => {
      if (route.request().method() === "GET") await gate;
      await route.continue();
    });
    try {
      await page.getByRole("link", { name: "Cancel", exact: true }).click();
      await expect(page).toHaveURL(/\/dashboard\/menu$/);
      await expect(filters.list).toHaveAttribute(
        "data-scroll-restoration",
        "loading"
      );
      await expect(
        page.getByText("Loading menu items...", { exact: true })
      ).toBeVisible();
      expect(await readSavedRestoration(page)).toEqual(saved);
    } finally {
      release();
    }
    await expect(filters.list).toHaveAttribute(
      "data-scroll-restoration",
      "ready"
    );
    await page.unroute(routePattern);
    await expect(filters.search).toHaveValue(restorationMenu.query);
    await expect(filters.category).toHaveValue("pizza");
    await expect(filters.availability).toHaveValue("available");
    await expect(
      page.getByRole("heading", {
        name: restorationMenu.pasta.name,
        exact: true
      })
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", {
        name: restorationMenu.unavailable.name,
        exact: true
      })
    ).toHaveCount(0);
    await expectRestoredPosition(page, saved!.scrollY);

    // A background refresh keeps the ready list mounted and must not recreate
    // the consumed restoration record.
    let releaseRefresh: () => void = () => {};
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    await page.route(routePattern, async (route) => {
      if (route.request().method() === "GET") await refreshGate;
      await route.continue();
    });
    try {
      // The current refresh control is an icon-only button in the list header.
      const refresh = filters.list.getByRole("button", {
        name: "",
        exact: true
      });
      await refresh.click();
      await expect(refresh).toBeDisabled();
      await expect(filters.list).toHaveAttribute(
        "data-scroll-restoration",
        "ready"
      );
      await expect(filters.search).toHaveValue(restorationMenu.query);
      expect(await readSavedRestoration(page)).toBeNull();
      const position = await page.evaluate(() => window.scrollY);
      releaseRefresh();
      await expect(refresh).toBeEnabled();
      await expect
        .poll(() =>
          page.evaluate((y) => Math.abs(window.scrollY - y), position)
        )
        .toBeLessThanOrEqual(12);
      expect(await readSavedRestoration(page)).toBeNull();
    } finally {
      releaseRefresh();
      await page.unroute(routePattern);
    }
  });

  test("should restore a reachable position after saving a shorter filtered list", async ({
    page,
    request,
    staff,
    admin,
    restorationMenu
  }) => {
    await page.setViewportSize({ width: 1100, height: 520 });
    await loginThroughBrowser(page, staff);
    await page.goto("/dashboard/menu");
    const filters = await filterManagementList(page, restorationMenu.query);
    const item = restorationMenu.pizzas[restorationMenu.pizzas.length - 1];
    const edit = editButton(page, item.name);
    await scrollToListTarget(page, edit);
    await edit.click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/menu/${item.id}$`));
    await expect(
      page.getByRole("heading", { name: "Edit Menu Item" })
    ).toBeVisible();
    const saved = await readSavedRestoration(page);
    expect(saved?.scrollY).toBeGreaterThan(40);

    // Simulate another administrator changing only this test's menu fixtures.
    const token = await getAccountToken(request, admin);
    for (const other of restorationMenu.pizzas.slice(0, -1)) {
      const response = await request.put(`${localAPI}/menu/${other.id}`, {
        headers: { Authorization: `Bearer ${token}` },
        data: { isAvailable: false }
      });
      expect(response.ok()).toBe(true);
    }
    await page.getByRole("button", { name: "Available", exact: true }).click();
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page).toHaveURL(/\/dashboard\/menu$/);
    await expect(filters.list).toHaveAttribute(
      "data-scroll-restoration",
      "ready"
    );
    await expect(filters.search).toHaveValue(restorationMenu.query);
    await expect(filters.category).toHaveValue("pizza");
    await expect(filters.availability).toHaveValue("available");
    await expect(page.getByText("No items match your filters")).toBeVisible();
    await expectRestoredPosition(page, saved!.scrollY, true);
  });

  test("should restore filters after creating a menu item", async ({
    page,
    staff,
    restorationMenu
  }) => {
    const name = `E2E Created ${randomUUID()}`;
    try {
      await loginThroughBrowser(page, staff);
      await page.goto("/dashboard/menu");
      const filters = await filterManagementList(page, restorationMenu.query);
      await page.getByRole("button", { name: "Add Item", exact: true }).click();
      await expect(page).toHaveURL(/\/dashboard\/menu\/new$/);
      await expect
        .poll(() => readSavedRestoration(page))
        .toMatchObject({
          childPath: "/dashboard/menu/new",
          ownerId: staff.id,
          filters: {
            category: "pizza",
            availability: "available",
            search: restorationMenu.query
          }
        });
      const saved = await readSavedRestoration(page);
      await page.getByPlaceholder("e.g. Chicken Pizza").fill(name);
      await page.locator("form select").selectOption("pasta");
      await page.getByPlaceholder("0", { exact: true }).fill("1250");
      await page.getByRole("button", { name: "Add Item", exact: true }).click();
      await expect(page).toHaveURL(/\/dashboard\/menu$/);
      await expect(filters.list).toHaveAttribute(
        "data-scroll-restoration",
        "ready"
      );
      await expect(filters.search).toHaveValue(restorationMenu.query);
      await expect(filters.category).toHaveValue("pizza");
      await expect(filters.availability).toHaveValue("available");
      await expectRestoredPosition(page, saved!.scrollY);
      const created = await withE2eDatabase(async (database) =>
        database.collection("menuitems").findOne({ name })
      );
      expect(created?.price).toBe(1250);
    } finally {
      await withE2eDatabase(async (database) => {
        await database.collection("menuitems").deleteOne({ name });
      });
    }
  });

  test("should remain usable when the returning menu request fails", async ({
    page,
    staff,
    menuItem
  }) => {
    await loginThroughBrowser(page, staff);
    await page.goto("/dashboard/menu");
    const filters = await filterManagementList(page, menuItem.name);
    await editButton(page, menuItem.name).click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/menu/${menuItem.id}$`));
    await expect(
      page.getByRole("heading", { name: "Edit Menu Item" })
    ).toBeVisible();
    await expect.poll(() => readSavedRestoration(page)).not.toBeNull();

    // Inject a network failure only at the returning list request boundary.
    const routePattern = "**/v1/menu";
    await page.route(routePattern, async (route) => {
      if (route.request().method() === "GET") {
        await route.abort("failed");
      } else {
        await route.continue();
      }
    });
    try {
      await page.getByRole("link", { name: "Cancel", exact: true }).click();
      await expect(page).toHaveURL(/\/dashboard\/menu$/);
      // Four failed attempts include 15 seconds of retry delays alone.
      await expect(filters.list).toHaveAttribute(
        "data-scroll-restoration",
        "ready",
        { timeout: 30_000 }
      );
      await expect(filters.search).toHaveValue(menuItem.name);
      await expect(page.getByText("No items match your filters")).toBeVisible();
      await expect.poll(() => readSavedRestoration(page)).toBeNull();
    } finally {
      await page.unroute(routePattern);
    }
    // The user can still refresh the real list after the failure.
    await filters.list.getByRole("button", { name: "", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: menuItem.name, exact: true })
    ).toBeVisible();
    expect(await readSavedRestoration(page)).toBeNull();
  });

  test("should remove private list state on logout and keep another account isolated", async ({
    page,
    staff,
    admin,
    menuItem
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await loginThroughBrowser(page, staff);
    await page.goto("/dashboard/menu");
    await filterManagementList(page, menuItem.name);
    await editButton(page, menuItem.name).click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/menu/${menuItem.id}$`));
    await expect
      .poll(() => readSavedRestoration(page))
      .toMatchObject({ ownerId: staff.id });
    await page.getByRole("button", { name: "Logout", exact: true }).click();
    // Either public destination is valid for the restoration contract.
    // Check cleanup before any full navigation can discard the record.
    await expect(page).toHaveURL(
      (url) => url.pathname === "/" || url.pathname === "/login"
    );
    await expect.poll(() => readSavedRestoration(page)).toBeNull();

    // Prove the previous session can no longer access the protected list.
    await page.goto("/dashboard/menu");
    await expect(page).toHaveURL(/\/login(?:\?.*)?$/);
    await loginThroughBrowser(page, admin);
    await page.goto("/dashboard/menu");
    const filters = managementFilters(page);
    await expect(filters.list).toHaveAttribute(
      "data-scroll-restoration",
      "ready"
    );
    await expect(filters.search).toHaveValue("");
    await expect(filters.category).toHaveValue("all");
    await expect(filters.availability).toHaveValue("all");
    await expect.poll(() => readSavedRestoration(page)).toBeNull();
  });
});
