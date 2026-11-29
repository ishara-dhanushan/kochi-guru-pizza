// src/schemas/paymentSchemas.ts
import { z } from "zod";

export const PAYHERE_STATUS_CODES = ["2", "0", "-1", "-2", "-3"] as const;

export type PayHereStatusCode = (typeof PAYHERE_STATUS_CODES)[number];

// Preserve the original decimal representation for checksum verification.
export const PAYHERE_AMOUNT_PATTERN = /^\d{1,14}(?:\.\d{1,2})?$/;

// Discard unused gateway fields, including card-related information.
export const payHereNotificationBodySchema = z.object({
  merchant_id: z.string().min(1).max(64),
  order_id: z.string().min(1).max(128),
  payment_id: z.string().min(1).max(128),
  payhere_amount: z.string().regex(PAYHERE_AMOUNT_PATTERN),
  payhere_currency: z.literal("LKR"),
  status_code: z.enum(PAYHERE_STATUS_CODES),
  md5sig: z.string().regex(/^[a-fA-F0-9]{32}$/)
});

export const payHereNotificationSchema = z.object({
  body: payHereNotificationBodySchema
});

export type PayHereNotification = z.infer<
  typeof payHereNotificationSchema
>["body"];
