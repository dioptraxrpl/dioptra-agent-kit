import type { PaymentRequiredBody } from "./types.js";

/** An error answered by the API (4xx/5xx other than 402). Dioptra never charges for these. */
export class DioptraError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;
  constructor(status: number, code: string, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = "DioptraError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * The endpoint needs payment and none was made: either no wallet is configured, or the configured payer
 * refused (price above the cap, wrong network/asset/payee, or signing failed). The 402 body is attached so a
 * caller with its own x402 client can pay it.
 */
export class DioptraPaymentRequiredError extends DioptraError {
  readonly paymentRequired?: PaymentRequiredBody;
  constructor(message: string, paymentRequired?: PaymentRequiredBody) {
    super(402, "payment_required", message);
    this.name = "DioptraPaymentRequiredError";
    this.paymentRequired = paymentRequired;
  }
}

/** The kit refused to pay before asking: the call would exceed the per-call cap or the session budget. */
export class DioptraBudgetError extends DioptraError {
  constructor(message: string) {
    super(402, "budget_exceeded", message);
    this.name = "DioptraBudgetError";
  }
}
