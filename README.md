# Mawqif · موقف 🅿️

[![CI](https://github.com/futuremind-ps/mawqif/actions/workflows/ci.yml/badge.svg)](https://github.com/futuremind-ps/mawqif/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.5-green.svg)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue.svg)](https://www.typescriptlang.org)

**The Arabic-first parking manager. Entry tickets, monthly subscriptions and a public availability page without the gate chaos.**

Most parking software assumes barrier hardware, ANPR cameras and card-only payment. Lots across Palestine and MENA run on an attendant, a paper ticket, cash, and plates written in Arabic letters and Arabic-Indic digits. Mawqif is built for that reality: an Arabic RTL dashboard for the operator, a QR entry ticket for the gate, and a public page (`/lot/your-slug`) where drivers see free spots per zone and the tariff before they arrive — no login, and never anyone's plate.

A FutureMind flagship · [العربية](README.ar.md)

## Features

- **Tariff engine that matches the sign on the wall** — grace minutes free (subtracted, then billed per **started hour**), **daily cap** per 24h block, **multi-day** stays, **lost-ticket flat fee**, **subscription-covered = 0**, and **vehicle-type multipliers** (motorcycle ½×, car 1×, SUV/van 1.5×, truck/bus 2×). Every exit shows the full breakdown before payment.
- **Entry/exit gate flow** — type the plate in Arabic-Indic (`١٢٣٤٥ أ ب ج`) or Latin digits, get a free spot auto-assigned (zone-aware, reserved/maintenance respected), print the QR ticket; at exit the fee is computed and paid cash/card/transfer. Duplicate active plates in a lot are rejected.
- **Plate normalization** — Arabic-Indic and Eastern digits fold to Latin, separators/case/spacing normalize, Arabic letter variants fold (إأآ→ا, ة→ه, ى→ي), and search matches either digit script (`٩٩٨` finds `99887`).
- **Lots, zones, spots** — multiple lots per operator, zones/levels, bulk spot creation (`A-01…A-20`), spot map (free/occupied/reserved/maintenance), per-lot tariff, max-stay and fine policy.
- **Monthly subscriptions** — holder + plate, active / expiring-soon / expired / scheduled states, renewal that chains after the current end date, reserved spots, covered entry/exit at zero.
- **Violations & overstay fines** — exceeding the lot's max stay adds a fine at exit and logs a violation; manual violations (no ticket, reserved spot, blocked lane…) price from the lot's base fine × type multiplier, with pay/waive.
- **Shift close (Z-report)** — open a shift with a cash float; every exit/subscription/fine payment attaches automatically; close with counted cash and see totals by method and kind, expected cash and variance.
- **Public availability page** `/lot/:slug` — free spots per zone, occupancy, tariff table, auto-refresh; aggregate counts only, no plates or personal data.
- **Dashboard & analytics** — occupancy per lot/zone, today's entries/exits/revenue, **peak entry/exit hours** (30 days), average stay, expiring subscriptions, open violations, 7-day revenue.
- **Money, honestly** — integer minor units everywhere, CSV reports (tickets/payments/subscriptions/violations) with UTF-8 BOM so Excel renders Arabic.
- **Notifications, log-only** — subscription/entry events are recorded through a channel abstraction. Mawqif **never sends messages** and never claims to; a WhatsApp Business/SMS provider can plug into the same shape later. Audit log included.
- **Multi-tenant** — every query scoped by `operator_id` (and `lot_id` where a lot owns the row); scrypt password hashing, HS256 signed tokens.
- **PWA** — installable, asphalt-dark + amber parking identity, mobile bottom navigation, print styles for entry tickets.

## The domain engine

All business rules live in a pure, dependency-free module — [`server/src/domain.ts`](server/src/domain.ts) — unit-tested without a database or HTTP:

- Tariff computation (grace, started-hour rounding, daily cap, multi-day blocks, lost ticket, subscription cover, vehicle multipliers)
- Plate normalization/keys/validity/search matching across digit scripts
- Occupancy summaries and peak-hour analytics, average stay
- Subscription lifecycle states, renewal chaining, coverage checks (plate/date/lot)
- Overstay fines (flat + per started hour) and violation fine multipliers
- Shift Z-report aggregation (by method/kind, expected cash, variance)
- Arabic normalization, phone normalization, slug rules, ticket codes, CSV BOM

## Quickstart

Requires Node ≥ 22.5 (uses the built-in `node:sqlite`).

```bash
npm install
npm run dev        # API on :4000, web on :5173 (proxied)
```

Production:

```bash
npm run build
JWT_SECRET=<long-random-value> npm start
# or: docker compose up --build
```

## Demo

On an empty database Mawqif seeds a **fully fictional** demo lot «موقف المدينة المركزي» (slug `madina`) — invented zones/spots (56), active vehicles (including a subscriber and an overstay), a week of closed tickets for peak-hour analytics, subscriptions in every state, violations, and an open shift with payments for the Z-report.

- Dashboard: `demo@mawqif.app` / `demo1234`
- Public availability: `/lot/madina`
- Disable with `SEED_DEMO=0`; re-seed an empty DB with `npm run seed` (idempotent).

## API

All `/api` routes except health and the public lot page require `Authorization: Bearer <token>`.

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/auth/register` · `/login` · `/logout` | Operator auth (scrypt + HS256); register can create the first lot |
| GET/PATCH | `/api/me` · `/api/operator` | Current user / operator settings & default tariff |
| GET/POST/PATCH/DELETE | `/api/lots` | Lots CRUD with per-lot tariff, max-stay and fines |
| GET/POST/PATCH/DELETE | `/api/zones` · `/api/spots` | Zones and spots (bulk create, occupied state) |
| GET/POST | `/api/tickets` (+ `/:id`, `/:id/quote`, `/:id/exit`, `/:id/void`) | Entry ticket + QR, active board, exit fee + payment |
| GET/POST/PATCH/DELETE | `/api/subscriptions` (+ `/:id/renew`) | Monthly subscriptions and renewal |
| GET/POST | `/api/violations` (+ `/:id/pay`, `/:id/waive`) | Violations log |
| GET/POST | `/api/shifts` · `/shifts/open` · `/:id/close` · `/:id/z-report` | Shifts and Z-report |
| GET | `/api/dashboard` · `/api/payments` | Occupancy/peak/revenue; payment history |
| GET | `/api/reports/{tickets,payments,subscriptions,violations}.csv` | CSV with UTF-8 BOM |
| GET | `/api/notifications` · `/api/audit` | Log-only notifications + audit trail |
| GET | `/api/public/lots/:slug` | Public availability + tariff (no plates) |
| GET | `/api/health` | Health check |

## Development

```bash
npm run typecheck   # strict TypeScript, server + client
npm test            # node:test — domain unit tests + API integration tests
npm run build       # server (tsc) + client (vite)
```

Runtime dependencies are only `react`, `react-dom`, `express` and `qrcode`. Storage is a single SQLite file (`DB_PATH`, WAL mode, versioned migrations) — back it up like any payments database.

## Roadmap

- Real WhatsApp Business / SMS provider behind the existing notification channel abstraction
- Barrier/ANPR and thermal-printer integrations; attendant roles per lot
- Driver pre-booking of spots and subscription self-service renewal
- Payment-gateway integration where available; Arabic PDF invoices
- Dynamic pricing by peak hour and zone

## Honest limitations

- Notifications are **log-only**: nothing is sent to drivers until a real provider is integrated.
- No barrier, ANPR or printer hardware integration — entry/exit is attendant-operated; the ticket QR encodes the ticket code and plate (an identifier, not a secret).
- Subscription coverage is decided at entry and frozen on the ticket; a subscription expiring mid-stay still exits free, and overstay fines do not apply to covered vehicles.
- Occupancy is derived from active tickets and defined spots; a lot with no spots defined accepts tickets without spot assignment and reports zero capacity.
- Single SQLite file: great for one operator / small chains, not a multi-region SaaS database.
- Peak-hour analytics use UTC hours of recorded timestamps; set the server timezone expectations accordingly.

## License

MIT © FutureMind Technologies. Demo data is fictional — never commit real plate or customer data (see [CONTRIBUTING.md](CONTRIBUTING.md)).
