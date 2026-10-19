# 0069 — Better Auth kept within bounds

**Status: Accepted** (October 2026). Step 8 of the platform plan (`docs/platform-plan-2026-10-18.md`), agreed with
Dimitri on 18 October 2026. Amends [0016](0016-better-auth.md) and [0046](0046-release-infrastructure.md).

**Since then** (19 October 2026): `better-auth` and `@better-auth/passkey` 1.7.6 → 1.7.10 (approved by Dimitri; the
other Better Auth packages with them, `REVIEWED_VERSION` too). The advisory check against `1.7.10` (19 October 2026,
`pnpm advisories:better-auth`; 37 advisories on the repository's list, 24 in the Advisory Database): only
GHSA-fmh4-wcc4-5jm3 covers it (the organisation plugin, not used); GHSA-44jh-23m7-hpcf, GHSA-965c-763c-88jm and
GHSA-r4xp-prcw-77qf are fixed in it. In the reviewed parts: `onAPIError.onError` is awaited and what it throws is only
logged (1.7.9), so the visitors' failures on the server's side reach the error log through `handleVisitorAuth`
(`shade/features/visitors/server/auth.ts`); a password reset spends its token only with the new password saved and
ends the sessions before writing it, `onPasswordReset` still after (1.7.8); the Drizzle adapter's database-backed
rate limits hold under concurrency (1.7.7); prefixed cookies are always `Secure`. `hooks.before` still sees
`/reset-password/:token`, `disabledPaths` and `beforeEmailVerification` work as before, and other spellings of
`sign-in` still answer 404. 1.7.11 (19 October) is not reviewed.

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
     visitor accounts on, and needs a confirmed address before signing in (point 5).

   `scripts/architecture/better-auth.test.ts` lists both exactly and fails when a plugin is added or removed without
   updating that list and this record. The **OIDC provider, MCP and device authorisation plugins are never used**
   (`oidc-provider`, `mcp`, `device-authorization`): the same test fails when one is loaded, or imported anywhere in
   SHADE's code. When SHADE needs to be an identity provider for a client's own apps, it uses Better Auth's OAuth 2.1
   provider plugin, with its own decision and review first. The same goes for any other plugin; organisations, for
   example, would need `requireEmailVerificationOnInvitation: true` (GHSA-fmh4-wcc4-5jm3, which upgrading alone does
   not fix).

   The core options the advisory check below relied on are checked by the same test, so switching one on without a
   plugin is a reviewed change too: no social sign-in (`socialProviders`), no session cookie cache
   (`session.cookieCache`), no secondary storage (`secondaryStorage`), no account linking (`account.accountLinking`),
   rate-limit records never in the database (`rateLimit.storage`), and Better Auth's limiter off for visitors; sign-up
   off for editors (`disableSignUp`); for visitors a confirmed address (`requireEmailVerification`), Better Auth's
   `/verify-email` off with `beforeEmailVerification` refusing it, no sign-in on confirming
   (`autoSignInAfterVerification: false`), a reset that confirms (`onPasswordReset`) and ends every session
   (`revokeSessionsOnPasswordReset`), and Better Auth's reset redirect `GET /reset-password/:token` refused
   (`hooks.before`, point 5).
2. **Better Auth never decides permissions.** Sessions come in through Better Auth; what an actor may do is SHADE's:
   `can()` and `assertCan`, roles and custom roles (0036), API tokens (SHADE's own, 0016), the plugin actor (0055) and
   the audit log. Better Auth's admin, organisation, API key and access-control plugins are not used for it. Only the
   users and visitors parts' auth files import Better Auth, and only these:

   | File | Imports |
   | --- | --- |
   | `shade/features/users/server/auth.ts` | `better-auth`, `better-auth/adapters/drizzle`, `better-auth/api` (`APIError`, `createAuthMiddleware`), `better-auth/plugins` (`twoFactor`), `@better-auth/passkey` |
   | `shade/features/visitors/server/auth.ts` | `better-auth`, `better-auth/adapters/drizzle`, `better-auth/api` (`APIError`, `createAuthMiddleware`, to refuse the reset redirect; `isAPIError`), `better-auth/crypto` (`verifyJWT`, to read a confirmation link's token) |
   | `shade/features/users/admin/composables/usePasskeys.ts` | `better-auth/client`, `@better-auth/passkey/client` (the WebAuthn ceremonies run in the browser) |

   The same test lists each import by module and name and fails on any other import anywhere in `shade/`, `apps/`,
   `packages/`, `e2e/` and `scripts/` (imports, re-exports, `import()`, `require()` and type imports, in TypeScript,
   JavaScript, Vue, Svelte and Astro files), and checks that this record names every file and module above. Everything
   else asks those files: the users service tells Better Auth's refusals from failures with `isAuthRefusal`, plugins
   get a visitor from `resolveVisitorSession`, the visitor routes confirm an address with `confirmVisitorAddress`.
3. **Pinned and watched.** Better Auth stays pinned to an exact version, 1.7.6, for `better-auth` and
   `@better-auth/passkey` alike (`shade/package.json`). The test checks every `package.json` and that the lockfile
   resolves every Better Auth package to that version, and names the version whose advisories were last checked
   (`REVIEWED_VERSION`), which must be the version of this record's advisory check: changing the version fails it
   until the check below is done again and recorded here and in the release notes. Before each release, the release
   steps (0046, point 4) check Better Auth's GitHub security advisories against the installed versions and the plugins
   in use, on both lists: the repository's (`github.com/better-auth/better-auth/security/advisories`) and the GitHub
   Advisory Database's (npm, `better-auth` and `@better-auth/*`). `pnpm advisories:better-auth`
   (`scripts/better-auth-advisories.mjs`) reads both lists, keeps the advisories that cover a version in the lockfile
   (the core and adapters included) and fails on any this record does not name; an advisory that names no package (no
   `vulnerabilities`, or a package without a name) counts as covering `better-auth`, so it fails the check rather than
   being dropped. CI runs it weekly and by hand too (`.github/workflows/ci.yml`, the `advisories` job, with
   `GITHUB_TOKEN`), failing on its non-zero exit. Reviewing each advisory stays a person's work. The check is recorded in the release notes: the date, the version, each advisory that covers it and why it
   does or does not touch SHADE. An advisory that touches SHADE's parts holds the release until Better Auth is
   upgraded or the advisory's workaround is in place.
4. **SHADE's own limits stay in front.** SHADE's Postgres rate limits on signing in and signing up run before Better
   Auth sees the request, so a bypass in Better Auth's limiter doesn't open sign-in. Better Auth's own limiter is off
   for visitors and stays behind SHADE's for editors (its default: on in production, in each process's memory; it
   only sees the passkey endpoints, since the API's own routes call `auth.api`). The limits are counted per address:
   - an IPv4 address as it is; an IPv6 address by its /64 network (one connection often holds a whole /64);
   - an IPv4-mapped IPv6 address as the IPv4 address it carries, in either spelling (`::ffff:203.0.113.7`,
     `::ffff:cb00:7107`), so one client never has two budgets (`rateLimitSubject`, `apps/api/src/http/client-ip.ts`);
   - each attempt counted in one statement (an upsert), so a burst at once never passes the limit (the flaw of
     GHSA-44jh-23m7-hpcf in Better Auth's database-backed limiter);
   - the endpoint read from the path as a router would match it (repeated slashes as one, any case), so another
     spelling of `sign-in` never gets a budget of its own. Better Auth 1.7.6 itself answers such spellings with 404;
     this keeps it so if its router changes.

   And per account, however many addresses ask, because a /48 (cheap from tunnel brokers and many hosts) holds 65,536
   /64s: editors 20 password sign-ins a quarter hour and 3 reset emails an hour (as before); visitors 20 sign-ins a
   quarter hour, 3 sign-up and confirmation emails an hour together, and 3 reset links an hour of their own (one
   inbox is never flooded). The reset links' budget is separate so that sign-up and resend requests, which anyone can
   send for any address, never keep the owner from choosing a password, the way out of point 5. For visitors SHADE's
   limiter is the only one, so a request for these actions without an email address is refused before Better Auth
   sees it.

   What remains is accepted: anyone can use up one account's budget and keep its owner from signing in for a quarter
   hour, or from getting a reset link for up to an hour, by asking for three themselves. That is the price of a cap per
   account (without one, anyone could flood an inbox from a /48), accepted for editors already. It only delays: the
   attacker must keep asking every hour, never gets the link (it goes to the owner's inbox), each refusal is audited
   (`protection.rate-limited`), and an admin can still send the owner a link to choose a password from the Visitors
   screen, which no visitor budget limits (point 5).
5. **A visitor's address is confirmed by its owner, not by a link.** Visitor sign-up is open, so someone can sign up
   first with another person's address and a password of their own (pre-account hijacking). Once that address is
   confirmed they could sign in with their password and download everything SHADE and the plugins keep for the
   address (`/api/v1/visitor/account/data`: form submissions, orders, bookings, also from before the account). A GET of
   a link proves nothing: an inbox's link scanner (Outlook Safe Links, a company's mail gateway) opens it without the
   owner, and the stranger can have it sent again as often as the limits allow. So:
   - confirming takes the link's token and the password the account was created with: the email's link leads to the
     site's account page with the token in the fragment (`#confirm=<token>`, `confirmationLink`: a browser never sends
     a fragment, so the token stays out of the site's and proxies' logs and out of analytics), which reads it, takes it
     off the address bar, asks for the password and posts both to `POST /api/v1/visitor/account/confirm`
     (`confirmVisitorAddress`). The token proves the mailbox, the password that
     this is the account its owner made; the stranger has the password but never the token. That route checks the
     site's origin (no signing a browser in from another site), parses its input, is limited (10 per address a minute,
     10 per link a quarter hour) and audits `visitors.confirm`, and signs in;
   - Better Auth's own `GET /verify-email` is off (`disabledPaths`, and SHADE's route answers 404 for any spelling of
     it), and refuses any request that reaches it anyway (`beforeEmailVerification`: only SHADE's own call, without a
     request, gets through); confirming never signs in by itself (`autoSignInAfterVerification: false`);
   - an owner who doesn't know the password chooses a new one: a password reset proves the mailbox, so it confirms the
     address (`onPasswordReset`, audited as `visitors.confirm`) and ends every session of the account
     (`revokeSessionsOnPasswordReset`). The stranger's password is gone, and nothing they did before works;
   - a reset link is now the main way back into an account, so its token is kept out of logs like the confirmation
     link's: the email's link is the site's account page with the token in the fragment (`#reset=<token>`,
     `resetLink`), for every reset email (asked for, `exists`, sent by an admin), in the language of the page the
     visitor came from (`linkLanguage`). The page reads it, takes it off the address bar and posts it in the body, with
     the new password, to Better Auth's `POST /api/v1/visitor/auth/reset-password`. Better Auth's own link,
     `GET /reset-password/:token`, which redirects to the site with `?token=<token>` (into the site's and proxies' logs
     and analytics, where a leaked token takes the account over), is never sent and answers 404: a `hooks.before`
     refuses it (`disabledPaths` compares whole paths, so it can't name a path with the token in it), and SHADE's route
     answers 404 for any non-POST spelling of `reset-password` before Better Auth sees it;
   - signing up with an address that has an account already gets Better Auth's generic answer (it never tells whether
     the address has an account) and sends the address a link to choose a password (`onExistingUserSignUp`, the
     `exists` email), so an owner whose address someone took is never left waiting for an email that doesn't come;
   - an admin never confirms an address by hand: that would confirm whatever password the account has, whoever chose
     it. The Visitors screen's **Send a link to choose a password** sends the address Better Auth's reset email
     instead (`POST /api/visitors/:id/password-link`, `sendVisitorPasswordLink`, audited as `visitors.password-link`),
     which confirms the address once used and ends every session, as above. `PATCH /api/visitors/:id` takes only the
     name and refuses `emailVerified`.

   The data export (`exportOwnPersonalData`) still asks only for a confirmed address: with the above, only the owner
   gets one.
6. **A way out stays open.** SHADE owns its users, roles, custom roles, API tokens and visitor tables, and its own
   password hashes (scrypt, `crypto.ts`). Replacing Better Auth means swapping the session and sign-in layer (the two
   auth files, their tables `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_two_factors`,
   `auth_passkeys` and the `visitor_*` session and account tables), not the accounts. Rule 2 keeps that layer small.

### The numbers

| What | Value | Where |
| --- | --- | --- |
| Editors' password sign-in | 10 per address per 15 minutes, and 20 per account | `signInLimit`, `accountLimit` (`controllers/auth.ts`) |
| Editors' code step, passkey sign-in (each endpoint), reset and confirmation links | 10 per address per 15 minutes; reset emails also 3 per account an hour | `signInLimit`, `accountLimit` |
| Visitors' Better Auth actions (sign-in, sign-up, reset …) | 10 per address per minute, each action its own budget | `visitor.auth.<action>` (`controllers/visitors.ts`) |
| Visitors' sign-in per account | 20 per 15 minutes | `visitor.auth.sign-in-account` (`ACCOUNT_LIMITS`) |
| Sign-up and confirmation emails to one visitor address | 3 an hour, together | `visitor.auth.email-account` (`ACCOUNT_LIMITS`) |
| Reset links to one visitor address | 3 an hour, a budget of their own | `visitor.auth.reset-account` (`ACCOUNT_LIMITS`) |
| Confirming a visitor's address | 10 per address per minute, and 10 per link a quarter hour | `visitor.account.confirm` (`routes/visitor.ts`), `visitor.account.confirm-link` (`controllers/visitors.ts`) |
| Visitors reading their session | 120 per address per minute | `visitor.auth.read` |
| What an address is | IPv4 as it is, IPv6 by its /64, IPv4-mapped IPv6 as its IPv4 | `rateLimitSubject` |
| The pinned and reviewed version | `better-auth` and `@better-auth/passkey` 1.7.6 | `shade/package.json`, `REVIEWED_VERSION` |

## The advisory check of 19 October 2026
Against 1.7.6, on the repository's advisory list (37 advisories) and the GitHub Advisory Database (24 for the Better
Auth packages in the lockfile), done by hand and again with `pnpm advisories:better-auth`: four cover 1.7.6, all
below. The latest releases were 1.7.10 (15 October 2026) and 1.8.0-beta.1. Where the two lists give different fixed
versions, both are given (repository / Advisory Database).

| Advisory | What | Fixed in | SHADE on 1.7.6 |
| --- | --- | --- | --- |
| GHSA-xg6x-h9c9-2m83 (April) | Two-factor skipped through the session cookie cache | 1.4.6 / 1.4.9 | Past it; no cookie cache either |
| GHSA-p6v2-xcpg-h6xw (May) | The limiter keys IPv6 addresses one by one | 1.4.17 | Past it; SHADE's limiter in front, by /64 |
| GHSA-qq9h-g4jm-xgf3 (June) | Pre-account hijacking: an attacker's password keeps working after magic link or email OTP sign-in | 1.6.22, 1.7.0-beta.10 | Past it; no magic link or email OTP. Visitors' own case: point 5 |
| GHSA-g38m-r43w-p2q7 (May) | OAuth sign-in links to an account registered in advance | 1.6.11, 1.7.0-beta.4 | Past it; no social sign-in |
| GHSA-2vg6-77g8-24mp (May) | Deleted users stay signed in with secondary storage | 1.6.11 | Past it; no secondary storage |
| GHSA-wxw3-q3m9-c3jr (May) | OAuth state in a cookie accepted forged | 1.6.2 | Past it; no OAuth |
| GHSA-44jh-23m7-hpcf (September, low) | Database-backed rate limits on PostgreSQL exceeded under concurrency (`better-auth`, `@better-auth/drizzle-adapter`) | 1.7.7 | **Covers 1.7.6**, but only with rate-limit records in the database: Better Auth's limiter is in memory (editors) or off (visitors), and SHADE's own counts in one statement |
| GHSA-965c-763c-88jm (September, critical) | OAuth state accepted as a magic link token | 1.7.7 | **Covers 1.7.6**, but only with the magic link plugin and social or generic OAuth sign-in: SHADE has neither |
| GHSA-r4xp-prcw-77qf (September) | OAuth Proxy accepts a forged profile | 1.7.7 | **Covers 1.7.6**, but only with the OAuth Proxy plugin: not used |
| GHSA-pw9m-5jxm-xr6h, GHSA-9h47-pqcx-hjr4, GHSA-86j7-9j95-vpqj | OIDC provider and MCP plugins: refresh tokens without the secret, plain PKCE and `alg=none`, `javascript:` redirect URIs | 1.6.11–1.6.13, 1.7.0-beta.4 | Past them; never used (point 1) |
| GHSA-cq3f-vc6p-68fh, GHSA-q84f-53jg-9ppm | Device authorisation: anyone approves, the approval doesn't show the client | 1.6.11, 1.7.0-rc.3 | Past them; never used |
| GHSA-392p-2q2v-4372, GHSA-7w99-5wm4-3g79, GHSA-p2fr-6hmx-4528, GHSA-xr8f-h2gw-9xh6 | `@better-auth/oauth-provider` | up to 1.7.0-beta.4 | Not installed |
| GHSA-fmh4-wcc4-5jm3 | Organisation invitations accepted by an unconfirmed account | needs `requireEmailVerificationOnInvitation` | **Covers 1.7.6** (no fixed version), but only with the organisation plugin: not used (point 1 names the setting for later) |
| `@better-auth/sso`, `@better-auth/scim`, `@better-auth/stripe` (eight in 2026) | SSO, SCIM and Stripe plugins | — | Not installed |

1.7.6 is past every 2026 advisory that touches the parts SHADE uses. The three published on 30 September that cover
it are fixed in 1.7.7 and need parts SHADE doesn't have; the core options test (point 1) keeps it so. Upgrading
`better-auth` and `@better-auth/passkey` to 1.7.7 or later (1.7.10 is the latest) is scheduled as a dependency change
of its own (roadmap), not in this step.

## Earlier decisions and what changes
- **0016** (Better Auth): amended by this record, which adds the rules above: reviewed parts only, permissions are
  SHADE's, pinned and watched, SHADE's limits in front (per address and per account), a visitor's address confirmed
  with the link and the password (the link no longer signs in by itself), a reset that confirms the address and ends
  every session, admins sending a link to choose a password instead of confirming an address by hand, and the way out.
  0016 itself gets only its Status line and note.
- **0046** (release infrastructure, proposed): its release steps (point 4, a release tag) gain the advisory check of
  point 3, recorded in the release notes. 0046 gets only its *Amended by* note; its Status line stays `Proposed`.
- **0053** (plugin routes for signed-in visitors) is left alone on purpose: plugins still get a visitor from
  `resolveVisitorSession`, which stays in the visitors' auth file.

## Consequences
- The users service no longer imports Better Auth: `isAuthRefusal` and the `AuthRefusal` type come from
  `users/server/auth.ts`.
- A new Better Auth plugin, a new import of Better Auth, a changed security option or another version is a reviewed
  change: the test fails until its list, `REVIEWED_VERSION` and this record say so.
- Visitors confirm their address on the site's account page with their password, and are signed in then. The site's
  account page (shade-site, `AccountPage.astro`) shows that step for `#confirm=`, read from the fragment
  (`location.hash`) and cleared with `history.replaceState`; every other frontend with visitor accounts needs the same
  (shade-docs: the visitors page). The same page reads a reset link's `#reset=` the same way, and also takes a
  `?token=` off the address bar on load, from links of before this change. Links in confirmation emails sent before
  this change point at Better Auth's `GET /verify-email`, and reset links (an hour's life) at its
  `GET /reset-password/:token`; neither works any more: the visitor asks for a new one, or chooses a password.
- Visitors who reset their password are signed out on every device, the one they reset on included; they sign in
  with the new password. A reset also confirms an unconfirmed address.
- Admins can no longer confirm a visitor's address by hand: the Visitors screen's **Confirm address by hand** became
  **Send a link to choose a password** (point 5), and `PATCH /api/visitors/:id` refuses `emailVerified`. Code or
  scripts that confirmed visitors that way (the browser tests did) write the database or go through the link.
- A visitor's inbox gets at most 6 emails an hour from requests: 3 sign-up and confirmation emails and 3 reset links.
- The editors' passkey endpoints and the visitors' endpoints read their path the same way for the limit as for the
  route: `editorAuthPath` and `visitorAuthAction` (`controllers/auth.ts`, `controllers/visitors.ts`).
- The import rule and the plugin list cover SHADE's own repository. Signed plugins (`shade-plugin-*`) and shade-site
  could import Better Auth, or reach the runtime's visitor auth through the API process: a signed plugin has full
  access, and the plugin SDK is a contract, not a sandbox (platform plan, rule 4; 0044), so this is accepted. The
  official plugins and the site can run the same scan (`modulesIn` in `scripts/architecture/better-auth.test.ts`) in
  their own tests; until they do, their reviews check it.

## Threat model
- **A Better Auth plugin with a flaw.** Most of 2026's advisories were in plugins. Only reviewed plugins are loaded;
  the OIDC provider, MCP and device authorisation plugins never. *Check:* the plugin list in
  `scripts/architecture/better-auth.test.ts`. *Proof:* the test fails when a plugin is added (checked by loading
  `deviceAuthorization` into the visitors' instance: the list, the never-loaded and the never-imported tests all fail).
- **A core option switched on.** Social sign-in, the cookie cache, secondary storage, database rate limits or account
  linking would make an advisory recorded as harmless apply, without any plugin. *Check:* the core options test.
  *Proof:* it fails with `session: { cookieCache: { enabled: true } }` on the visitors' instance.
- **Permissions slipping into Better Auth.** Code that asks Better Auth what someone may do, or a new part using it
  directly, would bypass `can()` and the audit log. *Check:* only the three auth files import Better Auth, with the
  names listed. *Proof:* the import test fails on any other import (checked with an `APIError` import added to the
  users service).
- **An unreviewed version.** A range (`^1.7.6`) or a lockfile update would bring code nobody checked against the
  advisories. *Check:* the exact pin in every `package.json`, the lockfile's resolved versions, `REVIEWED_VERSION`
  matching this record's check; `pnpm advisories:better-auth` before each release. *Proof:* the pin test fails with
  `^1.7.6`; the record test fails with `REVIEWED_VERSION` changed and this record not; the advisory script fails on an
  advisory not named here (its logic: `scripts/better-auth-advisories.test.ts`).
- **Guessing passwords around a limit.** An attacker rotates IPv6 addresses inside their /64, or /64s inside a /48,
  mixes the IPv4 and IPv4-mapped spellings of one address, fires a burst at once, or spells the path another way.
  *Check:* SHADE's limiter in front of Better Auth, by `rateLimitSubject`, counted in one statement, by the normalised
  path, and per account. *Proof:* `apps/api/src/routes/auth-limits.test.ts` (Postgres, the real app, Better Auth
  replaced by a stand-in that lets everything through): editors' password sign-in and visitors' sign-in and sign-up
  refused after ten from one IPv4 address, ten addresses of one /64, and five plus five of an address and its mapped
  form (the eleventh in hex), without reaching Better Auth, while another network still gets in; 25 attempts at once
  let exactly 10 through; other spellings of the passkey and visitor paths never reach Better Auth past the budget
  (checked to fail without the normalisation); a visitor's sign-in from 21 different /64s refused at the 21st and
  the fourth sign-up or confirmation email to one inbox refused, while other accounts still get in (checked to fail
  without `ACCOUNT_LIMITS`). `apps/api/src/http/client-ip.test.ts` covers the addresses themselves.
- **Keeping the owner from a reset.** Anyone can ask for sign-up and confirmation emails for any address; sharing a
  budget with reset links, that would keep the owner from the reset that gives them their address back. *Check:* reset
  links have a budget of their own (`visitor.auth.reset-account`). *Proof:* `auth-limits.test.ts`: with the inbox's
  sign-up and confirmation budget spent, three reset links still go out, the fourth is refused (checked to fail with
  the shared budget).
- **Pre-account hijacking with open visitor sign-up.** Someone signs up first with another person's address and a
  password of their own, then waits for the address to be confirmed: by the owner's mail scanner opening the link,
  or by the owner following it. *Check:* point 5: confirming takes the token and the password; Better Auth's link is
  off and refuses requests; a reset confirms and ends every session; a second sign-up sends the owner a link.
  *Proof:* `shade/features/visitors/server/visitors.test.ts`: opening Better Auth's link in any spelling confirms
  nothing and sets no cookie, also when its endpoint is reached with a request; the token with a wrong password is
  refused; the owner who never confirmed gets an `exists` email on signing up, resets, is confirmed and signs in, and
  the stranger's password no longer works; a reset ends every session (checked to fail with
  `revokeSessionsOnPasswordReset` off, with `onPasswordReset` off, and with `disabledPaths`, `beforeEmailVerification`
  and `autoSignInAfterVerification: false` taken out); the confirmation link carries its token only in the fragment
  (checked to fail with `?confirm=`); an admin can't confirm by hand, and the link an admin sends is a reset that
  confirms the address once used and shuts the stranger's password out (checked to fail while `emailVerified` was
  accepted). `apps/api/src/routes/visitor-confirm.test.ts` (the real app):
  the stranger is refused at sign-in and `/account/data` stays 401 after the link is opened; the account page's
  request confirms and signs in only with the password, only from the site's origin, only while accounts are on, and
  is limited per address and per link; and the whole flow from the email as SHADE writes it (`sendVisitorMail`,
  caught by the email driver): sign-up, the one link in the email with the token in its fragment, the confirm route
  refusing a wrong password and confirming with the right one.
- **A reset token in a log.** Better Auth's reset link redirects to the site with the token in the query string, so
  the site's proxy logs, its analytics and the browser history keep a token that takes the account over (it is the
  main way back in now, and what admins send). *Check:* point 5: the reset email's link is the site's account page
  with the token in the fragment, which no browser sends; Better Auth's redirect answers 404 (`hooks.before`, and
  SHADE's route); a reset with its token in the query string, which Better Auth would accept, is refused (400); the
  account page takes the fragment, and a legacy `?token=`, off the address bar. *Proof:*
  `shade/features/visitors/server/visitors.test.ts`: the reset email's link is `<site>/account#reset=<token>` with
  nothing in the query string, Better Auth's `GET /reset-password/<token>` answers 404 without a redirect, the token
  posted in the body resets the password, and the `exists` and admin's links are the same, in the visitor's language
  (checked to fail without `resetLink` and without the hook); `apps/api/src/routes/visitor-reset.test.ts` (the real
  app, the email as SHADE writes it): the one link in the email carries the token only in its fragment, the redirect
  answers 404 in any spelling, the reset with the token in the body works once, and an admin's
  `POST /api/visitors/:id/password-link` asks Better Auth for the site's own account page and sends the fragment link
  (403 for an editor without `settings.update`, 404 for an unknown visitor; checked to fail without the fix).
- **What is left:** the owner's own mailbox. Whoever reads it can confirm or reset any account for that address, as
  with every email-based sign-in. A confirmed account whose password the stranger chose can still come about, but
  only with the owner's help: confirming needs the link from the owner's inbox and the stranger's password together,
  so the owner must enter a password the stranger gave them (talked into it, or a link and a password in a phishing
  message), or pass the link on to the stranger. Until the owner resets, the stranger can then sign in and read what
  is kept for the address. SHADE can't tell this from an owner confirming their own account; the confirmation email
  says to ignore it when one didn't create an account, and a reset ends it. Someone can keep an owner from a reset
  link for up to an hour at a time (point 4, accepted). Better Auth's limiter for editors keeps its counts per
  process: it is a second line only, SHADE's is the one that holds. The advisory check reads GitHub; reviewing what
  it finds, and running it before each release until 0046's pipeline does, stays a person's work.

## Revisit
- When a client needs another Better Auth plugin: organisations, an identity provider (the OAuth 2.1 provider
  plugin), SSO. Each gets its own decision and review first.
- When a release's advisory check finds an advisory that touches SHADE's parts.
- When 0046's release pipeline exists: it runs `pnpm advisories:better-auth` and holds the release on a failure.
- When GitHub Actions runs again: it is blocked by billing (October 2026), so the weekly `advisories` job in
  `.github/workflows/ci.yml` doesn't run yet, and the check before each release is the only one. Once it runs, see
  that a failure reaches someone (GitHub's failed-workflow email to the repository's admins).
- When the owner being kept from a reset link (point 4) shows in the audit log for real: a reset only an admin can
  send, or a budget that a used link restores, would be next.
- When a client's frontend can't ask for the password on confirming (a one-click confirmation is wanted): only with a
  confirmation that proves more than a GET, never by switching `/verify-email` back on.
