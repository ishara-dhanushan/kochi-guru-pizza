// helpers/checkout.ts
import { expect, type Page } from "@playwright/test";
import { loginThroughBrowser } from "./auth";
import type { AccountIdentity } from "../fixtures/accounts";
import type { TestMenuItem } from "../fixtures/menu";

export async function prepareCheckout(
  page: Page,
  customer: AccountIdentity,
  menuItem: TestMenuItem
): Promise<void> {
  // Authenticate through the actual login form and backend.
  await loginThroughBrowser(page, customer);

  await page.goto("/menu");
  const card = page.locator("div.group").filter({
    has: page.getByRole("heading", { name: menuItem.name, exact: true })
  });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Add to Cart" }).click();
  await page.goto("/cart");
  const checkout = page.getByRole("button", { name: /Proceed to Checkout/ });
  await expect(checkout).toBeEnabled();
  await checkout.click();
  await expect(
    page.getByRole("heading", { name: "Checkout", exact: true })
  ).toBeVisible();
}
