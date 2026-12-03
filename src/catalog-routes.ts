import { createAuthEndpoint } from "@better-auth/core/api";
import { z } from "zod";
import { RAZORPAY_ERROR_CODES } from "./error-codes";
import { merchantAccess, razorpaySessionMiddleware } from "./middleware";
import { sanitizeRazorpayNotes } from "./razorpay";
import type { RazorpayOptions } from "./types";
import { createAPIError } from "./utils";

const notesSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.null()]),
);

const listQuerySchema = z.object({
  from: z.coerce.number().optional(),
  to: z.coerce.number().optional(),
  count: z.coerce.number().optional(),
  skip: z.coerce.number().optional(),
});

const createInvoiceBodySchema = z.object({
  type: z.string().optional(),
  description: z.string().optional(),
  customer_id: z.string().optional(),
  customer: z
    .object({
      name: z.string().optional(),
      email: z.string().optional(),
      contact: z.string().optional(),
    })
    .optional(),
  line_items: z
    .array(
      z.object({
        name: z.string().optional(),
        amount: z.number().optional(),
        currency: z.string().optional(),
        quantity: z.number().optional(),
        item_id: z.string().optional(),
      }),
    )
    .optional(),
  currency: z.string().optional(),
  draft: z.boolean().optional(),
  sms_notify: z.boolean().optional(),
  email_notify: z.boolean().optional(),
  notes: notesSchema.optional(),
});

const invoiceIdBodySchema = z.object({
  invoiceId: z.string().min(1),
});

const invoiceIdQuerySchema = z.object({
  invoiceId: z.string().min(1),
});

const editInvoiceBodySchema = z.object({
  invoiceId: z.string().min(1),
  notes: notesSchema.optional(),
  description: z.string().optional(),
});

const notifyInvoiceBodySchema = z.object({
  invoiceId: z.string().min(1),
  medium: z.enum(["sms", "email"]).optional(),
});

const createItemBodySchema = z.object({
  name: z.string().min(1),
  amount: z.number().int().positive(),
  currency: z.string().length(3).toUpperCase().optional(),
  description: z.string().optional(),
  active: z.boolean().optional(),
});

const itemIdQuerySchema = z.object({
  itemId: z.string().min(1),
});

const editItemBodySchema = z.object({
  itemId: z.string().min(1),
  name: z.string().optional(),
  amount: z.number().int().positive().optional(),
  description: z.string().optional(),
  active: z.boolean().optional(),
});

const createAddonBodySchema = z.object({
  subscriptionId: z.string().min(1),
  item: z.object({
    id: z.string().optional(),
    name: z.string().optional(),
    amount: z.number().optional(),
    currency: z.string().optional(),
  }),
  quantity: z.number().int().positive().optional(),
});

const addonIdQuerySchema = z.object({
  addonId: z.string().min(1),
});

const deleteAddonBodySchema = z.object({
  addonId: z.string().min(1),
});

export const createInvoice = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/invoice/create",
    {
      method: "POST",
      body: createInvoiceBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const invoice = await (client.invoices as any).create({
          ...ctx.body,
          currency: ctx.body.currency ?? options.defaultCurrency ?? "INR",
          notes: sanitizeRazorpayNotes(ctx.body.notes),
        });
        return ctx.json(invoice);
      } catch (error: any) {
        ctx.context.logger.error(`Failed to create invoice: ${error.message}`);
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.INVOICE_CREATE_FAILED,
        );
      }
    },
  );
};

export const fetchInvoice = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/invoice/get",
    {
      method: "GET",
      query: invoiceIdQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const invoice = await (client.invoices as any).fetch(
          ctx.query.invoiceId,
        );
        return ctx.json(invoice);
      } catch {
        throw createAPIError(
          "NOT_FOUND",
          RAZORPAY_ERROR_CODES.INVOICE_NOT_FOUND,
        );
      }
    },
  );
};

export const editInvoice = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/invoice/edit",
    {
      method: "POST",
      body: editInvoiceBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const invoice = await (client.invoices as any).edit(ctx.body.invoiceId, {
          ...(ctx.body.description
            ? { description: ctx.body.description }
            : {}),
          ...(ctx.body.notes
            ? { notes: sanitizeRazorpayNotes(ctx.body.notes) }
            : {}),
        });
        return ctx.json(invoice);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.INVOICE_EDIT_FAILED,
        );
      }
    },
  );
};

export const listInvoices = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/invoice/list",
    {
      method: "GET",
      query: listQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const list = await (client.invoices as any).all({
          ...(ctx.query.from !== undefined ? { from: ctx.query.from } : {}),
          ...(ctx.query.to !== undefined ? { to: ctx.query.to } : {}),
          ...(ctx.query.count !== undefined ? { count: ctx.query.count } : {}),
          ...(ctx.query.skip !== undefined ? { skip: ctx.query.skip } : {}),
        });
        return ctx.json(list);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.INVOICE_LIST_FAILED,
        );
      }
    },
  );
};

export const issueInvoice = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/invoice/issue",
    {
      method: "POST",
      body: invoiceIdBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const invoice = await (client.invoices as any).issue(ctx.body.invoiceId);
        return ctx.json(invoice);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.INVOICE_ISSUE_FAILED,
        );
      }
    },
  );
};

export const deleteInvoice = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/invoice/delete",
    {
      method: "POST",
      body: invoiceIdBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const result = await (client.invoices as any).delete(ctx.body.invoiceId);
        return ctx.json(result);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.INVOICE_DELETE_FAILED,
        );
      }
    },
  );
};

export const cancelInvoice = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/invoice/cancel",
    {
      method: "POST",
      body: invoiceIdBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const invoice = await (client.invoices as any).cancel(
          ctx.body.invoiceId,
        );
        return ctx.json(invoice);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.INVOICE_CANCEL_FAILED,
        );
      }
    },
  );
};

export const notifyInvoice = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/invoice/notify",
    {
      method: "POST",
      body: notifyInvoiceBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const result = await (client.invoices as any).notifyBy(
          ctx.body.invoiceId,
          ctx.body.medium ?? "email",
        );
        return ctx.json(result);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.INVOICE_NOTIFY_FAILED,
        );
      }
    },
  );
};

export const createItem = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/item/create",
    {
      method: "POST",
      body: createItemBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const item = await (client.items as any).create({
          name: ctx.body.name,
          amount: ctx.body.amount,
          currency: ctx.body.currency ?? options.defaultCurrency ?? "INR",
          description: ctx.body.description,
          active: ctx.body.active,
        });
        return ctx.json(item);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.ITEM_CREATE_FAILED,
        );
      }
    },
  );
};

export const fetchItem = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/item/get",
    {
      method: "GET",
      query: itemIdQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const item = await (client.items as any).fetch(ctx.query.itemId);
        return ctx.json(item);
      } catch {
        throw createAPIError("NOT_FOUND", RAZORPAY_ERROR_CODES.ITEM_NOT_FOUND);
      }
    },
  );
};

export const listItems = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/item/list",
    {
      method: "GET",
      query: listQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const list = await (client.items as any).all({
          ...(ctx.query.count !== undefined ? { count: ctx.query.count } : {}),
          ...(ctx.query.skip !== undefined ? { skip: ctx.query.skip } : {}),
        });
        return ctx.json(list);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.ITEM_LIST_FAILED,
        );
      }
    },
  );
};

export const editItem = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/item/edit",
    {
      method: "POST",
      body: editItemBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const { itemId, ...update } = ctx.body;
        const item = await (client.items as any).edit(itemId, update);
        return ctx.json(item);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.ITEM_EDIT_FAILED,
        );
      }
    },
  );
};

export const deleteItem = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/item/delete",
    {
      method: "POST",
      body: z.object({ itemId: z.string().min(1) }),
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const result = await (client.items as any).delete(ctx.body.itemId);
        return ctx.json(result);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.ITEM_DELETE_FAILED,
        );
      }
    },
  );
};

export const createSubscriptionAddon = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/subscription/addon",
    {
      method: "POST",
      body: createAddonBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const addon = await (client.subscriptions as any).createAddon(
          ctx.body.subscriptionId,
          {
            item: ctx.body.item,
            ...(ctx.body.quantity !== undefined
              ? { quantity: ctx.body.quantity }
              : {}),
          },
        );
        return ctx.json(addon);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.ADDON_CREATE_FAILED,
        );
      }
    },
  );
};

export const fetchAddon = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/addon/get",
    {
      method: "GET",
      query: addonIdQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const addon = await (client.addons as any).fetch(ctx.query.addonId);
        return ctx.json(addon);
      } catch {
        throw createAPIError("NOT_FOUND", RAZORPAY_ERROR_CODES.ADDON_NOT_FOUND);
      }
    },
  );
};

export const listAddons = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/addon/list",
    {
      method: "GET",
      query: listQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const list = await (client.addons as any).all({
          ...(ctx.query.count !== undefined ? { count: ctx.query.count } : {}),
          ...(ctx.query.skip !== undefined ? { skip: ctx.query.skip } : {}),
        });
        return ctx.json(list);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.ADDON_LIST_FAILED,
        );
      }
    },
  );
};

export const deleteAddon = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/addon/delete",
    {
      method: "POST",
      body: deleteAddonBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const result = await (client.addons as any).delete(ctx.body.addonId);
        return ctx.json(result);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.ADDON_DELETE_FAILED,
        );
      }
    },
  );
};
