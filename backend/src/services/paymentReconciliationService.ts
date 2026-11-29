// src/services/paymentReconciliationService.ts
import mongoose, { Types } from "mongoose";
import config from "@config/index";
import Order from "@models/Order";
import Payment from "@models/Payment";
import PaymentReconciliationGate from "@models/PaymentReconciliationGate";
import PaymentReconciliationRecord from "@models/PaymentReconciliationRecord";
import type { IUser } from "@models/User";
import { toMinorUnits } from "@services/orderPricingService";
import { getOrderForUser, toOrderResponse } from "@services/orderService";
import { ensurePaymentIndexes } from "@services/paymentService";
import { retrievePayHerePayments } from "@services/payhereRetrievalService";
import { PaymentError } from "@utils/PaymentError";
import { resolvePaymentReconciliation } from "@utils/paymentReconciliation";

const RECONCILIATION_COOLDOWN_MS = 30000;

// A database-enforced cooldown avoids concurrent merchant API calls from different Vercel instances.
async function reserveRetrieval(
  merchantId: string,
  environment: string
): Promise<void> {
  const now = new Date();
  try {
    await PaymentReconciliationGate.updateOne(
      {
        _id: `payhere:${environment}:${merchantId}`,
        availableAt: { $lte: now }
      },
      {
        $set: {
          availableAt: new Date(now.getTime() + RECONCILIATION_COOLDOWN_MS)
        }
      },
      { upsert: true, writeConcern: { w: "majority" } }
    );
  } catch (error) {
    // An existing, unexpired reservation makes the conditional upsert hit the unique _id.
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      throw new PaymentError(
        429,
        "PAYMENT_RECONCILIATION_COOLDOWN",
        "Wait 30 seconds before another reconciliation"
      );
    }
    throw error;
  }
}

export async function reconcileOrderPayment(orderId: string, user: IUser) {
  if (user.role !== "admin" && user.role !== "staff") {
    throw new PaymentError(
      403,
      "PAYMENT_RECONCILIATION_FORBIDDEN",
      "Only staff can reconcile payments"
    );
  }
  const originalOrder = await getOrderForUser(orderId, user);
  await ensurePaymentIndexes();
  const original = await Payment.findOne({ orderId });
  if (originalOrder.paymentMethod !== "online" || !original) {
    throw new PaymentError(
      409,
      "PAYMENT_NOT_RECONCILABLE",
      "An online order with a payment is required"
    );
  }
  const environment = config.PAYHERE_SANDBOX ? "sandbox" : "live";
  if (
    !config.PAYHERE_APP_ID ||
    !config.PAYHERE_APP_SECRET ||
    !config.PAYHERE_MERCHANT_ID ||
    original.merchantId !== config.PAYHERE_MERCHANT_ID ||
    original.environment !== environment ||
    (environment === "live" && ["test", "e2e"].includes(config.NODE_ENV))
  ) {
    throw new PaymentError(
      503,
      "PAYMENT_RETRIEVAL_UNAVAILABLE",
      "PayHere retrieval is not configured for this payment"
    );
  }
  // Create collections/indexes before opening a transaction, including on a fresh database.
  await Promise.all([
    PaymentReconciliationGate.init(),
    PaymentReconciliationRecord.init()
  ]);
  await reserveRetrieval(original.merchantId, original.environment);
  // External calls must remain outside MongoDB's retryable transaction callback.
  const result = await retrievePayHerePayments(original.merchantOrderId, {
    environment: original.environment,
    appId: config.PAYHERE_APP_ID,
    appSecret: config.PAYHERE_APP_SECRET
  });
  const checkedAt = new Date();

  return mongoose.connection.transaction(
    async (session) => {
      const payment = await Payment.findById(original._id).session(session);
      const order = await Order.findById(orderId).session(session);
      if (
        !payment ||
        !order ||
        order.paymentMethod !== "online" ||
        order.currency !== payment.currency ||
        toMinorUnits(order.total) !== payment.amountMinor ||
        String(payment.orderId) !== orderId ||
        order.paymentStatus !== payment.status
      ) {
        throw new PaymentError(
          409,
          "PAYMENT_ORDER_MISMATCH",
          "Payment does not match the stored order"
        );
      }
      // Never apply an older gateway snapshot over a callback processed during retrieval.
      if (
        payment.updatedAt.getTime() !== original.updatedAt.getTime() ||
        payment.status !== original.status ||
        payment.providerPaymentId !== original.providerPaymentId ||
        payment.requiresReview !== original.requiresReview ||
        payment.conflictingProviderPaymentId !==
          original.conflictingProviderPaymentId
      ) {
        throw new PaymentError(
          409,
          "PAYMENT_STATE_CHANGED",
          "Payment changed during reconciliation. Refresh and check again."
        );
      }
      const decision = resolvePaymentReconciliation(
        payment,
        result,
        order.status === "cancelled"
      );
      if (
        decision.verifiedProviderPaymentId &&
        payment.providerPaymentId !== decision.verifiedProviderPaymentId
      ) {
        if (payment.providerPaymentId)
          payment.conflictingProviderPaymentId ??= payment.providerPaymentId;
        payment.providerPaymentId = decision.verifiedProviderPaymentId;
      }
      payment.status = decision.status;
      payment.requiresReview = decision.requiresReview;
      if (decision.status === "paid" && !payment.paidAt)
        payment.paidAt = checkedAt;
      const reconciliation = {
        checkedAt,
        checkedBy: new Types.ObjectId(String(user._id)),
        outcome: decision.outcome,
        transactions: result.transactions
      };
      payment.lastReconciliation = reconciliation;
      await payment.save({ session });
      await new PaymentReconciliationRecord({
        paymentId: payment._id,
        orderId: order._id,
        result: reconciliation
      }).save({ session });
      // Do not change restaurant lifecycle or blindly overwrite an unrelated order state.
      if (order.paymentStatus !== decision.status) {
        const updated = await Order.updateOne(
          {
            _id: order._id,
            status: order.status,
            paymentStatus: order.paymentStatus
          },
          { $set: { paymentStatus: decision.status } },
          { session, runValidators: true }
        );
        if (updated.matchedCount !== 1) {
          throw new PaymentError(
            409,
            "ORDER_STATE_CHANGED",
            "The order changed during reconciliation"
          );
        }
        const updatedOrder = await Order.findById(order._id).session(session);
        if (!updatedOrder)
          throw new PaymentError(
            409,
            "ORDER_STATE_CHANGED",
            "The order changed during reconciliation"
          );
        return {
          outcome: decision.outcome,
          order: toOrderResponse(updatedOrder)
        };
      }
      return { outcome: decision.outcome, order: toOrderResponse(order) };
    },
    { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }
  );
}
