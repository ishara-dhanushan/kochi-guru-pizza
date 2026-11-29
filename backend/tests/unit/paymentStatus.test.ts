// tests/unit/paymentStatus.test.ts
import { describe, expect, it } from "@jest/globals";
import type { PaymentAttemptStatus } from "@models/Payment";
import { resolvePaymentStatus } from "@utils/paymentStatus";

describe("Payment notification state transitions", () => {
  it.each<[PaymentAttemptStatus, PaymentAttemptStatus, PaymentAttemptStatus]>([
    ["pending", "pending", "pending"],
    ["pending", "paid", "paid"],
    ["pending", "failed", "failed"],
    ["pending", "cancelled", "cancelled"],
    ["pending", "chargeback", "chargeback"],
    ["failed", "pending", "failed"],
    ["cancelled", "pending", "cancelled"],
    ["failed", "paid", "paid"],
    ["cancelled", "paid", "paid"],
    ["paid", "failed", "paid"],
    ["paid", "pending", "paid"],
    ["paid", "cancelled", "paid"],
    ["paid", "chargeback", "chargeback"],
    ["chargeback", "paid", "chargeback"],
    ["refund_pending", "paid", "refund_pending"],
    ["refund_pending", "chargeback", "chargeback"],
    ["refunded", "paid", "refunded"]
  ])("should resolve %s and %s to %s", (current, reported, expected) => {
    expect(resolvePaymentStatus(current, reported)).toBe(expected);
  });
});
