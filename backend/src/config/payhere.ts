// src/config/payhere.ts

export const payhereNotifyPath = "/v1/payments/payhere/notify";
export const paymentCallbackPorts = {
  development: 8090,
  e2e: 8085
} as const;

interface RawPayHereConfig {
  PAYHERE_ENABLED?: string;
  PAYHERE_SANDBOX?: string;
  PAYHERE_MERCHANT_ID?: string;
  PAYHERE_MERCHANT_SECRET?: string;
  PAYHERE_NOTIFY_URL?: string;
  PAYHERE_APP_ID?: string;
  PAYHERE_APP_SECRET?: string;
  NODE_ENV?: string;
}

export interface PayHereConfig {
  PAYHERE_ENABLED: boolean;
  PAYHERE_SANDBOX: boolean;
  PAYHERE_MERCHANT_ID: string;
  PAYHERE_MERCHANT_SECRET: string;
  PAYHERE_NOTIFY_URL: string;
  PAYHERE_APP_ID: string;
  PAYHERE_APP_SECRET: string;
}

// Validate payment gateway values supplied by the centralized configuration.
export function parsePayHereConfig(input: RawPayHereConfig): PayHereConfig {
  const {
    PAYHERE_ENABLED,
    PAYHERE_SANDBOX,
    PAYHERE_MERCHANT_ID,
    PAYHERE_MERCHANT_SECRET,
    PAYHERE_NOTIFY_URL,
    PAYHERE_APP_ID,
    PAYHERE_APP_SECRET,
    NODE_ENV
  } = input;

  // Reject invalid flags instead of silently changing payment behaviour.
  if (
    PAYHERE_ENABLED !== undefined &&
    !["true", "false"].includes(PAYHERE_ENABLED)
  ) {
    throw new Error("PAYHERE_ENABLED must be either true or false");
  }

  if (
    PAYHERE_SANDBOX !== undefined &&
    !["true", "false"].includes(PAYHERE_SANDBOX)
  ) {
    throw new Error("PAYHERE_SANDBOX must be either true or false");
  }

  const enabled = PAYHERE_ENABLED === "true";
  const sandbox = PAYHERE_SANDBOX !== "false";
  const merchantId = PAYHERE_MERCHANT_ID?.trim() || "";
  const merchantSecret = PAYHERE_MERCHANT_SECRET?.trim() || "";
  const notifyUrl = PAYHERE_NOTIFY_URL?.trim() || "";
  const appId = PAYHERE_APP_ID?.trim() || "";
  const appSecret = PAYHERE_APP_SECRET?.trim() || "";

  // Retrieval is optional and remains available when new payments are disabled.
  if (Boolean(appId) !== Boolean(appSecret)) {
    throw new Error(
      "PAYHERE_APP_ID and PAYHERE_APP_SECRET must be configured together"
    );
  }
  if (appId && (!merchantId || appId.includes(":"))) {
    throw new Error(
      "PayHere retrieval requires a merchant ID and valid App ID"
    );
  }

  // Automated tests must never initiate live payments or retrieve live records.
  if (
    (enabled || appId) &&
    !sandbox &&
    (NODE_ENV === "test" || NODE_ENV === "e2e")
  ) {
    throw new Error("Live PayHere payments are not allowed in automated tests");
  }

  // Existing cash payments must work without merchant credentials.
  if (enabled) {
    const requiredPayHereEnvVars = {
      PAYHERE_MERCHANT_ID: merchantId,
      PAYHERE_MERCHANT_SECRET: merchantSecret,
      PAYHERE_NOTIFY_URL: notifyUrl
    };

    const missingPayHereEnvVars = Object.entries(requiredPayHereEnvVars)
      .filter(([, value]) => !value)
      .map(([name]) => name);

    if (missingPayHereEnvVars.length > 0) {
      throw new Error(
        `Missing required PayHere environment variables: ${missingPayHereEnvVars.join(", ")}`
      );
    }
  }

  // Validate configured callback URLs without making network requests.
  if (notifyUrl) {
    let parsedUrl: URL;

    try {
      parsedUrl = new URL(notifyUrl);
    } catch {
      throw new Error("PAYHERE_NOTIFY_URL must be a valid HTTPS URL");
    }

    if (
      parsedUrl.protocol !== "https:" ||
      parsedUrl.username ||
      parsedUrl.password ||
      parsedUrl.hash
    ) {
      throw new Error("PAYHERE_NOTIFY_URL must be a valid HTTPS URL");
    }
  }

  return {
    PAYHERE_ENABLED: enabled,
    PAYHERE_SANDBOX: sandbox,
    PAYHERE_MERCHANT_ID: merchantId,
    PAYHERE_MERCHANT_SECRET: merchantSecret,
    PAYHERE_NOTIFY_URL: notifyUrl,
    PAYHERE_APP_ID: appId,
    PAYHERE_APP_SECRET: appSecret
  };
}
