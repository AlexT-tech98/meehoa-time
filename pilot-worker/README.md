# MEEHOA TIME — Employee-Only Pilot Worker (Isolated D1)

Isolated Cloudflare Worker (`meehoa-time-pilot.meehoasg.workers.dev`) backed by its own dedicated Free-tier D1 database (`meehoa-time-pilot-db`).

- **Zero Cloudflare Access OTP** on this employee pilot URL (the separate manager staging link `meehoa-time-staging.meehoasg.workers.dev` keeps Cloudflare Access OTP intact).
- **Server-enforced isolation:**
  - Dedicated D1 schema with `CHECK (role = 'employee')` in `pilot_users`.
  - No Supabase credentials, no OPS bindings, no manager/payroll/approvals/settings/self-signup routes (`/api/admin/*`, `/api/payroll/*`, `/api/signup`, etc. return `403`).
  - Unauthenticated `/` renders only the static login form (`no-store`, `HttpOnly; Secure; SameSite=Lax`, PBKDF2-SHA256 `100,000` iterations).
  - Brute-force rate limiting via `pilot_login_attempts` (max 5 failed attempts per IP+code / 10 per IP per 15 minutes -> HTTP `429`).

## Disable pilot account immediately after testing

```bash
./node_modules/.bin/wrangler d1 execute meehoa-time-pilot-db --remote --command \
  "UPDATE pilot_users SET active = 0, locked_reason = 'Ended pilot' WHERE employee_code = 'NVPILOT01'; DELETE FROM pilot_sessions;"
```

## Full teardown when finished

```bash
./node_modules/.bin/wrangler delete meehoa-time-pilot
./node_modules/.bin/wrangler d1 delete meehoa-time-pilot-db --skip-confirmation
```
