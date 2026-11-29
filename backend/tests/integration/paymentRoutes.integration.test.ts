// tests/integration/paymentRoutes.integration.test.ts
import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "@jest/globals";
import request from "supertest";

import app from "@/server";
import config from "@config/index";
import Order from "@models/Order";
import Payment from "@models/Payment";
import PaymentReconciliationGate from "@models/PaymentReconciliationGate";
import PaymentReconciliationRecord from "@models/PaymentReconciliationRecord";
import { useOrderFixtures } from "./helpers/orderFixtures";

// Use synthetic credentials and the dedicated MongoDB database. No test
// initiates a real PayHere request or contacts Google/R2.
jest.mock("@config/index", () => ({
  __esModule: true,
  default: {
    PORT: 5000,
    NODE_ENV: "test",
    MONGO_DB_URI: process.env.MONGO_DB_URI_TEST,
    FRONTEND_URL: "http://localhost:3000",
    JWT_SECRET: "kochi-payment-integration-local-jwt-signing-key",
    PAYHERE_ENABLED: true,
    PAYHERE_SANDBOX: true,
    PAYHERE_MERCHANT_ID: "1234567",
    PAYHERE_MERCHANT_SECRET: "test-merchant-secret",
    PAYHERE_NOTIFY_URL: "https://example.test/v1/payments/payhere/notify",
    PAYHERE_APP_ID: "",
    PAYHERE_APP_SECRET: ""
  }
}));

jest.mock("@services/r2Service", () => ({
  __esModule: true,
  uploadToR2: jest.fn(),
  deleteFromR2: jest.fn(),
  reconcileStorage: jest.fn()
}));

const billing = {
  firstName: "Test",
  lastName: "Customer",
  address: "123 Main Street",
  city: "Colombo",
  country: "Sri Lanka"
};

function checksum(value: string): string {
  return createHash("md5").update(value).digest("hex").toUpperCase();
}

// Sign synthetic gateway messages independently of the production helper.
function makeNotification(
  merchantOrderId: string,
  statusCode = "2",
  amount = "6000.00",
  paymentId = "987654321"
) {
  const merchantId = config.PAYHERE_MERCHANT_ID;
  return {
    merchant_id: merchantId,
    order_id: merchantOrderId,
    payment_id: paymentId,
    payhere_amount: amount,
    payhere_currency: "LKR",
    status_code: statusCode,
    md5sig: checksum(
      merchantId +
        merchantOrderId +
        amount +
        "LKR" +
        statusCode +
        checksum(config.PAYHERE_MERCHANT_SECRET)
    )
  };
}

describe("PayHere SDK API with real MongoDB", () => {
  const getFixtures = useOrderFixtures();

  it.each([true, false])(
    "should expose payment availability %s without credentials",
    async (enabled) => {
      jest.replaceProperty(config, "PAYHERE_ENABLED", enabled);
      const response = await request(app).get("/v1/payments/availability");
      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toEqual({ enabled });
    }
  );

  async function createOrder(paymentMethod = "online") {
    const response = await request(app)
      .post("/v1/orders")
      .set("Authorization", `Bearer ${getFixtures().customerToken}`)
      .send({
        items: [
          {
            menuItemId: getFixtures().pizzaId.toString(),
            selectedSize: "large",
            qty: 2
          }
        ],
        deliveryType: "pickup",
        phone: "0771234567",
        paymentMethod,
        idempotencyKey: randomUUID()
      });
    expect(response.status).toBe(201);
    expect(response.body.order.paymentStatus).toBe("unpaid");
    return response.body.order._id as string;
  }

  function initiate(
    orderId: string,
    token = getFixtures().customerToken,
    body: Record<string, unknown> = billing
  ) {
    return request(app)
      .post(`/v1/orders/${orderId}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .send(body);
  }

  async function createAttempt() {
    const orderId = await createOrder();
    const response = await initiate(orderId);
    expect(response.status).toBe(201);
    return {
      orderId,
      merchantOrderId: response.body.payment.merchantOrderId as string
    };
  }

  function notify(body: Record<string, string>) {
    return request(app)
      .post("/v1/payments/payhere/notify")
      .type("form")
      .send(body);
  }

  function updateStatus(orderId: string, status: string) {
    return request(app)
      .patch(`/v1/orders/${orderId}/status`)
      .set("Authorization", `Bearer ${getFixtures().staffToken}`)
      .send({ status });
  }

  it("should issue a signed SDK payload using the stored order total", async () => {
    const orderId = await createOrder();
    const response = await initiate(orderId);
    expect(response.status).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    const checkout = response.body.checkout;
    const reference = response.body.payment.merchantOrderId as string;
    expect(checkout).toMatchObject({
      sandbox: true,
      merchant_id: config.PAYHERE_MERCHANT_ID,
      order_id: reference,
      notify_url: config.PAYHERE_NOTIFY_URL,
      amount: "6000.00",
      currency: "LKR",
      first_name: billing.firstName,
      last_name: billing.lastName,
      address: billing.address,
      city: billing.city,
      country: billing.country,
      phone: "0771234567",
      hash: checksum(
        config.PAYHERE_MERCHANT_ID +
          reference +
          "6000.00LKR" +
          checksum(config.PAYHERE_MERCHANT_SECRET)
      )
    });
    expect(checkout).not.toHaveProperty("return_url");
    expect(checkout).not.toHaveProperty("cancel_url");
    expect(JSON.stringify(response.body)).not.toContain(
      config.PAYHERE_MERCHANT_SECRET
    );
    expect(await Payment.findOne({ orderId })).toMatchObject({
      amountMinor: 600000,
      status: "pending",
      merchantOrderId: reference
    });
    expect((await Order.findById(orderId))?.paymentStatus).toBe("pending");
  });

  it("should roll back the order and payment if signing fails", async () => {
    const orderId = await createOrder();
    // Simulate an inconsistent runtime configuration after both writes.
    jest.replaceProperty(config, "PAYHERE_MERCHANT_SECRET", "");
    const response = await initiate(orderId);
    expect(response.status).toBe(503);
    expect(await Payment.countDocuments({ orderId })).toBe(0);
    expect((await Order.findById(orderId))?.paymentStatus).toBe("unpaid");
  });

  it("should reject payment initiation without authentication", async () => {
    const orderId = await createOrder();
    const response = await request(app)
      .post(`/v1/orders/${orderId}/payments`)
      .send(billing);
    expect(response.status).toBe(401);
    expect(await Payment.countDocuments({ orderId })).toBe(0);
  });

  it("should reject another customer and staff from initiating the owner's payment", async () => {
    const orderId = await createOrder();
    for (const token of [
      getFixtures().otherCustomerToken,
      getFixtures().staffToken
    ]) {
      const response = await initiate(orderId, token);
      expect(response.status).toBe(404);
    }
    expect(await Payment.countDocuments({ orderId })).toBe(0);
  });

  it("should reject client-supplied amounts, signatures and missing billing fields", async () => {
    const orderId = await createOrder();
    for (const body of [
      { ...billing, amount: 1 },
      { ...billing, hash: "fake" },
      { ...billing, address: "" }
    ]) {
      const response = await initiate(
        orderId,
        getFixtures().customerToken,
        body
      );
      expect(response.status).toBe(400);
    }
    expect(await Payment.countDocuments({ orderId })).toBe(0);
  });

  it("should reject payment initiation for a cash order", async () => {
    const orderId = await createOrder("cash");
    expect((await initiate(orderId)).body.code).toBe("ORDER_NOT_PAYABLE");
    expect(await Payment.countDocuments({ orderId })).toBe(0);
  });

  it("should reject new initiation when online payments are disabled", async () => {
    const orderId = await createOrder();
    jest.replaceProperty(config, "PAYHERE_ENABLED", false);
    const response = await initiate(orderId);
    expect(response.status).toBe(503);
    expect(response.body.code).toBe("ONLINE_PAYMENT_UNAVAILABLE");
    expect(await Payment.countDocuments({ orderId })).toBe(0);
  });

  it("should issue exactly one signed response for concurrent initiation requests", async () => {
    const orderId = await createOrder();
    const responses = await Promise.all([initiate(orderId), initiate(orderId)]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409
    ]);
    expect(
      responses.find((response) => response.status === 409)?.body.code
    ).toBe("PAYMENT_ATTEMPT_EXISTS");
    expect(await Payment.countDocuments({ orderId })).toBe(1);
  });

  it.each(["paid", "failed", "cancelled"] as const)(
    "should reject another payment record after %s at the database level",
    async (status) => {
      const { orderId } = await createAttempt();
      await Payment.updateOne({ orderId }, { $set: { status } });
      await expect(
        Payment.create({
          orderId,
          environment: "sandbox",
          merchantId: config.PAYHERE_MERCHANT_ID,
          merchantOrderId: randomUUID(),
          amountMinor: 600000,
          status: "failed"
        })
      ).rejects.toMatchObject({ code: 11000 });
      expect(await Payment.countDocuments({ orderId })).toBe(1);
    }
  );

  it("should return null before payment initiation", async () => {
    const orderId = await createOrder();
    const response = await request(app)
      .get(`/v1/orders/${orderId}/payments`)
      .set("Authorization", `Bearer ${getFixtures().customerToken}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ payment: null });
  });

  it("should permit only the owner and operational users to read order and payment details", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    for (const token of [
      getFixtures().customerToken,
      getFixtures().staffToken,
      getFixtures().adminToken
    ]) {
      const order = await request(app)
        .get(`/v1/orders/${orderId}`)
        .set("Authorization", `Bearer ${token}`);
      expect(order.status).toBe(200);
      expect(order.body.order.paymentStatus).toBe("pending");
      const history = await request(app)
        .get(`/v1/orders/${orderId}/payments`)
        .set("Authorization", `Bearer ${token}`);
      expect(history.status).toBe(200);
      expect(history.body.payment).toMatchObject({ merchantOrderId });
      expect(history.body.payment).not.toHaveProperty("hash");
      expect(history.body.payment).not.toHaveProperty("merchantSecret");
    }
    for (const endpoint of [
      `/v1/orders/${orderId}`,
      `/v1/orders/${orderId}/payments`
    ]) {
      expect((await request(app).get(endpoint)).status).toBe(401);
      expect(
        (
          await request(app)
            .get(endpoint)
            .set("Authorization", `Bearer ${getFixtures().otherCustomerToken}`)
        ).status
      ).toBe(404);
    }
  });

  it("should reject invalid order identifiers", async () => {
    const response = await request(app)
      .get("/v1/orders/not-an-id")
      .set("Authorization", `Bearer ${getFixtures().customerToken}`);
    expect(response.status).toBe(400);
  });

  it("should block fulfilment and cancellation while payment is pending", async () => {
    const { orderId } = await createAttempt();
    const confirm = await updateStatus(orderId, "confirmed");
    expect(confirm.status).toBe(409);
    expect(confirm.body.code).toBe("PAYMENT_NOT_VERIFIED");
    const cancel = await updateStatus(orderId, "cancelled");
    expect(cancel.status).toBe(409);
    expect(cancel.body.code).toBe("PAYMENT_PENDING");
    expect((await Order.findById(orderId))?.status).toBe("pending");
  });

  it("should reject JSON callbacks and invalid signatures without changing records", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    const payload = makeNotification(merchantOrderId);
    const json = await request(app)
      .post("/v1/payments/payhere/notify")
      .send(payload);
    expect(json.status).toBe(415);
    const invalid = await notify({ ...payload, md5sig: "0".repeat(32) });
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe("INVALID_PAYMENT_SIGNATURE");
    expect((await Order.findById(orderId))?.paymentStatus).toBe("pending");
    expect((await Payment.findOne({ orderId }))?.status).toBe("pending");
  });

  it("should reject a validly signed notification with the wrong amount", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    const response = await notify(
      makeNotification(merchantOrderId, "2", "1.00")
    );
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("PAYMENT_MISMATCH");
    expect((await Order.findById(orderId))?.paymentStatus).toBe("pending");
    expect((await Payment.findOne({ orderId }))?.status).toBe("pending");
  });

  it("should reject a signed callback when the stored order total no longer matches", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    // Deliberately corrupt the order snapshot to verify defensive checks.
    await Order.updateOne({ _id: orderId }, { $set: { total: 1 } });
    const response = await notify(makeNotification(merchantOrderId));
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("PAYMENT_ORDER_MISMATCH");
    expect((await Payment.findOne({ orderId }))?.status).toBe("pending");
    expect((await Order.findById(orderId))?.paymentStatus).toBe("pending");
  });

  it("should reject a validly signed notification for an unknown reference", async () => {
    const response = await notify(makeNotification(randomUUID()));
    expect(response.status).toBe(404);
    expect(response.body.code).toBe("PAYMENT_NOT_FOUND");
  });

  it("should reject a notification that does not match the configured payment environment", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    // The mock never contacts PayHere, even when the environment is mismatched.
    jest.replaceProperty(config, "PAYHERE_SANDBOX", false);
    const response = await notify(makeNotification(merchantOrderId));
    expect(response.status).toBe(409);
    expect((await Order.findById(orderId))?.paymentStatus).toBe("pending");
  });

  it("should atomically verify payment and leave restaurant confirmation to staff", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    const response = await notify({
      ...makeNotification(merchantOrderId),
      card_no: "************1234"
    });
    expect(response.status).toBe(200);
    expect(response.text).toBe("OK");
    const order = await Order.findById(orderId);
    const payment = await Payment.findOne({ orderId });
    expect(order?.paymentStatus).toBe("paid");
    expect(order?.status).toBe("pending");
    expect(payment?.status).toBe("paid");
    expect(payment?.paidAt).toBeInstanceOf(Date);
    expect(payment?.providerPaymentId).toBe("987654321");
    expect(payment?.toObject()).not.toHaveProperty("card_no");
    expect((await updateStatus(orderId, "confirmed")).status).toBe(200);
  });

  it("should accept concurrent duplicate notifications without duplicating payments", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    const payload = makeNotification(merchantOrderId);
    const responses = await Promise.all([notify(payload), notify(payload)]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const first = await Payment.findOne({ orderId });
    expect(first?.status).toBe("paid");
    expect(await Payment.countDocuments({ orderId })).toBe(1);
    expect((await notify(payload)).status).toBe(200);
    const repeated = await Payment.findOne({ orderId });
    expect(repeated?.paidAt?.getTime()).toBe(first?.paidAt?.getTime());
    expect((await Order.findById(orderId))?.paymentStatus).toBe("paid");
  });

  it("should not downgrade a paid order after delayed failure or pending notifications", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    for (const status of ["2", "-2", "0", "-1"]) {
      expect(
        (await notify(makeNotification(merchantOrderId, status))).status
      ).toBe(200);
    }
    expect((await Payment.findOne({ orderId }))?.status).toBe("paid");
    expect((await Order.findById(orderId))?.paymentStatus).toBe("paid");
  });

  it("should process callbacks even after disabling payment initiation", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    jest.replaceProperty(config, "PAYHERE_ENABLED", false);
    expect((await notify(makeNotification(merchantOrderId))).status).toBe(200);
    expect((await Order.findById(orderId))?.paymentStatus).toBe("paid");
  });

  it("should record a late success after failure and cancellation without reopening the order", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    expect((await notify(makeNotification(merchantOrderId, "-2"))).status).toBe(
      200
    );
    expect((await Order.findById(orderId))?.paymentStatus).toBe("failed");
    expect((await initiate(orderId)).body.code).toBe("PAYMENT_ATTEMPT_EXISTS");
    expect((await updateStatus(orderId, "cancelled")).status).toBe(200);
    expect((await notify(makeNotification(merchantOrderId))).status).toBe(200);
    expect(await Order.findById(orderId)).toMatchObject({
      status: "cancelled",
      paymentStatus: "paid"
    });
    expect(await Payment.findOne({ orderId })).toMatchObject({
      status: "paid",
      requiresReview: true
    });
  });

  it("should record a chargeback and reject a subsequent stale success", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    for (const status of ["2", "-3", "2"]) {
      expect(
        (await notify(makeNotification(merchantOrderId, status))).status
      ).toBe(200);
    }
    expect(await Payment.findOne({ orderId })).toMatchObject({
      status: "chargeback",
      requiresReview: true
    });
    expect((await Order.findById(orderId))?.paymentStatus).toBe("chargeback");
    expect((await updateStatus(orderId, "confirmed")).status).toBe(409);
  });

  it("should flag conflicting reported gateway IDs without treating them as verified charges", async () => {
    const { orderId, merchantOrderId } = await createAttempt();
    expect((await notify(makeNotification(merchantOrderId))).status).toBe(200);
    expect(
      (
        await notify(
          makeNotification(merchantOrderId, "2", "6000.00", "111111111")
        )
      ).status
    ).toBe(200);
    expect(await Payment.findOne({ orderId })).toMatchObject({
      status: "paid",
      providerPaymentId: "987654321",
      conflictingProviderPaymentId: "111111111",
      requiresReview: true
    });
    expect(await Payment.countDocuments({ orderId })).toBe(1);
  });

  function reconcile(orderId: string, token = getFixtures().staffToken) {
    return request(app)
      .post(`/v1/orders/${orderId}/payments/reconcile`)
      .set("Authorization", `Bearer ${token}`);
  }

  async function withRetrieval<T>(
    body: (
      attempt: { orderId: string; merchantOrderId: string },
      gateId: string
    ) => Promise<T>
  ): Promise<T> {
    // Scope the database cooldown to this synthetic merchant. Never clear a shared collection.
    const merchantId = `test-${randomUUID()}`;
    const gateId = `payhere:sandbox:${merchantId}`;
    jest.replaceProperty(config, "PAYHERE_MERCHANT_ID", merchantId);
    jest.replaceProperty(config, "PAYHERE_APP_ID", randomUUID());
    jest.replaceProperty(config, "PAYHERE_APP_SECRET", "test-app-secret");
    try {
      return await body(await createAttempt(), gateId);
    } finally {
      await PaymentReconciliationGate.deleteOne({ _id: gateId });
    }
  }

  function retrievedRecord(
    merchantOrderId: string,
    overrides: Record<string, unknown> = {}
  ) {
    return {
      payment_id: 987654321,
      order_id: merchantOrderId,
      amount: 6000,
      currency: "LKR",
      status: "RECEIVED",
      ...overrides
    };
  }

  function mockRetrieval(body: unknown) {
    return jest.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).endsWith("/oauth/token"))
        return Response.json({
          access_token: "synthetic-token",
          token_type: "bearer",
          expires_in: 599
        });
      if (
        String(url).startsWith(
          "https://sandbox.payhere.lk/merchant/v1/payment/search?"
        )
      )
        return Response.json(body);
      throw new Error("Unexpected provider request");
    });
  }

  it("should reject customer reconciliation and unconfigured retrieval before network access", async () => {
    const { orderId } = await createAttempt();
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected provider request"));
    expect((await reconcile(orderId, getFixtures().customerToken)).status).toBe(
      403
    );
    expect((await reconcile(orderId)).body.code).toBe(
      "PAYMENT_RETRIEVAL_UNAVAILABLE"
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("should recover a missed callback and save sanitized audit evidence atomically", async () => {
    await withRetrieval(async ({ orderId, merchantOrderId }) => {
      mockRetrieval({
        status: 1,
        data: [
          retrievedRecord(merchantOrderId, {
            customer: { email: "private@example.test" },
            payment_method: { card_no: "masked" }
          })
        ]
      });
      jest.replaceProperty(config, "PAYHERE_ENABLED", false);
      const response = await reconcile(orderId);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        outcome: "matched",
        order: { paymentStatus: "paid", status: "pending" }
      });
      const payment = await Payment.findOne({ orderId });
      expect(payment).toMatchObject({
        status: "paid",
        providerPaymentId: "987654321",
        lastReconciliation: { outcome: "matched" }
      });
      const audit = await PaymentReconciliationRecord.findOne({ orderId });
      expect(audit?.result.transactions).toHaveLength(1);
      expect(JSON.stringify(audit)).not.toContain("private@example.test");
      expect(JSON.stringify(audit)).not.toContain("card_no");
      const customerHistory = await request(app)
        .get(`/v1/orders/${orderId}/payments`)
        .set("Authorization", `Bearer ${getFixtures().customerToken}`);
      expect(customerHistory.body.payment).toMatchObject({
        reconciliationOutcome: "matched"
      });
      expect(customerHistory.body.payment).not.toHaveProperty(
        "lastReconciliation"
      );
      expect(customerHistory.body.payment).not.toHaveProperty(
        "providerPaymentId"
      );
    });
  });

  it("should keep missing payment records unresolved and prevent replacement initiation", async () => {
    await withRetrieval(async ({ orderId }) => {
      mockRetrieval({ status: -1, msg: "No payments found", data: null });
      expect((await reconcile(orderId)).body.outcome).toBe("no_records");
      expect((await Order.findById(orderId))?.paymentStatus).toBe("pending");
      expect((await initiate(orderId)).body.code).toBe(
        "PAYMENT_ATTEMPT_EXISTS"
      );
    });
  });

  it("should retain conflicting transaction evidence across subsequent lookups", async () => {
    await withRetrieval(async ({ orderId, merchantOrderId }, gateId) => {
      mockRetrieval({
        status: 1,
        data: [
          retrievedRecord(merchantOrderId),
          retrievedRecord(merchantOrderId, { payment_id: 111111111 })
        ]
      });
      expect((await reconcile(orderId)).body.outcome).toBe("review_required");
      expect(await Payment.findOne({ orderId })).toMatchObject({
        status: "pending",
        requiresReview: true
      });
      // Simulate an expired cooldown on this test's reservation only.
      await PaymentReconciliationGate.updateOne(
        { _id: gateId },
        { $set: { availableAt: new Date(0) } }
      );
      mockRetrieval({ status: -1, msg: "No payments found", data: null });
      expect((await reconcile(orderId)).body.outcome).toBe("no_records");
      const evidence = await PaymentReconciliationRecord.findOne({
        orderId,
        "result.outcome": "review_required"
      });
      expect(evidence?.result.transactions).toHaveLength(2);
      expect((await Payment.findOne({ orderId }))?.requiresReview).toBe(true);
      expect(
        await PaymentReconciliationRecord.countDocuments({ orderId })
      ).toBe(2);
    });
  });

  it("should enforce a merchant-wide cooldown across concurrent reconciliation requests", async () => {
    await withRetrieval(async ({ orderId, merchantOrderId }) => {
      const fetchMock = mockRetrieval({
        status: 1,
        data: [retrievedRecord(merchantOrderId)]
      });
      const responses = await Promise.all([
        reconcile(orderId),
        reconcile(orderId)
      ]);
      expect(responses.map((response) => response.status).sort()).toEqual([
        200, 429
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(
        await PaymentReconciliationRecord.countDocuments({ orderId })
      ).toBe(1);
    });
  });

  it("should not overwrite a callback received during retrieval", async () => {
    await withRetrieval(async ({ orderId, merchantOrderId }) => {
      jest.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
        if (String(url).endsWith("/oauth/token"))
          return Response.json({
            access_token: "token",
            token_type: "bearer",
            expires_in: 599
          });
        expect(
          (await notify(makeNotification(merchantOrderId, "2"))).status
        ).toBe(200);
        return Response.json({
          status: -1,
          msg: "No payments found",
          data: null
        });
      });
      const response = await reconcile(orderId);
      expect(response.status).toBe(409);
      expect(response.body.code).toBe("PAYMENT_STATE_CHANGED");
      expect((await Order.findById(orderId))?.paymentStatus).toBe("paid");
      expect(
        await PaymentReconciliationRecord.countDocuments({ orderId })
      ).toBe(0);
    });
  });
});
