// tests/unit/paymentSchemas.test.ts
import { describe, expect, it } from "@jest/globals";
import {
  payHereNotificationBodySchema,
  payHereNotificationSchema
} from "@schemas/paymentSchemas";

const validNotification = {
  merchant_id: "1234567",
  order_id: "payment-test-001",
  payment_id: "987654321",
  payhere_amount: "1450.00",
  payhere_currency: "LKR",
  status_code: "2",
  md5sig: "4D7070DAB7C43C3BD7EFC55025BE54CC"
};

describe("PayHere payment notification schema", () => {
  it("should accept a complete notification body", () => {
    expect(
      payHereNotificationBodySchema.safeParse(validNotification).success
    ).toBe(true);
  });

  it("should support the existing request schema structure", () => {
    expect(
      payHereNotificationSchema.safeParse({ body: validNotification }).success
    ).toBe(true);
  });

  it.each([
    "merchant_id",
    "order_id",
    "payment_id",
    "payhere_amount",
    "payhere_currency",
    "status_code",
    "md5sig"
  ] as const)("should require the %s notification field", (field) => {
    const notification: Partial<typeof validNotification> = {
      ...validNotification
    };
    delete notification[field];
    expect(payHereNotificationBodySchema.safeParse(notification).success).toBe(
      false
    );
  });

  it.each(["2", "0", "-1", "-2", "-3"])(
    "should accept the supported gateway status code %s",
    (statusCode) => {
      expect(
        payHereNotificationBodySchema.safeParse({
          ...validNotification,
          status_code: statusCode
        }).success
      ).toBe(true);
    }
  );

  it.each([
    ["payhere_currency", "USD"],
    ["status_code", "99"],
    ["status_code", 2],
    ["payhere_amount", 1450],
    ["merchant_id", ["1234567", "7654321"]],
    ["payhere_amount", ["1450.00", "1.00"]],
    ["md5sig", "invalid-signature"]
  ])("should reject an invalid %s field", (field, value) => {
    expect(
      payHereNotificationBodySchema.safeParse({
        ...validNotification,
        [String(field)]: value
      }).success
    ).toBe(false);
  });

  it.each(["1450", "1450.0", "1450.00"])(
    "should preserve the original amount representation %s",
    (amount) => {
      const result = payHereNotificationBodySchema.parse({
        ...validNotification,
        payhere_amount: amount
      });
      expect(result.payhere_amount).toBe(amount);
    }
  );

  it.each([
    "",
    "-100.00",
    "1450.001",
    "1,450.00",
    "1e3",
    " 1450.00",
    "1450.00 ",
    "NaN"
  ])("should reject malformed notification amount %s", (amount) => {
    expect(
      payHereNotificationBodySchema.safeParse({
        ...validNotification,
        payhere_amount: amount
      }).success
    ).toBe(false);
  });

  it("should discard unnecessary gateway notification fields", () => {
    const parsed = payHereNotificationBodySchema.parse({
      ...validNotification,
      method: "VISA",
      status_message: "Payment successful",
      card_no: "************1234",
      card_expiry: "0128",
      custom_1: "unused"
    });
    expect(parsed).toEqual(validNotification);
  });
});
