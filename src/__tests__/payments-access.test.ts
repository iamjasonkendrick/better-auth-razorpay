import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it, vi } from "vitest";
import { createRazorpayPaymentSignature } from "../signature";
import { razorpay } from "../index";

const origin = "http://localhost:3000";
const keySecret = "test_key_secret";

vi.setConfig({ testTimeout: 30_000 });

function makeAuth() {
  const razorpayClient = {
    orders: {
      create: vi.fn(async (input: any) => ({
        id: "order_1",
        entity: "order",
        amount: input.amount,
        amount_paid: 0,
        amount_due: input.amount,
        currency: input.currency,
        receipt: input.receipt ?? null,
        status: "created",
        attempts: 0,
        notes: input.notes ?? {},
        created_at: 1,
      })),
      fetch: vi.fn(async (id: string) => ({
        id,
        entity: "order",
        amount: 50000,
        amount_paid: 50000,
        amount_due: 0,
        currency: "INR",
        receipt: null,
        status: "paid",
        attempts: 1,
        notes: { userId: "will-be-patched" },
        created_at: 1,
      })),
      all: vi.fn(async () => ({ entity: "collection", count: 0, items: [] })),
      edit: vi.fn(async () => ({})),
      fetchPayments: vi.fn(async () => ({
        entity: "collection",
        count: 0,
        items: [],
      })),
    },
    payments: {
      fetch: vi.fn(async (id: string) => ({
        id,
        entity: "payment",
        amount: 50000,
        currency: "INR",
        status: "captured",
        order_id: "order_1",
        invoice_id: null,
        method: "card",
        captured: true,
        created_at: 1,
        notes: {},
      })),
      capture: vi.fn(async () => ({})),
      refund: vi.fn(async () => ({})),
      all: vi.fn(async () => ({ entity: "collection", count: 0, items: [] })),
      edit: vi.fn(async () => ({})),
      transfer: vi.fn(async () => ({ items: [] })),
      fetchTransfer: vi.fn(async () => ({ items: [] })),
    },
    refunds: {
      fetch: vi.fn(async () => ({})),
      all: vi.fn(async () => ({ entity: "collection", count: 0, items: [] })),
      edit: vi.fn(async () => ({})),
    },
    transfers: {
      fetch: vi.fn(async () => ({})),
      all: vi.fn(async () => ({ entity: "collection", count: 0, items: [] })),
      edit: vi.fn(async () => ({})),
      reverse: vi.fn(async () => ({})),
    },
    invoices: {
      create: vi.fn(async () => ({})),
      fetch: vi.fn(async () => ({})),
      all: vi.fn(async () => ({ items: [] })),
      edit: vi.fn(async () => ({})),
      issue: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      cancel: vi.fn(async () => ({})),
      notifyBy: vi.fn(async () => ({})),
    },
    items: {
      create: vi.fn(async () => ({})),
      fetch: vi.fn(async () => ({})),
      all: vi.fn(async () => ({ items: [] })),
      edit: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    },
    addons: {
      fetch: vi.fn(async () => ({})),
      all: vi.fn(async () => ({ items: [] })),
      delete: vi.fn(async () => ({})),
    },
    customers: {
      all: vi.fn(async () => ({ items: [] })),
      fetch: vi.fn(async () => ({})),
      edit: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
      addBankAccount: vi.fn(async () => ({})),
      deleteBankAccount: vi.fn(async () => ({})),
      fetchTokens: vi.fn(async () => ({ items: [] })),
      fetchToken: vi.fn(async () => ({})),
      deleteToken: vi.fn(async () => ({})),
    },
    plans: {
      all: vi.fn(async () => ({ items: [] })),
      fetch: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
    },
    subscriptions: {
      fetch: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
      createAddon: vi.fn(async () => ({})),
      pendingUpdate: vi.fn(async () => ({})),
      cancelScheduledChanges: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      deleteOffer: vi.fn(async () => ({})),
    },
  };

  const db: Record<string, any[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    subscription: [],
  };

  const auth = betterAuth({
    baseURL: origin,
    secret: "test-secret-test-secret-test-secret-00",
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    plugins: [
      razorpay({
        razorpayClient: razorpayClient as any,
        keySecret,
        razorpayWebhookSecret: "whsec_test",
        subscription: {
          enabled: true,
          plans: [{ planId: "plan_pro", name: "pro", totalCount: 12 }],
        },
      }),
    ],
  });

  return { auth, db, razorpayClient };
}

async function request(
  auth: ReturnType<typeof makeAuth>["auth"],
  method: string,
  path: string,
  options: { body?: unknown; cookie?: string } = {},
) {
  const headers: Record<string, string> = { origin };
  if (options.body) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  return auth.handler(
    new Request(`${origin}/api/auth${path}`, {
      method,
      headers,
      body: options.body ? JSON.stringify(options.body) : null,
    }),
  );
}

async function signUp(
  auth: ReturnType<typeof makeAuth>["auth"],
  email: string,
) {
  const res = await request(auth, "POST", "/sign-up/email", {
    body: { email, password: "password-123456", name: "Test" },
  });
  const cookie = (res.headers.get("set-cookie") || "")
    .split(",")
    .map((c) => c.split(";")[0]!.trim())
    .join("; ");
  return { res, cookie };
}

describe("create-order stamps ownership notes", () => {
  it("forces notes.userId to the session user", async () => {
    const { auth, db, razorpayClient } = makeAuth();
    const { cookie } = await signUp(auth, "buyer@example.com");
    const userId = db.user!.find((u) => u.email === "buyer@example.com").id;

    const res = await request(auth, "POST", "/razorpay/create-order", {
      cookie,
      body: {
        amount: 50000,
        notes: { userId: "spoofed", order_id: "cart_1" },
      },
    });
    expect(res.status).toBe(200);
    expect(razorpayClient.orders.create).toHaveBeenCalledTimes(1);
    const input = razorpayClient.orders.create.mock.calls[0]![0];
    expect(input.notes.userId).toBe(userId);
    expect(input.notes.order_id).toBe("cart_1");
  });
});

describe("verify-payment enforces ownership", () => {
  it("rejects when order notes belong to another user", async () => {
    const { auth, db, razorpayClient } = makeAuth();
    await signUp(auth, "victim@example.com");
    const { cookie } = await signUp(auth, "attacker@example.com");
    const victimId = db.user!.find((u) => u.email === "victim@example.com").id;

    razorpayClient.orders.fetch.mockImplementation(async (id: string) => ({
      id,
      entity: "order",
      amount: 50000,
      amount_paid: 50000,
      amount_due: 0,
      currency: "INR",
      receipt: null,
      status: "paid",
      attempts: 1,
      notes: { userId: victimId },
      created_at: 1,
    }));

    const signature = createRazorpayPaymentSignature(
      "order_1",
      "pay_1",
      keySecret,
    );
    const res = await request(auth, "POST", "/razorpay/verify-payment", {
      cookie,
      body: {
        razorpayOrderId: "order_1",
        razorpayPaymentId: "pay_1",
        razorpaySignature: signature,
      },
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.valid).toBe(false);
    expect(json.reason).toBe("ownership_mismatch");
  });
});

describe("merchant payment APIs are SERVER_ONLY", () => {
  const cases: Array<[string, string, unknown?]> = [
    ["POST", "/razorpay/payment/capture", { paymentId: "pay_1", amount: 100 }],
    ["POST", "/razorpay/payment/refund", { paymentId: "pay_1" }],
    ["GET", "/razorpay/refund/list"],
    ["GET", "/razorpay/order/list"],
    ["GET", "/razorpay/payment/list"],
    [
      "POST",
      "/razorpay/transfer/create",
      {
        paymentId: "pay_1",
        transfers: [{ account: "acc_1", amount: 100, currency: "INR" }],
      },
    ],
    ["POST", "/razorpay/invoice/create", { description: "x" }],
    ["POST", "/razorpay/item/create", { name: "x", amount: 100 }],
    [
      "POST",
      "/razorpay/customer/bank-account",
      {
        customerId: "cust_1",
        ifsc_code: "HDFC0001234",
        account_number: "123",
      },
    ],
  ];

  for (const [method, path, body] of cases) {
    it(`${method} ${path} returns 404 over HTTP`, async () => {
      const { auth, razorpayClient } = makeAuth();
      const { cookie } = await signUp(auth, "attacker@example.com");
      const res = await request(auth, method, path, { cookie, body });
      expect(res.status).toBe(404);
      expect(razorpayClient.payments.capture).not.toHaveBeenCalled();
      expect(razorpayClient.payments.refund).not.toHaveBeenCalled();
      expect(razorpayClient.invoices.create).not.toHaveBeenCalled();
    });
  }

  it("keeps capture callable from trusted server code", async () => {
    const { auth, razorpayClient } = makeAuth();
    const { cookie } = await signUp(auth, "admin@example.com");
    razorpayClient.payments.capture.mockResolvedValue({
      id: "pay_1",
      entity: "payment",
      amount: 100,
      currency: "INR",
      status: "captured",
      method: "card",
      captured: true,
      created_at: 1,
      notes: {},
    });
    await auth.api.capturePayment({
      headers: new Headers({ cookie }),
      body: { paymentId: "pay_1", amount: 100 },
    });
    expect(razorpayClient.payments.capture).toHaveBeenCalledTimes(1);
  });
});

describe("authorizeAdmin unlocks merchant HTTP", () => {
  it("allows capture over HTTP when authorizeAdmin returns true", async () => {
    const razorpayClient = {
      payments: {
        capture: vi.fn(async () => ({
          id: "pay_1",
          entity: "payment",
          amount: 100,
          currency: "INR",
          status: "captured",
          method: "card",
          captured: true,
          created_at: 1,
          notes: {},
        })),
      },
      orders: { create: vi.fn(), fetch: vi.fn(), all: vi.fn() },
      customers: { all: vi.fn(), fetch: vi.fn(), create: vi.fn() },
      plans: { all: vi.fn(), fetch: vi.fn() },
      subscriptions: { all: vi.fn(), fetch: vi.fn() },
      refunds: { all: vi.fn() },
      invoices: { all: vi.fn() },
      items: { all: vi.fn() },
      addons: { all: vi.fn() },
      transfers: { all: vi.fn() },
    };
    const db: Record<string, any[]> = {
      user: [],
      session: [],
      account: [],
      verification: [],
      subscription: [],
    };
    const auth = betterAuth({
      baseURL: origin,
      secret: "test-secret-test-secret-test-secret-00",
      database: memoryAdapter(db),
      emailAndPassword: { enabled: true },
      plugins: [
        razorpay({
          razorpayClient: razorpayClient as any,
          keySecret,
          razorpayWebhookSecret: "whsec_test",
          authorizeAdmin: async () => true,
          subscription: {
            enabled: true,
            plans: [{ planId: "plan_pro", name: "pro", totalCount: 12 }],
          },
        }),
      ],
    });
    const { cookie } = await signUp(auth as any, "admin@example.com");
    const res = await request(auth as any, "POST", "/razorpay/payment/capture", {
      cookie,
      body: { paymentId: "pay_1", amount: 100 },
    });
    expect(res.status).toBe(200);
    expect(razorpayClient.payments.capture).toHaveBeenCalledTimes(1);
  });
});
