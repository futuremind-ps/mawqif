# Contributing to Mawqif

Thanks for helping build Arabic-first parking tooling.

## Ground rules

- **Never commit real customer data.** No real names, plates, phone numbers, payment records, screenshots of real lots, production databases, or `.env` files. Demo/seed data must be clearly fictional.
- Keep the domain engine (`server/src/domain.ts`) pure and dependency-free; new business rules (tariff, plates, subscriptions, fines) belong there with unit tests.
- Money is always integer minor units. Every tenant query must be scoped by `operator_id` (and `lot_id` where a lot owns the row).
- Notifications stay log-only unless a real WhatsApp/SMS provider integration is reviewed end-to-end — never claim a message was sent when it was only logged.
- The public availability page must never expose plates or personal data.
- Arabic-first UI: new strings in Arabic, RTL-safe layout, and update `README.ar.md` when features change.

## Development

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
```

All three gates (typecheck, tests, build) must pass. Add tests for new domain rules and API behavior, including tenant-isolation cases for new endpoints.

## Pull requests

Small, focused PRs with a clear description of the parking problem being solved. By contributing you agree your work is licensed under MIT.
