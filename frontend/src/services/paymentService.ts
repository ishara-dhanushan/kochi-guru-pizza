// src/services/paymentService.ts
import { httpClient } from "@lib/httpClient";
import type {
  InitiatePaymentPayload,
  InitiatePaymentResponse,
  PaymentAvailability,
  PaymentRecord
} from "@typings/payment";

export const getAvailability = (): Promise<PaymentAvailability> =>
  httpClient<PaymentAvailability>("/payments/availability", {
    cache: "no-store",
    retryTransientErrors: false
  });

export const initiatePayment = (
  orderId: string,
  payload: InitiatePaymentPayload
): Promise<InitiatePaymentResponse> =>
  httpClient<InitiatePaymentResponse>(
    `/orders/${encodeURIComponent(orderId)}/payments`,
    {
      method: "POST",
      body: JSON.stringify(payload),
      cache: "no-store",
      retryTransientErrors: false
    }
  );

export const getPayments = (
  orderId: string
): Promise<{ payments: PaymentRecord[] }> =>
  httpClient<{ payments: PaymentRecord[] }>(
    `/orders/${encodeURIComponent(orderId)}/payments`,
    { cache: "no-store" }
  );

export const paymentService = { getAvailability, initiatePayment, getPayments };
