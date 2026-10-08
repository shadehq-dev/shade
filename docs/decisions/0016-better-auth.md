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
