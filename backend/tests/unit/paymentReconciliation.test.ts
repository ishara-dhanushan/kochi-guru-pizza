// tests/unit/paymentReconciliation.test.ts
import { describe, expect, it } from "@jest/globals";
import type { PaymentAttemptStatus, RetrievedPayment } from "@models/Payment";
import { resolvePaymentReconciliation } from "@utils/paymentReconciliation";

const target = {
  merchantOrderId: "reference-1",
  amountMinor: 600000,
  currency: "LKR",
  status: "pending" as PaymentAttemptStatus,
  requiresReview: false
};
const record: RetrievedPayment = {
  merchantOrderId: target.merchantOrderId,
  providerPaymentId: "12345",
  amountMinor: target.amountMinor,
  currency: "LKR",
  status: "RECEIVED"
};

describe("Payment reconciliation decisions", () => {
  it.each<[RetrievedPayment["status"], PaymentAttemptStatus]>([
    ["RECEIVED", "paid"],
    ["REFUND REQUESTED", "refund_pending"],
    ["REFUND PROCESSING", "refund_pending"],
    ["REFUNDED", "refunded"],
    ["CHARGEBACKED", "chargeback"]
  ])("should map verified %s to %s", (status, expected) => {
    expect(
      resolvePaymentReconciliation(
        target,
        { kind: "records", transactions: [{ ...record, status }] },
        false
      )
    ).toMatchObject({
      status: expected,
      verifiedProviderPaymentId: record.providerPaymentId
    });
  });

  it.each(["pending", "no_records"] as const)(
    "should leave payment unchanged when retrieval is %s",
    (kind) => {
      expect(
        resolvePaymentReconciliation(target, { kind, transactions: [] }, false)
      ).toEqual({ status: "pending", requiresReview: false, outcome: kind });
    }
  );

  it.each<Partial<RetrievedPayment>>([
    { merchantOrderId: "other" },
    { amountMinor: 1 },
    { currency: "USD" }
  ])("should flag a mismatched record %# without marking paid", (overrides) => {
    expect(
      resolvePaymentReconciliation(
        target,
        { kind: "records", transactions: [{ ...record, ...overrides }] },
        false
      )
    ).toEqual({
      status: "pending",
      requiresReview: true,
      outcome: "review_required"
    });
  });

  it("should retain all duplicate records for manual review without marking paid", () => {
    expect(
      resolvePaymentReconciliation(
        target,
        {
          kind: "records",
          transactions: [record, { ...record, providerPaymentId: "67890" }]
        },
        false
      )
    ).toEqual({
      status: "pending",
      requiresReview: true,
      outcome: "review_required"
    });
  });

  it.each(["refunded", "chargeback", "refund_pending"] as const)(
    "should not downgrade %s based on a received record",
    (status) => {
      expect(
        resolvePaymentReconciliation(
          { ...target, status },
          { kind: "records", transactions: [record] },
          false
        )
      ).toMatchObject({
        status,
        requiresReview: true,
        outcome: "review_required"
      });
    }
  );

  it("should flag late successful payment for a cancelled order", () => {
    expect(
      resolvePaymentReconciliation(
        target,
        { kind: "records", transactions: [record] },
        true
      )
    ).toMatchObject({
      status: "paid",
      requiresReview: true,
      outcome: "review_required"
    });
  });

  it("should preserve existing review flags and detect conflicting reported identifiers", () => {
    for (const payment of [
      { ...target, requiresReview: true },
      { ...target, providerPaymentId: "other" }
    ]) {
      expect(
        resolvePaymentReconciliation(
          payment,
          { kind: "records", transactions: [record] },
          false
        )
      ).toMatchObject({
        status: "paid",
        requiresReview: true,
        verifiedProviderPaymentId: record.providerPaymentId
      });
    }
  });
});
