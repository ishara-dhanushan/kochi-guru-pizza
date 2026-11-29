// src/components/OnlinePaymentContent.tsx
"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import Script from "next/script";
import { Loader2, RefreshCw } from "lucide-react";
import { useOnlinePayment } from "@/hooks/useOnlinePayment";
import { formatCartPrice } from "@lib/cartPricing";
import type { OrderRecord } from "@typings/order";
import type { InitiatePaymentPayload } from "@typings/payment";

interface OnlinePaymentContentProps {
  order: OrderRecord;
  onlinePaymentsAvailable: boolean;
  onVerified: (order: OrderRecord) => void;
  preserveCart?: boolean;
}

const billingFields: {
  name: keyof InitiatePaymentPayload;
  label: string;
  maxLength: number;
  autoComplete: string;
}[] = [
  {
    name: "firstName",
    label: "First Name",
    maxLength: 100,
    autoComplete: "given-name"
  },
  {
    name: "lastName",
    label: "Last Name",
    maxLength: 100,
    autoComplete: "family-name"
  },
  {
    name: "address",
    label: "Billing Address",
    maxLength: 500,
    autoComplete: "street-address"
  },
  {
    name: "city",
    label: "City",
    maxLength: 100,
    autoComplete: "address-level2"
  },
  {
    name: "country",
    label: "Country",
    maxLength: 100,
    autoComplete: "country-name"
  }
];

export default function OnlinePaymentContent({
  order: initialOrder,
  onlinePaymentsAvailable,
  onVerified,
  preserveCart = false
}: OnlinePaymentContentProps) {
  const { order, phase, message, checkStatus, startPayment } = useOnlinePayment(
    initialOrder,
    onVerified
  );
  const [billing, setBilling] = useState<InitiatePaymentPayload>({
    firstName: "",
    lastName: "",
    address: "",
    city: "",
    country: "Sri Lanka"
  });
  const [sdkStatus, setSdkStatus] = useState<"loading" | "ready" | "error">(
    "loading"
  );
  const [billingError, setBillingError] = useState<string | null>(null);
  const canInitiate =
    onlinePaymentsAvailable &&
    order.status === "pending" &&
    order.paymentStatus === "unpaid" &&
    phase === "idle";
  const busy = phase === "initiating" || phase === "checking";

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canInitiate || sdkStatus !== "ready") return;
    const normalized: InitiatePaymentPayload = {
      firstName: billing.firstName.trim(),
      lastName: billing.lastName.trim(),
      address: billing.address.trim(),
      city: billing.city.trim(),
      country: billing.country.trim()
    };
    if (
      billingFields.some(({ name, maxLength }) => {
        const value = normalized[name];
        return (
          !value ||
          value.length > maxLength ||
          /[<>]/.test(value) ||
          Array.from(value).some((character) => {
            const code = character.charCodeAt(0);
            return code < 32 || (code >= 127 && code <= 159);
          })
        );
      })
    ) {
      setBillingError("Enter valid plain-text billing details.");
      return;
    }
    setBillingError(null);
    void startPayment(normalized);
  };

  return (
    <section className="bg-surface min-h-[65vh] py-12 md:py-20">
      {canInitiate && (
        <Script
          id="payhere-sdk"
          src="https://www.payhere.lk/lib/payhere-2.0.js"
          strategy="afterInteractive"
          onReady={() =>
            setSdkStatus(
              typeof window.payhere?.startPayment === "function"
                ? "ready"
                : "error"
            )
          }
          onError={() => setSdkStatus("error")}
        />
      )}
      <div className="max-w-2xl mx-auto px-4 sm:px-6">
        <div className="bg-surface-card border border-divider-card rounded-2xl p-6 sm:p-8">
          <h1 className="font-heading text-3xl font-bold text-content-main">
            Online Payment
          </h1>
          <p className="text-content-muted mt-3">
            Review the final order total before paying. Your card details are
            entered only in the PayHere dialog.
          </p>
          <div className="bg-surface rounded-xl p-4 mt-5 space-y-3">
            <p className="text-xs text-content-muted break-all">
              Order reference: {order._id}
            </p>
            {order.items.map((item) => (
              <div
                key={`${item.menuItemId}-${item.selectedSize ?? "single"}`}
                className="flex justify-between gap-3 text-sm text-content-main"
              >
                <span>
                  {item.nameSnapshot} × {item.qty}
                </span>
                <span>{formatCartPrice(item.lineTotal)}</span>
              </div>
            ))}
            <div className="flex justify-between gap-3 border-t border-divider-standard pt-3 font-semibold text-content-main">
              <span>Final Total</span>
              <span className="text-brand">{formatCartPrice(order.total)}</span>
            </div>
            <p className="text-sm text-content-muted">
              Payment status: {order.paymentStatus.replace(/_/g, " ")}
            </p>
            {order.status === "cancelled" && (
              <p className="text-sm text-danger">
                This order has been cancelled. Contact the restaurant if funds
                were collected.
              </p>
            )}
          </div>
          {canInitiate && (
            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <h2 className="font-heading text-xl font-bold text-content-main">
                Billing Details
              </h2>
              <p className="text-sm text-content-muted">
                Required for online payment, including pickup orders.
              </p>
              {billingFields.map(({ name, label, maxLength, autoComplete }) => (
                <div key={name}>
                  <label
                    htmlFor={`billing-${name}`}
                    className="block text-sm font-semibold text-content-main mb-2"
                  >
                    {label}
                  </label>
                  <input
                    id={`billing-${name}`}
                    name={name}
                    autoComplete={autoComplete}
                    required
                    maxLength={maxLength}
                    value={billing[name]}
                    onChange={(event) =>
                      setBilling((current) => ({
                        ...current,
                        [name]: event.target.value
                      }))
                    }
                    className="w-full rounded-xl border border-divider-control bg-surface px-4 py-3 text-content-main outline-none focus:border-brand"
                  />
                </div>
              ))}
              {billingError && (
                <p role="alert" className="text-sm text-danger">
                  {billingError}
                </p>
              )}
              {sdkStatus === "loading" && (
                <p role="status" className="text-sm text-content-muted">
                  Loading secure payment dialog...
                </p>
              )}
              {sdkStatus === "error" && (
                <p role="alert" className="text-sm text-danger">
                  PayHere could not load. Reload and recover the same order.
                </p>
              )}
              <button
                type="submit"
                disabled={sdkStatus !== "ready" || busy}
                className="w-full px-5 py-3.5 rounded-xl bg-brand hover:bg-brand-hover text-brand-on font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Pay {formatCartPrice(order.total)}
              </button>
            </form>
          )}
          {!canInitiate && (
            <p className="text-sm text-content-muted mt-5">
              {phase === "dialog"
                ? "Complete or close the secure payment dialog."
                : "Your order is saved. A new payment cannot be issued here until the existing result is resolved."}
            </p>
          )}
          {message && (
            <p role="status" className="text-sm text-content-muted mt-4">
              {message}
            </p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void checkStatus()}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 mt-5 rounded-xl border border-divider-control text-content-main hover:bg-surface-soft font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {busy ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <RefreshCw size={18} />
            )}
            Check Payment Status
          </button>
          <div className="mt-5">
            <Link href="/orders" className="text-brand font-semibold">
              View My Orders
            </Link>
          </div>
          <p className="text-xs text-content-muted mt-4">
            Do not create a separate order while payment is unresolved.{" "}
            {preserveCart
              ? "Recovery from order history leaves your current cart unchanged."
              : "Your cart is retained until payment is verified."}
          </p>
        </div>
      </div>
    </section>
  );
}
