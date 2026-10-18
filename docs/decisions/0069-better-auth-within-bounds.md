# 0069 — Better Auth kept within bounds

**Status: Proposed** (October 2026). Step 8 of the platform plan (`docs/platform-plan-2026-10-18.md`), agreed with
Dimitri on 18 October 2026. Amends [0016](0016-better-auth.md) and [0046](0046-release-infrastructure.md). Becomes
Accepted when the step lands.

## Context
Better Auth signs editors and visitors in (0016). Reviewed on 18 October 2026 for SHADE as a base for client systems,
it still fits: it runs in the API's process on SHADE's own database (no identity server per client), and its plugins
cover where SHADE is going (organisations, an OAuth 2.1 provider, SSO). But it moves fast and had a steady stream of
security advisories in 2026, mostly in plugins SHADE doesn't use: device authorisation, the OIDC provider and MCP
plugins (refresh-token replay, weak crypto defaults), an IPv6 rate-limit bypass, and pre-account hijacking when
email and password sign-up is open. So SHADE keeps Better Auth to the parts it reviewed, and keeps everything that
decides what someone may do out of it.

## Decision
1. **Only reviewed parts of Better Auth.** SHADE uses Better Auth's core (email and password, sessions, email
   confirmation and password reset), two-factor and passkeys, nothing else:
   - editors (`shade/features/users/server/auth.ts`): the plugins `two-factor` (Better Auth's), `passkey`
     (`@better-auth/passkey`) and `shade-sign-in`, SHADE's own hook that audits a sign-in once two-factor has decided.
     Sign-up is off;
   - visitors (`shade/features/visitors/server/auth.ts`): no plugins, only the core. Sign-up is open while an admin has
     visitor accounts on, and needs a confirmed address before signing in.

   `scripts/architecture/better-auth.test.ts` lists both exactly and fails when a plugin is added or removed without
   updating that list and this record. The **OIDC provider, MCP and device authorisation plugins are never used**:
   the same test fails when one is loaded, or imported anywhere in SHADE's code. When SHADE needs to be an identity
   provider for a client's own apps, it uses Better Auth's OAuth 2.1 provider plugin, with its own decision and review
   first. The same goes for any other plugin; organisations, for example, would need
   `requireEmailVerificationOnInvitation: true` (GHSA-fmh4-wcc4-5jm3, which upgrading alone does not fix).
2. **Better Auth never decides permissions.** Sessions come in through Better Auth; what an actor may do is SHADE's:
   `can()` and `assertCan`, roles and custom roles (0036), API tokens (SHADE's own, 0016), the plugin actor (0055) and
   the audit log. Better Auth's admin, organisation, API key and access-control plugins are not used for it. Only the
   users and visitors parts' auth files import Better Auth: the two server files above and the admin's passkey client
   (`shade/features/users/admin/composables/usePasskeys.ts`, because the WebAuthn ceremonies run in the browser). The
   same test lists each of their imports by module and name and fails on any other import anywhere in `shade/`,
   `apps/`, `packages/`, `e2e/` and `scripts/` (imports, re-exports, `import()`, `require()` and type imports, in
   TypeScript, JavaScript, Vue, Svelte and Astro files). Everything else asks those files: the users service tells
   Better Auth's refusals from failures with `isAuthRefusal`, plugins get a visitor from `resolveVisitorSession`.
3. **Pinned and watched.** Better Auth stays pinned to an exact version, 1.7.6, for `better-auth` and
   `@better-auth/passkey` alike (`shade/package.json`). The test checks every `package.json` and that the lockfile
   resolves every Better Auth package to that version, and names the version whose advisories were last checked
   (`REVIEWED_VERSION`): changing the version fails it until the check below is done again and recorded here and in
   the release notes. Before each release, the release steps (0046, point 4) check Better Auth's GitHub security
   advisories against the pinned version and the plugins in use, on both lists: the repository's
   (`github.com/better-auth/better-auth/security/advisories`) and the GitHub Advisory Database's (npm, `better-auth`
   and `@better-auth/*`). The check is recorded in the release notes: the date, the version, each advisory that
   covers it and why it does or does not touch SHADE. An advisory that touches SHADE's parts holds the release until
   Better Auth is upgraded or the advisory's workaround is in place.
4. **SHADE's own limits stay in front.** SHADE's Postgres rate limits on signing in and signing up run before Better
   Auth sees the request, so a bypass in Better Auth's limiter doesn't open sign-in. Better Auth's own limiter is off
   for visitors and stays behind SHADE's for editors (its default: on in production, in each process's memory; it
   only sees the passkey endpoints, since the API's own routes call `auth.api`). Every limit is counted per address:
   - an IPv4 address as it is; an IPv6 address by its /64 network (one connection often holds a whole /64);
   - an IPv4-mapped IPv6 address as the IPv4 address it carries, in either spelling (`::ffff:203.0.113.7`,
     `::ffff:cb00:7107`), so one client never has two budgets (`rateLimitSubject`, `apps/api/src/http/client-ip.ts`);
   - each attempt counted in one statement (an upsert), so a burst at once never passes the limit (the flaw of
     GHSA-44jh-23m7-hpcf in Better Auth's database-backed limiter);
   - the endpoint read from the path as a router would match it (repeated slashes as one, any case), so another
     spelling of `sign-in` never gets a budget of its own. Better Auth 1.7.6 itself answers such spellings with 404;
     this keeps it so if its router changes.
5. **A reset ends every visitor session.** A visitor's password reset proves the mailbox, so it signs every session
   of the account out (`revokeSessionsOnPasswordReset`). Someone who signed up with another person's address first
   (pre-account hijacking) cannot sign in until that person follows the confirmation link; once they reset the
   password, the stranger's session and password stop working.
6. **A way out stays open.** SHADE owns its users, roles, custom roles, API tokens and visitor tables, and its own
   password hashes (scrypt, `crypto.ts`). Replacing Better Auth means swapping the session and sign-in layer (the two
   auth files, their tables `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_two_factors`,
   `auth_passkeys` and the `visitor_*` session and account tables), not the accounts. Rule 2 keeps that layer small.

### The numbers

| What | Value | Where |
| --- | --- | --- |
| Editors' password sign-in | 10 per address per 15 minutes, and 20 per account | `signInLimit`, `accountLimit` (`controllers/auth.ts`) |
| Editors' code step, passkey sign-in (each endpoint), reset and confirmation links | 10 per address per 15 minutes | `signInLimit` |
| Visitors' Better Auth actions (sign-in, sign-up, reset …) | 10 per address per minute, each action its own budget | `visitor.auth.<action>` (`controllers/visitors.ts`) |
| Visitors reading their session | 120 per address per minute | `visitor.auth.read` |
| What an address is | IPv4 as it is, IPv6 by its /64, IPv4-mapped IPv6 as its IPv4 | `rateLimitSubject` |
| The pinned and reviewed version | `better-auth` and `@better-auth/passkey` 1.7.6 | `shade/package.json`, `REVIEWED_VERSION` |

## The advisory check of 19 October 2026
Against 1.7.6, on the repository's advisory list (37 advisories) and the GitHub Advisory Database. The latest
releases were 1.7.10 (15 October 2026) and 1.8.0-beta.1.

| Advisory | What | Fixed in | SHADE on 1.7.6 |
| --- | --- | --- | --- |
| GHSA-xg6x-h9c9-2m83 (April) | Two-factor skipped through the session cookie cache | 1.4.6 | Past it; no cookie cache either |
| GHSA-p6v2-xcpg-h6xw (May) | The limiter keys IPv6 addresses one by one | 1.4.17 | Past it; SHADE's limiter in front, by /64 |
| GHSA-qq9h-g4jm-xgf3 (June) | Pre-account hijacking: an attacker's password keeps working after magic link or email OTP sign-in | 1.6.22, 1.7.0-beta.10 | Past it; no magic link or email OTP. Visitors' own case: point 5 |
| GHSA-g38m-r43w-p2q7 (May) | OAuth sign-in links to an account registered in advance | 1.6.11, 1.7.0-beta.4 | Past it; no social sign-in |
| GHSA-2vg6-77g8-24mp (May) | Deleted users stay signed in with secondary storage | 1.6.11 | Past it; no secondary storage |
| GHSA-wxw3-q3m9-c3jr (May) | OAuth state in a cookie accepted forged | 1.6.2 | Past it; no OAuth |
| GHSA-44jh-23m7-hpcf (September, low) | Database-backed rate limits on PostgreSQL exceeded under concurrency | 1.7.7 | **Covers 1.7.6**, but only with rate-limit records in the database: Better Auth's limiter is in memory (editors) or off (visitors), and SHADE's own counts in one statement |
| GHSA-965c-763c-88jm (September, critical) | OAuth state accepted as a magic link token | 1.7.7 | **Covers 1.7.6**, but only with the magic link plugin and social or generic OAuth sign-in: SHADE has neither |
| GHSA-r4xp-prcw-77qf (September) | OAuth Proxy accepts a forged profile | 1.7.7 | **Covers 1.7.6**, but only with the OAuth Proxy plugin: not used |
| GHSA-pw9m-5jxm-xr6h, GHSA-9h47-pqcx-hjr4, GHSA-86j7-9j95-vpqj | OIDC provider and MCP plugins: refresh tokens without the secret, plain PKCE and `alg=none`, `javascript:` redirect URIs | 1.6.11–1.6.13, 1.7.0-beta.4 | Past them; never used (point 1) |
| GHSA-cq3f-vc6p-68fh, GHSA-q84f-53jg-9ppm | Device authorisation: anyone approves, the approval doesn't show the client | 1.6.11, 1.7.0-rc.3 | Past them; never used |
| GHSA-392p-2q2v-4372, GHSA-7w99-5wm4-3g79, GHSA-p2fr-6hmx-4528, GHSA-xr8f-h2gw-9xh6 | `@better-auth/oauth-provider` | up to 1.7.0-beta.4 | Not installed |
| GHSA-fmh4-wcc4-5jm3 | Organisation invitations accepted by an unconfirmed account | needs `requireEmailVerificationOnInvitation` | Not used (point 1 names the setting for later) |
| `@better-auth/sso`, `@better-auth/scim`, `@better-auth/stripe` (eight in 2026) | SSO, SCIM and Stripe plugins | — | Not installed |

1.7.6 is past every 2026 advisory that touches the parts SHADE uses. The three published on 30 September that cover
it are fixed in 1.7.7 and need parts SHADE doesn't have; upgrading to 1.7.7 or later is still worth doing, as a
dependency change of its own (not in this step).

## Earlier decisions and what changes
- **0016** (Better Auth): amended by this record, which adds the rules above: reviewed parts only, permissions are
  SHADE's, pinned and watched, SHADE's limits in front, a reset ends every visitor session, and the way out. 0016
  itself gets only its Status line and note.
- **0046** (release infrastructure, proposed): its release steps (point 4, a release tag) gain the advisory check of
  point 3, recorded in the release notes. 0046 gets only its Status line and note.
- **0053** (plugin routes for signed-in visitors) is left alone on purpose: plugins still get a visitor from
  `resolveVisitorSession`, which stays in the visitors' auth file.

## Consequences
- The users service no longer imports Better Auth: `isAuthRefusal` and the `AuthRefusal` type come from
  `users/server/auth.ts`.
- A new Better Auth plugin, a new import of Better Auth or another version is a reviewed change: the test fails until
  its list, `REVIEWED_VERSION` and this record say so.
- Visitors who reset their password are signed out on every device, the one they reset on included; they sign in
  with the new password.
- The editors' passkey endpoints and the visitors' endpoints read their path the same way for the limit as for the
  route: `editorAuthPath` and `visitorAuthAction` (`controllers/auth.ts`, `controllers/visitors.ts`).

## Threat model
- **A Better Auth plugin with a flaw.** Most of 2026's advisories were in plugins. Only reviewed plugins are loaded;
  the OIDC provider, MCP and device authorisation plugins never. *Check:* the plugin list in
  `scripts/architecture/better-auth.test.ts`. *Proof:* the test fails when a plugin is added (checked by loading
  `deviceAuthorization` into the visitors' instance: the list, the never-loaded and the never-imported tests all fail).
- **Permissions slipping into Better Auth.** Code that asks Better Auth what someone may do, or a new part using it
  directly, would bypass `can()` and the audit log. *Check:* only the three auth files import Better Auth, with the
  names listed. *Proof:* the import test fails on any other import (checked with an `APIError` import added to the
  users service).
- **An unreviewed version.** A range (`^1.7.6`) or a lockfile update would bring code nobody checked against the
  advisories. *Check:* the exact pin in every `package.json`, the lockfile's resolved versions and
  `REVIEWED_VERSION`; the advisory check before each release. *Proof:* the pin test fails with `^1.7.6`.
- **Guessing passwords around a limit.** An attacker rotates IPv6 addresses inside their /64, mixes the IPv4 and
  IPv4-mapped spellings of one address, fires a burst at once, or spells the path another way. *Check:* SHADE's
  limiter in front of Better Auth, by `rateLimitSubject`, counted in one statement, by the normalised path.
  *Proof:* `apps/api/src/routes/auth-limits.test.ts` (Postgres, the real app, Better Auth replaced by a stand-in that
  lets everything through): editors' password sign-in and visitors' sign-in and sign-up refused after ten from one
  IPv4 address, ten addresses of one /64, and five plus five of an address and its mapped form (the eleventh in hex),
  without reaching Better Auth, while another network still gets in; 25 attempts at once let exactly 10 through; other
  spellings of the passkey and visitor paths never reach Better Auth past the budget (checked to fail without the
  normalisation). `apps/api/src/http/client-ip.test.ts` covers the addresses themselves.
- **Pre-account hijacking with open visitor sign-up.** Someone signs up first with another person's address and a
  password of their own. *Check:* sign-in needs a confirmed address (`requireEmailVerification`), so nothing works
  until the owner follows the confirmation link; a reset ends every session and replaces the password. *Proof:*
  `shade/features/visitors/server/visitors.test.ts`: the stranger is refused before the confirmation, and after the
  owner's reset their session and password no longer work (checked to fail with `revokeSessionsOnPasswordReset` off).
- **What is left:** an owner who follows a confirmation link they did not ask for, and then keeps using that account
  without ever resetting the password, shares it with whoever signed up: the link signs them in
  (`autoSignInAfterVerification`, 0016). Closing that needs the link not to sign in, or the owner to choose a password
  when confirming; it changes the site's account page and is left to Dimitri (see Revisit). Better Auth's limiter for
  editors keeps its counts per process: it is a second line only, SHADE's is the one that holds.

## Revisit
- When a client needs another Better Auth plugin: organisations, an identity provider (the OAuth 2.1 provider
  plugin), SSO. Each gets its own decision and review first.
- When the visitors' confirmation link should stop signing in (the residual case above).
- When a release's advisory check finds an advisory that touches SHADE's parts.
