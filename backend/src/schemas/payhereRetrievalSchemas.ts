// src/schemas/payhereRetrievalSchemas.ts
import { z } from "zod";
import { PAYHERE_RETRIEVED_STATUSES } from "@models/Payment";

export const payHereTokenSchema = z.object({
  access_token: z.string().min(1).max(2048),
  token_type: z.string().refine((value) => value.toLowerCase() === "bearer"),
  expires_in: z.number().int().positive().max(86400)
});

const retrievedPaymentSchema = z.object({
  payment_id: z
    .union([
      z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      z.string().regex(/^\d{1,128}$/)
    ])
    .transform(String),
  order_id: z.string().min(1).max(128),
  currency: z.string().regex(/^[A-Z]{3}$/),
  amount: z
    .number()
    .nonnegative()
    .refine((value) => {
      const minor = Math.round(value * 100);
      return Number.isSafeInteger(minor) && minor / 100 === value;
    }),
  status: z.enum(PAYHERE_RETRIEVED_STATUSES)
});

// Strip customer, card and fee details before returning the gateway response.
export const payHereRetrievalSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal(1),
    data: z.array(retrievedPaymentSchema).min(1).max(100)
  }),
  z.object({
    status: z.literal(0),
    data: z.union([z.null(), z.array(z.never()).length(0)])
  }),
  z.object({
    status: z.literal(-1),
    msg: z
      .string()
      .refine((value) => value.trim().toLowerCase() === "no payments found"),
    data: z.null()
  })
]);
