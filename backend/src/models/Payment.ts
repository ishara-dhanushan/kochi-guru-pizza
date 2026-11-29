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

  // Store monetary values as integer minor units.
  amountMinor: number;
  currency: "LKR";

  status: PaymentAttemptStatus;
  paidAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}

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

// Retrieve payment attempts associated with an order.
PaymentSchema.index({
  orderId: 1,
  createdAt: -1
});

// Prevent multiple pending payment attempts for the same order.
PaymentSchema.index(
  {
    orderId: 1
  },
  {
    unique: true,
    partialFilterExpression: {
      status: "pending"
    }
  }
);

const Payment = mongoose.model<IPayment>("Payment", PaymentSchema);

export default Payment;
