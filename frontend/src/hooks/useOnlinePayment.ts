// src/hooks/useOnlinePayment.ts
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { orderService } from "@services/orderService";
import { paymentService } from "@services/paymentService";
import type { OrderRecord } from "@typings/order";
import type { InitiatePaymentPayload } from "@typings/payment";

export function useOnlinePayment(
  initialOrder: OrderRecord,
  onVerified: (order: OrderRecord) => void
) {
  const [order, setOrder] = useState(initialOrder);
  const [phase, setPhase] = useState<
    "idle" | "initiating" | "dialog" | "checking" | "waiting"
  >(initialOrder.paymentStatus === "unpaid" ? "idle" : "waiting");
  const [message, setMessage] = useState<string | null>(null);
  const active = useRef(false);
  const busy = useRef(false);
  const attempted = useRef(false);
  const automaticChecks = useRef(0);
  const cleanupSdk = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      cleanupSdk.current?.();
    };
  }, []);

  // The provider's browser callbacks only trigger a backend status check.
  const checkStatus = useCallback(async () => {
    if (!active.current || busy.current) return;
    busy.current = true;
    setPhase("checking");
    setMessage(null);
    let nextPhase: "idle" | "waiting" = "waiting";
    try {
      const result = await orderService.getOrder(initialOrder._id);
      if (!active.current) return;
      if (
        result.order._id !== initialOrder._id ||
        result.order.userId !== initialOrder.userId ||
        result.order.paymentMethod !== "online"
      ) {
        throw new Error("Unexpected order response");
      }
      setOrder(result.order);
      if (
        result.order.paymentStatus === "paid" &&
        result.order.status !== "cancelled"
      ) {
        onVerified(result.order);
      } else if (
        !attempted.current &&
        result.order.paymentStatus === "unpaid" &&
        result.order.status === "pending"
      ) {
        nextPhase = "idle";
      } else {
        setMessage(
          "Payment has not been confirmed for fulfilment. Do not submit another payment while the result is unresolved."
        );
      }
    } catch {
      if (active.current)
        setMessage(
          "Unable to check payment status. Check again before making another payment."
        );
    } finally {
      busy.current = false;
      if (active.current) setPhase(nextPhase);
    }
  }, [initialOrder._id, initialOrder.userId, onVerified]);

  // Allow the server callback time to arrive, then leave manual checks available.
  useEffect(() => {
    if (
      phase !== "waiting" ||
      order.paymentStatus !== "pending" ||
      automaticChecks.current >= 5
    )
      return;
    const timer = window.setTimeout(() => {
      automaticChecks.current += 1;
      void checkStatus();
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [phase, order.paymentStatus, checkStatus]);

  const startPayment = async (billing: InitiatePaymentPayload) => {
    if (
      !active.current ||
      busy.current ||
      attempted.current ||
      order.paymentStatus !== "unpaid" ||
      order.status !== "pending"
    )
      return;
    const sdk = window.payhere;
    if (!sdk || typeof sdk.startPayment !== "function") {
      setMessage(
        "PayHere is not ready. Reload this page and recover the same order."
      );
      return;
    }
    attempted.current = true;
    busy.current = true;
    setPhase("initiating");
    setMessage(null);
    try {
      const { checkout, payment } = await paymentService.initiatePayment(
        order._id,
        billing
      );
      if (!active.current) return;
      if (
        payment.orderId !== order._id ||
        payment.merchantOrderId !== checkout.order_id ||
        payment.status !== "pending" ||
        payment.currency !== checkout.currency ||
        payment.amountMinor !== Math.round(order.total * 100) ||
        checkout.amount !== (payment.amountMinor / 100).toFixed(2)
      ) {
        throw new Error("Unexpected payment response");
      }
      setOrder((current) => ({ ...current, paymentStatus: "pending" }));
      if (window.payhere !== sdk) throw new Error("Payment SDK changed");
      const previousCompleted = sdk.onCompleted;
      const previousDismissed = sdk.onDismissed;
      const previousError = sdk.onError;
      let handled = false;
      const handleResult = () => {
        if (handled || !active.current) return;
        handled = true;
        cleanupSdk.current?.();
        void checkStatus();
      };
      const completed = (reference: string) => {
        // Ignore unrelated SDK completion events. Manual verification remains available.
        if (reference === checkout.order_id) handleResult();
      };
      const dismissed = () => handleResult();
      const failed = () => handleResult();
      sdk.onCompleted = completed;
      sdk.onDismissed = dismissed;
      sdk.onError = failed;
      cleanupSdk.current = () => {
        if (sdk.onCompleted === completed) sdk.onCompleted = previousCompleted;
        if (sdk.onDismissed === dismissed) sdk.onDismissed = previousDismissed;
        if (sdk.onError === failed) sdk.onError = previousError;
      };
      setPhase("dialog");
      busy.current = false;
      sdk.startPayment({
        ...checkout,
        return_url: undefined,
        cancel_url: undefined
      });
    } catch {
      cleanupSdk.current?.();
      if (active.current) {
        setPhase("waiting");
        setMessage(
          "The payment request could not be confirmed. Check its status before proceeding."
        );
      }
      busy.current = false;
    }
  };

  return { order, phase, message, checkStatus, startPayment };
}
