// src/utils/paymentStatus.ts
import type { PaymentAttemptStatus } from "@models/Payment";

// A delayed failure or pending notification cannot undo verified payment.
// A delayed success after failure/cancellation must still record received funds.
export function resolvePaymentStatus(
  current: PaymentAttemptStatus,
  reported: PaymentAttemptStatus
): PaymentAttemptStatus {
  if (current === "chargeback" || current === "refunded") return current;
  if (reported === "chargeback") return "chargeback";
  if (current === "paid" || current === "refund_pending") return current;
  if (reported === "paid") return "paid";
  if (current === "failed" || current === "cancelled") return current;
  return reported;
}
