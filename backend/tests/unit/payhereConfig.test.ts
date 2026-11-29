// tests/unit/payhereConfig.test.ts
import { describe, expect, it } from "@jest/globals";
import { parsePayHereConfig } from "@config/payhere";

const enabledEnvironment = {
  NODE_ENV: "development",
  PAYHERE_ENABLED: "true",
  PAYHERE_SANDBOX: "true",
  PAYHERE_MERCHANT_ID: "1234567",
  PAYHERE_MERCHANT_SECRET: "test-merchant-secret",
  PAYHERE_NOTIFY_URL: "https://example.test/v1/payments/payhere/notify"
};

describe("PayHere environment configuration", () => {
  it("should default to disabled payments and sandbox mode", () => {
    expect(parsePayHereConfig({})).toEqual({
      PAYHERE_ENABLED: false,
      PAYHERE_SANDBOX: true,
      PAYHERE_MERCHANT_ID: "",
      PAYHERE_MERCHANT_SECRET: "",
      PAYHERE_NOTIFY_URL: "",
      PAYHERE_APP_ID: "",
      PAYHERE_APP_SECRET: ""
    });
  });

  it("should allow explicitly disabled payments without credentials", () => {
    expect(parsePayHereConfig({ PAYHERE_ENABLED: "false" })).toEqual({
      PAYHERE_ENABLED: false,
      PAYHERE_SANDBOX: true,
      PAYHERE_MERCHANT_ID: "",
      PAYHERE_MERCHANT_SECRET: "",
      PAYHERE_NOTIFY_URL: "",
      PAYHERE_APP_ID: "",
      PAYHERE_APP_SECRET: ""
    });
  });

  it("should preserve credentials when payment initiation is disabled", () => {
    const result = parsePayHereConfig({
      ...enabledEnvironment,
      PAYHERE_ENABLED: "false"
    });

    expect(result.PAYHERE_ENABLED).toBe(false);
    expect(result.PAYHERE_MERCHANT_ID).toBe("1234567");
    expect(result.PAYHERE_MERCHANT_SECRET).toBe("test-merchant-secret");
  });

  it("should accept complete sandbox configuration", () => {
    expect(parsePayHereConfig(enabledEnvironment)).toEqual({
      PAYHERE_ENABLED: true,
      PAYHERE_SANDBOX: true,
      PAYHERE_MERCHANT_ID: "1234567",
      PAYHERE_MERCHANT_SECRET: "test-merchant-secret",
      PAYHERE_NOTIFY_URL: "https://example.test/v1/payments/payhere/notify",
      PAYHERE_APP_ID: "",
      PAYHERE_APP_SECRET: ""
    });
  });

  it("should allow retrieval credentials independently of new payment initiation", () => {
    expect(
      parsePayHereConfig({
        PAYHERE_ENABLED: "false",
        PAYHERE_MERCHANT_ID: "1234567",
        PAYHERE_APP_ID: " app-id ",
        PAYHERE_APP_SECRET: " app-secret "
      })
    ).toMatchObject({
      PAYHERE_ENABLED: false,
      PAYHERE_APP_ID: "app-id",
      PAYHERE_APP_SECRET: "app-secret"
    });
  });

  it.each(["PAYHERE_APP_ID", "PAYHERE_APP_SECRET"])(
    "should reject incomplete retrieval credentials: %s",
    (field) => {
      expect(() =>
        parsePayHereConfig({ ...enabledEnvironment, [field]: "configured" })
      ).toThrow("must be configured together");
    }
  );

  it("should require a merchant ID for retrieval", () => {
    expect(() =>
      parsePayHereConfig({
        PAYHERE_APP_ID: "app",
        PAYHERE_APP_SECRET: "secret"
      })
    ).toThrow("merchant ID");
  });

  it("should reject live retrieval in automated tests even when initiation is disabled", () => {
    expect(() =>
      parsePayHereConfig({
        ...enabledEnvironment,
        NODE_ENV: "test",
        PAYHERE_ENABLED: "false",
        PAYHERE_SANDBOX: "false",
        PAYHERE_APP_ID: "app",
        PAYHERE_APP_SECRET: "secret"
      })
    ).toThrow("Live PayHere payments");
  });

  it("should preserve the configured environment when initiation is disabled", () => {
    const result = parsePayHereConfig({
      ...enabledEnvironment,
      PAYHERE_ENABLED: "false",
      PAYHERE_SANDBOX: "false"
    });

    expect(result.PAYHERE_ENABLED).toBe(false);
    expect(result.PAYHERE_SANDBOX).toBe(false);
    expect(result.PAYHERE_NOTIFY_URL).toBe(
      enabledEnvironment.PAYHERE_NOTIFY_URL
    );
  });

  it("should normalize whitespace around configured values", () => {
    const result = parsePayHereConfig({
      ...enabledEnvironment,
      PAYHERE_MERCHANT_ID: " 1234567 ",
      PAYHERE_NOTIFY_URL: ` ${enabledEnvironment.PAYHERE_NOTIFY_URL} `
    });

    expect(result.PAYHERE_MERCHANT_ID).toBe("1234567");
    expect(result.PAYHERE_NOTIFY_URL).toBe(
      enabledEnvironment.PAYHERE_NOTIFY_URL
    );
  });

  it("should support explicitly configured live payments", () => {
    const result = parsePayHereConfig({
      ...enabledEnvironment,
      NODE_ENV: "production",
      PAYHERE_SANDBOX: "false"
    });

    expect(result.PAYHERE_ENABLED).toBe(true);
    expect(result.PAYHERE_SANDBOX).toBe(false);
  });

  it.each([
    "PAYHERE_MERCHANT_ID",
    "PAYHERE_MERCHANT_SECRET",
    "PAYHERE_NOTIFY_URL"
  ])("should require %s when payments are enabled", (name) => {
    expect(() =>
      parsePayHereConfig({ ...enabledEnvironment, [name]: " " })
    ).toThrow(name);
  });

  it.each(["PAYHERE_ENABLED", "PAYHERE_SANDBOX"])(
    "should reject an invalid boolean value for %s",
    (name) => {
      expect(() =>
        parsePayHereConfig({ ...enabledEnvironment, [name]: "invalid" })
      ).toThrow(`${name} must be either true or false`);
    }
  );

  it.each(["test", "e2e"])(
    "should reject live payments in the %s environment",
    (nodeEnv) => {
      expect(() =>
        parsePayHereConfig({
          ...enabledEnvironment,
          NODE_ENV: nodeEnv,
          PAYHERE_SANDBOX: "false"
        })
      ).toThrow("Live PayHere payments are not allowed in automated tests");
    }
  );

  it("should reject a malformed configured URL even when initiation is disabled", () => {
    expect(() =>
      parsePayHereConfig({
        PAYHERE_ENABLED: "false",
        PAYHERE_NOTIFY_URL: "http://example.test/notify"
      })
    ).toThrow("PAYHERE_NOTIFY_URL must be a valid HTTPS URL");
  });

  it.each([
    "invalid-url",
    "http://example.test/notify",
    "ftp://example.test/notify",
    "https://user:password@example.test/notify",
    "https://example.test/notify#fragment"
  ])("should reject an invalid notification URL %s", (notifyUrl) => {
    expect(() =>
      parsePayHereConfig({
        ...enabledEnvironment,
        PAYHERE_NOTIFY_URL: notifyUrl
      })
    ).toThrow("PAYHERE_NOTIFY_URL must be a valid HTTPS URL");
  });
});
