# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 2.1.x   | Yes       |
| 2.0.x   | Security fixes only until 2.1 adoption |
| < 2.0   | No        |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security reports.

Email the maintainer listed on the npm package (`better-auth-razorpay`) with:

- Affected version / commit
- A clear description of the issue and impact
- Steps to reproduce (PoC against a stubbed Razorpay client is preferred)

You should receive an acknowledgment within a few business days. Once a fix is released, we will credit reporters who want attribution.

## Security model (2.1+)

- **User-facing HTTP** endpoints require a session and bind resources to the caller (subscription ownership, order `notes.userId`).
- **Merchant / money-admin** APIs (capture, refund, transfers, invoices, items, add-ons, customer bank accounts/tokens, global lists) are `SERVER_ONLY`: callable via `auth.api.*` from trusted server code, **not** mounted over HTTP and **not** exposed on the client plugin.
- `razorpayCustomerId` and other billing fields are `input: false` — clients cannot set them via sign-up / update-user.
- Webhook HMAC verification is **fail-closed** (requires raw request body bytes).
- Payment verification checks signature **and** fetched payment status/order/ownership (a valid signature alone is not enough to provision goods). Prefer fulfilling on `order.paid` as well.

## Post-upgrade checks

After upgrading past a release that locks down `razorpayCustomerId`, look for customer IDs held by more than one user (and organization, if enabled), and compare each with the Razorpay customer's `notes.userId` / `notes.organizationId`.

Apps that previously called customer/plan/offer/refund/invoice endpoints from the browser must move those calls to server-side `auth.api.*`.
