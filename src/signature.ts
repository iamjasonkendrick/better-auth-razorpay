import { createHmac, timingSafeEqual } from "node:crypto";

export const createRazorpayPaymentSignature = (
  orderId: string,
  paymentId: string,
  keySecret: string,
) =>
  createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

export const verifyRazorpayPaymentSignature = (
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string,
) => {
  const expectedSignature = createRazorpayPaymentSignature(
    orderId,
    paymentId,
    keySecret,
  );

  const expected = Buffer.from(expectedSignature, "hex");
  const received = Buffer.from(signature, "hex");

  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
};

/**
 * Result of verifying a fetched Razorpay payment's status, amount, and order
 * association — used in addition to signature verification.
 */
export interface RazorpayPaymentVerificationStatus {
  /**
   * `true` only when the payment is captured, the order_id matches, and
   * (if `expectedAmount` was provided) the amount matches.
   */
  valid: boolean;
  paymentStatus: string;
  amount: number;
  currency: string;
  orderId: string | null;
  reason?:
    | "order_mismatch"
    | "amount_mismatch"
    | "payment_not_captured"
    | "ownership_mismatch"
    | undefined;
}

/**
 * Validate a fetched payment entity against the expected order id and
 * (optionally) the expected amount. Caller must verify the HMAC first.
 */
export const verifyRazorpayPaymentStatus = (
  payment: {
    status: string;
    amount: number | string;
    currency: string;
    order_id?: string | null;
  },
  expectedOrderId: string,
  expectedAmount?: number,
): RazorpayPaymentVerificationStatus => {
  const amount = Number(payment.amount);

  if (payment.order_id !== expectedOrderId) {
    return {
      valid: false,
      paymentStatus: payment.status,
      amount,
      currency: payment.currency,
      orderId: payment.order_id ?? null,
      reason: "order_mismatch",
    };
  }

  if (expectedAmount !== undefined && amount !== expectedAmount) {
    return {
      valid: false,
      paymentStatus: payment.status,
      amount,
      currency: payment.currency,
      orderId: payment.order_id ?? null,
      reason: "amount_mismatch",
    };
  }

  const isCaptured = payment.status === "captured";

  return {
    valid: isCaptured,
    paymentStatus: payment.status,
    amount,
    currency: payment.currency,
    orderId: payment.order_id ?? null,
    reason: isCaptured ? undefined : "payment_not_captured",
  };
};

export const createRazorpayWebhookSignature = (
  rawBody: string,
  webhookSecret: string,
) => createHmac("sha256", webhookSecret).update(rawBody).digest("hex");

/**
 * Verify a Razorpay webhook signature without allowing malformed input to
 * reach crypto.timingSafeEqual with mismatched buffer lengths.
 */
export function verifyRazorpayWebhookSignature(
  rawBody: string,
  signature: string,
  webhookSecret: string,
): boolean {
  const expectedSignature = createRazorpayWebhookSignature(
    rawBody,
    webhookSecret,
  );
  const signatureBuffer = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expectedSignature, "utf8");

  return (
    signatureBuffer.length === expectedBuffer.length &&
    timingSafeEqual(signatureBuffer, expectedBuffer)
  );
}
