import { createAuthEndpoint } from "@better-auth/core/api";
import { z } from "zod";
import { RAZORPAY_ERROR_CODES } from "./error-codes";
import { merchantAccess, razorpaySessionMiddleware } from "./middleware";
import type { RazorpayOptions } from "./types";
import { createAPIError } from "./utils";

const bankAccountBodySchema = z.object({
  customerId: z.string().min(1),
  ifsc_code: z.string().min(1),
  account_number: z.string().min(1),
  beneficiary_name: z.string().optional(),
});

const deleteBankAccountBodySchema = z.object({
  customerId: z.string().min(1),
  bankAccountId: z.string().min(1),
});

const tokensQuerySchema = z.object({
  customerId: z.string().min(1),
});

const tokenQuerySchema = z.object({
  customerId: z.string().min(1),
  tokenId: z.string().min(1),
});

const deleteTokenBodySchema = z.object({
  customerId: z.string().min(1),
  tokenId: z.string().min(1),
});

export const addCustomerBankAccount = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/customer/bank-account",
    {
      method: "POST",
      body: bankAccountBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const result = await (client.customers as any).addBankAccount(
          ctx.body.customerId,
          {
            ifsc_code: ctx.body.ifsc_code,
            account_number: ctx.body.account_number,
            ...(ctx.body.beneficiary_name
              ? { beneficiary_name: ctx.body.beneficiary_name }
              : {}),
          },
        );
        return ctx.json(result);
      } catch (error: any) {
        ctx.context.logger.error(
          `Failed to add bank account: ${error.message}`,
        );
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.BANK_ACCOUNT_ADD_FAILED,
        );
      }
    },
  );
};

export const deleteCustomerBankAccount = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/customer/bank-account/delete",
    {
      method: "POST",
      body: deleteBankAccountBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const result = await (client.customers as any).deleteBankAccount(
          ctx.body.customerId,
          ctx.body.bankAccountId,
        );
        return ctx.json(result);
      } catch (error: any) {
        ctx.context.logger.error(
          `Failed to delete bank account: ${error.message}`,
        );
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.BANK_ACCOUNT_DELETE_FAILED,
        );
      }
    },
  );
};

export const listCustomerTokens = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/customer/tokens",
    {
      method: "GET",
      query: tokensQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const tokens = await (client.customers as any).fetchTokens(
          ctx.query.customerId,
        );
        return ctx.json(tokens);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.TOKEN_LIST_FAILED,
        );
      }
    },
  );
};

export const fetchCustomerToken = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/customer/token",
    {
      method: "GET",
      query: tokenQuerySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const token = await (client.customers as any).fetchToken(
          ctx.query.customerId,
          ctx.query.tokenId,
        );
        return ctx.json(token);
      } catch {
        throw createAPIError("NOT_FOUND", RAZORPAY_ERROR_CODES.TOKEN_NOT_FOUND);
      }
    },
  );
};

export const deleteCustomerToken = (options: RazorpayOptions) => {
  const client = options.razorpayClient!;
  return createAuthEndpoint(
    "/razorpay/customer/token/delete",
    {
      method: "POST",
      body: deleteTokenBodySchema,
      ...merchantAccess(options),

    },
    async (ctx) => {
      try {
        const result = await (client.customers as any).deleteToken(
          ctx.body.customerId,
          ctx.body.tokenId,
        );
        return ctx.json(result);
      } catch {
        throw createAPIError(
          "INTERNAL_SERVER_ERROR",
          RAZORPAY_ERROR_CODES.TOKEN_DELETE_FAILED,
        );
      }
    },
  );
};
