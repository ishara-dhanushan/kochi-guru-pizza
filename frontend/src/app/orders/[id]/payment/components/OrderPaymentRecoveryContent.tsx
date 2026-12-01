// src/app/orders/[id]/payment/components/OrderPaymentRecoveryContent.tsx
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2 } from "lucide-react";
import OnlinePaymentContent from "@components/OnlinePaymentContent";
import { useAuth } from "@contexts/AuthContext";
import { usePaymentAvailability } from "@/hooks/usePaymentAvailability";
import { saveAuthReturnTo } from "@lib/authRedirect";
import { formatCartPrice } from "@lib/cartPricing";
import { orderService } from "@services/orderService";
import type { OrderRecord } from "@typings/order";

interface OrderFetchState {
  key: string;
  order: OrderRecord | null;
  errorMessage: string | null;
}

export default function OrderPaymentRecoveryContent({
  orderId
}: {
  orderId: string;
}) {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const userId = user?._id;
  const onlinePaymentsAvailable = usePaymentAvailability(
    Boolean(userId) && !authLoading
  );
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [fetchState, setFetchState] = useState<OrderFetchState | null>(null);
  const requestKey = `${userId ?? "guest"}:${orderId}:${refreshVersion}`;
  const order = fetchState?.key === requestKey ? fetchState.order : null;
  const errorMessage =
    fetchState?.key === requestKey ? fetchState.errorMessage : null;

  useEffect(() => {
    if (authLoading) return;
    if (!userId) {
      saveAuthReturnTo(`/orders/${orderId}/payment`);
      router.replace("/login");
      return;
    }
    let active = true;
    const loadOrder = async () => {
      try {
        const result = await orderService.getOrder(orderId);
        if (!active) return;
        if (
          result.order._id !== orderId ||
          result.order.userId !== userId ||
          result.order.paymentMethod !== "online"
        ) {
          throw new Error("Order not accessible");
        }
        setFetchState({
          key: requestKey,
          order: result.order,
          errorMessage: null
        });
      } catch {
        if (active)
          setFetchState({
            key: requestKey,
            order: null,
            errorMessage:
              "This online order could not be loaded. Sign in with the account that placed it, or try again."
          });
      }
    };
    void loadOrder();
    return () => {
      active = false;
    };
  }, [authLoading, userId, orderId, router, requestKey]);

  // History recovery cannot infer which current cart quantities belong to an old order.
  // Do not mutate the cart here; the original checkout can finish its own stored attempt.
  if (authLoading || !userId || (!order && !errorMessage)) {
    return (
      <section className="bg-surface min-h-[65vh] flex items-center justify-center">
        <p role="status" className="flex gap-3 items-center text-content-muted">
          <Loader2 className="animate-spin text-brand" size={20} /> Loading
          order payment...
        </p>
      </section>
    );
  }
  if (errorMessage || !order) {
    return (
      <section className="bg-surface min-h-[65vh] py-16">
        <div className="max-w-xl mx-auto px-4 space-y-4">
          <h1 className="font-heading text-2xl font-bold text-content-main">
            Order Payment
          </h1>
          <p role="alert" className="text-danger">
            {errorMessage}
          </p>
          <button
            type="button"
            onClick={() => setRefreshVersion((value) => value + 1)}
            className="px-5 py-3 rounded-xl bg-brand text-brand-on font-semibold"
          >
            Try Again
          </button>
          <Link href="/orders" className="block text-brand font-semibold">
            View My Orders
          </Link>
        </div>
      </section>
    );
  }
  if (order.paymentStatus === "paid" && order.status !== "cancelled") {
    return (
      <section className="bg-surface min-h-[65vh] py-16">
        <div className="max-w-xl mx-auto px-4">
          <div className="rounded-2xl bg-surface-card border border-divider-card p-6 sm:p-8 space-y-4">
            <CheckCircle2 size={48} className="text-success" />
            <h1 className="font-heading text-2xl font-bold text-content-main">
              Payment Verified
            </h1>
            <p className="text-content-main break-all">
              Order reference: {order._id}
            </p>
            <p className="text-xl font-bold text-brand">
              {formatCartPrice(order.total)}
            </p>
            <p className="text-sm text-content-muted">
              Your order payment is confirmed. Your current cart was left
              unchanged because you opened an existing order. Review it before
              placing another order.
            </p>
            <Link
              href="/orders"
              className="inline-flex px-5 py-3 rounded-xl bg-brand text-brand-on font-semibold"
            >
              View My Orders
            </Link>
          </div>
        </div>
      </section>
    );
  }
  return (
    <OnlinePaymentContent
      key={`${userId}:${orderId}:${refreshVersion}`}
      order={order}
      onlinePaymentsAvailable={onlinePaymentsAvailable}
      preserveCart
      onVerified={(verified) =>
        setFetchState({ key: requestKey, order: verified, errorMessage: null })
      }
    />
  );
}
