// src/routes/paymentRoutes.ts
import { Router } from "express";
import * as paymentController from "@controllers/paymentController";
import { noStore } from "@middlewares/noStore";
import {
  requireContentType,
  validateRequest
} from "@middlewares/validateRequest";
import { payHereNotificationSchema } from "@schemas/paymentSchemas";

const router = Router();

// Expose only whether new online payments are available.
router.get("/availability", noStore, paymentController.getPaymentAvailability);

// PayHere server callbacks do not carry a customer JWT. The signed notification
// and matching stored payment are the authorization boundary.
router.post(
  "/payhere/notify",
  noStore,
  requireContentType("application/x-www-form-urlencoded"),
  validateRequest(payHereNotificationSchema),
  paymentController.notifyPayHere
);

export default router;
