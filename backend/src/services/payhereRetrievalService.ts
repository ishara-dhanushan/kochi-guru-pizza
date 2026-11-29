// src/services/payhereRetrievalService.ts
import {
  payHereRetrievalSchema,
  payHereTokenSchema
} from "@schemas/payhereRetrievalSchemas";
import type { PaymentEnvironment, RetrievedPayment } from "@models/Payment";
import { PaymentError } from "@utils/PaymentError";

interface RetrievalCredentials {
  environment: PaymentEnvironment;
  appId: string;
  appSecret: string;
}

export type RetrievalResult =
  | { kind: "records"; transactions: RetrievedPayment[] }
  | { kind: "no_records" | "pending"; transactions: [] };

interface CachedToken extends RetrievalCredentials {
  token: string;
  expiresAt: number;
}

let cachedToken: CachedToken | undefined;
const REQUEST_TIMEOUT_MS = 5000;

function retrievalUnavailable(): PaymentError {
  return new PaymentError(
    503,
    "PAYMENT_RETRIEVAL_UNAVAILABLE",
    "PayHere retrieval is temporarily unavailable"
  );
}

function getBaseUrl(environment: PaymentEnvironment): string {
  return environment === "sandbox"
    ? "https://sandbox.payhere.lk/merchant/v1"
    : "https://www.payhere.lk/merchant/v1";
}

async function requestJson(
  url: string,
  options: RequestInit
): Promise<{ status: number; ok: boolean; body: unknown }> {
  try {
    const response = await fetch(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    const body: unknown = await response.json();
    return { status: response.status, ok: response.ok, body };
  } catch {
    // Do not log gateway responses, tokens or credentials.
    throw retrievalUnavailable();
  }
}

async function getAccessToken(
  credentials: RetrievalCredentials
): Promise<string> {
  if (
    cachedToken &&
    cachedToken.environment === credentials.environment &&
    cachedToken.appId === credentials.appId &&
    cachedToken.appSecret === credentials.appSecret &&
    cachedToken.expiresAt > Date.now()
  ) {
    return cachedToken.token;
  }
  const startedAt = Date.now();
  const authorization = Buffer.from(
    `${credentials.appId}:${credentials.appSecret}`,
    "utf8"
  ).toString("base64");
  const response = await requestJson(
    `${getBaseUrl(credentials.environment)}/oauth/token`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${authorization}`,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({ grant_type: "client_credentials" })
    }
  );
  const parsed = payHereTokenSchema.safeParse(response.body);
  if (!response.ok || !parsed.success) throw retrievalUnavailable();
  cachedToken = {
    ...credentials,
    token: parsed.data.access_token,
    expiresAt: startedAt + Math.max(0, parsed.data.expires_in - 15) * 1000
  };
  return cachedToken.token;
}

export async function retrievePayHerePayments(
  merchantOrderId: string,
  credentials: RetrievalCredentials
): Promise<RetrievalResult> {
  if (!credentials.appId || !credentials.appSecret)
    throw retrievalUnavailable();
  const url = `${getBaseUrl(credentials.environment)}/payment/search?${new URLSearchParams({ order_id: merchantOrderId })}`;
  const search = (token: string) =>
    requestJson(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      cache: "no-store"
    });
  let response = await search(await getAccessToken(credentials));
  // Refresh only an explicitly invalid/expired token, once. Never retry authorization or rate-limit errors.
  if (
    response.status === 401 &&
    typeof response.body === "object" &&
    response.body !== null &&
    "error" in response.body &&
    response.body.error === "invalid_token"
  ) {
    cachedToken = undefined;
    response = await search(await getAccessToken(credentials));
  }
  if (!response.ok) throw retrievalUnavailable();
  const parsed = payHereRetrievalSchema.safeParse(response.body);
  if (!parsed.success) throw retrievalUnavailable();
  if (parsed.data.status === -1)
    return { kind: "no_records", transactions: [] };
  if (parsed.data.status === 0) return { kind: "pending", transactions: [] };
  return {
    kind: "records",
    transactions: parsed.data.data.map((record) => ({
      providerPaymentId: record.payment_id,
      merchantOrderId: record.order_id,
      amountMinor: Math.round(record.amount * 100),
      currency: record.currency,
      status: record.status
    }))
  };
}
