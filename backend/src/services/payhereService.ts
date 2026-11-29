// src/services/payhereService.ts
import { createHash, timingSafeEqual } from "node:crypto";
import type { PaymentAttemptStatus } from "@models/Payment";
import {
  PAYHERE_AMOUNT_PATTERN,
  type PayHereNotification,
  type PayHereStatusCode
} from "@schemas/paymentSchemas";

interface PayHereCredentials {
  merchantId: string;
  merchantSecret: string;
}

interface PayHereCheckoutHashInput extends PayHereCredentials {
  merchantOrderId: string;
  amountMinor: number;
}

const PAYHERE_STATUS_MAP: Record<PayHereStatusCode, PaymentAttemptStatus> = {
  "2": "paid",
  "0": "pending",
  "-1": "cancelled",
  "-2": "failed",
  "-3": "chargeback"
};

// PayHere requires uppercase MD5 checksums.
function md5Uppercase(value: string): string {
  return createHash("md5").update(value, "utf8").digest("hex").toUpperCase();
}

// Format integer minor units without locale-dependent separators.
export function formatPayHereAmount(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new RangeError("Invalid payment amount");
  }

  const whole = Math.floor(amountMinor / 100);
  const fraction = String(amountMinor % 100).padStart(2, "0");

  return `${whole}.${fraction}`;
}

// Convert gateway amounts to minor units after checksum verification.
export function parsePayHereAmount(amount: string): number {
  if (!PAYHERE_AMOUNT_PATTERN.test(amount)) {
    throw new RangeError("Invalid PayHere amount");
  }

  const [whole, fraction = ""] = amount.split(".");
  const amountMinor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));

  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new RangeError("Invalid PayHere amount");
  }

  return amountMinor;
}

// Generate the server-side hash required by the PayHere JavaScript SDK.
export function generatePayHereCheckoutHash(
  input: PayHereCheckoutHashInput
): string {
  const { merchantId, merchantSecret, merchantOrderId, amountMinor } = input;

  if (!merchantId || !merchantSecret || !merchantOrderId) {
    throw new Error("Missing PayHere checkout signing information");
  }

  const amount = formatPayHereAmount(amountMinor);
  const hashedSecret = md5Uppercase(merchantSecret);

  return md5Uppercase(
    merchantId + merchantOrderId + amount + "LKR" + hashedSecret
  );
}

// Verify the notification using the original signed field values.
export function verifyPayHereNotification(
  notification: PayHereNotification,
  credentials: PayHereCredentials
): boolean {
  if (
    !credentials.merchantId ||
    !credentials.merchantSecret ||
    notification.merchant_id !== credentials.merchantId
  ) {
    return false;
  }

  if (!/^[a-fA-F0-9]{32}$/.test(notification.md5sig)) {
    return false;
  }

  const hashedSecret = md5Uppercase(credentials.merchantSecret);
  const expectedSignature = md5Uppercase(
    notification.merchant_id +
      notification.order_id +
      notification.payhere_amount +
      notification.payhere_currency +
      notification.status_code +
      hashedSecret
  );

  // Compare equal-length digests without an early-exit comparison.
  return timingSafeEqual(
    Buffer.from(expectedSignature, "hex"),
    Buffer.from(notification.md5sig, "hex")
  );
}

export function getPayHerePaymentStatus(
  statusCode: PayHereStatusCode
): PaymentAttemptStatus {
  return PAYHERE_STATUS_MAP[statusCode];
}
