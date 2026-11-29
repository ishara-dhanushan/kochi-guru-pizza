// src/types/payment.ts
import type { OrderRecord, PaymentStatus } from "@typings/order";

export type ReconciliationOutcome =
  "matched" | "no_records" | "pending" | "review_required";

export interface RetrievedPayment {
  providerPaymentId: string;
  merchantOrderId: string;
  amountMinor: number;
  currency: string;
  status:
    | "RECEIVED"
    | "REFUND REQUESTED"
    | "REFUND PROCESSING"
    | "REFUNDED"
    | "CHARGEBACKED";
}

export interface ReconciliationResponse {
  outcome: ReconciliationOutcome;
  order: OrderRecord;
}

export interface PaymentAvailability {
  enabled: boolean;
}

export interface InitiatePaymentPayload {
  firstName: string;
  lastName: string;
  address: string;
  city: string;
  country: string;
}

export interface PaymentRecord {
  _id: string;
  orderId: string;
  provider: "payhere";
  environment: "sandbox" | "live";
  merchantOrderId: string;
  amountMinor: number;
  currency: "LKR";
  status: Exclude<PaymentStatus, "unpaid">;
  requiresReview: boolean;
  paidAt?: string;
  createdAt: string;
  updatedAt: string;
  providerPaymentId?: string;
  conflictingProviderPaymentId?: string;
  lastReconciledAt?: string;
  reconciliationOutcome?: ReconciliationOutcome;
  lastReconciliation?: {
    checkedAt: string;
    checkedBy: string;
    outcome: ReconciliationOutcome;
    transactions: RetrievedPayment[];
  };
}

export interface PayHereCheckout {
  sandbox: boolean;
  merchant_id: string;
  notify_url: string;
  order_id: string;
  items: string;
  amount: string;
  currency: "LKR";
  hash: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  country: string;
}

export interface InitiatePaymentResponse {
  payment: PaymentRecord;
  checkout: PayHereCheckout;
}

export interface PayHereSdk {
  startPayment: (
    payment: PayHereCheckout & {
      return_url: undefined;
      cancel_url: undefined;
    }
  ) => void;
  onCompleted?: (orderId: string) => void;
  onDismissed?: () => void;
  onError?: (error: unknown) => void;
}

declare global {
  interface Window {
    payhere?: PayHereSdk;
  }
}
