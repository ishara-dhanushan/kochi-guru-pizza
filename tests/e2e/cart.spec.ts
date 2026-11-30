// e2e/cart.spec.ts
import { test, expect } from "../fixtures/menu";
import { getStoredQuantity } from "../helpers/cart";

test.describe("Shopping cart browser workflows", () => {
  test("should persist item quantities after a page reload", async ({
    page,
    menuItem
  }) => {
    await page.goto("/menu");

    const card = page.locator("div.group").filter({
      has: page.getByRole("heading", {
        name: menuItem.name,
        exact: true
      })
    });

    await expect(card).toBeVisible();

    // Add the product through the UI to exercise the actual CartContext.
    await card.getByRole("button", { name: "Add to Cart" }).click();

    await expect.poll(() => getStoredQuantity(page, menuItem.id)).toBe(1);

    await page.goto("/cart");

    await expect(
      page.getByRole("heading", { name: "Shopping Cart" })
    ).toBeVisible();

    const cartItem = page.locator("article").filter({
      hasText: menuItem.name
    });

    await expect(cartItem).toBeVisible();

    await cartItem
      .getByRole("button", {
        name: `Increase ${menuItem.name}, large quantity`
      })
      .click();

    await expect.poll(() => getStoredQuantity(page, menuItem.id)).toBe(2);

    // Verify that the subtotal reflects the updated quantity.
    await expect(
      cartItem.getByText("Rs. 3,800", { exact: true })
    ).toBeVisible();

    await page.reload();

    await expect(cartItem).toBeVisible();

    // Cart data must survive a full reload, not just client-side navigation.
    await expect.poll(() => getStoredQuantity(page, menuItem.id)).toBe(2);
  });

  test("should redirect guests before checkout", async ({ page, menuItem }) => {
    await page.goto("/menu");

    const card = page.locator("div.group").filter({
      has: page.getByRole("heading", {
        name: menuItem.name,
        exact: true
      })
    });

    await expect(card).toBeVisible();

    await card.getByRole("button", { name: "Add to Cart" }).click();

    await expect.poll(() => getStoredQuantity(page, menuItem.id)).toBe(1);

    await page.goto("/cart");

    const checkoutButton = page.getByRole("button", {
      name: /Proceed to Checkout/
    });

    await expect(checkoutButton).toBeEnabled();

    await checkoutButton.click();

    // Checkout must not allow unauthenticated customers to place orders.
    await expect(page).toHaveURL(/\/login(?:\?.*)?$/);

    await expect(
      page.getByRole("heading", {
        name: "Login",
        exact: true
      })
    ).toBeVisible();
  });
});
