// helpers/auth.ts
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { localAPI } from "../config/endpoints";
import type { AccountIdentity, TestAccount } from "../fixtures/accounts";

export async function loginThroughBrowser(
  page: Page,
  account: AccountIdentity
): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?.*)?$/);
}

export async function getAccountToken(
  request: APIRequestContext,
  account: TestAccount
): Promise<string> {
  // No fabricated JWTs or browser storage injection. Obtain a real token.
  const response = await request.post(`${localAPI}/auth/login`, {
    data: { email: account.email, password: account.password }
  });
  expect(response.ok()).toBe(true);
  const result = (await response.json()) as {
    accessToken: string;
    user: { _id: string; role: string };
  };
  expect(result.user._id).toBe(account.id);
  expect(result.user.role).toBe(account.role);
  expect(typeof result.accessToken).toBe("string");
  expect(result.accessToken.length).toBeGreaterThan(0);
  return result.accessToken;
}
