# 0016 — Better Auth for editors and visitors

## Context
Editors had a hand-written login (sessions, passwords, API tokens, last-admin guard). Visitor accounts are
needed for several sectors (bookings, orders, memberships), which brings verification, password reset,
email-link and social login. Better Auth provides these, supports Astro, Nuxt and Hono, has a Drizzle adapter
for Postgres and configurable table names, and is already familiar to the maintainer.

## Decision
- Better Auth replaces the hand-written login for **editors** and provides **visitor** accounts.
- **Two separate instances** with their own tables and cookies: editors on the admin app, visitors on the
  site's Node server (0014) and visitor routes. A visitor account can never reach the admin.
- **SHADE keeps its own** roles, permissions (`assertCan`, deny by default), audit log and last-admin guard;
  Better Auth answers "who is this", SHADE decides "what may they do".
- API tokens for the site build and the AI either move to Better Auth's API keys or stay SHADE's own; decided
  when implementing.
- Editors gain two-factor and passkeys.

## Consequences
- A new dependency (approved).
- The tested login code is replaced; its rules (timing-safe login, last-admin guard under row locks, a fresh
  session after a password change) carry over as requirements and tests.

## Implemented (October 2026, editors)
- Better Auth 1.7 on SHADE's tables: `users` (its user model, with `role`, `active` and `last_login_at` as
  SHADE's fields), `auth_sessions`, `auth_accounts` (the `credential` account holds the password) and
  `auth_verifications`. Ids stay uuids. Telemetry is off.
- Passwords keep SHADE's scrypt format (`crypto.ts`, plugged into Better Auth), so existing hashes still verify;
  the migration moved them into credential accounts.
- Sign-up is off; admins create editors. Inactive and AI users get no session (refused like a wrong password).
- Better Auth's HTTP endpoints are not mounted yet: the API's own routes call `auth.api`, add audit entries and
  forward the session cookie (`shade.session_token`, signed with APP_SECRET). They get mounted with two-factor
  and passkeys.
- **Two-factor** (TOTP with backup codes; Better Auth's plugin) and **passkeys** (`@better-auth/passkey`): editors set
  them up on the account page; admins can reset someone's two-factor. Every new session, however it was opened, is
  audited as `users.login`; turning two-factor on or off and adding or removing passkeys as `users.security`. Only
  the passkey endpoints are mounted (`/api/auth/passkey/*`), because the WebAuthn ceremonies run in the browser.
  Passkeys are bound to the host of `PUBLIC_URL`, which must therefore be the address editors use.
- **API tokens stay SHADE's own** (scoped `read`/`mcp`, hashed, last-used tracking): they are for the site build
  and AI clients, not people, and Better Auth's API keys would add a plugin without adding anything we need.

