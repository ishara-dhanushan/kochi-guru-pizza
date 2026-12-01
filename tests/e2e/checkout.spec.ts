// e2e/checkout.spec.ts
import { ObjectId } from "mongodb";
import { test, expect } from "../fixtures/menu";
import { withE2eDatabase } from "../helpers/database";
import { prepareCheckout } from "../helpers/checkout";
import { getStoredQuantity } from "../helpers/cart";

test.describe("Authenticated customer checkout and order history", () => {
  test("should place one order, show its history, and clear purchased items", async ({
    page,
    customer,
    menuItem
  }) => {
    await prepareCheckout(page, customer, menuItem);
    await page.getByLabel("Contact Phone Number").fill("0771234567");
    await expect(
      page.getByRole("radio", { name: /Cash at Pickup/ })
    ).toBeChecked();
    await page.getByRole("button", { name: "Place Order" }).click();
    await expect(
      page.getByRole("heading", { name: "Order Placed Successfully" })
    ).toBeVisible();

    const id = new ObjectId(customer.id);
    const order = await withE2eDatabase(async (database) =>
      database.collection("orders").findOne({ userId: id })
    );
    expect(order).not.toBeNull();
    expect(order?.items).toHaveLength(1);
    expect(order?.items[0].menuItemId.toHexString()).toBe(menuItem.id);
    expect(order?.total).toBe(menuItem.largePrice);
    expect(order?.paymentMethod).toBe("cash");
    expect(order?.paymentStatus).toBe("unpaid");
    expect(order?.status).toBe("pending");
    expect(
      await withE2eDatabase(async (database) =>
        database.collection("payments").countDocuments({ orderId: order!._id })
      )
    ).toBe(0);
    await expect.poll(() => getStoredQuantity(page, menuItem.id)).toBe(0);

    await page.getByRole("link", { name: "View My Orders" }).click();
    await expect(
      page.getByRole("heading", { name: "My Orders" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: `#${order!._id.toHexString().slice(-8).toUpperCase()}`
      })
    ).toBeVisible();

    await page.goto("/cart");
    await expect(
      page.getByRole("heading", { name: "Your cart is empty" })
    ).toBeVisible();
  });

  test("should reject invalid contact details without creating an order", async ({
    page,
    customer,
    menuItem
  }) => {
    await prepareCheckout(page, customer, menuItem);
    await page.getByLabel("Contact Phone Number").fill("abc");
    await page.getByRole("button", { name: "Place Order" }).click();
    await expect(
      page.getByRole("alert").filter({
        hasText: "Enter a valid contact phone number."
      })
    ).toBeVisible();

    expect(
      await withE2eDatabase(async (database) =>
        database
          .collection("orders")
          .countDocuments({ userId: new ObjectId(customer.id) })
      )
    ).toBe(0);
  });
});
