// e2e/smoke.spec.ts
import { ObjectId } from "mongodb";
import { expect, test } from "../fixtures/menu";
import { localAPI } from "../config/endpoints";
import { withE2eDatabase } from "../helpers/database";

test.describe("Application startup and connectivity smoke tests", () => {
  test("should render the login page in Chromium", async ({ page }) => {
    await page.goto("/login");

    await expect(
      page.getByRole("heading", {
        name: "Login",
        exact: true
      })
    ).toBeVisible();
  });

  test("should reach the backend connected to E2E MongoDB", async ({
    request,
    menuItem
  }) => {
    const response = await request.get(`${localAPI}/menu?isAvailable=true`);

    expect(response.ok()).toBeTruthy();

    const body = await response.json();

    expect(Array.isArray(body.items)).toBe(true);
    const persisted = await withE2eDatabase(async (database) =>
      database
        .collection("menuitems")
        .findOne({ _id: new ObjectId(menuItem.id) })
    );
    expect(persisted?.name).toBe(menuItem.name);
    const itemResponse = await request.get(`${localAPI}/menu/${menuItem.id}`);
    expect(itemResponse.ok()).toBe(true);
    expect(await itemResponse.json()).toMatchObject({
      _id: menuItem.id,
      name: menuItem.name
    });
  });
});
