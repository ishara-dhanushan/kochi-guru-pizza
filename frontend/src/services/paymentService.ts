// src/services/paymentService.ts
import { httpClient } from "@lib/httpClient";
import type {
  InitiatePaymentPayload,
  InitiatePaymentResponse,
  PaymentAvailability,
  PaymentRecord,
  ReconciliationResponse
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

export const getPayment = (
  orderId: string
): Promise<{ payment: PaymentRecord | null }> =>
  httpClient<{ payment: PaymentRecord | null }>(
    `/orders/${encodeURIComponent(orderId)}/payments`,
    { cache: "no-store" }
  );

export const reconcilePayment = (
  orderId: string
): Promise<ReconciliationResponse> =>
  httpClient<ReconciliationResponse>(
    `/orders/${encodeURIComponent(orderId)}/payments/reconcile`,
    {
      method: "POST",
      cache: "no-store",
      retryTransientErrors: false
    }
  );

export const paymentService = {
  getAvailability,
  initiatePayment,
  getPayment,
  reconcilePayment
};
