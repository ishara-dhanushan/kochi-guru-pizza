// tests/unit/payhereService.test.ts
import { describe, expect, it } from "@jest/globals";
import type { PaymentAttemptStatus } from "@models/Payment";
import type {
  PayHereNotification,
  PayHereStatusCode
} from "@schemas/paymentSchemas";
import {
  formatPayHereAmount,
  generatePayHereCheckoutHash,
  getPayHerePaymentStatus,
  parsePayHereAmount,
  verifyPayHereNotification
} from "@services/payhereService";

const credentials = {
  merchantId: "1234567",
  merchantSecret: "test-merchant-secret"
};

// Fixed checksums independently calculated using the documented formula.
const validNotification: PayHereNotification = {
  merchant_id: "1234567",
  order_id: "payment-test-001",
  payment_id: "987654321",
  payhere_amount: "1450.00",
  payhere_currency: "LKR",
  status_code: "2",
  md5sig: "4D7070DAB7C43C3BD7EFC55025BE54CC"
};

describe("PayHere payment amount conversion", () => {
  it.each<[number, string]>([
    [145000, "1450.00"],
    [250050, "2500.50"],
    [599999, "5999.99"],
    [100, "1.00"],
    [1, "0.01"]
  ])("should format %s minor units as %s", (amountMinor, expected) => {
    expect(formatPayHereAmount(amountMinor)).toBe(expected);
  });

  it.each([0, -100, 12.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])(
    "should reject invalid minor-unit amount %s",
    (amountMinor) => {
      expect(() => formatPayHereAmount(amountMinor)).toThrow(
        "Invalid payment amount"
      );
    }
  );

  it.each<[string, number]>([
    ["1450.00", 145000],
    ["1450.5", 145050],
    ["1450", 145000],
    ["0.01", 1]
  ])("should parse %s as %s minor units", (amount, expected) => {
    expect(parsePayHereAmount(amount)).toBe(expected);
  });

  it.each([
    "",
    "0",
    "0.00",
    "-100.00",
    "1,450.00",
    "1450.001",
    "1e3",
    "NaN",
    "Infinity",
    " 1450.00",
    "1450.00 ",
    "99999999999999.99"
  ])("should reject invalid gateway amount %s", (amount) => {
    expect(() => parsePayHereAmount(amount)).toThrow("Invalid PayHere amount");
  });

  it.each([1, 100, 145050, 599999, Number.MAX_SAFE_INTEGER])(
    "should preserve %s minor units during a formatting round trip",
    (amountMinor) => {
      expect(parsePayHereAmount(formatPayHereAmount(amountMinor))).toBe(
        amountMinor
      );
    }
  );
});

describe("PayHere SDK checkout hash generation", () => {
  const checkoutInput = {
    ...credentials,
    merchantOrderId: "payment-test-001",
    amountMinor: 145000
  };

  it("should generate the expected checkout checksum", () => {
    expect(generatePayHereCheckoutHash(checkoutInput)).toBe(
      "C7E5CCF2FF4EBE5D980298DF03A89E28"
    );
  });

  it("should generate a different checksum when the amount changes", () => {
    expect(
      generatePayHereCheckoutHash({ ...checkoutInput, amountMinor: 145001 })
    ).not.toBe(generatePayHereCheckoutHash(checkoutInput));
  });

  it("should generate a different checksum for another merchant reference", () => {
    expect(
      generatePayHereCheckoutHash({
        ...checkoutInput,
        merchantOrderId: "payment-test-002"
      })
    ).not.toBe(generatePayHereCheckoutHash(checkoutInput));
  });

  it.each(["merchantId", "merchantSecret", "merchantOrderId"] as const)(
    "should require %s for checkout signing",
    (field) => {
      expect(() =>
        generatePayHereCheckoutHash({ ...checkoutInput, [field]: "" })
      ).toThrow("Missing PayHere checkout signing information");
    }
  );

  it("should reject invalid amounts before generating a checksum", () => {
    expect(() =>
      generatePayHereCheckoutHash({ ...checkoutInput, amountMinor: 0 })
    ).toThrow("Invalid payment amount");
  });
});

describe("PayHere notification signature verification", () => {
  it("should accept a valid notification signature", () => {
    expect(verifyPayHereNotification(validNotification, credentials)).toBe(
      true
    );
  });

  it("should accept an equivalent lowercase hexadecimal signature", () => {
    expect(
      verifyPayHereNotification(
        {
          ...validNotification,
          md5sig: validNotification.md5sig.toLowerCase()
        },
        credentials
      )
    ).toBe(true);
  });

  it.each([
    { payhere_amount: "1.00" },
    { order_id: "another-payment" },
    { status_code: "-2" as const },
    { merchant_id: "7654321" },
    { payhere_amount: "1450.0" }
  ])("should reject a modified signed field %j", (overrides) => {
    expect(
      verifyPayHereNotification(
        { ...validNotification, ...overrides },
        credentials
      )
    ).toBe(false);
  });

  it("should reject an incorrect merchant secret", () => {
    expect(
      verifyPayHereNotification(validNotification, {
        ...credentials,
        merchantSecret: "incorrect-secret"
      })
    ).toBe(false);
  });

  it.each(["merchantId", "merchantSecret"] as const)(
    "should reject verification without %s",
    (field) => {
      expect(
        verifyPayHereNotification(validNotification, {
          ...credentials,
          [field]: ""
        })
      ).toBe(false);
    }
  );

  it.each([
    "",
    "invalid-signature",
    "A".repeat(31),
    "A".repeat(33),
    "G".repeat(32),
    "0".repeat(32)
  ])("should reject invalid signature %s", (signature) => {
    expect(
      verifyPayHereNotification(
        { ...validNotification, md5sig: signature },
        credentials
      )
    ).toBe(false);
  });

  it("should preserve the original amount representation during verification", () => {
    expect(
      verifyPayHereNotification(
        {
          ...validNotification,
          payhere_amount: "1450.0",
          md5sig: "1B7ED91046D43285083AC142619154AB"
        },
        credentials
      )
    ).toBe(true);
  });

  it("should verify a correctly signed cancellation notification", () => {
    expect(
      verifyPayHereNotification(
        {
          ...validNotification,
          status_code: "-1",
          md5sig: "28960BF5612740C2E6CF1BBFBAEA219B"
        },
        credentials
      )
    ).toBe(true);
  });
});

describe("PayHere payment status mapping", () => {
  it.each<[PayHereStatusCode, PaymentAttemptStatus]>([
    ["2", "paid"],
    ["0", "pending"],
    ["-1", "cancelled"],
    ["-2", "failed"],
    ["-3", "chargeback"]
  ])("should map gateway status %s to %s", (statusCode, expected) => {
    expect(getPayHerePaymentStatus(statusCode)).toBe(expected);
  });
});
