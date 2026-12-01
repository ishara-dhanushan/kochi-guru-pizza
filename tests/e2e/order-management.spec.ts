// e2e/order-management.spec.ts
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { test, expect } from "../fixtures/menu";
import { localAPI } from "../config/endpoints";
import { getAccountToken, loginThroughBrowser } from "../helpers/auth";
import { withE2eDatabase } from "../helpers/database";

test.describe("Order management staff workflow and customer access control", () => {
  test("should list a customer's order and advance its status", async ({
    page,
    request,
    customer,
    staff,
    menuItem
  }) => {
    // Create a real customer-owned order through the authenticated API.
    const accessToken = await getAccountToken(request, customer);
    const created = await request.post(`${localAPI}/orders`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      data: {
        items: [{ menuItemId: menuItem.id, selectedSize: "large", qty: 1 }],
        deliveryType: "pickup",
        phone: "0771234567",
        paymentMethod: "cash",
        idempotencyKey: randomUUID()
      }
    });
    expect(created.status()).toBe(201);
    const createdOrder = (await created.json()) as {
      order: { _id: string };
    };
    const orderId = createdOrder.order._id;
    const shortReference = orderId.slice(-8).toUpperCase();

    // Exercise the real login page, dashboard and PATCH status endpoint.
    await loginThroughBrowser(page, staff);

    await page.goto("/dashboard/orders");
    const card = page.locator("article").filter({
      has: page.getByRole("heading", { name: `#${shortReference}` })
    });
    await expect(card).toBeVisible();
    await expect(card.getByText("0771234567")).toBeVisible();
    await card
      .getByRole("combobox", {
        name: `Next status for order ${shortReference}`
      })
      .selectOption("confirmed");
    await card.getByRole("button", { name: "Update Status" }).click();

    await expect(card.getByText("Confirmed", { exact: true })).toBeVisible();
    await expect
      .poll(async () =>
        withE2eDatabase(async (database) => {
          const order = await database.collection("orders").findOne({
            _id: new ObjectId(orderId),
            userId: new ObjectId(customer.id)
          });
          return order?.status;
        })
      )
      .toBe("confirmed");
  });

  test("should reject customer access to order management", async ({
    page,
    customer
  }) => {
    await loginThroughBrowser(page, customer);

    await page.goto("/dashboard/orders");
    await expect(page).toHaveURL("/");
  });
});
