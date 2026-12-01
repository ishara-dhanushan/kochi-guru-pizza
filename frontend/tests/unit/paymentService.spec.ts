// tests/unit/paymentService.spec.ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import { paymentService } from "@services/paymentService";
import { orderService } from "@services/orderService";

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@lib/httpClient", () => ({ httpClient: mocks.request }));

beforeEach(() => {
  mocks.request.mockReset();
});

describe("PaymentService HTTP request contract", () => {
  it("should check backend availability without transient retries", async () => {
    mocks.request.mockResolvedValue({ enabled: true });
    await expect(paymentService.getAvailability()).resolves.toEqual({
      enabled: true
    });
    expect(mocks.request).toHaveBeenCalledWith("/payments/availability", {
      cache: "no-store",
      retryTransientErrors: false
    });
  });

  it("should initiate only with billing fields and disable transient retries", async () => {
    const billing = {
      firstName: "Test",
      lastName: "Customer",
      address: "123 Main Street",
      city: "Colombo",
      country: "Sri Lanka"
    };
    mocks.request.mockResolvedValue({});
    await paymentService.initiatePayment("order/1", billing);
    expect(mocks.request).toHaveBeenCalledWith("/orders/order%2F1/payments", {
      method: "POST",
      body: JSON.stringify(billing),
      cache: "no-store",
      retryTransientErrors: false
    });
  });

  it("should retrieve a single payment or null without caching", async () => {
    mocks.request.mockResolvedValue({ payment: null });
    await expect(paymentService.getPayment("order/1")).resolves.toEqual({
      payment: null
    });
    expect(mocks.request).toHaveBeenCalledWith("/orders/order%2F1/payments", {
      cache: "no-store"
    });
  });

  it("should reconcile through the authorized endpoint without transient retries", async () => {
    mocks.request.mockResolvedValue({ outcome: "matched", order: {} });
    await paymentService.reconcilePayment("order/1");
    expect(mocks.request).toHaveBeenCalledWith(
      "/orders/order%2F1/payments/reconcile",
      { method: "POST", cache: "no-store", retryTransientErrors: false }
    );
  });

  it("should retrieve the authoritative order without caching", async () => {
    mocks.request.mockResolvedValue({ order: {} });
    await orderService.getOrder("order/1");
    expect(mocks.request).toHaveBeenCalledWith("/orders/order%2F1", {
      cache: "no-store",
      retryTransientErrors: false
    });
  });
});
