// tests/unit/httpClient.spec.ts
import { describe, expect, it, vi } from "vitest";
import { httpClient } from "@lib/httpClient";

describe("HTTP client transient retry policy", () => {
  it("should not repeat a payment initiation after a network failure", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Network failure"));
    await expect(
      httpClient("/orders/order-1/payments", {
        method: "POST",
        retryTransientErrors: false
      })
    ).rejects.toThrow("Network failure");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("should preserve the first service-unavailable error without retrying", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "Unavailable",
          code: "PAYMENT_PROCESSING_UNAVAILABLE"
        }),
        { status: 503 }
      )
    );
    await expect(
      httpClient("/orders/order-1/payments", {
        method: "POST",
        retryTransientErrors: false
      })
    ).rejects.toMatchObject({
      status: 503,
      code: "PAYMENT_PROCESSING_UNAVAILABLE"
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
