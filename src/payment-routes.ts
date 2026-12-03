import { createAuthEndpoint } from "@better-auth/core/api";
import type { GenericEndpointContext } from "better-auth";
import { z } from "zod";
import { RAZORPAY_ERROR_CODES } from "./error-codes";
import { orderNotes } from "./metadata";
import { merchantAccess, razorpaySessionMiddleware } from "./middleware";
import {
  sanitizeRazorpayNotes,
  serializeRazorpayOrder,
  serializeRazorpayOrderList,
  serializeRazorpayPayment,
  serializeRazorpayPaymentList,
  serializeRazorpayRefund,
  serializeRazorpayRefundList,
  serializeRazorpayReversal,
  serializeRazorpayTransfer,
  serializeRazorpayTransferList,
  toRazorpayOrderInput,
  toRazorpayTransferInput,
} from "./razorpay";
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpayPaymentStatus,
} from "./signature";
import type { RazorpayCtxSession, RazorpayOptions } from "./types";
import { createAPIError } from "./utils";

const notesSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.null()]),
);

const createOrderBodySchema = z
  .object({
    amount: z.number().int().positive(),
    currency: z.string().length(3).toUpperCase().optional(),
    receipt: z.string().min(1).max(40).optional(),
    notes: notesSchema.optional(),
    partialPayment: z.boolean().optional(),
    firstPaymentMinAmount: z.number().int().positive().optional(),
    paymentCapture: z.boolean().optional(),
    referenceId: z.string().optional(),
  })
  .superRefine((body, ctx) => {
    const currency = body.currency ?? "INR";
    if (currency === "INR" && body.amount < 100) {
      ctx.addIssue({
        code: "custom",
        message: "INR amount must be at least 100 paise",
        path: ["amount"],
      });
    }
    if (body.firstPaymentMinAmount !== undefined && !body.partialPayment) {
      ctx.addIssue({
        code: "custom",
        message: "firstPaymentMinAmount requires partialPayment: true",
        path: ["firstPaymentMinAmount"],
      });
    }
  });

const verifyPaymentBodySchema = z.object({
  razorpayOrderId: z.string().min(1),
  razorpayPaymentId: z.string().min(1),
  razorpaySignature: z.string().min(1),
  expectedAmount: z.number().int().positive().optional(),
});

const orderIdQuerySchema = z.object({
  orderId: z.string().min(1),
});

const paymentIdQuerySchema = z.object({
  paymentId: z.string().min(1),
});

const capturePaymentBodySchema = z.object({
  paymentId: z.string().min(1),
  amount: z.number().int().positive(),
  currency: z.string().length(3).toUpperCase().optional(),
});

const refundPaymentBodySchema = z.object({
  paymentId: z.string().min(1),
  amount: z.number().int().positive().optional(),
  speed: z.enum(["normal", "optimum"]).optional(),
  receipt: z.string().optional(),
  notes: notesSchema.optional(),
});

const refundIdQuerySchema = z.object({
  refundId: z.string().min(1),
});

const editNotesBodySchema = z.object({
  notes: notesSchema,
});

const editOrderBodySchema = z.object({
  orderId: z.string().min(1),
  notes: notesSchema,
});

const editPaymentBodySchema = z.object({
  paymentId: z.string().min(1),
  notes: notesSchema,
});

const editRefundBodySchema = z.object({
  refundId: z.string().min(1),
  notes: notesSchema,
});

const listQuerySchema = z.object({
  from: z.coerce.number().optional(),
  to: z.coerce.number().optional(),
  count: z.coerce.number().optional(),
  skip: z.coerce.number().optional(),
});

const createTransferBodySchema = z.object({
  paymentId: z.string().min(1),
  transfers: z
    .array(
      z.object({
        account: z.string().min(1),
        amount: z.number().int().positive(),
        currency: z.string().length(3).toUpperCase(),
        notes: notesSchema.optional(),
        onHold: z.boolean().optional(),
        onHoldUntil: z.number().optional(),
        linkedAccountNotes: z.array(z.string()).optional(),
      }),
    )
    .min(1),
});

const transferIdQuerySchema = z.object({
  transferId: z.string().min(1),
});

const transferListQuerySchema = z.object({
  paymentId: z.string().optional(),
  count: z.coerce.number().optional(),
  skip: z.coerce.number().optional(),
});

const editTransferBodySchema = z.object({
  transferId: z.string().min(1),
  onHold: z.boolean().optional(),
  onHoldUntil: z.number().optional(),
});

const reverseTransferBodySchema = z.object({
  transferId: z.string().min(1),
  amount: z.number().int().positive().optional(),
});

function getKeySecret(options: RazorpayOptions): string {
  if (options.keySecret) return options.keySecret;
  throw createAPIError(
    "INTERNAL_SERVER_ERROR",
    RAZORPAY_ERROR_CODES.KEY_SECRET_REQUIRED,
  );
}

async function assertOrderOwnership(
  ctx: GenericEndpointContext,
  options: RazorpayOptions,
  session: RazorpayCtxSession,
  order: { notes?: Record<string, string | number | null> | string[] | null },
) {
  const owned = orderNotes.get(order.notes as any);
  if (owned.userId === session.user.id) return;
  if (owned.referenceId && owned.referenceId === session.user.id) return;

  const authorizeReference = options.subscription?.enabled
    ? options.subscription.authorizeReference
    : undefined;
  if (owned.referenceId && authorizeReference) {
    const ok = await authorizeReference(
      {
        user: session.user,
        session: session.session,
        referenceId: owned.referenceId,
        action: "get-subscription",
      },
      ctx,
    );
    if (ok) return;
  }

  throw createAPIError("UNAUTHORIZED", RAZORPAY_ERROR_CODES.UNAUTHORIZED);
}

/**
 * POST /razorpay/create-order
 * Session-bound: forces notes.userId to the caller.
 */
export const createOrder = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  const defaultCurrency = options.defaultCurrency ?? "INR";
  return createAuthEndpoint(
    "/razorpay/create-order",
    {
      method: "POST",
      body: createOrderBodySchema,
      metadata: {
        openapi: {
          summary: "Create order",
          description:
            "Create a Razorpay order for one-time payment. Ownership notes are forced server-side.",
        },
      },
      use: [razorpaySessionMiddleware],
    },
    async (ctx) => {
      const session = ctx.context.session as RazorpayCtxSession;
      try {
        const userNotes = sanitizeRazorpayNotes(ctx.body.notes);
        const notes = orderNotes.set(
          {
            userId: session.user.id,
            ...(ctx.body.referenceId
              ? { referenceId: ctx.body.referenceId }
              : {}),
          },
          userNotes as Record<string, string> | undefined,
        );
        const order = await (client.orders as any).create(
          toRazorpayOrderInput(
            {
              amount: ctx.body.amount,
              currency: ctx.body.currency,
              receipt: ctx.body.receipt,
              notes,
              partialPayment: ctx.body.partialPayment,
              firstPaymentMinAmount: ctx.body.firstPaymentMinAmount,
              paymentCapture: ctx.body.paymentCapture,
            },
            defaultCurrency,
          ),
        );
        return ctx.json(serializeRazorpayOrder(order));
      } catch (error: any) {
        if (error?.statusCode) throw error;
        ctx.context.logger.error(`Failed to create order: ${error.message}`);
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.ORDER_CREATE_FAILED,
        );
      }
    },
  );
};

/**
 * POST /razorpay/verify-payment
 * Verifies HMAC, fetches payment, checks capture/order/amount + ownership.
 */
export const verifyPayment = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/verify-payment",
    {
      method: "POST",
      body: verifyPaymentBodySchema,
      metadata: {
        openapi: {
          summary: "Verify payment",
          description:
            "Verify Checkout signature and payment status; requires order ownership.",
        },
      },
      use: [razorpaySessionMiddleware],
    },
    async (ctx) => {
      const session = ctx.context.session as RazorpayCtxSession;
      const keySecret = getKeySecret(options);

      const signatureValid = verifyRazorpayPaymentSignature(
        ctx.body.razorpayOrderId,
        ctx.body.razorpayPaymentId,
        ctx.body.razorpaySignature,
        keySecret,
      );
      if (!signatureValid) {
        return ctx.json({
          valid: false,
          reason: "invalid_signature",
        });
      }

      try {
        const payment = await (client.payments as any).fetch(
          ctx.body.razorpayPaymentId,
        );
        const order = await (client.orders as any).fetch(
          ctx.body.razorpayOrderId,
        );

        const owned = orderNotes.get(order.notes);
        if (owned.userId !== session.user.id) {
          const authorizeReference = options.subscription?.enabled
            ? options.subscription.authorizeReference
            : undefined;
          let authorized = false;
          if (owned.referenceId && authorizeReference) {
            authorized = await authorizeReference(
              {
                user: session.user,
                session: session.session,
                referenceId: owned.referenceId,
                action: "get-subscription",
              },
              ctx,
            );
          }
          if (!authorized) {
            return ctx.json({
              valid: false,
              paymentStatus: payment.status,
              amount: Number(payment.amount),
              currency: payment.currency,
              orderId: payment.order_id ?? null,
              reason: "ownership_mismatch",
            });
          }
        }

        const status = verifyRazorpayPaymentStatus(
          payment,
          ctx.body.razorpayOrderId,
          ctx.body.expectedAmount,
        );
        return ctx.json(status);
      } catch (error: any) {
        if (error?.statusCode) throw error;
        ctx.context.logger.error(`Failed to verify payment: ${error.message}`);
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.PAYMENT_FETCH_FAILED,
        );
      }
    },
  );
};

/**
 * GET /razorpay/order — owner-scoped
 */
export const fetchOrder = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/order",
    {
      method: "GET",
      query: orderIdQuerySchema,
      use: [razorpaySessionMiddleware],
    },
    async (ctx) => {
      const session = ctx.context.session as RazorpayCtxSession;
      try {
        const order = await (client.orders as any).fetch(ctx.query.orderId);
        await assertOrderOwnership(ctx, options, session, order);
        return ctx.json(serializeRazorpayOrder(order));
      } catch (error: any) {
        if (error?.statusCode) throw error;
        throw createAPIError("NOT_FOUND", RAZORPAY_ERROR_CODES.ORDER_NOT_FOUND);
      }
    },
  );
};

/**
 * GET /razorpay/payment — owner-scoped via linked order notes
 */
export const fetchPayment = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/payment",
    {
      method: "GET",
      query: paymentIdQuerySchema,
      use: [razorpaySessionMiddleware],
    },
    async (ctx) => {
      const session = ctx.context.session as RazorpayCtxSession;
      try {
        const payment = await (client.payments as any).fetch(
          ctx.query.paymentId,
        );
        if (payment.order_id) {
          const order = await (client.orders as any).fetch(payment.order_id);
          await assertOrderOwnership(ctx, options, session, order);
        } else {
          const owned = orderNotes.get(payment.notes);
          if (owned.userId !== session.user.id) {
            throw createAPIError(
              "UNAUTHORIZED",
              RAZORPAY_ERROR_CODES.UNAUTHORIZED,
            );
          }
        }
        return ctx.json(serializeRazorpayPayment(payment));
      } catch (error: any) {
        if (error?.statusCode) throw error;
        throw createAPIError(
          "NOT_FOUND",
          RAZORPAY_ERROR_CODES.PAYMENT_NOT_FOUND,
        );
      }
    },
  );
};

export const capturePayment = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  const defaultCurrency = options.defaultCurrency ?? "INR";
  return createAuthEndpoint(
    "/razorpay/payment/capture",
    {
      method: "POST",
      body: capturePaymentBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const payment = await (client.payments as any).capture(
          ctx.body.paymentId,
          ctx.body.amount,
          ctx.body.currency ?? defaultCurrency,
        );
        return ctx.json(serializeRazorpayPayment(payment));
      } catch (error: any) {
        ctx.context.logger.error(`Failed to capture payment: ${error.message}`);
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.PAYMENT_CAPTURE_FAILED,
        );
      }
    },
  );
};

export const refundPayment = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/payment/refund",
    {
      method: "POST",
      body: refundPaymentBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const refund = await (client.payments as any).refund(ctx.body.paymentId, {
          ...(ctx.body.amount !== undefined ? { amount: ctx.body.amount } : {}),
          ...(ctx.body.speed ? { speed: ctx.body.speed } : {}),
          ...(ctx.body.receipt ? { receipt: ctx.body.receipt } : {}),
          ...(ctx.body.notes
            ? { notes: sanitizeRazorpayNotes(ctx.body.notes) }
            : {}),
        });
        return ctx.json(serializeRazorpayRefund(refund));
      } catch (error: any) {
        ctx.context.logger.error(`Failed to refund payment: ${error.message}`);
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.PAYMENT_REFUND_FAILED,
        );
      }
    },
  );
};

export const fetchRefund = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/refund/get",
    {
      method: "GET",
      query: refundIdQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const refund = await (client.refunds as any).fetch(ctx.query.refundId);
        return ctx.json(serializeRazorpayRefund(refund));
      } catch {
        throw createAPIError("NOT_FOUND", RAZORPAY_ERROR_CODES.REFUND_NOT_FOUND);
      }
    },
  );
};

export const listRefunds = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/refund/list",
    {
      method: "GET",
      query: listQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const list = await (client.refunds as any).all({
          ...(ctx.query.from !== undefined ? { from: ctx.query.from } : {}),
          ...(ctx.query.to !== undefined ? { to: ctx.query.to } : {}),
          ...(ctx.query.count !== undefined ? { count: ctx.query.count } : {}),
          ...(ctx.query.skip !== undefined ? { skip: ctx.query.skip } : {}),
        });
        return ctx.json(serializeRazorpayRefundList(list));
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.REFUND_LIST_FAILED,
        );
      }
    },
  );
};

export const editRefund = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/refund/edit",
    {
      method: "POST",
      body: editRefundBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const refund = await (client.refunds as any).edit(ctx.body.refundId, {
          notes: sanitizeRazorpayNotes(ctx.body.notes),
        });
        return ctx.json(serializeRazorpayRefund(refund));
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.REFUND_EDIT_FAILED,
        );
      }
    },
  );
};

export const listOrders = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/order/list",
    {
      method: "GET",
      query: listQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const list = await (client.orders as any).all({
          ...(ctx.query.from !== undefined ? { from: ctx.query.from } : {}),
          ...(ctx.query.to !== undefined ? { to: ctx.query.to } : {}),
          ...(ctx.query.count !== undefined ? { count: ctx.query.count } : {}),
          ...(ctx.query.skip !== undefined ? { skip: ctx.query.skip } : {}),
        });
        return ctx.json(serializeRazorpayOrderList(list));
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.ORDER_LIST_FAILED,
        );
      }
    },
  );
};

export const editOrder = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/order/edit",
    {
      method: "POST",
      body: editOrderBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const order = await (client.orders as any).edit(ctx.body.orderId, {
          notes: sanitizeRazorpayNotes(ctx.body.notes),
        });
        return ctx.json(serializeRazorpayOrder(order));
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.ORDER_EDIT_FAILED,
        );
      }
    },
  );
};

export const listOrderPayments = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/order/payments",
    {
      method: "GET",
      query: orderIdQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const list = await (client.orders as any).fetchPayments(
          ctx.query.orderId,
        );
        return ctx.json(serializeRazorpayPaymentList(list));
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.PAYMENT_LIST_FAILED,
        );
      }
    },
  );
};

export const listPayments = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/payment/list",
    {
      method: "GET",
      query: listQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const list = await (client.payments as any).all({
          ...(ctx.query.from !== undefined ? { from: ctx.query.from } : {}),
          ...(ctx.query.to !== undefined ? { to: ctx.query.to } : {}),
          ...(ctx.query.count !== undefined ? { count: ctx.query.count } : {}),
          ...(ctx.query.skip !== undefined ? { skip: ctx.query.skip } : {}),
        });
        return ctx.json(serializeRazorpayPaymentList(list));
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.PAYMENT_LIST_FAILED,
        );
      }
    },
  );
};

export const editPayment = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/payment/edit",
    {
      method: "POST",
      body: editPaymentBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const payment = await (client.payments as any).edit(ctx.body.paymentId, {
          notes: sanitizeRazorpayNotes(ctx.body.notes),
        });
        return ctx.json(serializeRazorpayPayment(payment));
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.PAYMENT_EDIT_FAILED,
        );
      }
    },
  );
};

export const createTransfer = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/transfer/create",
    {
      method: "POST",
      body: createTransferBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const result = await (client.payments as any).transfer(
          ctx.body.paymentId,
          {
            transfers: ctx.body.transfers.map(toRazorpayTransferInput),
          },
        );
        const items = result.items ?? result;
        return ctx.json({
          transfers: Array.isArray(items)
            ? items.map(serializeRazorpayTransfer)
            : [serializeRazorpayTransfer(items)],
        });
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.TRANSFER_CREATE_FAILED,
        );
      }
    },
  );
};

export const fetchTransfer = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/transfer/get",
    {
      method: "GET",
      query: transferIdQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const transfer = await (client.transfers as any).fetch(
          ctx.query.transferId,
        );
        return ctx.json(serializeRazorpayTransfer(transfer));
      } catch {
        throw createAPIError(
          "NOT_FOUND",
          RAZORPAY_ERROR_CODES.TRANSFER_NOT_FOUND,
        );
      }
    },
  );
};

export const listTransfers = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/transfer/list",
    {
      method: "GET",
      query: transferListQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        if (ctx.query.paymentId) {
          const list = await (client.payments as any).fetchTransfer(
            ctx.query.paymentId,
          );
          return ctx.json({
            entity: "collection",
            count: (list.items ?? list).length,
            items: (list.items ?? list).map(serializeRazorpayTransfer),
          });
        }
        const list = await (client.transfers as any).all({
          ...(ctx.query.count !== undefined ? { count: ctx.query.count } : {}),
          ...(ctx.query.skip !== undefined ? { skip: ctx.query.skip } : {}),
        });
        return ctx.json(serializeRazorpayTransferList(list));
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.TRANSFER_LIST_FAILED,
        );
      }
    },
  );
};

export const editTransfer = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/transfer/edit",
    {
      method: "POST",
      body: editTransferBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const transfer = await (client.transfers as any).edit(
          ctx.body.transferId,
          {
            ...(ctx.body.onHold !== undefined
              ? { on_hold: ctx.body.onHold }
              : {}),
            ...(ctx.body.onHoldUntil !== undefined
              ? { on_hold_until: ctx.body.onHoldUntil }
              : {}),
          },
        );
        return ctx.json(serializeRazorpayTransfer(transfer));
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.TRANSFER_EDIT_FAILED,
        );
      }
    },
  );
};

export const reverseTransfer = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/transfer/reverse",
    {
      method: "POST",
      body: reverseTransferBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const reversal = await (client.transfers as any).reverse(
          ctx.body.transferId,
          ctx.body.amount !== undefined ? { amount: ctx.body.amount } : {},
        );
        return ctx.json(serializeRazorpayReversal(reversal));
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.TRANSFER_REVERSE_FAILED,
        );
      }
    },
  );
};

const listSubscriptionsQuerySchema = z.object({
  plan_id: z.string().optional(),
  count: z.coerce.number().optional(),
  skip: z.coerce.number().optional(),
  from: z.coerce.number().optional(),
  to: z.coerce.number().optional(),
});

/**
 * GET /razorpay/subscription/list — merchant list from Razorpay API
 */
export const listRazorpaySubscriptions = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/subscription/list",
    {
      method: "GET",
      query: listSubscriptionsQuerySchema,
      ...merchantAccess(options),
    },
    async (ctx) => {
      try {
        const list = await (client.subscriptions as any).all({
          ...(ctx.query.plan_id ? { plan_id: ctx.query.plan_id } : {}),
          ...(ctx.query.count !== undefined ? { count: ctx.query.count } : {}),
          ...(ctx.query.skip !== undefined ? { skip: ctx.query.skip } : {}),
          ...(ctx.query.from !== undefined ? { from: ctx.query.from } : {}),
          ...(ctx.query.to !== undefined ? { to: ctx.query.to } : {}),
        });
        return ctx.json(list);
      } catch (error: any) {
        ctx.context.logger.error(
          `Failed to list Razorpay subscriptions: ${error.message}`,
        );
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.SUBSCRIPTION_NOT_FOUND,
        );
      }
    },
  );
};

// silence unused schema if tree-shaken oddly
void editNotesBodySchema;
