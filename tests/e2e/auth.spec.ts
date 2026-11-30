// e2e/auth.spec.ts
import {
  test,
  expect,
  newAccountIdentity,
  deleteTestAccount
} from "../fixtures/accounts";
import { loginThroughBrowser } from "../helpers/auth";
import { withE2eDatabase } from "../helpers/database";

test.describe("Real customer authentication", () => {
  test("should register a persistent account and restore its session", async ({
    page
  }) => {
    const account = newAccountIdentity();
    try {
      await page.goto("/register");
      await page.getByLabel("Full Name").fill(account.name);
      await page.getByLabel("Email").fill(account.email);
      await page.getByLabel("Password", { exact: true }).fill(account.password);
      await page.getByLabel("Confirm Password").fill(account.password);
      await page.getByRole("button", { name: "Create Account" }).click();
      await expect(page).not.toHaveURL(/\/register(?:\?.*)?$/);

      const saved = await withE2eDatabase(async (database) =>
        database.collection("users").findOne({ email: account.email })
      );
      expect(saved?.name).toBe(account.name);
      expect(saved?.role).toBe("customer");
      expect(saved?.password).not.toBe(account.password);
      expect(saved?.refreshTokens?.length).toBeGreaterThan(0);

      // Navigate to a protected customer page, then reload the actual app.
      await page.goto("/orders");
      await expect(
        page.getByRole("heading", { name: "My Orders" })
      ).toBeVisible();
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "My Orders" })
      ).toBeVisible();
    } finally {
      await deleteTestAccount(account.email);
    }
  });

  test("should reject a wrong password and allow the real account to sign in", async ({
    page,
    customer
  }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(customer.email);
    await page
      .getByLabel("Password", { exact: true })
      .fill("Wrong#Password123");
    const failure = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/v1/auth/login" &&
        response.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Login", exact: true }).click();
    expect((await failure).status()).toBe(401);
    await expect(page).toHaveURL(/\/login(?:\?.*)?$/);
    await loginThroughBrowser(page, customer);
    await page.goto("/orders");
    await expect(
      page.getByRole("heading", { name: "My Orders" })
    ).toBeVisible();
  });
});
