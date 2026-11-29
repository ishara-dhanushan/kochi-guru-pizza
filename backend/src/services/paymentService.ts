// src/services/paymentService.ts
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import config from "@config/index";
import Order from "@models/Order";
import Payment, { type IPayment } from "@models/Payment";
import type { IUser } from "@models/User";
import type {
  InitiatePaymentInput,
  PayHereNotification
} from "@schemas/paymentSchemas";
import { toMinorUnits } from "@services/orderPricingService";
import { getOrderForUser } from "@services/orderService";
import {
  formatPayHereAmount,
  generatePayHereCheckoutHash,
  getPayHerePaymentStatus,
  parsePayHereAmount,
  verifyPayHereNotification
} from "@services/payhereService";
import { resolvePaymentStatus } from "@utils/paymentStatus";
import { PaymentError } from "@utils/PaymentError";

let indexesPromise: Promise<unknown> | undefined;

// Ensure the uniqueness constraints are installed before reading or issuing a payment.
export async function ensurePaymentIndexes(): Promise<void> {
  if (!indexesPromise) {
    indexesPromise = Payment.createIndexes().catch((error) => {
      indexesPromise = undefined;
      throw error;
    });
  }

  await indexesPromise;
}

function canReadAllOrders(user: IUser): boolean {
  return user.role === "admin" || user.role === "staff";
}

// Never expose merchant credentials, checkout hashes or billing data in history.
function toPaymentResponse(payment: IPayment) {
  return {
    _id: payment._id,
    orderId: payment.orderId,
    provider: payment.provider,
    environment: payment.environment,
    merchantOrderId: payment.merchantOrderId,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    status: payment.status,
    paidAt: payment.paidAt,
    requiresReview: payment.requiresReview,
    lastReconciledAt: payment.lastReconciliation?.checkedAt,
    reconciliationOutcome: payment.lastReconciliation?.outcome,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt
  };
}

// The backend configuration remains the authority for new payment initiation.
export function getPaymentAvailability() {
  return { enabled: config.PAYHERE_ENABLED === true };
}

export async function getPayment(orderId: string, user: IUser) {
  await getOrderForUser(orderId, user);
  await ensurePaymentIndexes();
  const payment = await Payment.findOne({ orderId });
  if (!payment) return null;

  return {
    ...toPaymentResponse(payment),
    ...(canReadAllOrders(user)
      ? {
          providerPaymentId: payment.providerPaymentId,
          conflictingProviderPaymentId: payment.conflictingProviderPaymentId,
          lastReconciliation: payment.lastReconciliation
        }
      : {})
  };
}

// Database transactions contain no network calls or other external side effects.
// The MongoDB driver retries transient transactions and uncertain commits safely.
export async function initiatePayment(
  orderId: string,
  user: IUser,
  billing: InitiatePaymentInput
) {
  if (!config.PAYHERE_ENABLED) {
    throw new PaymentError(
      503,
      "ONLINE_PAYMENT_UNAVAILABLE",
      "Online payments are not available yet"
    );
  }

  await ensurePaymentIndexes();

  return mongoose.connection.transaction(
    async (session) => {
      // Only the owner may initiate payment, even when the caller is staff.
      const order = await Order.findOne({
        _id: orderId,
        userId: String(user._id)
      }).session(session);

      if (!order) {
        throw new PaymentError(404, "ORDER_NOT_FOUND", "Order not found");
      }

      if (order.paymentMethod !== "online" || order.status !== "pending") {
        throw new PaymentError(
          409,
          "ORDER_NOT_PAYABLE",
          "This order cannot accept an online payment"
        );
      }

      // PayHere does not enforce unique merchant order IDs. Do not reissue a
      // signed request or create a replacement attempt until reconciliation exists.
      const previous = await Payment.findOne({ orderId }).session(session);
      if (previous) {
        throw new PaymentError(
          409,
          "PAYMENT_ATTEMPT_EXISTS",
          "An existing payment must be resolved before another attempt",
          { payment: toPaymentResponse(previous) }
        );
      }

      if (order.paymentStatus !== "unpaid") {
        throw new PaymentError(
          409,
          "ORDER_NOT_PAYABLE",
          "This order cannot accept an online payment"
        );
      }

      const amountMinor = toMinorUnits(order.total);
      if (amountMinor <= 0) {
        throw new PaymentError(
          409,
          "INVALID_PAYMENT_AMOUNT",
          "Online payment requires a positive order total"
        );
      }

      // Writing the order first serializes concurrent initiation and cancellation.
      // A losing transaction must re-read the order and cannot issue another hash.
      const updatedOrder = await Order.updateOne(
        {
          _id: orderId,
          status: order.status,
          paymentStatus: order.paymentStatus
        },
        { $set: { paymentStatus: "pending" } },
        { session, runValidators: true }
      );
      if (updatedOrder.matchedCount !== 1) {
        throw new PaymentError(
          409,
          "ORDER_STATE_CHANGED",
          "The order has changed. Refresh and try again."
        );
      }

      const merchantOrderId = randomUUID();
      const payment = new Payment({
        orderId: order._id,
        environment: config.PAYHERE_SANDBOX ? "sandbox" : "live",
        merchantId: config.PAYHERE_MERCHANT_ID,
        merchantOrderId,
        amountMinor,
        currency: order.currency,
        status: "pending"
      });
      await payment.save({ session });

      const hash = generatePayHereCheckoutHash({
        merchantId: payment.merchantId,
        merchantSecret: config.PAYHERE_MERCHANT_SECRET,
        merchantOrderId,
        amountMinor
      });

      // Onsite SDK: return_url and cancel_url are intentionally omitted.
      // The frontend supplies no redirects and observes the verified order status.
      return {
        payment: toPaymentResponse(payment),
        checkout: {
          sandbox: config.PAYHERE_SANDBOX,
          merchant_id: payment.merchantId,
          notify_url: config.PAYHERE_NOTIFY_URL,
          order_id: merchantOrderId,
          items: `Order ${String(order._id)}`,
          amount: formatPayHereAmount(amountMinor),
          currency: payment.currency,
          hash,
          first_name: billing.firstName,
          last_name: billing.lastName,
          email: user.email,
          phone: order.phone.replace(/[ ()-]/g, ""),
          address: billing.address,
          city: billing.city,
          country: billing.country
        }
      };
    },
    { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }
  );
}

// Verify the signed fields before looking up or mutating any payment record.
export async function processPayHereNotification(
  notification: PayHereNotification
): Promise<void> {
  // PAYHERE_ENABLED controls initiation, not outstanding notifications.
  if (!config.PAYHERE_MERCHANT_ID || !config.PAYHERE_MERCHANT_SECRET) {
    throw new PaymentError(
      503,
      "PAYMENT_VERIFICATION_UNAVAILABLE",
      "Payment verification is temporarily unavailable"
    );
  }

  if (
    !verifyPayHereNotification(notification, {
      merchantId: config.PAYHERE_MERCHANT_ID,
      merchantSecret: config.PAYHERE_MERCHANT_SECRET
    })
  ) {
    throw new PaymentError(
      400,
      "INVALID_PAYMENT_SIGNATURE",
      "Invalid signature"
    );
  }

  let amountMinor: number;
  try {
    amountMinor = parsePayHereAmount(notification.payhere_amount);
  } catch {
    throw new PaymentError(
      400,
      "INVALID_PAYMENT_AMOUNT",
      "Invalid payment amount"
    );
  }

  const reportedStatus = getPayHerePaymentStatus(notification.status_code);

  await mongoose.connection.transaction(
    async (session) => {
      const payment = await Payment.findOne({
        merchantOrderId: notification.order_id
      }).session(session);

      if (!payment) {
        throw new PaymentError(404, "PAYMENT_NOT_FOUND", "Payment not found");
      }

      if (
        payment.merchantId !== notification.merchant_id ||
        payment.environment !== (config.PAYHERE_SANDBOX ? "sandbox" : "live") ||
        payment.currency !== notification.payhere_currency ||
        payment.amountMinor !== amountMinor
      ) {
        throw new PaymentError(
          409,
          "PAYMENT_MISMATCH",
          "Notification does not match the stored payment"
        );
      }

      const order = await Order.findById(payment.orderId).session(session);
      if (
        !order ||
        order.paymentMethod !== "online" ||
        order.currency !== payment.currency ||
        toMinorUnits(order.total) !== payment.amountMinor
      ) {
        throw new PaymentError(
          409,
          "PAYMENT_ORDER_MISMATCH",
          "Payment does not match the stored order"
        );
      }

      const previousStatus = payment.status;
      const nextStatus = resolvePaymentStatus(previousStatus, reportedStatus);

      // payment_id is not signed. Retain the first reported settled reference,
      // flag conflicting reports, and never use that ID alone to authorize a refund.
      const hasSettledReference = [
        "paid",
        "chargeback",
        "refund_pending",
        "refunded"
      ].includes(previousStatus);
      if (reportedStatus === "paid" || reportedStatus === "chargeback") {
        if (
          payment.providerPaymentId &&
          hasSettledReference &&
          payment.providerPaymentId !== notification.payment_id
        ) {
          payment.requiresReview = true;
          payment.conflictingProviderPaymentId ??= notification.payment_id;
        } else if (!payment.providerPaymentId || !hasSettledReference) {
          payment.providerPaymentId = notification.payment_id;
        }
      } else if (!payment.providerPaymentId && nextStatus === reportedStatus) {
        payment.providerPaymentId = notification.payment_id;
      }

      payment.status = nextStatus;
      if (nextStatus === "paid" && !payment.paidAt) {
        payment.paidAt = new Date();
      }
      if (
        reportedStatus === "chargeback" ||
        (reportedStatus === "paid" && order.status === "cancelled")
      ) {
        payment.requiresReview = true;
      }

      // Leave the restaurant lifecycle unchanged. A cancelled order stays
      // cancelled even if a delayed successful payment requires manual review.
      if (payment.isModified()) await payment.save({ session });
      if (order.paymentStatus !== nextStatus) {
        const updatedOrder = await Order.updateOne(
          {
            _id: payment.orderId,
            status: order.status,
            paymentStatus: order.paymentStatus
          },
          { $set: { paymentStatus: nextStatus } },
          { session, runValidators: true }
        );
        if (updatedOrder.matchedCount !== 1) {
          throw new PaymentError(
            409,
            "ORDER_STATE_CHANGED",
            "The order has changed. Retry payment verification."
          );
        }
      }
    },
    { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }
  );
}
