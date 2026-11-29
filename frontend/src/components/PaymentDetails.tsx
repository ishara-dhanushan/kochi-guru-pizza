// src/components/PaymentDetails.tsx
"use client";

import { usePaymentDetails } from "@/hooks/usePaymentDetails";
import { formatCartPrice } from "@lib/cartPricing";
import type { OrderRecord } from "@typings/order";

interface PaymentDetailsProps {
  orderId: string;
  operational?: boolean;
  onReconciled?: (order: OrderRecord) => void;
}

export default function PaymentDetails({
  orderId,
  operational = false,
  onReconciled
}: PaymentDetailsProps) {
  const { payment, busy, message, errorMessage, load } = usePaymentDetails(
    orderId,
    onReconciled
  );

  return (
    <section className="border-t border-divider-standard mt-5 pt-5 space-y-3">
      <h3 className="font-heading font-bold text-content-main">
        Payment Details
      </h3>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void load()}
          className="px-4 py-2 rounded-xl border border-divider-control text-sm text-content-main hover:bg-surface-soft disabled:opacity-50"
        >
          {payment === undefined
            ? "View Payment Details"
            : "Refresh Payment Details"}
        </button>
        {operational && payment && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void load(true)}
            className="px-4 py-2 rounded-xl bg-brand hover:bg-brand-hover text-brand-on text-sm font-semibold disabled:opacity-50"
          >
            Reconcile with PayHere
          </button>
        )}
      </div>
      {busy && (
        <p role="status" className="text-sm text-content-muted">
          Checking payment details...
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-content-muted">
          {message}
        </p>
      )}
      {errorMessage && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage}
        </p>
      )}
      {payment === null && (
        <p className="text-sm text-content-muted">
          No payment attempt has been issued.
        </p>
      )}
      {payment && (
        <div
          key={payment._id}
          className="rounded-xl bg-surface p-4 space-y-2 text-sm text-content-main"
        >
          <div className="flex flex-wrap justify-between gap-2">
            <span className="capitalize">
              {payment.status.replaceAll("_", " ")}
            </span>
            <span className="font-semibold">
              {formatCartPrice(payment.amountMinor / 100)}
            </span>
          </div>
          <p className="text-xs text-content-muted break-all">
            Payment reference: {payment.merchantOrderId}
          </p>
          {payment.requiresReview && (
            <p className="text-warning">
              Payment requires review. Contact the restaurant before making
              another payment.
            </p>
          )}
          {payment.lastReconciledAt && (
            <p className="text-xs text-content-muted">
              Last checked:{" "}
              {new Date(payment.lastReconciledAt).toLocaleString("en-LK")}
            </p>
          )}
          {payment.reconciliationOutcome === "no_records" && (
            <p className="text-content-muted">
              No successful record was found at the last check. This does not
              change the recorded status or authorize another payment.
            </p>
          )}
          {operational && (
            <div className="space-y-2 break-all">
              <p className="text-xs text-content-muted">
                Reported gateway ID:{" "}
                {payment.providerPaymentId ?? "Not available"}
              </p>
              {payment.conflictingProviderPaymentId && (
                <p className="text-xs text-warning">
                  Conflicting reported ID:{" "}
                  {payment.conflictingProviderPaymentId}
                </p>
              )}
              {payment.lastReconciliation?.transactions.map((record, index) => (
                <div
                  key={`${record.providerPaymentId}-${index}`}
                  className="border-t border-divider-standard pt-2"
                >
                  <p>
                    {record.status} — {record.currency}{" "}
                    {(record.amountMinor / 100).toFixed(2)}
                  </p>
                  <p className="text-xs text-content-muted">
                    Retrieved ID: {record.providerPaymentId}
                  </p>
                  <p className="text-xs text-content-muted">
                    Merchant reference: {record.merchantOrderId}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
