// tests/unit/environment.test.ts
import { describe, expect, it } from "@jest/globals";
import {
  E2E_REQUIRED_VARIABLES,
  parseUploadPrefix,
  resolveRuntimeEnvironment
} from "@config/environment";

const ordinary = {
  NODE_ENV: "development",
  MONGO_DB_URI:
    "mongodb+srv://app:password@cluster.example.com/kochi_guru_pizza",
  MONGO_DB_URI_TEST:
    "mongodb+srv://test:password@cluster.example.com/kochi_guru_pizza_test",
  R2_BUCKET_NAME: "kochi-guru-pizza-uploads",
  R2_UPLOAD_PREFIX: "uploads/",
  R2_ACCESS_KEY_ID: "application-access-key",
  R2_SECRET_ACCESS_KEY: "application-secret",
  R2_PUBLIC_DOMAIN: "https://assets.example.com",
  PAYHERE_ENABLED: "true",
  PAYHERE_SANDBOX: "false",
  PAYHERE_MERCHANT_ID: "live-merchant",
  PAYHERE_MERCHANT_SECRET: "live-secret",
  PAYHERE_NOTIFY_URL: "https://api.example.com/v1/payments/payhere/notify",
  PAYHERE_APP_ID: "live-app",
  PAYHERE_APP_SECRET: "live-app-secret",
  JWT_SECRET: "shared-secret",
  GOOGLE_CLIENT_ID: "shared-google-client"
};

const e2e = {
  ...ordinary,
  NODE_ENV: "e2e",
  MONGO_DB_URI_E2E:
    "mongodb+srv://e2e:password@cluster.example.com/kochi_guru_pizza_e2e",
  CLOUDFLARE_ACCOUNT_ID_E2E: "test-account",
  R2_ACCESS_KEY_ID_E2E: "test-access-key",
  R2_SECRET_ACCESS_KEY_E2E: "test-secret",
  R2_PUBLIC_DOMAIN_E2E: "https://assets.example.com/",
  R2_BUCKET_NAME_E2E: "kochi-guru-pizza-uploads",
  R2_UPLOAD_PREFIX_E2E: "e2e/uploads/",
  PAYHERE_MERCHANT_ID_E2E: "sandbox-merchant",
  PAYHERE_MERCHANT_SECRET_E2E: "sandbox-secret",
  PAYHERE_NOTIFY_URL_E2E:
    "https://e2e-api.example.com/v1/payments/payhere/notify",
  PAYHERE_APP_ID_E2E: "sandbox-app",
  PAYHERE_APP_SECRET_E2E: "sandbox-app-secret"
};

describe("Runtime environment isolation", () => {
  it("should select only E2E provider credentials while preserving shared auth settings", () => {
    const original = { ...e2e };
    const selected = resolveRuntimeEnvironment(original);
    expect(selected).toMatchObject({
      MONGO_DB_URI: e2e.MONGO_DB_URI_E2E,
      CLOUDFLARE_ACCOUNT_ID: e2e.CLOUDFLARE_ACCOUNT_ID_E2E,
      R2_ACCESS_KEY_ID: e2e.R2_ACCESS_KEY_ID_E2E,
      R2_SECRET_ACCESS_KEY: e2e.R2_SECRET_ACCESS_KEY_E2E,
      R2_BUCKET_NAME: e2e.R2_BUCKET_NAME_E2E,
      R2_PUBLIC_DOMAIN: "https://assets.example.com",
      R2_UPLOAD_PREFIX: "e2e/uploads/",
      PAYHERE_ENABLED: "true",
      PAYHERE_SANDBOX: "true",
      PAYHERE_MERCHANT_ID: e2e.PAYHERE_MERCHANT_ID_E2E,
      PAYHERE_MERCHANT_SECRET: e2e.PAYHERE_MERCHANT_SECRET_E2E,
      PAYHERE_NOTIFY_URL: e2e.PAYHERE_NOTIFY_URL_E2E,
      PAYHERE_APP_ID: e2e.PAYHERE_APP_ID_E2E,
      PAYHERE_APP_SECRET: e2e.PAYHERE_APP_SECRET_E2E,
      JWT_SECRET: ordinary.JWT_SECRET,
      GOOGLE_CLIENT_ID: ordinary.GOOGLE_CLIENT_ID
    });
    expect(original).toEqual(e2e);
  });

  it.each(E2E_REQUIRED_VARIABLES)(
    "should reject a missing or blank %s even when normal credentials exist",
    (key) => {
      expect(() =>
        resolveRuntimeEnvironment({ ...e2e, [key]: undefined })
      ).toThrow(key);
      expect(() => resolveRuntimeEnvironment({ ...e2e, [key]: " " })).toThrow(
        key
      );
    }
  );

  it.each(["development", "production", "test"])(
    "should not override ordinary credentials in %s",
    (nodeEnv) => {
      const source = { ...e2e, NODE_ENV: nodeEnv };
      expect(resolveRuntimeEnvironment(source)).toEqual(source);
    }
  );

  it("should preserve the existing production upload directory by default", () => {
    expect(
      resolveRuntimeEnvironment({ NODE_ENV: "production" }).R2_UPLOAD_PREFIX
    ).toBe("uploads/");
  });

  it.each([
    ordinary.MONGO_DB_URI,
    ordinary.MONGO_DB_URI_TEST,
    "mongodb+srv://cluster.example.com/kochi_guru_pizza_e2e_backup"
  ])("should reject a database outside the exact E2E name", (uri) => {
    expect(() =>
      resolveRuntimeEnvironment({ ...e2e, MONGO_DB_URI_E2E: uri })
    ).toThrow("MONGO_DB_URI_E2E");
  });

  it("should reject sharing the ordinary database under different credentials", () => {
    expect(() =>
      resolveRuntimeEnvironment({
        ...e2e,
        MONGO_DB_URI:
          "mongodb+srv://other:password@cluster.example.com/kochi_guru_pizza_e2e"
      })
    ).toThrow("cannot share");
  });

  it.each([
    "",
    "uploads/",
    "e2e/",
    "/e2e/uploads/",
    "e2e/../uploads/",
    "e2e//uploads/",
    "e2e/uploads"
  ])("should reject an unsafe E2E upload prefix %s", (prefix) => {
    expect(() =>
      resolveRuntimeEnvironment({ ...e2e, R2_UPLOAD_PREFIX_E2E: prefix })
    ).toThrow("R2_UPLOAD_PREFIX_E2E");
  });

  it.each(["", "/", "e2e/uploads/", "E2E/uploads/", "uploads/../", "uploads"])(
    "should reject an unsafe ordinary upload prefix %s",
    (prefix) => {
      expect(() => parseUploadPrefix(prefix)).toThrow("R2_UPLOAD_PREFIX");
    }
  );

  it.each([
    "http://localhost:5005/v1/payments/payhere/notify",
    "https://localhost/v1/payments/payhere/notify",
    "https://api.example.com/incorrect",
    "https://user:password@api.example.com/v1/payments/payhere/notify",
    "https://api.example.com/v1/payments/payhere/notify?token=secret"
  ])("should reject an invalid E2E callback URL", (url) => {
    expect(() =>
      resolveRuntimeEnvironment({ ...e2e, PAYHERE_NOTIFY_URL_E2E: url })
    ).toThrow("PAYHERE_NOTIFY_URL_E2E");
  });

  it.each([
    "PAYHERE_MERCHANT_ID",
    "PAYHERE_MERCHANT_SECRET",
    "PAYHERE_APP_ID",
    "PAYHERE_APP_SECRET",
    "PAYHERE_NOTIFY_URL"
  ] as const)("should reject accidental reuse of known live %s", (key) => {
    expect(() =>
      resolveRuntimeEnvironment({ ...e2e, [`${key}_E2E`]: ordinary[key] })
    ).toThrow(`${key}_E2E`);
  });
});
