// tests/unit/payhereRetrievalService.test.ts
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "@jest/globals";
import { retrievePayHerePayments } from "@services/payhereRetrievalService";

function credentials() {
  return {
    environment: "sandbox" as const,
    appId: randomUUID(),
    appSecret: "synthetic-app-secret"
  };
}
const token = {
  access_token: "test-token",
  token_type: "bearer",
  expires_in: 599
};
const received = {
  payment_id: 12345,
  order_id: "reference-1",
  status: "RECEIVED",
  currency: "LKR",
  amount: 6000,
  customer: { email: "private@example.test" },
  payment_method: { card_no: "masked" }
};

describe("PayHere retrieval HTTP contract", () => {
  it("should authenticate once, reuse the token and strip private fields", async () => {
    const auth = credentials();
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json(token))
      .mockResolvedValueOnce(Response.json({ status: 1, data: [received] }))
      .mockResolvedValueOnce(
        Response.json({ status: -1, msg: "No payments found", data: null })
      );
    await expect(retrievePayHerePayments("reference-1", auth)).resolves.toEqual(
      {
        kind: "records",
        transactions: [
          {
            providerPaymentId: "12345",
            merchantOrderId: "reference-1",
            status: "RECEIVED",
            currency: "LKR",
            amountMinor: 600000
          }
        ]
      }
    );
    await expect(retrievePayHerePayments("reference-2", auth)).resolves.toEqual(
      { kind: "no_records", transactions: [] }
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://sandbox.payhere.lk/merchant/v1/oauth/token",
      expect.objectContaining({
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${auth.appId}:${auth.appSecret}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({ grant_type: "client_credentials" })
      })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://sandbox.payhere.lk/merchant/v1/payment/search?order_id=reference-1",
      expect.objectContaining({
        method: "GET",
        headers: {
          Authorization: "Bearer test-token",
          "Content-Type": "application/json"
        },
        redirect: "error"
      })
    );
  });

  it("should refresh an invalid token once", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json(token))
      .mockResolvedValueOnce(
        Response.json({ error: "invalid_token" }, { status: 401 })
      )
      .mockResolvedValueOnce(
        Response.json({ ...token, access_token: "renewed-token" })
      )
      .mockResolvedValueOnce(Response.json({ status: 0, data: null }));
    await expect(
      retrievePayHerePayments("reference-1", credentials())
    ).resolves.toEqual({ kind: "pending", transactions: [] });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: {
          Authorization: "Bearer renewed-token",
          "Content-Type": "application/json"
        }
      })
    );
  });

  it.each([
    { status: -2, msg: "Authentication error", data: null },
    { status: -1, msg: "Access denied for the domain", data: null },
    { status: 1, data: [] },
    { status: 1, data: [{ ...received, amount: 1.001 }] },
    {
      status: 1,
      data: [{ ...received, payment_id: Number.MAX_SAFE_INTEGER + 1 }]
    },
    { status: 1, data: [{ ...received, status: "UNKNOWN" }] }
  ])(
    "should reject malformed or ambiguous gateway responses %#",
    async (body) => {
      jest
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(Response.json(token))
        .mockResolvedValueOnce(Response.json(body));
      await expect(
        retrievePayHerePayments("reference-1", credentials())
      ).rejects.toMatchObject({ code: "PAYMENT_RETRIEVAL_UNAVAILABLE" });
    }
  );

  it("should not retry a rate-limited request", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json(token))
      .mockResolvedValueOnce(
        Response.json({ error: "rate limit" }, { status: 429 })
      );
    await expect(
      retrievePayHerePayments("reference-1", credentials())
    ).rejects.toMatchObject({ code: "PAYMENT_RETRIEVAL_UNAVAILABLE" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("should handle a network failure without exposing credentials", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("private gateway error"));
    await expect(
      retrievePayHerePayments("reference-1", credentials())
    ).rejects.toMatchObject({
      code: "PAYMENT_RETRIEVAL_UNAVAILABLE",
      message: "PayHere retrieval is temporarily unavailable"
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
