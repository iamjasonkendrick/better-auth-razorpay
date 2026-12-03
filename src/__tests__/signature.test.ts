import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createRazorpayPaymentSignature,
  verifyRazorpayPaymentSignature,
  verifyRazorpayPaymentStatus,
} from "../signature";

describe("verifyRazorpayPaymentSignature", () => {
  it("accepts a valid HMAC", () => {
    const secret = "key_secret";
    const orderId = "order_1";
    const paymentId = "pay_1";
    const signature = createRazorpayPaymentSignature(
      orderId,
      paymentId,
      secret,
    );
    expect(
      verifyRazorpayPaymentSignature(orderId, paymentId, signature, secret),
    ).toBe(true);
  });

  it("rejects a forged signature", () => {
    expect(
      verifyRazorpayPaymentSignature(
        "order_1",
        "pay_1",
        createHmac("sha256", "other").update("x").digest("hex"),
        "key_secret",
      ),
    ).toBe(false);
  });
});

describe("verifyRazorpayPaymentStatus", () => {
  const base = {
    status: "captured",
    amount: 50000,
    currency: "INR",
    order_id: "order_1",
  };

  it("accepts a captured payment for the expected order", () => {
    expect(verifyRazorpayPaymentStatus(base, "order_1", 50000)).toEqual({
      valid: true,
      paymentStatus: "captured",
      amount: 50000,
      currency: "INR",
      orderId: "order_1",
      reason: undefined,
    });
  });

  it("rejects order mismatch", () => {
    expect(verifyRazorpayPaymentStatus(base, "order_other").reason).toBe(
      "order_mismatch",
    );
  });

  it("rejects amount mismatch", () => {
    expect(verifyRazorpayPaymentStatus(base, "order_1", 1).reason).toBe(
      "amount_mismatch",
    );
  });

  it("rejects non-captured status", () => {
    expect(
      verifyRazorpayPaymentStatus(
        { ...base, status: "failed" },
        "order_1",
      ).reason,
    ).toBe("payment_not_captured");
  });
});
