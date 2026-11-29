// src/routes/orderRoutes.ts
import { Router } from "express";
import * as orderController from "@controllers/orderController";
import * as paymentController from "@controllers/paymentController";
import { authenticate } from "@middlewares/authenticate";
import { authorize } from "@middlewares/authorize";
import { validateRequest } from "@middlewares/validateRequest";
import { noStore } from "@middlewares/noStore";
import {
  createOrderSchema,
  getOrderSchema,
  updateOrderStatusSchema
} from "@schemas/orderSchemas";
import { initiatePaymentSchema } from "@schemas/paymentSchemas";

const router = Router();

// All order endpoints require an authenticated user.
router.use(authenticate);

// Order responses contain customer and transaction information.
router.use(noStore);

// Customer-facing order routes.
router.post(
  "/",
  validateRequest(createOrderSchema),
  orderController.createOrder
);

router.get("/me", orderController.listMyOrders);

router.get("/:id", validateRequest(getOrderSchema), orderController.getOrder);
router.get(
  "/:id/payments",
  validateRequest(getOrderSchema),
  paymentController.getPayment
);
router.post(
  "/:id/payments",
  validateRequest(initiatePaymentSchema),
  paymentController.initiatePayment
);

// Operational order routes — administrators and staff only.
router.get("/", authorize("admin", "staff"), orderController.listAllOrders);
router.post(
  "/:id/payments/reconcile",
  authorize("admin", "staff"),
  validateRequest(getOrderSchema),
  paymentController.reconcilePayment
);

router.patch(
  "/:id/status",
  authorize("admin", "staff"),
  validateRequest(updateOrderStatusSchema),
  orderController.updateOrderStatus
);

export default router;
