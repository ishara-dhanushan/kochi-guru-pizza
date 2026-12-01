// src/middlewares/noStore.ts
import { Request, Response, NextFunction } from "express";

// Prevent caching of sensitive or transaction-specific responses.
export const noStore = (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  next();
};
