# NovaCart backend source guide

[Back to project README](README.md)

The backend runs on Node.js with Express and PostgreSQL. It serves the frontend and JSON API from one origin.

## Source map

| Area | Source |
| --- | --- |
| API/server entry point | [server.js](New%20folder/server.js) |
| Dependencies and commands | [package.json](New%20folder/package.json) |
| Database schema | [schema.sql](New%20folder/schema.sql) |
| Local startup | [launch-dev.js](New%20folder/scripts/launch-dev.js) |
| Production startup | [launch-prod.js](New%20folder/scripts/launch-prod.js) |
| Migrations | [migrate.js](New%20folder/scripts/migrate.js) |
| Readiness/configuration validation | [readiness.js](New%20folder/services/readiness.js) |
| Admin email MFA | [admin-email-otp.js](New%20folder/services/admin-email-otp.js) |
| Seller products | [seller-products.js](New%20folder/services/seller-products.js) |
| Shipment projection | [customer-shipments.js](New%20folder/services/customer-shipments.js) |
| Refunds | [refunds.js](New%20folder/services/refunds.js) |
| Payout accounting | [payouts.js](New%20folder/services/payouts.js), [payout-refunds.js](New%20folder/services/payout-refunds.js) |
| Optional provider integrations | [services](New%20folder/services/) |
| Automated tests | [tests](New%20folder/tests/) |

## API orientation

| Method / path | Purpose |
| --- | --- |
| GET /api/health | Application health |
| GET /api/ready | Database/application readiness |
| GET /api/products | Catalog search and pagination |
| GET /api/products/:id | Product details |
| POST /api/auth/register | Customer registration |
| POST /api/auth/login | Customer authentication |
| GET /api/auth/me | Current authenticated account |
| GET /api/auth/csrf | CSRF token for authenticated requests |
| POST /api/checkout/quote | Price, delivery, tax and a quote ID for the selected cart and destination |
| POST /api/checkout | Order creation; send the quote ID, same browser cookies and a stable Idempotency-Key |
| POST /api/orders/:id/cancel | Signed-in owner, eligible unpaid card or COD order |
| POST /api/admin/orders/:id/confirm-cod | Confirm a delivered COD receipt, not a card payment |
| POST /api/admin/payouts/:id/reconcile | Recheck unpaid allocations and reconcile refund offsets |
| GET /api/orders | Account orders or guest orders with an unexpired browser cookie |
| GET /api/orders/:id/shipment | Customer shipment information |
| POST /api/admin/login | Admin authentication and MFA flow |
| GET /api/admin/products | Admin catalog |
| GET /api/seller/orders | Approved seller orders |
| PATCH /api/seller/orders/:id | Seller fulfillment update |

This is a route orientation, not a complete API contract. See route handlers and tests for request schemas, CSRF/session requirements and role checks. Do not call protected routes by bypassing authentication.

## Run, database and tests

Follow the [README PostgreSQL setup](README.md#run-with-postgresql). The frontend and backend run together on the configured port. Local defaults use PostgreSQL on loopback port 55433 and the application on port 3000.

Keep actual environment settings in a private `.env` or hosting secret settings. The committed example is a template, not working production credentials. The admin seed command can reset an existing admin password; do not run it on an existing deployment merely to review the project.

Use the [README verification commands](README.md#verification). Local fixtures simulate external services. Live Stripe, SMTP, OAuth and supplier acceptance have not been certified by these tests.

## Deployment and limitations

The [root deployment template](render.yaml) is configured for this repository's nested source directory. Production startup checks configuration, waits for the database, migrates the schema, then starts the server. Required private settings must be supplied first.

Supplier payments and some cancellation operations remain manual/provider-dependent. Payout workflows track balances and requests; external money transfer is separate. Use sample data and test-mode transactions for assessment.

For the certificate's backend GitHub field, this guide links the actual backend source in the shared repository. See [submission status](SUBMISSION.md) for the live URL and review progress.


## Operating the store

- **Admin rotation:** privately change `ADMIN_PASSWORD` for the existing `ADMIN_EMAIL` to a fresh, unique password (12+ characters, a letter, number and symbol, up to 72 bytes). Run `npm run db:seed-admin` against the intended migrated database **or** set `SYNC_ADMIN_FROM_ENV=true` for one deployment, sign in with the new credentials and MFA, then set it back to `false`. A change revokes old sessions, reset links and pending email OTP challenges. This never promotes a shopper. Ordinary restarts do not replace an existing password.
- **Guest orders:** the browser receives an HttpOnly cookie at quote time. Production uses HTTPS, SameSite=Lax and a host-only cookie. Access expires per order after `SESSION_DAYS`, or when the credential is cleared. Orders placed before this migration have no retroactive guest proof. Order IDs and email addresses are not credentials.
- **Card cancellation:** stock and coupon reservations are released only once an unpaid session is confirmed expired. A timeout or incomplete payment leaves the reservation in place. An already-paid session goes through payment confirmation. An exceptional payment on a previously closed order appears as a refund review; do not ship it. Use Admin → Orders → Refund and verify the Stripe result.
- **COD:** after delivery and receipt of cash, use Admin → Orders → Record COD collection and enter the receipt reference. Points are credited at collection; signed card settlement, final refunds and legacy COD cancellation adjust the ledger without double posting.
- **Seller payouts:** before any transfer, choose Reconcile on a held payout and inspect the excluded orders and recalculated amount. Confirmed refunded allocations are removed from an unpaid batch and audited. Unresolved refunds, returns and unexplained discrepancies still block the affected transfer. A paid transfer is never rewritten. Actual bank transfers are separate.
- **Configuration:** `SHIPPING_ZONES_JSON` and `TAX_RATES_JSON` accept the storefront country names or ISO codes, for example `{"LK":{"standard":3,"express":9,"freeThreshold":75}}` and `{"LK":0.1}`. These are examples, not prescribed rates. Configure public business address, support hours and privacy email before sharing the site.
