// tests/integration/OrderPaymentRecoveryContent.spec.tsx
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OrderPaymentRecoveryContent from "@app/orders/[id]/payment/components/OrderPaymentRecoveryContent";
import { cartPizza, customer, makeOrder } from "../fixtures/data";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  request: vi.fn(),
  saveReturnTo: vi.fn(),
  user: null as unknown
}));
vi.mock("@lib/httpClient", () => ({ httpClient: mocks.request }));
vi.mock("@contexts/AuthContext", () => ({
  useAuth: () => ({ user: mocks.user, loading: false })
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace })
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  )
}));
vi.mock("next/script", () => ({ default: () => null }));
vi.mock("@lib/authRedirect", () => ({ saveAuthReturnTo: mocks.saveReturnTo }));

const order = makeOrder({ paymentMethod: "online", paymentStatus: "unpaid" });
const CART_KEY = "kochi-guru-pizza-cart-v1";

beforeEach(() => {
  mocks.request.mockReset();
  mocks.replace.mockReset();
  mocks.saveReturnTo.mockReset();
  mocks.user = customer;
  window.localStorage.setItem(CART_KEY, JSON.stringify([cartPizza()]));
});

describe("Existing order payment recovery", () => {
  it("should redirect guests without requesting an order", async () => {
    mocks.user = null;
    render(<OrderPaymentRecoveryContent orderId={order._id} />);
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/login"));
    expect(mocks.saveReturnTo).toHaveBeenCalledWith(
      `/orders/${order._id}/payment`
    );
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("should load an existing unpaid order without creating another order", async () => {
    mocks.request.mockImplementation(async (endpoint: string) =>
      endpoint === "/payments/availability" ? { enabled: true } : { order }
    );
    render(<OrderPaymentRecoveryContent orderId={order._id} />);
    expect(
      await screen.findByRole("heading", { name: "Online Payment" })
    ).toBeVisible();
    expect(
      await screen.findByRole("heading", { name: "Billing Details" })
    ).toBeVisible();
    expect(mocks.request).not.toHaveBeenCalledWith(
      "/orders",
      expect.anything()
    );
  });

  it("should retain the current cart when an existing order is already paid", async () => {
    mocks.request.mockImplementation(async (endpoint: string) =>
      endpoint === "/payments/availability"
        ? { enabled: false }
        : { order: { ...order, paymentStatus: "paid" } }
    );
    const cartBefore = window.localStorage.getItem(CART_KEY);
    render(<OrderPaymentRecoveryContent orderId={order._id} />);
    expect(
      await screen.findByRole("heading", { name: "Payment Verified" })
    ).toBeVisible();
    expect(window.localStorage.getItem(CART_KEY)).toBe(cartBefore);
  });

  it("should reject a response belonging to another customer", async () => {
    mocks.request.mockImplementation(async (endpoint: string) =>
      endpoint === "/payments/availability"
        ? { enabled: true }
        : { order: { ...order, userId: "ffffffffffffffffffffffff" } }
    );
    render(<OrderPaymentRecoveryContent orderId={order._id} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "could not be loaded"
    );
    expect(
      screen.queryByRole("heading", { name: "Online Payment" })
    ).not.toBeInTheDocument();
  });
});
