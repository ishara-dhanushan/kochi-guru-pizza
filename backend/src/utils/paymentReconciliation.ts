// src/utils/paymentReconciliation.ts
import type {
  PaymentAttemptStatus,
  ReconciliationOutcome,
  RetrievedPayment
} from "@models/Payment";
import type { RetrievalResult } from "@services/payhereRetrievalService";

interface ReconciliationTarget {
  merchantOrderId: string;
  amountMinor: number;
  currency: string;
  status: PaymentAttemptStatus;
  providerPaymentId?: string;
  requiresReview: boolean;
}

interface ReconciliationDecision {
  outcome: ReconciliationOutcome;
  status: PaymentAttemptStatus;
  requiresReview: boolean;
  verifiedProviderPaymentId?: string;
}

const gatewayStatuses: Record<
  RetrievedPayment["status"],
  PaymentAttemptStatus
> = {
  RECEIVED: "paid",
  "REFUND REQUESTED": "refund_pending",
  "REFUND PROCESSING": "refund_pending",
  REFUNDED: "refunded",
  CHARGEBACKED: "chargeback"
};

export function resolvePaymentReconciliation(
  payment: ReconciliationTarget,
  result: RetrievalResult,
  orderCancelled: boolean
): ReconciliationDecision {
  const unchanged = {
    status: payment.status,
    requiresReview: payment.requiresReview
  };
  // A missing or pending record cannot revoke a previously issued checkout request.
  if (result.kind !== "records") return { ...unchanged, outcome: result.kind };
  const [record] = result.transactions;
  if (
    result.transactions.length !== 1 ||
    !record ||
    record.merchantOrderId !== payment.merchantOrderId ||
    record.currency !== payment.currency ||
    record.amountMinor !== payment.amountMinor
  ) {
    return { ...unchanged, outcome: "review_required", requiresReview: true };
  }
  const reportedStatus = gatewayStatuses[record.status];
  const terminalConflict =
    (payment.status === "refunded" || payment.status === "chargeback") &&
    payment.status !== reportedStatus;
  const staleReceived =
    payment.status === "refund_pending" && reportedStatus === "paid";
  if (terminalConflict || staleReceived) {
    return { ...unchanged, outcome: "review_required", requiresReview: true };
  }
  const requiresReview =
    payment.requiresReview ||
    Boolean(
      payment.providerPaymentId &&
      payment.providerPaymentId !== record.providerPaymentId
    ) ||
    reportedStatus === "chargeback" ||
    (orderCancelled && reportedStatus === "paid");
  return {
    outcome: requiresReview ? "review_required" : "matched",
    status: reportedStatus,
    requiresReview,
    verifiedProviderPaymentId: record.providerPaymentId
  };
}
