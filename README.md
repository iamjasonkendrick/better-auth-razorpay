# better-auth-razorpay

Full [Razorpay](https://razorpay.com) integration plugin for [Better Auth](https://better-auth.com) — subscriptions, one-time payments, invoices, refunds, customers, add-ons, items, transfers, and webhook handling — with a **security-first** API surface.

> **Thank you, [Dickson Wu](https://github.com/) (SEAL & CertiK)** for privately reporting authorization issues in earlier versions and sharing a clear reproduction and patch direction. Your report helped us lock down merchant endpoints, customer-ID input, and subscription ownership checks in **2.1.0**.

---

## Table of Contents

- [Features](#features)
- [Security model](#security-model)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [One-time payments (Checkout)](#one-time-payments-checkout)
- [Subscriptions](#subscriptions)
- [Organization billing](#organization-billing)
- [Admin / merchant APIs](#admin--merchant-apis)
- [React hooks](#react-hooks)
- [Webhooks](#webhooks)
- [Database schema](#database-schema)
- [Utilities & error codes](#utilities--error-codes)
- [Environment variables](#environment-variables)
- [License](#license)

---

## Features

- **Subscriptions** — create/upgrade, cancel (now or cycle end), pause, resume, restore, update, list/get with ownership checks
- **One-time payments** — create order, verify Checkout signature + capture status + ownership, fetch own order/payment
- **Merchant APIs** — invoices, refunds, transfers (Route), items, add-ons, customer bank accounts/tokens, plan/customer admin
- **Trials** — per-plan free trials with **trial abuse prevention**
- **Organizations** — org customers, `authorizeReference`, automatic **seat sync**
- **Webhooks** — subscription + payment/order/refund/invoice events (HMAC fail-closed on raw body)
- **React Query hooks** — user billing + optional admin hooks
- **Type-safe** error codes and status helpers

---

## Security model

| Surface | How to call it |
| ------- | -------------- |
| Own subscription, Checkout order/verify, plan catalog | HTTP `/api/auth/*` with a **session** |
| Capture, refund, transfers, invoices, items, add-ons, customer admin, global lists | **`auth.api.*`** by default (`SERVER_ONLY`) |
| Same merchant APIs from an admin UI | Set **`authorizeAdmin`** + `razorpayClient({ admin: true })` |

Rules of thumb:

1. Never expose capture/refund/invoice-create/etc. to every signed-in user.
2. Prefer fulfilling one-time purchases on **`order.paid`**, not only client-side verify.
3. Billing fields like `razorpayCustomerId` are **`input: false`** — clients cannot set them via sign-up / update-user.
4. See [SECURITY.md](./SECURITY.md) for reporting and post-upgrade checks.

---

## Installation

```bash
npm install better-auth-razorpay razorpay
# peer: better-auth >= 1.7
# optional for hooks: @tanstack/react-query react
```

```bash
pnpm add better-auth-razorpay razorpay
# or
yarn add better-auth-razorpay razorpay
# or
bun add better-auth-razorpay razorpay
```

---

## Quick start

### 1. Server

Provide either a Razorpay SDK instance **or** `keyId` + `keySecret` (`keySecret` is required for Checkout `verify-payment`):

```ts
import { betterAuth } from "better-auth";
import { razorpay } from "better-auth-razorpay";

export const auth = betterAuth({
  // database, etc.
  plugins: [
    razorpay({
      keyId: process.env.RAZORPAY_KEY_ID!,
      keySecret: process.env.RAZORPAY_KEY_SECRET!,
      razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET!,
      defaultCurrency: "INR",
      createCustomerOnSignUp: true,

      subscription: {
        enabled: true,
        plans: [
          {
            planId: "plan_XXXXXXXXXX",
            annualPlanId: "plan_YYYYYYYYYY",
            name: "pro",
            totalCount: 12,
            freeTrial: { days: 7 },
          },
        ],
        onSubscriptionActivated: async ({ subscription, plan }) => {
          console.log("activated", subscription.id, plan.name);
        },
      },

      onOrderPaid: async ({ order }) => {
        // Fulfill one-time purchases here
        console.log("order.paid", order.id);
      },
    }),
  ],
});
```

Mount Better Auth (includes plugin routes):

```ts
// Next.js App Router example
import { auth } from "@/lib/auth";

export const { GET, POST } = auth.handler;
// or: app.all("/api/auth/*", auth.handler)
```

### 2. Client

```ts
import { createAuthClient } from "better-auth/client";
import { razorpayClient } from "better-auth-razorpay/client";

export const authClient = createAuthClient({
  plugins: [
    razorpayClient({
      subscription: true,
      // admin: true  // only if server has authorizeAdmin
    }),
  ],
});
```

### 3. Webhooks

In the [Razorpay Dashboard](https://dashboard.razorpay.com/app/webhooks) set:

```
https://your-domain.com/api/auth/razorpay/webhook
```

Enable at least:

- `subscription.authenticated`, `activated`, `charged`, `pending`, `halted`, `cancelled`, `completed`, `paused`, `resumed`, `updated`, `offer_updated`
- `payment.authorized`, `payment.captured`, `payment.failed`
- `order.paid`
- `refund.created`, `refund.processed`, `refund.failed`
- `invoice.paid`, `invoice.partially_paid`, `invoice.expired`

---

## Configuration

### `RazorpayOptions`

| Option | Required | Description |
| ------ | -------- | ----------- |
| `razorpayClient` | ❌\* | Pre-built `razorpay` SDK instance |
| `keyId` / `keySecret` | ❌\* | Build client internally; `keySecret` needed for verify-payment |
| `razorpayWebhookSecret` | ✅ | HMAC secret for webhooks |
| `defaultCurrency` | ❌ | Default `"INR"` |
| `createCustomerOnSignUp` | ❌ | Create/link Razorpay customer on sign-up |
| `getCustomerCreateParams` / `onCustomerCreate` | ❌ | Customize user customer creation |
| `subscription` | ❌ | Subscription plans + lifecycle callbacks |
| `organization` | ❌ | Org billing (needs Better Auth organization plugin) |
| `authorizeAdmin` | ❌ | Unlock merchant HTTP for admin sessions |
| `onEvent` | ❌ | Called for every verified webhook |
| `onPaymentAuthorized` / `Captured` / `Failed` | ❌ | Payment webhooks |
| `onOrderPaid` | ❌ | Order paid webhook |
| `onRefundCreated` / `Processed` / `Failed` | ❌ | Refund webhooks |
| `onInvoicePaid` / `PartiallyPaid` / `Expired` | ❌ | Invoice webhooks |
| `schema` | ❌ | Schema overrides |

\*Provide **either** `razorpayClient` **or** both `keyId` and `keySecret`.

### Pre-built client

```ts
import Razorpay from "razorpay";

razorpay({
  razorpayClient: new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID!,
    key_secret: process.env.RAZORPAY_KEY_SECRET!,
  }),
  keySecret: process.env.RAZORPAY_KEY_SECRET!, // still needed for verify-payment
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET!,
});
```

### Plans

```ts
subscription: {
  enabled: true,
  plans: [
    {
      planId: "plan_monthly_100",
      annualPlanId: "plan_annual_100",
      name: "pro",
      group: "default",
      totalCount: 12,
      quantity: 1, // seat-based when org plugin is used
      limits: { seats: 5 },
      freeTrial: {
        days: 7,
        onTrialStart: async (subscription) => {},
        onTrialEnd: async ({ subscription }, ctx) => {},
      },
    },
  ],
  requireEmailVerification: false,
  authorizeReference: async ({ user, referenceId, action }) => {
    // Return true if this user may act on referenceId (e.g. org membership)
    return true;
  },
}
```

---

## One-time payments (Checkout)

### Flow

1. Authenticated client calls **`create-order`** (plugin stamps `notes.userId`).
2. Open Razorpay Checkout with `order_id` + your public `key_id`.
3. On success, call **`verify-payment`** (HMAC + fetch payment + must be `captured` + order ownership).
4. **Also** fulfill on webhook **`order.paid`**.

```ts
// 1) Create order (session required)
const { data: order } = await authClient.createOrder({
  amount: 50000, // paise
  currency: "INR",
  receipt: "receipt_001",
  notes: { cartId: "cart_123" }, // userId cannot be spoofed
  paymentCapture: true, // false = authorize now, capture later via admin API
});

// 2) Checkout (browser) — use order.id + RAZORPAY_KEY_ID

// 3) Verify
const { data: result } = await authClient.verifyPayment({
  razorpayOrderId: order.id,
  razorpayPaymentId: paymentId,
  razorpaySignature: signature,
  expectedAmount: 50000,
});

if (result.valid) {
  // safe to show success UI; durable fulfillment → onOrderPaid webhook
}
```

### User-facing payment HTTP endpoints

| Method | Path | Description |
| ------ | ---- | ----------- |
| `POST` | `/razorpay/create-order` | Create order; forces ownership notes |
| `POST` | `/razorpay/verify-payment` | Signature + status + ownership |
| `GET` | `/razorpay/order?orderId=` | Fetch **own** order |
| `GET` | `/razorpay/payment?paymentId=` | Fetch **own** payment |

Manual capture / refunds are **merchant** APIs (see below).

---

## Subscriptions

### HTTP endpoints (`subscription.enabled: true`)

| Method | Path | Description |
| ------ | ---- | ----------- |
| `POST` | `/subscription/upgrade` | Create or upgrade |
| `POST` | `/subscription/cancel` | Cancel now or at cycle end |
| `POST` | `/subscription/pause` | Pause |
| `POST` | `/subscription/resume` | Resume |
| `POST` | `/subscription/restore` | Undo pending cycle-end cancel |
| `POST` | `/subscription/update` | Update plan/quantity (planId allowlisted) |
| `GET` | `/subscription/list` | List local subscriptions |
| `GET` | `/subscription/get` | Get by **local** id (ownership checked) |

### Owner-checked Razorpay proxy endpoints

| Method | Path | Description |
| ------ | ---- | ----------- |
| `GET` | `/razorpay/subscription/get` | By Razorpay subscription id |
| `GET` | `/razorpay/subscription/pending-update` | Pending update |
| `POST` | `/razorpay/subscription/cancel-update` | Cancel pending update |
| `GET` | `/razorpay/subscription/invoices` | Invoices for that subscription |

### Plan catalog (session)

| Method | Path | Description |
| ------ | ---- | ----------- |
| `GET` | `/razorpay/plan/list` | List plans |
| `GET` | `/razorpay/plan/get` | Fetch plan |

### Examples

```ts
await authClient.subscription.upgrade({
  plan: "pro",
  annual: true,
  lineItems: [{ item_id: "item_xxx", quantity: 2 }],
  scheduleAtPeriodEnd: true,
  metadata: { team: "engineering" },
});

await authClient.subscription.cancel({ cancelAtCycleEnd: true });
await authClient.subscription.pause({});
await authClient.subscription.resume({});

const { data: list } = await authClient.subscription.list({});
const { data: sub } = await authClient.subscription.get({
  query: { subscriptionId: "local_id" },
});
```

### Free trials

```ts
freeTrial: {
  days: 14,
  onTrialStart: async (subscription) => {},
  onTrialEnd: async ({ subscription }, ctx) => {},
}
```

If a user has ever had `trialStart` on a subscription, they are **not** eligible for another free trial.

### Status lifecycle

| Status | Meaning |
| ------ | ------- |
| `created` | Created, awaiting auth |
| `authenticated` | Authorized, awaiting first charge |
| `active` | Charging normally |
| `pending` | Payment retry |
| `halted` | Retries exhausted |
| `paused` | Paused |
| `cancelled` / `completed` / `expired` | Terminal |

---

## Organization billing

Requires the Better Auth [organization plugin](https://www.better-auth.com/docs/plugins/organization).

```ts
import { organization } from "better-auth/plugins";

betterAuth({
  plugins: [
    organization(),
    razorpay({
      keyId: "...",
      keySecret: "...",
      razorpayWebhookSecret: "...",
      organization: {
        enabled: true,
        getCustomerCreateParams: async (org) => ({ name: org.name }),
        onCustomerCreate: async ({ razorpayCustomer, organization }) => {},
      },
      subscription: {
        enabled: true,
        plans: [{ planId: "plan_TEAM", name: "team", quantity: 1 }],
        authorizeReference: async ({ user, referenceId, action }) => {
          // Verify user can bill this org
          return true;
        },
      },
    }),
  ],
});
```

```ts
await authClient.subscription.upgrade({
  plan: "team",
  referenceId: "org_123",
  customerType: "organization",
});
```

Automatic behavior:

- Lazy org Razorpay customer + `razorpayCustomerId` on organization
- Sync org name to Razorpay customer
- Block deleting orgs with active subscriptions
- Sync seat `quantity` when members join/leave/accept invites

---

## Admin / merchant APIs

### Default: server-only

Call from trusted server code (Route Handlers, Server Actions, workers):

```ts
import { auth } from "@/lib/auth";
import { headers } from "next/headers";

await auth.api.refundPayment({
  headers: await headers(),
  body: { paymentId: "pay_123", amount: 50000 },
});

await auth.api.createInvoice({
  headers: await headers(),
  body: {
    description: "Consulting",
    customer_id: "cust_xxx",
    line_items: [{ name: "Hours", amount: 100000, currency: "INR", quantity: 1 }],
  },
});
```

### Unlock HTTP for admin UIs

```ts
// server
razorpay({
  // ...
  authorizeAdmin: async ({ user }) => user.role === "admin",
});

// client
razorpayClient({ subscription: true, admin: true });
```

Then admin sessions can call the same paths over HTTP / via React hooks.

### Merchant API map (`auth.api.*`)

| Group | Methods |
| ----- | ------- |
| Subscriptions | `createSubscriptionLink`, `linkOffer`, `deleteOffer`, `listRazorpaySubscriptions`, `createSubscriptionAddon` |
| Plans / customers | `createPlan`, `createCustomer`, `editCustomer`, `listCustomers`, `fetchCustomer` |
| Payments | `capturePayment`, `refundPayment`, `listPayments`, `editPayment` |
| Refunds | `fetchRefund`, `listRefunds`, `editRefund` |
| Orders | `listOrders`, `editOrder`, `listOrderPayments` |
| Transfers (Route) | `createTransfer`, `fetchTransfer`, `listTransfers`, `editTransfer`, `reverseTransfer` |
| Invoices | `createInvoice`, `fetchInvoice`, `editInvoice`, `listAllInvoices`, `issueInvoice`, `deleteInvoice`, `cancelInvoice`, `notifyInvoice` |
| Items | `createItem`, `fetchItem`, `listItems`, `editItem`, `deleteItem` |
| Add-ons | `fetchAddon`, `listAddons`, `deleteAddon` |
| Banks / tokens | `addCustomerBankAccount`, `deleteCustomerBankAccount`, `listCustomerTokens`, `fetchCustomerToken`, `deleteCustomerToken` |

### Example: transfer (Route)

```ts
await auth.api.createTransfer({
  headers: await headers(),
  body: {
    paymentId: "pay_xxx",
    transfers: [
      { account: "acc_ABC", amount: 10000, currency: "INR" },
      { account: "acc_XYZ", amount: 20000, currency: "INR", onHold: true },
    ],
  },
});
```

---

## React hooks

Install peers: `@tanstack/react-query` and `react`.

```tsx
import {
  useSubscriptionList,
  useUpgradeSubscription,
  useSubscriptionStatus,
  useCreateOrder,
  useVerifyPayment,
  useRazorpayInvoiceList,
  useRefundPayment,
} from "better-auth-razorpay/react";

function BillingPage({ authClient }) {
  const { data: subscriptions, isLoading } = useSubscriptionList(authClient);
  const upgrade = useUpgradeSubscription(authClient);
  const createOrder = useCreateOrder(authClient);
  const status = useSubscriptionStatus(subscriptions?.[0]);

  if (isLoading) return null;
  return (
    <button onClick={() => upgrade.mutate({ plan: "pro", annual: true })}>
      Upgrade {status.isActive ? "(active)" : ""}
    </button>
  );
}
```

### Subscription hooks

| Hook | Description |
| ---- | ----------- |
| `useSubscriptionList` | Local DB subscriptions |
| `useSubscription` | One local subscription |
| `useUpgradeSubscription` | Upgrade/create |
| `useCancelSubscription` | Cancel |
| `useUpdateSubscription` | Update |
| `usePauseSubscription` / `useResumeSubscription` / `useRestoreSubscription` | Lifecycle |
| `useRazorpaySubscription` | By Razorpay id |
| `useRazorpayInvoices` | Subscription invoices |
| `useRazorpayPlans` | Plan catalog |
| `useSubscriptionPendingUpdate` | Pending update |
| `useSubscriptionStatus` | Derived flags |
| `useRazorpaySubscriptions` | All subs from Razorpay API (**admin**) |

### Checkout hooks

| Hook | Description |
| ---- | ----------- |
| `useCreateOrder` | Create order |
| `useVerifyPayment` | Verify Checkout |
| `useRazorpayOrder` / `useRazorpayPayment` | Owned order/payment |

### Admin hooks (need `authorizeAdmin` + `admin: true`)

Refunds: `useRazorpayRefundList`, `useRazorpayRefund`, `useEditRefund`, `useRefundPayment`, `useCapturePayment`  

Invoices: `useRazorpayInvoiceList`, `useRazorpayInvoice`, `useCreateInvoice`, `useEditInvoice`, `useIssueInvoice`, `useDeleteInvoice`, `useCancelInvoice`, `useNotifyByInvoice`  

Orders/payments: `useRazorpayOrderList`, `useRazorpayOrderPayments`, `useEditOrder`, `useRazorpayPaymentList`, `useEditPayment`  

Items/add-ons: `useRazorpayItemList`, `useRazorpayItem`, `useCreateItem`, `useEditItem`, `useDeleteItem`, `useRazorpayAddonList`, `useRazorpayAddon`, `useCreateSubscriptionAddon`, `useDeleteAddon`  

Customers: `useRazorpayCustomerTokens`, `useRazorpayCustomerToken`, `useAddBankAccount`, `useDeleteBankAccount`, `useDeleteToken`  

Transfers: `useCreateTransfer`, `useRazorpayTransfer`, `useReverseTransfer`  

Query keys are exported as `razorpayQueryKeys` for cache invalidation.

---

## Webhooks

All events are verified with HMAC-SHA256 on the **raw request body** (fail-closed if the raw body is unavailable).

| Event | Callback |
| ----- | -------- |
| `payment.authorized` | `onPaymentAuthorized` |
| `payment.captured` | `onPaymentCaptured` |
| `payment.failed` | `onPaymentFailed` |
| `order.paid` | `onOrderPaid` |
| `refund.created` / `processed` / `failed` | `onRefund*` |
| `invoice.paid` / `partially_paid` / `expired` | `onInvoice*` |
| `subscription.*` | `subscription.onSubscription*` (+ renewed on recurring charge) |
| (all) | `onEvent` |

Subscription handlers update your local `subscription` row, then call your callback.

---

## Database schema

Applied automatically via the plugin schema (fields like `razorpayCustomerId` are **not** client-writable).

### `user` (extended)

| Field | Type | Notes |
| ----- | ---- | ----- |
| `razorpayCustomerId` | `string?` | `input: false` |

### `subscription` (when enabled)

| Field | Type | Notes |
| ----- | ---- | ----- |
| `plan` | `string` | Required |
| `referenceId` | `string` | User or org id (`input: false`) |
| `razorpayCustomerId` / `razorpaySubscriptionId` / `razorpayPlanId` | `string?` | Server-owned |
| `status` | `string` | Default `created` |
| `quantity`, `totalCount`, `paidCount`, `remainingCount` | numbers | |
| `currentStart` / `currentEnd` / `trialStart` / `trialEnd` / … | dates | |
| `shortUrl`, `cancelAtCycleEnd`, `billingPeriod`, `metadata`, `renewedAt` | … | |

### `organization` (when enabled)

| Field | Type | Notes |
| ----- | ---- | ----- |
| `razorpayCustomerId` | `string?` | `input: false` |

Run your usual Better Auth migrations / `npx @better-auth/cli migrate` (or generate schema) after enabling the plugin.

---

## Utilities & error codes

```ts
import {
  isActive,
  isUsable,
  isTerminal,
  hasPaymentIssue,
  RAZORPAY_ERROR_CODES,
  verifyRazorpayPaymentSignature,
  verifyRazorpayPaymentStatus,
} from "better-auth-razorpay";
```

```ts
import { RAZORPAY_ERROR_CODES } from "better-auth-razorpay/client";

if (error?.code === RAZORPAY_ERROR_CODES.SUBSCRIPTION_NOT_FOUND.code) {
  // ...
}
```

Error codes cover subscriptions, payments, refunds, invoices, transfers, items, add-ons, customers, banks/tokens, and admin access (`ADMIN_NOT_CONFIGURED`, `ADMIN_UNAUTHORIZED`).

---

## Environment variables

```env
RAZORPAY_KEY_ID=rzp_test_XXXXXXXXXX
RAZORPAY_KEY_SECRET=YYYYYYYYYYYYYYYY
RAZORPAY_WEBHOOK_SECRET=ZZZZZZZZZZZZZZZZ
```

Use the **public** `KEY_ID` in Checkout on the client. Keep `KEY_SECRET` and `WEBHOOK_SECRET` server-only.

---

## License

MIT

---

## Credits

- Maintained by [Jason Richard Kendrick](https://github.com/iamjasonkendrick)
- Security research & responsible disclosure: **Dickson Wu (SEAL & CertiK)** — thank you
```
