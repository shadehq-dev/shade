# 0016 — Better Auth for editors and visitors

**Status: Accepted, amended by [0039](0039-versioned-api.md), [0053](0053-plugin-routes-for-signed-in-visitors.md), [0054](0054-error-log-and-security-alerts.md), [0069](0069-better-auth-within-bounds.md)**

**Amended by** [0039](0039-versioned-api.md) (visitor sign-in moved to `/api/v1/visitor/auth/*`), [0053](0053-plugin-routes-for-signed-in-visitors.md) (cookies over CORS also for the plugins' visitor routes; the dispatcher keeps visitors out of the admin too) and [0054](0054-error-log-and-security-alerts.md) (failed sign-ins are audited as `users.login-failed`). Also [0069](0069-better-auth-within-bounds.md) (only reviewed parts of Better Auth, listed by a test with its security options; permissions stay SHADE's and only the users and visitors parts' auth files import it; pinned to an exact version with its advisories checked before each release; SHADE's own sign-in and sign-up limits in front, an IPv6 /64 as one address, and per account for visitors too; a visitor confirms their address with the link and the password, so the link no longer signs in by itself; a visitor's password reset confirms the address and ends every session; admins no longer confirm a visitor's address by hand and send a link to choose a password instead; the way out).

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

## Implemented (October 2026, visitors)
- A second Better Auth instance (`features/visitors/server/auth.ts`), separate from the editors' in every way:
  - its own tables: `visitors`, `visitor_sessions`, `visitor_accounts`, `visitor_verifications`;
  - its own cookie (`shade_visitor.*`) and its own signing key (derived from APP_SECRET);
  - its own path: only the public role mounts it, at `/api/visitor/auth/*`.
  - A visitor's session never verifies as an editor's; a test checks this, also with the cookie renamed.
- Off until an admin switches visitor accounts on, on the Visitors screen. Switching on needs email, because visitors confirm their address before they can sign in; the link signs them in. While off, the endpoints answer 404.
- Password reset by email; visitors can delete their own account. Admins list visitors and delete an account on request (GDPR); the audit entry keeps no name or address.
- Emails go out in the site's default language, through the email service. A failed send is logged, never shown to the visitor.
- Better Auth's rate limits are on. CORS sends cookies for the site's origin only, on these endpoints only.
- On the site: a static `/account` page (sign up, sign in, forgot and reset password, sign out, delete). Its script talks to the endpoints with the visitor's cookie, so nothing personal is ever built into a page. Personal parts of other pages come with server islands (0014).
- `account`, `preview`, `pagefind`, `_astro` and `_server-islands` are no longer allowed as page slugs.
- Password hashes (October 2026): both instances share the process's places (`PASSWORD_HASH_CONCURRENCY`, 2 by
  default; each hash takes about 128 MiB) but wait in lines of their own, and a freed place goes to the editors' line
  first, so a flood of visitor sign-ins never keeps an editor out for longer than one hash. Each line holds at most 50,
  none waits longer than 10 seconds; past either the request fails with 503 (`UNAVAILABLE`, recorded in the error log,
  0054), never as a wrong password. Errors that are not Better Auth's own refusals (a password that cannot be checked,
  a database that is down) are passed on to the API's error handler (`onAPIError`) and recorded there too.

