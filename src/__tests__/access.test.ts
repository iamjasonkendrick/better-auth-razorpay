import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it, vi } from "vitest";
import { razorpay } from "../index";

const origin = "http://localhost:3000";

vi.setConfig({ testTimeout: 30_000 });

function makeAuth(
  authorizeReference?: (data: { referenceId: string }) => Promise<boolean>,
) {
  const razorpayClient = {
    customers: {
      all: vi.fn(async () => ({ items: [] })),
      fetch: vi.fn(async (id: string) => ({ id, email: "victim@example.com" })),
      edit: vi.fn(async (id: string, params: Record<string, unknown>) => ({
        id,
        ...params,
      })),
      create: vi.fn(async () => ({ id: "cust_new" })),
    },
    plans: {
      all: vi.fn(async () => ({ items: [] })),
      fetch: vi.fn(async (id: string) => ({ id })),
      create: vi.fn(async () => ({ id: "plan_new" })),
    },
    subscriptions: {
      fetch: vi.fn(async (id: string) => ({ id })),
      create: vi.fn(async () => ({ id: "sub_new", short_url: "" })),
      pendingUpdate: vi.fn(async () => ({})),
      cancelScheduledChanges: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      deleteOffer: vi.fn(async () => ({})),
    },
    invoices: {
      all: vi.fn(async () => ({ items: [] })),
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
        razorpayWebhookSecret: "whsec_test",
        subscription: {
          enabled: true,
          plans: [{ planId: "plan_pro", name: "pro", totalCount: 12 }],
          ...(authorizeReference ? { authorizeReference } : {}),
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
  extra: Record<string, unknown> = {},
) {
  const res = await request(auth, "POST", "/sign-up/email", {
    body: { email, password: "password-123456", name: "Test", ...extra },
  });
  const cookie = (res.headers.get("set-cookie") || "")
    .split(",")
    .map((c) => c.split(";")[0]!.trim())
    .join("; ");
  return { res, cookie };
}

describe("client input cannot set razorpayCustomerId", () => {
  it("rejects razorpayCustomerId on update-user", async () => {
    const { auth, db, razorpayClient } = makeAuth();
    const { cookie } = await signUp(auth, "attacker@example.com");
    const res = await request(auth, "POST", "/update-user", {
      cookie,
      body: { razorpayCustomerId: "cust_victim" },
    });
    expect(res.status).toBe(400);
    const row = db.user!.find((u) => u.email === "attacker@example.com");
    expect(row.razorpayCustomerId).toBeUndefined();
    expect(razorpayClient.customers.edit).not.toHaveBeenCalled();
  });

  it("rejects razorpayCustomerId on sign-up", async () => {
    const { auth, db } = makeAuth();
    const { res } = await signUp(auth, "attacker@example.com", {
      razorpayCustomerId: "cust_victim",
    });
    expect(res.status).toBe(400);
    expect(
      db.user!.find((u) => u.email === "attacker@example.com"),
    ).toBeUndefined();
  });
});

describe("merchant-level endpoints are not exposed over HTTP", () => {
  const cases: Array<[string, string, unknown?]> = [
    ["GET", "/razorpay/customer/list"],
    ["GET", "/razorpay/customer/get?customerId=cust_victim"],
    [
      "POST",
      "/razorpay/customer/edit",
      { customerId: "cust_victim", email: "attacker@example.com" },
    ],
    ["POST", "/razorpay/customer/create", { name: "x", email: "x@example.com" }],
    [
      "POST",
      "/razorpay/plan/create",
      { period: "monthly", interval: 1, itemName: "x", itemAmount: 100 },
    ],
    [
      "POST",
      "/razorpay/subscription-link",
      { planId: "plan_pro", totalCount: 1 },
    ],
    [
      "POST",
      "/razorpay/subscription/link-offer",
      { subscriptionId: "sub_victim", offerId: "offer_1" },
    ],
    [
      "POST",
      "/razorpay/subscription/delete-offer",
      { subscriptionId: "sub_victim", offerId: "offer_1" },
    ],
  ];

  for (const [method, path, body] of cases) {
    it(`${method} ${path} returns 404 for a signed-in user`, async () => {
      const { auth, razorpayClient } = makeAuth();
      const { cookie } = await signUp(auth, "attacker@example.com");
      const res = await request(auth, method, path, { cookie, body });
      expect(res.status).toBe(404);
      expect(razorpayClient.customers.all).not.toHaveBeenCalled();
      expect(razorpayClient.customers.fetch).not.toHaveBeenCalled();
      expect(razorpayClient.customers.edit).not.toHaveBeenCalled();
      expect(razorpayClient.plans.create).not.toHaveBeenCalled();
      expect(razorpayClient.subscriptions.update).not.toHaveBeenCalled();
    });
  }

  it("keeps the plan catalog reachable", async () => {
    const { auth } = makeAuth();
    const { cookie } = await signUp(auth, "user@example.com");
    const res = await request(auth, "GET", "/razorpay/plan/list", { cookie });
    expect(res.status).toBe(200);
  });

  it("keeps merchant endpoints callable from trusted server code", async () => {
    const { auth, razorpayClient } = makeAuth();
    const { cookie } = await signUp(auth, "admin@example.com");
    await auth.api.listCustomers({ headers: new Headers({ cookie }) });
    expect(razorpayClient.customers.all).toHaveBeenCalledTimes(1);
  });
});

describe("subscription-ID endpoints check ownership", () => {
  const cases: Array<
    [string, (id: string) => string, ((id: string) => unknown)?]
  > = [
    ["GET", (id) => `/razorpay/subscription/get?subscriptionId=${id}`],
    ["GET", (id) => `/razorpay/subscription/pending-update?subscriptionId=${id}`],
    ["GET", (id) => `/razorpay/subscription/invoices?subscriptionId=${id}`],
    [
      "POST",
      () => "/razorpay/subscription/cancel-update",
      (id) => ({ subscriptionId: id }),
    ],
  ];

  async function setup(
    authorizeReference?: (data: { referenceId: string }) => Promise<boolean>,
  ) {
    const ctx = makeAuth(authorizeReference);
    const victim = await signUp(ctx.auth, "victim@example.com");
    const attacker = await signUp(ctx.auth, "attacker@example.com");
    const victimId = ctx.db.user!.find((u) => u.email === "victim@example.com")
      .id;
    const attackerId = ctx.db.user!.find(
      (u) => u.email === "attacker@example.com",
    ).id;
    ctx.db.subscription!.push(
      {
        id: "s1",
        plan: "pro",
        referenceId: victimId,
        razorpaySubscriptionId: "sub_victim",
        status: "active",
      },
      {
        id: "s2",
        plan: "pro",
        referenceId: attackerId,
        razorpaySubscriptionId: "sub_attacker",
        status: "active",
      },
    );
    return { ...ctx, victim, attacker };
  }

  const razorpayCalls = (
    client: ReturnType<typeof makeAuth>["razorpayClient"],
  ) =>
    client.subscriptions.fetch.mock.calls.length +
    client.subscriptions.pendingUpdate.mock.calls.length +
    client.subscriptions.cancelScheduledChanges.mock.calls.length +
    client.invoices.all.mock.calls.length;

  for (const [method, path, body] of cases) {
    const label = path("{id}");
    it(`${method} ${label} rejects another user's subscription`, async () => {
      const { auth, attacker, razorpayClient } = await setup();
      const res = await request(auth, method, path("sub_victim"), {
        cookie: attacker.cookie,
        body: body?.("sub_victim"),
      });
      expect(res.status).toBe(401);
      expect(razorpayCalls(razorpayClient)).toBe(0);
    });

    it(`${method} ${label} rejects an unknown subscription`, async () => {
      const { auth, attacker, razorpayClient } = await setup();
      const res = await request(auth, method, path("sub_unknown"), {
        cookie: attacker.cookie,
        body: body?.("sub_unknown"),
      });
      expect(res.status).toBe(404);
      expect(razorpayCalls(razorpayClient)).toBe(0);
    });

    it(`${method} ${label} allows the owner`, async () => {
      const { auth, attacker, razorpayClient } = await setup();
      const res = await request(auth, method, path("sub_attacker"), {
        cookie: attacker.cookie,
        body: body?.("sub_attacker"),
      });
      expect(res.status).toBe(200);
      expect(razorpayCalls(razorpayClient)).toBe(1);
    });

    it(`${method} ${label} defers to authorizeReference`, async () => {
      const authorizeReference = vi.fn(async () => true);
      const { auth, attacker, razorpayClient } = await setup(authorizeReference);
      const res = await request(auth, method, path("sub_victim"), {
        cookie: attacker.cookie,
        body: body?.("sub_victim"),
      });
      expect(res.status).toBe(200);
      expect(authorizeReference).toHaveBeenCalledTimes(1);
      expect(razorpayCalls(razorpayClient)).toBe(1);
    });
  }
});

describe("local subscription get checks ownership", () => {
  async function setup(
    authorizeReference?: (data: { referenceId: string }) => Promise<boolean>,
  ) {
    const ctx = makeAuth(authorizeReference);
    const victim = await signUp(ctx.auth, "victim@example.com");
    const attacker = await signUp(ctx.auth, "attacker@example.com");
    const victimId = ctx.db.user!.find((u) => u.email === "victim@example.com")
      .id;
    const attackerId = ctx.db.user!.find(
      (u) => u.email === "attacker@example.com",
    ).id;
    ctx.db.subscription!.push(
      {
        id: "local_victim",
        plan: "pro",
        referenceId: victimId,
        razorpaySubscriptionId: "sub_victim",
        status: "active",
      },
      {
        id: "local_attacker",
        plan: "pro",
        referenceId: attackerId,
        razorpaySubscriptionId: "sub_attacker",
        status: "active",
      },
    );
    return { ...ctx, victim, attacker };
  }

  it("rejects another user's local subscription id", async () => {
    const { auth, attacker } = await setup();
    const res = await request(
      auth,
      "GET",
      "/subscription/get?subscriptionId=local_victim",
      { cookie: attacker.cookie },
    );
    expect(res.status).toBe(401);
  });

  it("allows the owner", async () => {
    const { auth, attacker } = await setup();
    const res = await request(
      auth,
      "GET",
      "/subscription/get?subscriptionId=local_attacker",
      { cookie: attacker.cookie },
    );
    expect(res.status).toBe(200);
  });

  it("defers to authorizeReference", async () => {
    const authorizeReference = vi.fn(async () => true);
    const { auth, attacker } = await setup(authorizeReference);
    const res = await request(
      auth,
      "GET",
      "/subscription/get?subscriptionId=local_victim",
      { cookie: attacker.cookie },
    );
    expect(res.status).toBe(200);
    expect(authorizeReference).toHaveBeenCalledTimes(1);
  });
});
