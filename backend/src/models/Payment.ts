// src/models/Payment.ts
import mongoose, { Schema, Document, Types } from "mongoose";
import { PAYMENT_STATUSES, type PaymentStatus } from "@models/Order";

// Payment attempts cannot use the unpaid order status.
export const PAYMENT_ATTEMPT_STATUSES = PAYMENT_STATUSES.filter(
  (status) => status !== "unpaid"
);

export type PaymentAttemptStatus = Exclude<PaymentStatus, "unpaid">;

export const PAYMENT_ENVIRONMENTS = ["sandbox", "live"] as const;

export type PaymentEnvironment = (typeof PAYMENT_ENVIRONMENTS)[number];

export const PAYHERE_RETRIEVED_STATUSES = [
  "RECEIVED",
  "REFUND REQUESTED",
  "REFUND PROCESSING",
  "REFUNDED",
  "CHARGEBACKED"
] as const;
export type PayHereRetrievedStatus =
  (typeof PAYHERE_RETRIEVED_STATUSES)[number];

export const RECONCILIATION_OUTCOMES = [
  "matched",
  "no_records",
  "pending",
  "review_required"
] as const;
export type ReconciliationOutcome = (typeof RECONCILIATION_OUTCOMES)[number];

export interface RetrievedPayment {
  providerPaymentId: string;
  merchantOrderId: string;
  amountMinor: number;
  currency: string;
  status: PayHereRetrievedStatus;
}

export interface PaymentReconciliation {
  checkedAt: Date;
  checkedBy: Types.ObjectId;
  outcome: ReconciliationOutcome;
  transactions: RetrievedPayment[];
}

export interface IPayment extends Document {
  orderId: Types.ObjectId;

  provider: "payhere";
  environment: PaymentEnvironment;
  merchantId: string;
  merchantOrderId: string;
  providerPaymentId?: string;
  // Gateway payment IDs are reported but are not covered by the checksum.
  conflictingProviderPaymentId?: string;
  requiresReview: boolean;
  lastReconciliation?: PaymentReconciliation;

  // Store monetary values as integer minor units.
  amountMinor: number;
  currency: "LKR";

  status: PaymentAttemptStatus;
  paidAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}

// Only retain the financial evidence needed to reconcile a payment.
const RetrievedPaymentSchema = new Schema<RetrievedPayment>(
  {
    providerPaymentId: { type: String, required: true, maxlength: 128 },
    merchantOrderId: { type: String, required: true, maxlength: 128 },
    amountMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger
    },
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
    status: { type: String, enum: PAYHERE_RETRIEVED_STATUSES, required: true }
  },
  { _id: false }
);

export const PaymentReconciliationSchema = new Schema<PaymentReconciliation>(
  {
    checkedAt: { type: Date, required: true },
    checkedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    outcome: { type: String, enum: RECONCILIATION_OUTCOMES, required: true },
    transactions: {
      type: [RetrievedPaymentSchema],
      required: true,
      validate: (transactions: RetrievedPayment[]) => transactions.length <= 100
    }
  },
  { _id: false }
);

const PaymentSchema = new Schema<IPayment>(
  {
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
      immutable: true
    },
    provider: {
      type: String,
      enum: ["payhere"],
      default: "payhere",
      required: true,
      immutable: true
    },
    environment: {
      type: String,
      enum: PAYMENT_ENVIRONMENTS,
      required: true,
      immutable: true
    },
    merchantId: {
      type: String,
      required: true,
      immutable: true,
      maxlength: 64
    },
    merchantOrderId: {
      type: String,
      required: true,
      immutable: true,
      maxlength: 128
    },
    providerPaymentId: {
      type: String,
      maxlength: 128
    },
    conflictingProviderPaymentId: {
      type: String,
      maxlength: 128
    },
    requiresReview: {
      type: Boolean,
      default: false,
      required: true
    },
    lastReconciliation: {
      type: PaymentReconciliationSchema
    },
    amountMinor: {
      type: Number,
      required: true,
      immutable: true,
      min: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: "Payment amount must be an integer in minor units"
      }
    },
    currency: {
      type: String,
      enum: ["LKR"],
      default: "LKR",
      required: true,
      immutable: true
    },
    status: {
      type: String,
      enum: PAYMENT_ATTEMPT_STATUSES,
      default: "pending",
      required: true
    },
    paidAt: {
      type: Date
    }
  },
  {
    timestamps: true
  }
);

// Identify each payment attempt using a unique merchant reference.
PaymentSchema.index(
  {
    merchantOrderId: 1
  },
  {
    unique: true
  }
);

// Enforce one payment per order, regardless of its status.
PaymentSchema.index({ orderId: 1 }, { unique: true });

const Payment = mongoose.model<IPayment>("Payment", PaymentSchema);

export default Payment;
