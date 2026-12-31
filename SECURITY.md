# Security Policy

## Reporting a vulnerability

Please report security issues privately to the FutureMind Technologies maintainers (open a minimal issue asking for a private channel — do not post exploit details, credentials, or real customer data publicly). We will acknowledge, investigate, and credit reporters who wish to be named.

## Deployment hardening

- Set a long random `JWT_SECRET` in production; the built-in default is for local development only.
- Disable the fictional demo seed (`SEED_DEMO=0`) or change the demo password before exposing an instance.
- Serve behind HTTPS (reverse proxy) — tokens, plates and phone numbers must never travel over plain HTTP on the public internet.
- Back up the SQLite database file (`DB_PATH`) regularly; it contains plates, names, phones and payments. Treat backups as sensitive personal data.
- Keep Node.js updated (≥22.5 required).

## Scope notes

Mawqif stores operator accounts, lots/zones/spots, entry tickets with plates, subscriptions, violations, shifts and payments. The public availability page (`/lot/:slug`) exposes only aggregate free-spot counts and the tariff — never plates or personal data. The entry-ticket QR encodes the ticket code and plate key — an identifier, not a secret. Notifications are log-only; no messages are sent by the software.
