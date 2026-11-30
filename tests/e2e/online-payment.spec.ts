// e2e/online-payment.spec.ts
import { ObjectId } from "mongodb";
import type { Page } from "@playwright/test";
import { test, expect, type TestMenuItem } from "../fixtures/menu";
import type { TestAccount } from "../fixtures/accounts";
import { prepareCheckout } from "../helpers/checkout";
import { getStoredQuantity } from "../helpers/cart";
import {
  beginGatewayPayment,
  completeSandboxCardPayment
} from "../helpers/payhere";
import { loginThroughBrowser } from "../helpers/auth";
import { withE2eDatabase } from "../helpers/database";

async function getCustomerOrder(customer: TestAccount) {
  return withE2eDatabase(async (database) => {
    const orders = await database
      .collection("orders")
      .find({ userId: new ObjectId(customer.id) })
      .toArray();
    expect(orders).toHaveLength(1);
    return orders[0];
  });
}

async function prepareOnlineOrder(
  page: Page,
  customer: TestAccount,
  menuItem: TestMenuItem
): Promise<string> {
  await prepareCheckout(page, customer, menuItem);
  await page.getByLabel("Contact Phone Number").fill("0771234567");
  await page.getByRole("radio", { name: /Pay Online/ }).check();
  await page.getByRole("button", { name: "Continue to Payment" }).click();
  await expect(
    page.getByRole("heading", { name: "Online Payment" })
  ).toBeVisible();
  const order = await getCustomerOrder(customer);
  expect(order.paymentMethod).toBe("online");
  expect(order.paymentStatus).toBe("unpaid");
  expect(order.total).toBe(menuItem.largePrice);
  await expect.poll(() => getStoredQuantity(page, menuItem.id)).toBe(1);
  return order._id.toHexString();
}

async function assertPayment(
  orderId: string,
  customer: TestAccount,
  status: string
): Promise<void> {
  // Only a genuine provider callback or an actual reconciliation may change
  // these documents. Tests never insert payment records or set their status.
  await expect
    .poll(async () => (await getCustomerOrder(customer)).paymentStatus, {
      timeout: 60_000,
      intervals: [1000, 2000, 4000]
    })
    .toBe(status);
  const order = await getCustomerOrder(customer);
  expect(order._id.toHexString()).toBe(orderId);
  expect(order.status).toBe("pending");
  const payments = await withE2eDatabase(async (database) =>
    database
      .collection("payments")
      .find({ orderId: new ObjectId(orderId) })
      .toArray()
  );
  expect(payments).toHaveLength(1);
  expect(payments[0]).toMatchObject({
    environment: "sandbox",
    status,
    amountMinor: Math.round(order.total * 100)
  });
}

async function waitForVerifiedPayment(
  page: Page,
  heading: string
): Promise<void> {
  // PayHere displays a completion countdown before closing the SDK dialog.
  // Wait for the real completion callback and automatic backend status check.
  await expect(page.locator("#ph-container")).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: heading })).toBeVisible({
    timeout: 30_000
  });
}

test.describe("Real PayHere sandbox browser workflows", () => {
  // Do not repeat a real external payment automatically after a failing test.
  // This file runs sequentially with fullyParallel:false.
  test.describe.configure({ retries: 0, timeout: 180_000 });

  test("should verify a real sandbox payment and reconcile it through the staff dashboard", async ({
    page,
    browser,
    baseURL,
    customer,
    staff,
    menuItem
  }) => {
    const orderId = await prepareOnlineOrder(page, customer, menuItem);
    await beginGatewayPayment(page, orderId, menuItem.largePrice);
    await expect.poll(() => getStoredQuantity(page, menuItem.id)).toBe(1);
    await completeSandboxCardPayment(page, "success");
    await assertPayment(orderId, customer, "paid");
    await waitForVerifiedPayment(page, "Order Placed Successfully");
    await expect.poll(() => getStoredQuantity(page, menuItem.id)).toBe(0);

    // Use an independent authenticated browser, not the customer's credentials.
    const staffContext = await browser.newContext({ baseURL });
    try {
      const staffPage = await staffContext.newPage();
      await loginThroughBrowser(staffPage, staff);
      await staffPage.goto("/dashboard/orders");
      const card = staffPage.locator("article").filter({
        has: staffPage.getByRole("heading", {
          name: `#${orderId.slice(-8).toUpperCase()}`
        })
      });
      await expect(card).toBeVisible();

      // Expand the order details before accessing the payment controls.
      await card
        .locator("summary")
        .filter({
          hasText: "View Order Details"
        })
        .click({ timeout: 15_000 });

      const paymentDetails = card.getByRole("button", {
        name: "View Payment Details",
        exact: true
      });
      await expect(paymentDetails).toBeVisible();
      await paymentDetails.click({ timeout: 15_000 });

      const reconcile = card.getByRole("button", {
        name: "Reconcile with PayHere"
      });
      await expect(reconcile).toBeEnabled();

      // Never clear or modify the shared merchant cooldown from a test.
      await expect
        .poll(
          async () =>
            withE2eDatabase(async (database) => {
              const gate = await database
                .collection<{ _id: string; availableAt: Date }>(
                  "paymentcooldowns"
                )
                .findOne({
                  _id: `payhere:sandbox:${process.env.PAYHERE_MERCHANT_ID_E2E?.trim()}`
                });
              return !gate || gate.availableAt.getTime() <= Date.now();
            }),
          { timeout: 35_000, intervals: [1000, 2000, 4000] }
        )
        .toBe(true);
      const [result] = await Promise.all([
        staffPage.waitForResponse(
          (response) =>
            new URL(response.url()).pathname ===
              `/v1/orders/${orderId}/payments/reconcile` &&
            response.request().method() === "POST",
          { timeout: 30_000 }
        ),
        reconcile.click({ timeout: 15_000 })
      ]);
      expect(result.ok()).toBe(true);
      expect((await result.json()).outcome).toBe("matched");
      const evidence = await withE2eDatabase(async (database) =>
        database
          .collection("paymentchecks")
          .findOne({ orderId: new ObjectId(orderId) })
      );
      expect(evidence?.result.outcome).toBe("matched");
      expect(evidence?.result.checkedBy.toHexString()).toBe(staff.id);
      await assertPayment(orderId, customer, "paid");
    } finally {
      await staffContext.close();
    }
  });

  test("should recover an unpaid order from history and retain the current cart", async ({
    page,
    customer,
    menuItem
  }) => {
    const orderId = await prepareOnlineOrder(page, customer, menuItem);
    await page.getByRole("link", { name: "View My Orders" }).click();
    const card = page.locator("details").filter({
      has: page.getByRole("heading", {
        name: `#${orderId.slice(-8).toUpperCase()}`
      })
    });
    await expect(card).toBeVisible();
    await card.locator("summary").click();
    await card.getByRole("link", { name: "Resume Payment" }).click();
    await expect(page).toHaveURL(new RegExp(`/orders/${orderId}/payment$`));
    await beginGatewayPayment(page, orderId, menuItem.largePrice);
    await completeSandboxCardPayment(page, "success");
    await assertPayment(orderId, customer, "paid");
    await waitForVerifiedPayment(page, "Payment Verified");
    await expect.poll(() => getStoredQuantity(page, menuItem.id)).toBe(1);
  });

  test("should preserve the cart after a real declined sandbox payment", async ({
    page,
    customer,
    menuItem
  }) => {
    const orderId = await prepareOnlineOrder(page, customer, menuItem);
    await beginGatewayPayment(page, orderId, menuItem.largePrice);
    await completeSandboxCardPayment(page, "insufficientFunds");
    await assertPayment(orderId, customer, "failed");
    await expect.poll(() => getStoredQuantity(page, menuItem.id)).toBe(1);
    await expect(
      page.getByRole("heading", { name: "Order Placed Successfully" })
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Pay Rs\./ })).toHaveCount(
      0
    );
  });

  test("should recover the same order after abandoning the real payment dialog", async ({
    page,
    customer,
    menuItem
  }) => {
    const orderId = await prepareOnlineOrder(page, customer, menuItem);
    await beginGatewayPayment(page, orderId, menuItem.largePrice);
    await page.reload();
    await page
      .getByRole("button", { name: "Retry Same Order Request" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Online Payment" })
    ).toBeVisible();
    const order = await getCustomerOrder(customer);
    expect(order._id.toHexString()).toBe(orderId);
    expect(["pending", "cancelled"]).toContain(order.paymentStatus);
    const payments = await withE2eDatabase(async (database) =>
      database
        .collection("payments")
        .countDocuments({ orderId: new ObjectId(orderId) })
    );
    expect(payments).toBe(1);
    await expect(page.getByRole("button", { name: /^Pay Rs\./ })).toHaveCount(
      0
    );
    await expect.poll(() => getStoredQuantity(page, menuItem.id)).toBe(1);
  });
});
