// src/schemas/paymentSchemas.ts
import { z } from "zod";
import { orderParamsSchema } from "@schemas/orderSchemas";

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

// Payment initiation accepts billing details, never prices or gateway fields.
const billingText = (maxLength: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .refine(
      (value) =>
        !/[<>]/.test(value) &&
        Array.from(value).every((character) => {
          const code = character.charCodeAt(0);
          return code >= 32 && (code < 127 || code > 159);
        }),
      "Billing details must contain plain text"
    );

export const initiatePaymentSchema = z.object({
  params: orderParamsSchema,
  body: z.strictObject({
    firstName: billingText(100),
    lastName: billingText(100),
    address: billingText(500),
    city: billingText(100),
    country: billingText(100)
  })
});

export type InitiatePaymentInput = z.infer<
  typeof initiatePaymentSchema
>["body"];
