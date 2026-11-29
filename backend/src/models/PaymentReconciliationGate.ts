// src/models/PaymentReconciliationGate.ts
import mongoose, { Schema } from "mongoose";

interface IPaymentReconciliationGate {
  _id: string;
  availableAt: Date;
}

// Persist the merchant-wide request cooldown across serverless instances.
const PaymentReconciliationGateSchema = new Schema<IPaymentReconciliationGate>(
  {
    _id: { type: String, required: true },
    availableAt: { type: Date, required: true }
  },
  { versionKey: false }
);

const PaymentReconciliationGate = mongoose.model<IPaymentReconciliationGate>(
  "PaymentReconciliationGate",
  PaymentReconciliationGateSchema
);

export default PaymentReconciliationGate;
