# Bulk IPO Management System — Version 1

Internal web app for a team (one Super Admin and up to ~10 Account Managers) that prepares and tracks Mainboard IPO applications for around 1,000 individual demat accounts. The app tracks:

- the Financial Managers who oversee those bank accounts,
- application, mandate and allotment status,
- an append-only ledger of recorded money movements,
- tickets, notifications, reports and audit logs.

It does **not** move real money, place orders, sell shares or log in to broker accounts. 
Every financial entry records something that already happened at the bank or registrar.

## What's in V1

| Roadmap phase | Status |
|---|---|
| 03 Architecture & database (Prisma/PostgreSQL, migrations, seed for 1,000 accounts) | ✅ |
| 04 Authentication, MFA (TOTP), roles, account assignments, audit engine | ✅ |
| 05 Individual accounts: list/search/filter, detail, create/edit, CSV bulk import with row-level errors, notes, activity | ✅ (document uploads → V2) |
| 06 Financial Managers with their **own** bank accounts (SBI, Mehsana, BoB…) and a separate ledger; individuals' ledger with Add/Debit/Transfer, reconciliation, corrections & reversals | ✅ |
| Manager UPI pool (five active IDs per login). Super Admin assigns pools alongside personal UPI IDs. Select a pool when preparing a batch and filter bids or ledger transactions by pool | ✅ |
| 07 IPO listings, subscriptions, GMP history (labelled unofficial), configurable versioned research scoring, status sync | ✅ (manual/admin data entry; provider adapters → V2) |
| 08 Application preparation (single + batch), validation hold, separate bid/mandate/allotment statuses, history, bulk status, status-report import | ✅ (IPO Premium maturity level 1 + 2) |
| 09 Allotments (manual + file import), debit/release confirmation, holdings | ✅ (gift transfers and Angel One holdings sync → later phase) |
| 10 Tickets, comments, Super-Admin-only resolve/close/reopen, notes, in-app notifications | ✅ (notifications refresh every 20 s) |
| 11 Dashboard, analytics, Account Manager performance, 17 of 18 reports with Excel/CSV export | ✅ (IPO-05 gift transfers → later; PDF via browser print) |
| 12 Testing & security | ✅ 20 calculation unit tests + 24 API end-to-end tests |

### Deliberately not built yet
- **Gift transfers** (IPO-05 report, transfer workflow). Deferred at your request.
- **Live integrations** (IPO Premium API, Angel One holdings, market-data providers). Each needs an authorised, documented API first. The code has no browser macros and never stores broker passwords, PINs or OTPs.
- Identity-document upload and storage, BullMQ background workers and WebSocket push. V1 uses an in-process 15-minute IPO status job and polls for notifications.

## Put it online for testing (Render, free)

`render.yaml` sets up one free web service (website + API together) and a free PostgreSQL database with the fake sample data.

1. Sign in at https://render.com (GitHub sign-in is easiest).
2. **New → Blueprint**, choose this repository, click **Apply**.
3. Wait for the first deploy (about 10 minutes), then open the service's `onrender.com` link.
4. Sign in as `admin@example.test`. The password is the **SEED_ADMIN_PASSWORD** value under the service's **Environment** tab.

Free services sleep after a period without visits, so the first page after a pause can take about a minute. Render's free database is temporary, so check its expiry in the Render dashboard. Use this only for fake test data.

## Easiest way to test on a Mac

1. Install **Docker Desktop** (https://www.docker.com/products/docker-desktop/) and open it once.
2. Install **Node.js LTS** (https://nodejs.org).
3. Open Terminal in this folder and run `bash start-mac.sh`. It opens http://localhost:3000 when ready.

Run `bash start-mac.sh --reset` to wipe the test data and start fresh.

## Quick start (local, manual)

Requirements: Node 20+, Docker (or a local PostgreSQL 16).

```bash
cp .env.example .env              # then set JWT_SECRET to a long random value (openssl rand -hex 32)
docker compose up -d postgres     # database
npm install                       # also generates the Prisma client
npm run db:generate
npm run db:migrate                # creates tables
npm run build:shared              # shared calculation engine
npm run db:seed                   # 1,000 synthetic investors, IPOs, applications, tickets
npm run dev:api                   # http://localhost:4000/api
npm run dev:web                   # http://localhost:3000  (in another terminal)
```

Create `apps/web/.env.local` with `NEXT_PUBLIC_API_URL=http://localhost:4000/api` if the API runs elsewhere.

**Seed sign-ins** (synthetic data only, password from `SEED_ADMIN_PASSWORD`, default `ChangeMe!2026`):
- `admin@example.test`: Super Admin
- `manager1@example.test`: Account Manager who can view and enter finance
- `manager2@example.test`, `manager3@example.test`: Account Managers with no finance access
- `manager4@example.test`: inactive

Change these passwords and turn on MFA (Settings) before any real use. `npm run db:seed -- --reset` wipes everything and reseeds.

## Tests

```bash
npm run test                      # calculation engine unit tests (packages/shared)
# with the API running against a freshly seeded DB:
npm run test:e2e -w @ipo/api      # 24 end-to-end tests: ledger, blocks, allotment, idempotency, concurrency, permissions
```

## Project layout

```
apps/api        NestJS API (auth, accounts, finance, ipos, applications, tickets, dashboard, reports, audit)
apps/web        Next.js 15 + Tailwind web app (desktop and mobile)
packages/shared Pure TypeScript calculation engine (money, positions, allotments, scoring, masking) + tests
packages/database Prisma schema, migrations, seed
```

## How the money is calculated

All amounts are stored as integer **paise** (`BigInt`); no floating point anywhere in the ledger. The rules live in `packages/shared/src/finance.ts` and are used by every screen and report.

| Term | Definition |
|---|---|
| Ledger balance | Opening balance + posted credits − posted debits (per bank account) |
| Pending block | Mandates requested but not yet blocked by the bank |
| Confirmed block | Blocks the bank has confirmed (includes amounts awaiting release) |
| Available | Ledger balance − confirmed blocks |
| Projected available | Available − pending blocks |

| Event | Ledger | Blocks |
|---|---|---|
| Add Money / Debit Money | credit / debit | — |
| Internal transfer (same holder) | matching debit + credit in one transaction | — |
| Mandate requested | — | pending block created |
| Bank block confirmed | **no debit** | block → confirmed |
| Allotment recorded | — (no cash moves) | no allotment → release expected |
| Bank debits allotment | single debit of the actual cost only | cost part converted, remainder → release expected |
| Bank confirms unblock | — | released, funds available again |

Safeguards: every write runs in a SERIALIZABLE transaction with retries, so simultaneous entries never lose updates. Requests carry idempotency keys, so a repeated status update or double-click posts nothing twice. Debits that exceed available funds are refused and point you to reconcile. Ledger history is never edited: corrections are Super-Admin-approved reversals.

## Security notes

- PAN is never stored in clear text: only a keyed HMAC (for duplicate detection) and a masked form. Bank account numbers keep only the last 4 digits.
- Permissions are enforced in the API for every query, not just hidden in the UI. Account Managers see only their assigned accounts. Finance access needs explicit flags.
- Sessions: JWT reloaded against the database on every request, so deactivation, role change or "sign out everywhere" applies immediately. Lockout after 5 failed logins. Rate limiting. Helmet headers.
- Audit log is append-only and redacts passwords, hashes, OTPs and identity numbers.
- Production checklist before real data: set strong `JWT_SECRET` and a separate `PAN_HASH_KEY`, serve over HTTPS, use managed PostgreSQL with encryption at rest and daily backups (test a restore), enable MFA for every employee, and never copy production data into development.



Manager UPI pools are linked to a financial manager bank account. Admin additions are approved immediately, and manager additions require admin approval in Settings. Existing UPI entries need an admin to select their funding bank and approve them. Historical applications keep their existing funding records.

Manager statements show net funds recorded in the manager ledger, current IPO holds, confirmed allotment debits, expected bank balance and spendable balance. Expected bank balance equals net ledger funds minus confirmed allotment debits. Spendable balance also subtracts confirmed holds and amounts awaiting release. Anomaly detection is listed as planned.
