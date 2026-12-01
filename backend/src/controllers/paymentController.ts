// src/controllers/paymentController.ts
import { Request, Response } from "express";
import type { IUser } from "@models/User";
import type {
  InitiatePaymentInput,
  PayHereNotification
} from "@schemas/paymentSchemas";
import * as paymentService from "@services/paymentService";
import { reconcileOrderPayment } from "@services/paymentReconciliationService";
import { OrderError } from "@utils/OrderError";
import { PaymentError } from "@utils/PaymentError";

function handlePaymentError(res: Response, error: unknown): void {
  if (error instanceof PaymentError || error instanceof OrderError) {
    res.status(error.statusCode).json({
      error: error.message,
      code: error.code,
      details: error.details
    });
    return;
  }

  // Never log the callback body, payment hash or customer billing details.
  console.error(
    "Payment processing error:",
    error instanceof Error ? error.name : "Unknown error"
  );
  res.status(503).json({
    error: "Payment processing is temporarily unavailable",
    code: "PAYMENT_PROCESSING_UNAVAILABLE"
  });
}

export const getPaymentAvailability = (_req: Request, res: Response): void => {
  res.json(paymentService.getPaymentAvailability());
};

export const reconcilePayment = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const result = await reconcileOrderPayment(
      String(req.params.id),
      req.user as IUser
    );
    res.json(result);
  } catch (error) {
    handlePaymentError(res, error);
  }
};

export const getPayment = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const payment = await paymentService.getPayment(
      String(req.params.id),
      req.user as IUser
    );
    res.json({ payment });
  } catch (error) {
    handlePaymentError(res, error);
  }
};

export const initiatePayment = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const result = await paymentService.initiatePayment(
      String(req.params.id),
      req.user as IUser,
      req.body as InitiatePaymentInput
    );
    res.status(201).json(result);
  } catch (error) {
    handlePaymentError(res, error);
  }
};

export const notifyPayHere = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    await paymentService.processPayHereNotification(
      req.body as PayHereNotification
    );
    // Acknowledge only after the database transaction commits.
    res.status(200).send("OK");
  } catch (error) {
    handlePaymentError(res, error);
  }
};
