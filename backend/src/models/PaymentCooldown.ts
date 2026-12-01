// src/models/PaymentCooldown.ts
import mongoose, { Schema } from "mongoose";

interface IPaymentCooldown {
  _id: string;
  availableAt: Date;
}

// Persist the merchant-wide request cooldown across serverless instances.
const PaymentCooldownSchema = new Schema<IPaymentCooldown>(
  {
    _id: { type: String, required: true },
    availableAt: { type: Date, required: true }
  },
  { versionKey: false }
);

const PaymentCooldown = mongoose.model<IPaymentCooldown>(
  "PaymentCooldown",
  PaymentCooldownSchema
);

export default PaymentCooldown;
