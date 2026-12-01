// src/models/PaymentCheck.ts
import mongoose, { Schema, Types } from "mongoose";
import {
  PaymentReconciliationSchema,
  type PaymentReconciliation
} from "@models/Payment";

interface IPaymentCheck {
  paymentId: Types.ObjectId;
  orderId: Types.ObjectId;
  result: PaymentReconciliation;
}

// Preserve reconciliation evidence even if a subsequent lookup is inconclusive.
const PaymentCheckSchema = new Schema<IPaymentCheck>(
  {
    paymentId: {
      type: Schema.Types.ObjectId,
      ref: "Payment",
      required: true,
      immutable: true
    },
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
      immutable: true
    },
    result: {
      type: PaymentReconciliationSchema,
      required: true,
      immutable: true
    }
  },
  { versionKey: false }
);

PaymentCheckSchema.index({
  paymentId: 1,
  "result.checkedAt": -1
});

PaymentCheckSchema.index({ orderId: 1 });

const PaymentCheck = mongoose.model<IPaymentCheck>(
  "PaymentCheck",
  PaymentCheckSchema
);

export default PaymentCheck;
