// tests/unit/Payment.test.ts
import { describe, expect, it } from "@jest/globals";
import { Types } from "mongoose";
import Payment from "@models/Payment";

// Mongoose schema validation does not require a database connection.
function makePayment(overrides: Record<string, unknown> = {}) {
  return new Payment({
    orderId: new Types.ObjectId(),
    environment: "sandbox",
    merchantId: "1234567",
    merchantOrderId: "payment-test-001",
    amountMinor: 145000,
    ...overrides
  });
}

describe("Payment model schema and indexes", () => {
  it("should validate a complete payment attempt without MongoDB", async () => {
    await expect(makePayment().validate()).resolves.toBeUndefined();
  });

  it("should default new payment attempts to pending and LKR", () => {
    const payment = makePayment();
    expect(payment.status).toBe("pending");
    expect(payment.currency).toBe("LKR");
    expect(payment.provider).toBe("payhere");
    expect(payment.requiresReview).toBe(false);
  });

  it.each(["orderId", "merchantId", "merchantOrderId", "environment"])(
    "should require %s",
    async (field) => {
      await expect(
        makePayment({ [field]: undefined }).validate()
      ).rejects.toThrow();
    }
  );

  it.each([0, -100, 12.5, Number.MAX_SAFE_INTEGER + 1])(
    "should reject invalid payment amount %s",
    async (amountMinor) => {
      await expect(makePayment({ amountMinor }).validate()).rejects.toThrow();
    }
  );

  it.each([
    ["environment", "unknown"],
    ["currency", "USD"],
    ["provider", "unknown"],
    ["status", "unpaid"]
  ])("should reject unsupported %s value %s", async (field, value) => {
    await expect(makePayment({ [field]: value }).validate()).rejects.toThrow();
  });

  it("should accept live payment records", async () => {
    await expect(
      makePayment({ environment: "live" }).validate()
    ).resolves.toBeUndefined();
  });

  it.each([
    "pending",
    "paid",
    "failed",
    "cancelled",
    "refund_pending",
    "refunded",
    "chargeback"
  ])("should accept payment status %s", async (status) => {
    await expect(makePayment({ status }).validate()).resolves.toBeUndefined();
  });

  it("should allow creation before a gateway payment identifier is assigned", async () => {
    const payment = makePayment();
    expect(payment.providerPaymentId).toBeUndefined();
    await expect(payment.validate()).resolves.toBeUndefined();
  });

  it("should retain a conflicting reported gateway identifier for review", async () => {
    const payment = makePayment({
      status: "paid",
      providerPaymentId: "12345",
      conflictingProviderPaymentId: "67890",
      requiresReview: true
    });
    await expect(payment.validate()).resolves.toBeUndefined();
    expect(payment.requiresReview).toBe(true);
    expect(payment.conflictingProviderPaymentId).toBe("67890");
  });

  it("should define a unique merchant reference index", () => {
    expect(Payment.schema.indexes()).toEqual(
      expect.arrayContaining([
        [{ merchantOrderId: 1 }, expect.objectContaining({ unique: true })]
      ])
    );
  });

  it("should define an index for retrieving payment history", () => {
    expect(Payment.schema.indexes().map(([fields]) => fields)).toContainEqual({
      orderId: 1,
      createdAt: -1
    });
  });

  it("should define a unique pending attempt index for each order", () => {
    expect(Payment.schema.indexes()).toEqual(
      expect.arrayContaining([
        [
          { orderId: 1 },
          expect.objectContaining({
            unique: true,
            partialFilterExpression: { status: "pending" }
          })
        ]
      ])
    );
  });
});
