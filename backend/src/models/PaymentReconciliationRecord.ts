// src/models/PaymentReconciliationRecord.ts
import mongoose, { Schema, Types } from "mongoose";
import {
  PaymentReconciliationSchema,
  type PaymentReconciliation
} from "@models/Payment";

interface IPaymentReconciliationRecord {
  paymentId: Types.ObjectId;
  orderId: Types.ObjectId;
  result: PaymentReconciliation;
}

// Preserve reconciliation evidence even if a subsequent lookup is inconclusive.
const PaymentReconciliationRecordSchema =
  new Schema<IPaymentReconciliationRecord>(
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

PaymentReconciliationRecordSchema.index({
  paymentId: 1,
  "result.checkedAt": -1
});
PaymentReconciliationRecordSchema.index({ orderId: 1 });

const PaymentReconciliationRecord =
  mongoose.model<IPaymentReconciliationRecord>(
    "PaymentReconciliationRecord",
    PaymentReconciliationRecordSchema
  );

export default PaymentReconciliationRecord;
