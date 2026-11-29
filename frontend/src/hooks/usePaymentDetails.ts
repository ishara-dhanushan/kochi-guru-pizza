// src/hooks/usePaymentDetails.ts
"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError } from "@lib/ApiError";
import { paymentService } from "@services/paymentService";
import type { OrderRecord } from "@typings/order";
import type { PaymentRecord, ReconciliationOutcome } from "@typings/payment";

const outcomeMessages: Record<ReconciliationOutcome, string> = {
  matched: "Payment checked against PayHere.",
  no_records:
    "PayHere found no successful record. This does not authorize another payment.",
  pending:
    "PayHere reports an unresolved payment. Do not issue another payment.",
  review_required:
    "Payment requires manual review. Check the retrieved transaction details."
};

export function usePaymentDetails(
  orderId: string,
  onReconciled?: (order: OrderRecord) => void
) {
  const [payment, setPayment] = useState<PaymentRecord | null | undefined>(
    undefined
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const active = useRef(false);
  const busyRef = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const load = async (reconcile: boolean = false) => {
    if (!active.current || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage(null);
    setErrorMessage(null);
    try {
      if (reconcile) {
        const result = await paymentService.reconcilePayment(orderId);
        if (!active.current) return;
        setMessage(outcomeMessages[result.outcome]);
        onReconciled?.(result.order);
      }
      const result = await paymentService.getPayment(orderId);
      if (active.current) setPayment(result.payment);
    } catch (error) {
      if (active.current)
        setErrorMessage(
          error instanceof ApiError
            ? error.message
            : "Unable to check payment details. Refresh before trying again."
        );
    } finally {
      busyRef.current = false;
      if (active.current) setBusy(false);
    }
  };

  return { payment, busy, message, errorMessage, load };
}
