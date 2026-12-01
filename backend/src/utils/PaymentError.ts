// src/utils/PaymentError.ts
export class PaymentError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);

    this.name = "PaymentError";
  }
}
