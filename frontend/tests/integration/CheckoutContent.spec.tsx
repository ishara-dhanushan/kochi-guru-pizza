// tests/integration/CheckoutContent.spec.tsx
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderRecord } from "@typings/order";
import type { InitiatePaymentResponse, PayHereSdk } from "@typings/payment";

import CheckoutContent from "@app/checkout/components/CheckoutContent";
import { CartProvider } from "@contexts/CartContext";
import { ApiError } from "@lib/ApiError";
import {
  cartPasta,
  cartPizza,
  customer,
  makeOrder,
  pasta,
  pizza
} from "../fixtures/data";
import { installCartLocks } from "../fixtures/cartLocks";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  request: vi.fn(),
  saveReturnTo: vi.fn(),
  user: null as unknown,
  authLoading: false,
  menuItems: [] as unknown[]
}));

// Keep the actual CartProvider, useCartMenu hook, menuService, orderService,
// pricing logic, checkout state machine, and local/session storage active.
// Authentication, HTTP transport, and router navigation are test boundaries.
vi.mock("@lib/httpClient", () => ({ httpClient: mocks.request }));
vi.mock("@contexts/AuthContext", () => ({
  useAuth: () => ({ user: mocks.user, loading: mocks.authLoading })
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace })
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  )
}));
// No external script or payment gateway network calls during component tests.
vi.mock("next/script", () => ({
  default: function MockPayHereScript({ onReady }: { onReady: () => void }) {
    useEffect(() => {
      onReady();
    }, [onReady]);
    return null;
  }
}));
vi.mock("@lib/authRedirect", () => ({
  saveAuthReturnTo: mocks.saveReturnTo
}));

const CART_KEY = "kochi-guru-pizza-cart-v1";
const ATTEMPT_KEY = "kochi-checkout-attempt-v1";
const TEST_KEY = "123e4567-e89b-42d3-a456-426614174000";

let orderHandler: () => Promise<unknown>;

function orderCalls(): unknown[][] {
  return mocks.request.mock.calls.filter(
    ([endpoint]) => endpoint === "/orders"
  );
}

function storedCart(): Array<{ menuItemId: string; selected: boolean }> {
  return JSON.parse(window.localStorage.getItem(CART_KEY) ?? "[]");
}

function renderCheckout(items = [cartPizza(), cartPasta({ selected: false })]) {
  window.localStorage.setItem(CART_KEY, JSON.stringify(items));

  return render(
    <CartProvider>
      <CheckoutContent />
    </CartProvider>
  );
}

async function submitOrder() {
  const submit = await screen.findByRole("button", {
    name: "Place Order"
  });

  await waitFor(() => {
    expect(submit).toBeEnabled();
  });

  await userEvent.setup().click(submit);
}

let restoreCartLocks: (() => void) | undefined;
afterEach(() => {
  delete window.payhere;
  restoreCartLocks?.();
});

beforeEach(() => {
  restoreCartLocks = installCartLocks();
  mocks.replace.mockReset();
  mocks.request.mockReset();
  mocks.saveReturnTo.mockReset();
  mocks.user = customer;
  mocks.authLoading = false;
  mocks.menuItems = [pizza, pasta];
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/checkout");

  Object.defineProperty(window.crypto, "randomUUID", {
    configurable: true,
    value: vi.fn(() => TEST_KEY)
  });

  orderHandler = async () => ({ order: makeOrder(), replayed: false });
  mocks.request.mockImplementation((endpoint: string) => {
    if (endpoint === "/menu") {
      return Promise.resolve({ items: mocks.menuItems });
    }
    if (endpoint === "/orders") {
      return orderHandler();
    }
    return Promise.reject(new Error(`Unexpected API request: ${endpoint}`));
  });
});

describe("CheckoutContent order submission and recovery", () => {
  it("should redirect guests before creating orders", async () => {
    mocks.user = null;
    renderCheckout();

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/login"));
    expect(mocks.saveReturnTo).toHaveBeenCalledWith("/checkout");
    expect(orderCalls()).toHaveLength(0);
  });

  it("should submit selected items and clear purchased units", async () => {
    renderCheckout();
    await submitOrder();

    await screen.findByRole("heading", { name: "Order Placed Successfully" });
    const requests = orderCalls();
    expect(requests).toHaveLength(1);
    const [endpoint, options] = requests[0] as [string, RequestInit];
    expect(endpoint).toBe("/orders");
    expect(options.method).toBe("POST");
    expect(options.cache).toBe("no-store");

    const payload = JSON.parse(String(options.body));
    expect(payload).toMatchObject({
      items: [{ menuItemId: pizza._id, selectedSize: "medium", qty: 2 }],
      deliveryType: "pickup",
      phone: "0771234567",
      paymentMethod: "cash",
      idempotencyKey: TEST_KEY
    });
    expect(payload.items).toHaveLength(1);
    expect(payload).not.toHaveProperty("total");
    expect(payload).not.toHaveProperty("unitPrice");
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBeNull();

    // Unselected pasta remains in the actual CartProvider's persisted cart.
    await waitFor(() => {
      expect(storedCart()).toMatchObject([
        { menuItemId: pasta._id, selected: false }
      ]);
    });
  });

  it("should reuse pending payloads after uncertain errors", async () => {
    let attempts = 0;
    orderHandler = async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new ApiError("Service unavailable", 503);
      }
      return { order: makeOrder(), replayed: true };
    };

    renderCheckout();
    await submitOrder();

    const retry = await screen.findByRole("button", {
      name: /Retry Same Order Request/
    });
    await waitFor(() => expect(retry).toBeEnabled());
    expect(storedCart()).toHaveLength(2);
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).not.toBeNull();

    await userEvent.setup().click(retry);
    await screen.findByRole("heading", { name: "Order Placed Successfully" });

    const requests = orderCalls();
    expect(requests).toHaveLength(2);
    expect((requests[0][1] as RequestInit).body).toBe(
      (requests[1][1] as RequestInit).body
    );
    expect(screen.getByText(/No duplicate order was created/)).toBeVisible();
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBeNull();
  });

  it("should refresh prices after definitive conflicts", async () => {
    orderHandler = async () => {
      throw new ApiError("Menu changed", 409);
    };

    renderCheckout();
    await submitOrder();

    await waitFor(() => {
      expect(
        mocks.request.mock.calls.filter(([url]) => url === "/menu")
      ).toHaveLength(2);
    });
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBeNull();
    expect(storedCart()).toHaveLength(2);
    expect(orderCalls()).toHaveLength(1);
  });

  it("should block checkout when size prices disappear", async () => {
    mocks.menuItems = [{ ...pizza, variants: [] }, pasta];
    renderCheckout();

    expect(
      await screen.findByRole("heading", {
        name: "No Available Items Selected"
      })
    ).toBeVisible();
    expect(orderCalls()).toHaveLength(0);
    expect(storedCart()).toHaveLength(2);
  });

  it("should prevent replaying another user's checkout", async () => {
    window.sessionStorage.setItem(
      ATTEMPT_KEY,
      JSON.stringify({
        userId: "ffffffffffffffffffffffff",
        payload: {
          items: [{ menuItemId: pizza._id, selectedSize: "medium", qty: 2 }],
          deliveryType: "pickup",
          phone: "0771234567",
          paymentMethod: "cash",
          idempotencyKey: TEST_KEY
        }
      })
    );
    renderCheckout();

    expect(
      await screen.findByRole("heading", {
        name: "Previous Order Requires Attention"
      })
    ).toBeVisible();
    expect(orderCalls()).toHaveLength(0);
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).not.toBeNull();
  });

  function setupOnlinePayment(initial: Partial<OrderRecord> = {}) {
    let order = makeOrder({ paymentMethod: "online", ...initial });
    const startPayment = vi.fn<PayHereSdk["startPayment"]>();
    window.payhere = { startPayment };
    const paymentPath = `/orders/${order._id}/payments`;
    const checkout: InitiatePaymentResponse = {
      payment: {
        _id: "eeeeeeeeeeeeeeeeeeeeeeee",
        orderId: order._id,
        provider: "payhere",
        environment: "sandbox",
        merchantOrderId: "test-payment-reference",
        amountMinor: 290050,
        currency: "LKR",
        status: "pending",
        requiresReview: false,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt
      },
      checkout: {
        sandbox: true,
        merchant_id: "1234567",
        notify_url: "https://example.test/notify",
        order_id: "test-payment-reference",
        items: "Order",
        amount: "2900.50",
        currency: "LKR",
        hash: "TEST_CHECKSUM",
        first_name: "Test",
        last_name: "Customer",
        email: customer.email,
        phone: "0771234567",
        address: "123 Main Street",
        city: "Colombo",
        country: "Sri Lanka"
      }
    };
    const initiate = vi.fn(async () => {
      order = { ...order, paymentStatus: "pending" };
      return checkout;
    });
    mocks.request.mockImplementation((endpoint: string) => {
      if (endpoint === "/menu")
        return Promise.resolve({ items: mocks.menuItems });
      if (endpoint === "/payments/availability")
        return Promise.resolve({ enabled: true });
      if (endpoint === "/orders")
        return Promise.resolve({ order, replayed: false });
      if (endpoint === paymentPath) return initiate();
      if (endpoint === `/orders/${order._id}`)
        return Promise.resolve({ order });
      return Promise.reject(new Error(`Unexpected API request: ${endpoint}`));
    });
    return {
      startPayment,
      initiate,
      checkout,
      setStatus: (paymentStatus: OrderRecord["paymentStatus"]) => {
        order = { ...order, paymentStatus };
      }
    };
  }

  async function continueToOnlinePayment() {
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole("radio", { name: /Pay Online/ }));
    await ui.click(screen.getByRole("button", { name: "Continue to Payment" }));
    await screen.findByRole("heading", { name: "Online Payment" });
    return ui;
  }

  async function enterBillingAndPay() {
    const ui = userEvent.setup();
    await ui.type(screen.getByLabelText("First Name"), "Test");
    await ui.type(screen.getByLabelText("Last Name"), "Customer");
    await ui.type(screen.getByLabelText("Billing Address"), "123 Main Street");
    await ui.type(screen.getByLabelText("City"), "Colombo");
    const pay = screen.getByRole("button", { name: /^Pay / });
    await waitFor(() => expect(pay).toBeEnabled());
    await ui.click(pay);
  }

  it("should hide online payment when availability cannot be confirmed", async () => {
    renderCheckout();
    await screen.findByRole("button", { name: "Place Order" });
    expect(
      screen.queryByRole("radio", { name: /Pay Online/ })
    ).not.toBeInTheDocument();
  });

  it("should wait for verified payment before clearing the cart", async () => {
    const payment = setupOnlinePayment();
    renderCheckout();
    const ui = await continueToOnlinePayment();
    expect(storedCart()).toHaveLength(2);
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).not.toBeNull();
    await enterBillingAndPay();
    await waitFor(() => expect(payment.startPayment).toHaveBeenCalledTimes(1));
    expect(payment.startPayment).toHaveBeenCalledWith({
      ...payment.checkout.checkout,
      return_url: undefined,
      cancel_url: undefined
    });
    expect(
      JSON.parse(String((orderCalls()[0][1] as RequestInit).body)).paymentMethod
    ).toBe("online");
    expect(payment.initiate).toHaveBeenCalledTimes(1);
    await act(async () => {
      window.payhere?.onCompleted?.("test-payment-reference");
    });
    await screen.findByText(/Payment has not been confirmed/);
    expect(storedCart()).toHaveLength(2);
    expect(
      screen.queryByRole("heading", { name: "Order Placed Successfully" })
    ).not.toBeInTheDocument();
    payment.setStatus("paid");
    await ui.click(
      screen.getByRole("button", { name: "Check Payment Status" })
    );
    await screen.findByRole("heading", { name: "Order Placed Successfully" });
    expect(storedCart()).toMatchObject([
      { menuItemId: pasta._id, selected: false }
    ]);
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBeNull();
  });

  it("should retain the order and cart after SDK dismissal", async () => {
    const payment = setupOnlinePayment();
    renderCheckout();
    await continueToOnlinePayment();
    await enterBillingAndPay();
    await waitFor(() => expect(payment.startPayment).toHaveBeenCalledTimes(1));
    await act(async () => {
      window.payhere?.onDismissed?.();
    });
    await screen.findByText(/Payment has not been confirmed/);
    expect(storedCart()).toHaveLength(2);
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Pay / })
    ).not.toBeInTheDocument();
    expect(payment.initiate).toHaveBeenCalledTimes(1);
  });

  it("should preserve an uncertain initiation and not automatically retry", async () => {
    const payment = setupOnlinePayment();
    payment.initiate.mockRejectedValueOnce(new Error("Network error"));
    renderCheckout();
    await continueToOnlinePayment();
    await enterBillingAndPay();
    await screen.findByText(/payment request could not be confirmed/);
    expect(payment.startPayment).not.toHaveBeenCalled();
    expect(payment.initiate).toHaveBeenCalledTimes(1);
    expect(storedCart()).toHaveLength(2);
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Pay / })
    ).not.toBeInTheDocument();
  });

  it("should recover a pending online order without issuing another signed payload", async () => {
    const payment = setupOnlinePayment({ paymentStatus: "pending" });
    window.sessionStorage.setItem(
      ATTEMPT_KEY,
      JSON.stringify({
        userId: customer._id,
        payload: {
          items: [{ menuItemId: pizza._id, selectedSize: "medium", qty: 2 }],
          deliveryType: "pickup",
          phone: "0771234567",
          paymentMethod: "online",
          idempotencyKey: TEST_KEY
        }
      })
    );
    renderCheckout();
    await userEvent
      .setup()
      .click(
        await screen.findByRole("button", { name: /Retry Same Order Request/ })
      );
    await screen.findByRole("heading", { name: "Online Payment" });
    expect(payment.startPayment).not.toHaveBeenCalled();
    expect(payment.initiate).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: /^Pay / })
    ).not.toBeInTheDocument();
    expect(storedCart()).toHaveLength(2);
  });
});
