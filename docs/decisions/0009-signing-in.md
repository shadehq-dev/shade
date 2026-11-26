# 0009 — Signing in: the team, accounts and organisations

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built; organisations (points 21 to 31) in batch M4, 19 November 2026. Changes: [history](history/0009.md).

## Context
A **visitor** is anyone on a client's frontend. A **account** is a visitor who signed in: a customer who books, the host
of one location, a manager. Accounts are never team members. The team runs SHADE in the admin, with roles and permissions
([0010](0010-permissions.md)); accounts sign in on the client's frontend, with a separate auth instance,
cookie and tables, and must never reach the admin. A client's own office host can be team members with a custom role
when the admin is where they work; account roles are for people who work in the client's system on its frontend.

Before old 0053, a plugin's routes for visitors were public only, so a plugin could not tell who was signed in. The
official plugins worked around it (commerce with unguessable order ids, appointments with an HMAC cancel token in a
link), and a frontend wanting "my orders" would have needed its own sign-in, the part of custom software hardest to get
right. Before old 0070, an account was signed in or not; every plugin that needed "host" or "manager" would have built its
own role column and membership query, each a new place to get access control wrong, which core could not see or audit.

Realtime updates reach visitors as Server-Sent Events ([0014](0014-one-event-bus-and-realtime.md) point 11,
`apps/api/src/http/realtime.ts`): SHADE only says "changed, ask again", and the page asks through the route itself, with
its auth and rate limits. Untrusted plugins have them too
([0011](0011-trusted-and-untrusted-plugins.md) point 21.1), because an update carries no data. That does not cover
two-way traffic with little delay: a chat between a visitor and a team member, several people editing one thing, a
live game or a shared whiteboard. A route call per message works but is slow and heavy (0014 point 15).

This is a system inside a system, so its limits are part of the decision: it is for internal tools of small and medium
companies ([0001](0001-what-shade-is.md)), not multi-tenant software sold to many organisations.

**Names** (the glossary, shade-docs `content/1.start/3.glossary.md`): **accounts**, **account roles** in the manifest part
`accounts`, `can`, `accounts.roles.give`, the route auth `'account' | { account: '<ability>' }`, `request.account`, **account routes**, the action
`accounts.roles`, the capability `accounts`, and the **account API** under `/api/v1/account/*`. "Visitor" still means anyone on
the site, signed in or not: the render context's `visitor`, the tree's `visitor` bindings and the content API's
`visitorAccounts` keep the word. What untrusted plugins are is [0011](0011-trusted-and-untrusted-plugins.md); what a
plugin may use is the one capabilities declaration ([0011](0011-trusted-and-untrusted-plugins.md)): the capability
`accounts` (and `http` for the routes). Path routing for `/api/v1/account/*` on a frontend's own domain is any reverse
proxy's job, host-neutral ([0004](0004-an-instance.md)). Rate-limit counters live in Redis;
memberships stay in Postgres ([0007](0007-postgres-and-redis.md)).

One instance runs one business ([0004](0004-an-instance.md)). A product built on it for other
companies (a client portal, a B2B shop, a booking tool for practices) still has customers that are companies with
several people. Today:

- **A scope is one plugin's table.** Appointments' `staff` and `manager` roles are scoped to its own locations
  (`account_roles.scope` and `scope_table`, `inScope`, 0010 points 21 to 24). Each plugin that wants "a role within
  a group" makes its own scope table, and no other plugin can use it.
- **Nothing groups accounts.** A company's three people are three accounts. No plugin can say "this order belongs to
  the company", invite a colleague, or erase what a company owned when it leaves.
- **0010 gives the team the shape already.** A team role is grants with conditions, and the `entries` condition
  filters by the member's groups (0010 point 8). Accounts' roles take the same shape with one condition, `scope`
  (0010 point 9), but there is no account-side group.

Dimitri chose (17 November 2026) option (a): a core part, kept small. Option (b), a plugin, would put scoping and
erasure across plugins in a plugin, which [0002](0002-what-belongs-in-core.md) point 1 keeps in core.

## Decision
### Accounts

1. **Better Auth answers "who is this"; SHADE decides "what may they do".** Better Auth signs in **the team** and
   **users**, as two separate instances with their own tables, cookies, signing keys and paths. A user account never
   reaches the admin. SHADE keeps its own roles, permissions (`can()`, `assertCan`, deny by default), custom roles, API
   tokens, the plugin and system actors and the audit log.
   - **One user account per instance, kept by core.** Sign-in, its security, and privacy's export and erase are core's;
     plugins never keep accounts of their own. A plugin declares roles for users and may keep a profile table keyed to
     the account ([0009](0009-signing-in.md)).
   - **Actions and abilities never cross.** What team members may do are **actions**, checked by `can()` in the admin,
     the admin API, tokens and services. What users may do are **abilities**, checked on user routes and by `inScope`
     ([0009](0009-signing-in.md)). An ability never passes `can()`, and an action never opens a user
     route.
2. **The team** (`shade/features/team/server/auth.ts`).
   - Better Auth 1.7 on its own tables: `auth_users` (its user model: its copy of each member who has a password, by
     the member's id, with the address and name it signs in by and what only it needs, `email_verified`, `image` and
     two-factor's `two_factor_enabled`), `auth_sessions`, `team_credentials` (the `credential` account holds the
     password), `auth_verifications`, `auth_two_factors` and `auth_passkeys`. Who a member is and may be (`role`,
     `active`, `last_login_at`) stays in `team_members`. SHADE's own one-time values (invitation, password and
     email-change links, a session's leave to add a passkey) are in `team_links`, never in Better Auth's tables. Ids
     are uuids. Telemetry is off.
   - Sign-up is off; admins create team members (and invite them with a link that works for a week). Inactive and AI
     accounts get no session, refused like a wrong password. Invitation and password links stop working once the
     address they went to no longer belongs to the member, or an admin sets the member's password.
   - The API's own routes call the team part's sign-in functions (`signInTeamMember`, `readTeamSession`, … in
     `auth-loader.ts`, on an opaque `TeamAuth` handle; batch AU1), add audit entries and forward the session cookie
     (`shade.session_token`, signed with `APP_SECRET`). Only the passkey endpoints are mounted
     (`/api/auth/passkey/*`), because the WebAuthn ceremonies run in the browser. The team signs in with
     `rememberMe: true`.
   - **Two-factor** (TOTP with backup codes) and **passkeys**: team members set them up on the account page; admins can
     reset someone's two-factor, never their own. Passkeys are bound to the host of `SHADE_ADMIN_URL`, which must be the
     address the team uses. Adding one needs the password first, as turning two-factor on does, since a passkey then
     signs in without the password or a code (a session alone, a stolen cookie, must not add one):
     `POST /api/me/passkeys/allow` (`allowPasskeyAddition`) gives the session five minutes, and
     `/api/auth/passkey/generate-register-options` is refused (FORBIDDEN) without it (`assertPasskeyAdditionAllowed`,
     in the API's handler before Better Auth); the leave is used up by the passkey it added.
   - The rules carried from the first hand-written sign-in, and from the Go attempt that was reverted
     ([0003](0003-the-code-and-the-api.md)): every bad sign-in fails the same way and in the same time (a dummy hash for
     unknown accounts); the last active admin is never removed, demoted or deleted, under row locks, also when two are
     demoted at once; changing one's own password ends one's other sessions and keeps the current one.
   - Every new session, however opened, is audited as `team.login`; each failed sign-in (a refused password, a wrong
     two-factor or backup code) as `team.login-failed`, with the address tried and the IP as a keyed hash; turning
     two-factor on or off and adding or removing passkeys as `team.security`.
   - **Signing in again** for one step (`confirmIdentity`, `shade/features/team/server/confirm-identity.ts`): the
     signed-in team member, in person (`assertInPerson`, never a token), gives their password and a second factor they
     set up, a two-factor or backup code or a passkey, never the password alone. It makes or changes no session: the
     password is checked with Better Auth's `verifyPassword`, a code with `verifyTOTP` or `verifyBackupCode` on the
     current session (a backup code is used up), a passkey with Better Auth's own verification, stopped before it makes
     a session by the passkey plugin's `authentication.afterVerification` hook, which only does so for a confirmation of
     that team member's own passkey (`confirmWithPasskey`) and moves its counter on. The step's own service limits and
     audits the attempts. The steps that need it: approving a plugin ([0011](0011-trusted-and-untrusted-plugins.md)
     point 6) or a client's service ([0006](0006-programs-and-shade-desk.md) point 2), downloading a backup
     ([0007](0007-postgres-and-redis.md) point 10), exporting the instance
     ([0007](0007-postgres-and-redis.md) point 11) and exporting the audit log
     ([0018](0018-errors-alerts-and-security-testing.md) point 12).
3. **Users** (`shade/features/accounts/server/auth.ts`): a second Better Auth instance, separate in every way.
   - Its own tables (`user_logins`, its copy of each account by the id of SHADE's `users` row, made with it at sign-up
     and holding `email_verified`; `user_sessions`, `user_accounts`, `user_verifications`), its own cookie
     (`shade_user.*`), its own signing key (derived from `APP_SECRET` with the label `shade:user-auth:`). It is never
     served over HTTP: the public role answers **SHADE's own user API** on a fixed list, in the OpenAPI document
     (`/api/v1/user/session`, `sign-in`, `sign-up`, `sign-out`, `password-reset`, `password-reset/confirm`,
     `account/confirm`, `account/delete`; batch AU1, 18 November 2026), with SHADE's errors (`users.errors.*`), and
     calls the users part's functions on an opaque `UserAuth` handle. No frontend speaks Better Auth's protocol or
     reads its error codes. A user's session never verifies as a team member's, also
     with the cookie renamed, and the other way round. The cookie belongs to the user address's host; only an
     operator's `SHADE_USER_COOKIE_DOMAIN` sets it for a domain instead (the user address's own, so the site's island
     route at a subdomain of it gets it, for a site on a static host, [0016](0016-frontends-and-the-rendering-core.md),
     plan FK1, 18 November 2026); never a domain Better Auth guesses, and never the static host's.
   - Off until an admin switches user accounts on (the Users screen); switching on needs email. While off, the
     endpoints answer 404.
   - Sign-up is open while accounts are on; a user needs a confirmed address to sign in (point 8). Users reset a
     forgotten password by email and can delete their own account (a stale session needs the password). Admins list
     users, correct a name, resend the confirmation, sign a user out, send a link to choose a password, and delete an
     account on request; the audit entry keeps no name or address.
   - Emails go out through the email service in the language of the page the user came from (`linkLanguage`), else the
     site's default, and link back to that page (`back`): a confirmation to the page they signed up on, a reset to the
     page they asked on; `/account` is the fallback. A failed send is logged, never shown to the
     user.
   - The site's account pages are pages of the site, built from the website plugin's starters Sign in, Create account,
     New password and My account, styled and translated in the editor with the header and footer. An interactive part
     reaches the account only through the account action ([0015](0015-pages-are-typed-data.md)): its fixed steps
     call SHADE's own routes under the user API and nothing else. The island runtime reads an email link's token
     (`#confirm=`, `#reset=`) once, takes it off the address bar and gives it only to the step it is for, so neither a
     binding, the state nor the page ever holds it. A frontend in another framework gets the same from
     `@shadestack/render`.
   - CORS sends cookies for the Site URL's origin only, on the user accounts' routes and the plugins' user routes
     ([0009](0009-signing-in.md)); every sign-in route refuses a request from another site, as the
     confirm route does.
4. **Only reviewed parts of Better Auth.** Better Auth's core (email and password, sessions, email confirmation and
   password reset), two-factor and passkeys, nothing else:
   - the team: the plugins `two-factor` (Better Auth's), `passkey` (`@better-auth/passkey`, with its
     `authentication.afterVerification` option for signing in again, point 2), `generic-oauth` (Better Auth's, from
     `better-auth/plugins/generic-oauth`, for the client's identity providers, point 10; loaded with no provider when
     none is set) and `shade-sign-in` (SHADE's own hook that audits a sign-in once two-factor has decided);
   - users: no plugins, only the core.

   `shade/test/features/team/server/auth.test.ts` lists both exactly and fails when a plugin is added or removed
   without updating that list and this record. The `oidc-provider`, `mcp` and `device-authorization` plugins are never
   used: the same test fails when one is loaded, or imported anywhere in SHADE's code. When SHADE must be an identity
   provider for a client's own apps, it uses Better Auth's OAuth 2.1 provider plugin, with its own decision and review
   first. The same goes for any other plugin; organisations, for example, would need
   `requireEmailVerificationOnInvitation: true` (GHSA-fmh4-wcc4-5jm3, which upgrading alone does not fix).

   The core options the advisory check relied on are held by the same test, so switching one on without a plugin is a
   reviewed change too: no social sign-in (`socialProviders`), no session cookie cache (`session.cookieCache`), no
   secondary storage (`secondaryStorage`, also now that every instance has Redis), no account linking for users
   (`account.accountLinking`) and for the team only an identity provider's account linked by an address SHADE's rule
   proved (point 10: no provider trusted by name, never another address, no provider tokens kept,
   `updateAccountOnSignIn: false`), no changing the address (`user.changeEmail`), rate-limit records never in the database
   (`rateLimit.storage`), Better Auth's limiter off for users; passkeys checked against the admin's own origin
   (`origin`, never the request's) without promising user verification (`userVerification` not `required`), one
   `passkey()` plugin per team instance; sign-up off for the team (`disableSignUp`); for users a confirmed address
   (`requireEmailVerification`), Better Auth's `/verify-email` off with `beforeEmailVerification` refusing it, no
   sign-in on confirming (`autoSignInAfterVerification: false`), a reset that confirms (`onPasswordReset`) and ends
   every session (`revokeSessionsOnPasswordReset`), and Better Auth's reset redirect `GET /reset-password/:token`
   refused (`hooks.before`, which only throws).
5. **Better Auth never decides permissions, and only three files import it** (and one test). Its admin, organisation, API key and
   access-control plugins are not used for permissions.

   | File | Imports |
   | --- | --- |
   | `shade/features/team/server/auth.ts` | `better-auth` (`betterAuth`; the types `Auth`, `BetterAuthOptions` and `BetterAuthPlugin`, which name the team's instance inside this file only: everything else gets an opaque handle), `better-auth/adapters/drizzle`, `better-auth/api` (`APIError`, `createAuthMiddleware`), `better-auth/plugins` (`twoFactor`), `better-auth/crypto` (`symmetricDecrypt`, `symmetricEncrypt` and the type `SecretConfig`, to encrypt two-factor secrets again when `APP_SECRET` is rotated, [0007](0007-postgres-and-redis.md) point 12), `@better-auth/passkey` |
   | `shade/features/accounts/server/auth.ts` | `better-auth`, `better-auth/adapters/drizzle`, `better-auth/api` (`APIError`, `createAuthMiddleware`, to refuse the reset redirect; `isAPIError`), `better-auth/crypto` (`verifyJWT`, to read a confirmation link's token) |
   | `shade/features/team/admin/composables/usePasskeys.ts` | `better-auth/client`, `@better-auth/passkey/client` (the WebAuthn ceremonies run in the browser) |
   | `shade/test/features/team/server/secrets-rotation.test.ts` | `better-auth/crypto` (`symmetricDecrypt`, `symmetricEncrypt`): a test, writing two-factor values as Better Auth did before versioned secrets and reading them back |

   The test lists each import by module and name and fails on any other import anywhere in `shade/`, `apps/`,
   `packages/`, `e2e/` and `scripts/` (imports, re-exports, `import()`, `require()` and type imports, in TypeScript,
   JavaScript, Vue, Svelte and Astro files), and checks that this record names every file and module above. Everything
   else asks those files, through each part's `auth-loader.ts` and an opaque handle (`TeamAuth`, `UserAuth`): the
   team's services tell a refusal from a failure with SHADE's `AuthRefusal`, plugins get the user from
   `resolveUserSession`, the user routes sign in with `signInUser` and confirm an address with `confirmUserAddress`. No
   Better Auth type reaches another file or a published declaration. Errors that are not Better Auth's own refusals (a
   password that cannot be checked, a database that is down) go to the API's error handler and into the error log
   ([0018](0018-errors-alerts-and-security-testing.md)).

   **Its tables stay behind one module per part** (batch AU1): only `auth.ts` (Better Auth itself) and `auth-store.ts`
   (SHADE's own reads and writes: setting a password, ending sessions, two-factor's state, purging) use Better Auth's
   tables, which the same test holds. Replacing Better Auth touches those files and one migration.
6. **Pinned and watched.** `better-auth` and `@better-auth/passkey` are pinned to exactly 1.7.26 (`shade/package.json`),
   the other Better Auth packages with them. The test checks every `package.json`, that the lockfile resolves every
   Better Auth package to that version, and that `REVIEWED_VERSION` is the version of this record's advisory check:
   changing the version fails it until the check is done again and recorded here and in the release notes. A version
   younger than the week the lockfile waits (`minimumReleaseAge`) is taken only with Dimitri's approval, for that
   version only (`minimumReleaseAgeExclude` in `pnpm-workspace.yaml`), after checking it was published from Better
   Auth's own release workflow (npm provenance); the exclusion goes once the week is over.
   - Before each release, the release steps ([0005](0005-releases-docs-and-the-native-flake.md)) check Better Auth's GitHub
     security advisories against the installed versions and the plugins in use, on both lists: the repository's
     (`github.com/better-auth/better-auth/security/advisories`) and the GitHub Advisory Database's (npm, `better-auth`
     and `@better-auth/*`). `pnpm advisories:better-auth` (`scripts/better-auth-advisories.mjs`) reads both, keeps the
     advisories that cover a version in the lockfile (the core and adapters included) and fails on any this record does
     not name; an advisory that names no package counts as covering `better-auth`, so it fails the check rather than
     being dropped. CI runs it weekly and by hand (the `advisories` job in `.github/workflows/ci.yml`, with
     `GITHUB_TOKEN`).
   - Reviewing each advisory stays a person's work. The check is recorded here (*The advisory check*) and in the release
     notes: the date, the version, each advisory that covers it and why it does or does not touch SHADE. An advisory
     that touches SHADE's parts holds the release until Better Auth is upgraded or the advisory's workaround is in place.
7. **SHADE's own limits stay in front.** SHADE's rate limits on signing in and signing up run before Better Auth sees
   the request, so a bypass in Better Auth's limiter doesn't open sign-in. Better Auth's limiter is off for users and
   stays behind SHADE's for the team (in each process's memory; it only sees the passkey endpoints; its
   `secondaryStorage` stays off).
   - Counted per address: an IPv4 address as it is; an IPv6 address by its /64 network; an IPv4-mapped IPv6 address as
     the IPv4 address it carries, in either spelling (`::ffff:203.0.113.7`, `::ffff:cb00:7107`), so one client never has
     two budgets (`rateLimitSubject`, `apps/api/src/http/client-ip.ts`).
   - **Behind a static host**, the address is the visitor's, not the host's. A site on Cloudflare or Netlify that forwards
     the user API on its own domain reaches it through its proxy, from the host's addresses, so without this every visitor would share one
     budget. With `SHADE_PROXY_SECRET` set (at least 32 characters, read only in `config.ts`), a request that carries
     the same secret in `X-Shade-Proxy-Secret` (compared in constant time) names its visitor in `X-Shade-Client-Ip`, one
     address (`proxiedClientIp`, same file). Without the setting, or with a wrong or missing secret, both headers are
     ignored and the address is read from `X-Forwarded-For` past the instance's own proxies (a wrong secret is said once
     per process in the log). The forwarding code is one for both hosts (`@shadestack/client/forward`): the Cloudflare
     Worker (`@shadestack/cloudflare`, forwarding only when `USER_API_URL` switches it on), which writes the
     address from `CF-Connecting-IP`, and a Netlify Edge Function the site's build writes to
     `.netlify/v1/edge-functions/` in the site's root, outside the published folder, taking the address from Netlify's
     `context.ip` and replacing the proxy rules in `_redirects`. Each reads the secret from the host's environment at
     runtime (the Worker's, `Netlify.env`), never from a file, sends it to the user API only and drops both
     headers when a visitor sends them; plugins never see the secret header (shade-docs:
     `content/2.run/3.static-hosts.md`).
   - Each attempt counted in one atomic step (one script on Redis), so a burst at once never passes the limit (the flaw
     of GHSA-44jh-23m7-hpcf in Better Auth's database-backed limiter). The endpoint is read from the path as a router
     would match it (repeated slashes as one, any case), so another spelling of `sign-in` never gets a budget of its own
     (`teamAuthPath`, `userAuthAction`).
   - And per account, however many addresses ask, because a /48 holds 65,536 /64s (see the numbers). The reset links'
     budget is separate, so sign-up and resend requests, which anyone can send for any address, never keep the owner
     from choosing a password. For users SHADE's limiter is the only one, so a request for these actions without an
     email address is refused before Better Auth sees it.
   - Accepted: anyone can use up one account's budget and keep its owner from signing in for a quarter hour, or from a
     reset link for up to an hour. It only delays: the attacker must keep asking, never gets the link, each refusal is
     audited (`protection.rate-limited`), and an admin can still send the owner a link to choose a password, which no
     user budget limits.
   - The counters live in Redis, on the counters port ([0007](0007-postgres-and-redis.md)
     point 3), shared by every container. A Redis restart resets counters; the per-account limits and the audit of
     refusals still hold.
   - Sign-in fails closed: while Redis does not answer, every limited sign-in step and user auth action (signing in, the
     code step, passkeys, links) is refused with 503 (`UNAVAILABLE`) before Better Auth sees it, and recorded in the
     error log. Nobody signs in while Redis is down; that is the price of a limit nobody can switch off by taking Redis
     down.
8. **A user's address is confirmed by its owner, not by a link.** User sign-up is open, so someone could sign up
   first with another person's address and a password of their own (pre-account hijacking). Once that address is
   confirmed they could sign in and download everything kept for it (`/api/v1/user/account/data`: form submissions,
   orders, bookings, also from before the account). A GET of a link proves nothing: a mail scanner (Outlook Safe Links,
   a company's gateway) opens it without the owner. So:
   - confirming takes the link's token **and** the password the account was made with: the token proves the mailbox,
     the password that this is the account its owner made. The email's link leads to the site's account page with the
     token in the fragment (`#confirm=<token>`, `confirmationLink`: a browser never sends a fragment, so the token stays
     out of logs and analytics); the page reads it, takes it off the address bar, asks for the password and posts both
     to `POST /api/v1/user/account/confirm` (`confirmUserAddress`). That route checks the site's origin, parses its
     input, is limited (10 per address a minute, 10 per link a quarter hour), audits `users.confirm`, and signs in.
     A link carries the account it was sent to (Better Auth's `userId`): `confirmUserAddress` checks it before the
     password, so a link for an earlier account with the same address is refused as a link that no longer works, not
     as a wrong password; a change-of-address link is refused too;
   - Better Auth's `GET /verify-email` is off (`disabledPaths`, and SHADE's route answers 404 for any spelling of it;
     `disabledPaths` compares whole paths, so it can't name a path with a token in it, which is why the reset redirect
     is refused by `hooks.before` instead) and refuses any request that reaches it anyway (`beforeEmailVerification`);
     confirming never signs in by itself;
   - a password reset proves the mailbox, so it confirms the address (`onPasswordReset`, audited as `users.confirm`)
     and ends every session of the account (`revokeSessionsOnPasswordReset`);
   - the reset email's link is the site's account page with the token in the fragment (`#reset=<token>`, `resetLink`),
     for every reset email (asked for, `exists`, sent by an admin); the page posts it in the body with the new password
     to `POST /api/v1/user/password-reset/confirm`, which reads the token from the body only. Better Auth's own
     `GET /reset-password/:token`, which would put the token in the query string, is never served (`hooks.before`
     refuses it should anything reach it). The account page also takes a `?token=` off the address bar on load;
   - signing up with an address that has an account gets the same answer as a new one and sends the address a link to
     choose a password (`onExistingUserSignUp`, the `exists` email);
   - an admin never confirms an address by hand: that would confirm whatever password the account has. The Users
     screen's **Send a link to choose a password** sends Better Auth's reset email instead
     (`POST /api/users/:id/password-link`, `sendUserPasswordLink`, audited as `users.password-link`).
     `PATCH /api/users/:id` takes only the name and refuses `emailVerified`.

   The data export (`exportOwnPersonalData`) asks only for a confirmed address: with the above, only the owner gets one.
   User roles go only to confirmed accounts ([0009](0009-signing-in.md)).
9. **Password hashing has a limit.** The team and users share the process's places (`PASSWORD_HASH_CONCURRENCY`, 2 by
   default; a hash takes about 128 MiB) but wait in lines of their own, and a freed place goes to the team's line
   first, so a flood of user sign-ins never keeps a team member out for longer than one hash. Each line holds at most 50
   (`PASSWORD_HASH_LINE`) and none waits longer than 10 seconds; past either the request fails with 503 (`UNAVAILABLE`,
   recorded in the error log), never as a wrong password. Hashes are SHADE's scrypt format (`crypto.ts`, plugged into
   Better Auth).
10. **Team sign-in through the client's identity provider** (OpenID Connect; Dimitri, 14 November 2026, providers
    widened to three in the G1 triage of 18–19 November 2026; built in batch KA4). An instance may let its team sign in
    with the client's own Microsoft Entra ID, Google Workspace or Keycloak, through Better Auth's `generic-oauth` plugin
    on the team's instance only; users keep their own sign-in (point 3). `@better-auth/sso` is not used: one client per
    instance means one tenant and a provider or two, so SAML, providers per organisation and routing by domain bring
    nothing.
    - 10.1. **The operator sets it in the environment**, read only by the API's `config.ts`: a provider is on when its
      client id is set (`SHADE_OIDC_MICROSOFT_*` with the tenant's GUID, `SHADE_OIDC_GOOGLE_*`, `SHADE_OIDC_KEYCLOAK_*`
      with the realm's issuer), at most one of each, any of them together, and `SHADE_OIDC_DOMAINS`, the email domains
      the team signs in with, is required with any. A setting given in part, a tenant that isn't a GUID or an issuer that
      isn't https refuses to start. The Team screen shows them to admins, with each redirect address, and nobody can change them there: who may sign in is a security boundary,
      and an admin who could change the tenant or the domains could leave a way in that outlives their removal (as with
      the limits, [0004](0004-an-instance.md) point 15).
    - 10.2. **The ID token is always verified** against the keys the provider publishes: signature, issuer, audience,
      expiry and the nonce, with PKCE and state, all Better Auth's (`requireIdTokenVerification`; while a provider's keys
      can't be read, its sign-in fails and signs nobody in). Only `openid email profile` is asked for, and the provider's tokens are not kept.
      Microsoft is pinned to the client's tenant by its issuer and its `tid`; for Microsoft only the ID token's claims
      are read, never Graph.
    - 10.3. **Nobody is created this way.** The provider's address (its `email` claim, never a display name or UPN) must
      be in an allowed domain and proved by SHADE's rule: Microsoft's tenant, Google's `email_verified` with a hosted
      domain (`hd`) equal to the address's, Keycloak's `email_verified`. It must be the current address of an active
      team member who isn't an AI account, checked on the first link and on every sign-in after (`validateUserInfo`, so a
      refused sign-in writes nothing). The first sign-in links the provider's account (`oid` for Microsoft, `sub` for the
      others); later sign-ins go by the link. Changing a member's address, or making them an AI account, removes their
      links. A member who was invited and has no password yet may sign in this way, which accepts the invitation.
    - 10.4. **Refused like a wrong password**: back to the sign-in page with one message, audited as
      `team.login-failed` (`method: oidc`, with the provider). A sign-in is `team.login` with `method: oidc`. The start
      and the provider's answer each count against the team's sign-in budget (point 7).
    - 10.5. **The provider's two-factor counts.** SHADE asks no code after a provider's sign-in; requiring MFA at the
      provider is the operator's job, and the docs say so. SHADE's two-factor stays for password sign-in.
    - 10.6. **Only SHADE's start route and the provider's answer (`/callback/<provider>`) are reachable.** Better Auth's
      `/sign-in/social` is not served, and signing in with an ID token the browser sends is refused there as well.
      Signing out of SHADE does not sign the person out of the provider, and sign-ins the provider starts are refused.
    - 10.7. **`SHADE_OIDC_REQUIRED`**: team members other than admins sign in through a provider only. Their password,
      code and passkey sign-ins are refused (a right password is told to use the provider), they get no reset links,
      and they need no invitation. Admins keep a password and a second factor, for an outage at the provider and for
      signing in again for one step (point 2).
    - 10.8. **Turning someone off at the provider doesn't end their SHADE sessions** (they last up to 14 days).
      Deactivate them in SHADE as well; the docs say so.

### The numbers

| What | Value | Where |
| --- | --- | --- |
| The team's password sign-in | 10 per address per 15 minutes, and 20 per account | `signInLimit`, `accountLimit` (`controllers/auth.ts`); `LIMITS.teamSignIn`, `teamSignInAccount` (`apps/api/src/http/limits.ts`) |
| The team's code step, passkey sign-in (each endpoint), reset and confirmation links | 10 per address per 15 minutes; reset emails also 3 per account an hour | `signInLimit`, `accountLimit`; `LIMITS.teamResetAccount` |
| The team's sign-in through an identity provider: the start and the provider's answer (point 10) | 10 per address per 15 minutes each | `auth.oidc`, `auth.oidc-callback` (`controllers/auth.ts`) |
| Users' Better Auth actions (sign-in, sign-up, reset …) | 10 per address per minute, each action its own budget | `user.auth.<action>` (`controllers/users.ts`, `LIMITS.userAuthWrite`) |
| Users' sign-in per account | 20 per 15 minutes | `user.auth.sign-in-account` (`ACCOUNT_LIMITS`) |
| Sign-up and confirmation emails to one user address | 3 an hour, together | `user.auth.email-account` (`ACCOUNT_LIMITS`) |
| Reset links to one user address | 3 an hour, a budget of their own | `user.auth.reset-account` (`ACCOUNT_LIMITS`) |
| Confirming a user's address | 10 per address per minute, and 10 per link a quarter hour | `user.account.confirm`, `user.account.confirm-link` (`LIMITS.userConfirm`, `userConfirmLink`) |
| Users reading their session | 120 per address per minute | `user.auth.read` |
| What an address is | IPv4 as it is, IPv6 by its /64, IPv4-mapped IPv6 as its IPv4; behind a static host, the visitor its proxy names with the secret | `rateLimitSubject`, `proxiedClientIp` |
| Emails a user's inbox gets from requests | at most 6 an hour (3 sign-up and confirmation, 3 reset) | `ACCOUNT_LIMITS` |
| Password hashes at once, and waiting | 2 places; 50 per line, 10 seconds each, then 503 | `PASSWORD_HASH_CONCURRENCY`, `PASSWORD_HASH_LINE` (`crypto.ts`) |
| The proxy secret | at least 32 characters | `SHADE_PROXY_SECRET` (`config.ts`) |
| The pinned and reviewed version | `better-auth` and `@better-auth/passkey` 1.7.26 | `shade/package.json`, `REVIEWED_VERSION` |
11. **One account per instance, kept by core**: Better Auth's second instance, separate from the team's in every way
   (tables `accounts`, Better Auth's own `account_logins`, `account_sessions`, `account_credentials` and `account_verifications`; cookie
   `shade_account.*`; its own signing key derived from APP_SECRET, label `shade:account-auth:`; reached only through SHADE's
   own sign-in routes on the public role, `/api/v1/account/session`, `sign-in` …, [0009](0009-signing-in.md)
   point 3). A
   account's session never verifies as a team member's. Sign-in, its security, and privacy's find, export and erase are
   core's for every plugin; no plugin keeps accounts of its own. How Better Auth is kept within bounds is
   [0010](0010-permissions.md).
12. **Off until an admin switches them on** on the Accounts screen; switching on needs email. While off the endpoints
   answer 404. Accounts confirm their address with the link's token and their password before they can sign in
   ([0010](0010-permissions.md)); password reset by email; an account can export
   (`/api/v1/account/account/data`, confirmed address only) and delete their own account. Admins list accounts and delete an
   account on request; the audit entry keeps no name or address. The rate limits are `account.auth.*` and
   `account.account.*`.
13. **Emails** (confirmation, reset, existing account) go out in the language of the page the account came from, or the
   site's default language (`linkLanguage`), through the email service ([0013](0013-capabilities-shade-gives-plugins.md));
   a failed send is logged, never shown to the account.

### Account routes
14. **The auth kind `'account'`** is served only on `/api/v1/account/<plugin>/…`; that dispatcher accepts `public` and
   `account`, and the admin mount (`/api/plugins`) answers 404 for it, so an account's session never reaches the admin. The
   dispatcher reads the session (`resolveAccountSession`); accounts must be on and the address confirmed, otherwise
   401. The account reaches the handler as `request.account` (`{ id, email, roles }`). An account is not an actor and holds no
   permissions: `ctx.actor` is the plugin's own actor, with what its `uses` lists
   ([0011](0011-trusted-and-untrusted-plugins.md)). Answers are `no-store`. Account GET routes must not change anything.
   The account API has two kinds of plugin route: calls, and sockets (0014 point 15), a route that upgrades to a WebSocket,
   with the same auth choices, checked as a call before the upgrade is accepted.
15. **Data that belongs to an account.** The SDK has `accountReference(name)` (a column referring to an account, on delete
   cascade; a team member's column is `teamMemberReference`) and `ownedBy(column, account)`: the where-clause for "only
   this account's rows". With `request.account` it matches the account's id; with `{ email }` (a personal data source's
   `find` and `erase`) the account with that address. Without an account it throws UNAUTHORIZED instead of matching every
   row. A plugin table with a foreign key to accounts must be listed in an erasing `personalData` source, or the
   plugin does not load (privacy's `registerAccountTable`). An account's id kept in a plain column, without the foreign
   key, cannot be told apart from any other value: that is the plugin's own fault, and the plugins guide says so.
   A person met before or beside an account is a contact, referred to with `contactReference` (on delete restrict)
   and linked to an account only by a confirmed address ([0002](0002-what-belongs-in-core.md) point 24),
   under the same loader rule (privacy's `registerContactTable`); an account route reads its account's rows of a contact with
   `ownedByContact`. Rows an organisation owns refer to it with `organisationReference`, under the same
   loader rule (points 26 and 27).
16. **A profile table, keyed to the account** (built 18 November 2026, batch C12; commerce's delivery address is its
   first account). `accounts.profile: { table, column }`: a plugin may keep one table of what it knows about an account (a
   delivery address, a member number), one row per account. The loader (`shade/features/accounts/server/manifest.ts`)
   refuses a profile whose `table` (its SQL name) is not in the plugin's `db.tables`, whose `column` is not a foreign
   key to the account (`accountReference`), unique and not null, or whose table refers to accounts through another column
   too. Core finds and exports the row with the account's data and erases it with the account (the account data kind
   `account-profiles`, `shade/features/accounts/server/profiles.ts`; the row also goes with the account, on delete cascade),
   so the plugin lists the table in no `personalData` source of its own. It holds the plugin's own fields only, never
   sign-in data; the plugin reads and writes it with `ownedBy` on account routes. A profile is the account's only: what a
   plugin keeps about a person without an account refers to their contact instead
   ([0002](0002-what-belongs-in-core.md) point 24), and what an organisation owns refers to the organisation
   (point 26), never a profile.
17. **Rate limits.** What a route may count by is fixed per auth kind: a public route per `ip` only; an account route per
   `ip` or `account`; session and token routes per `ip` or `token`. `limit` is a whole number of at least 1, `windowMs`
   at least 1000; the loader refuses anything else.
   - Account routes get 60 a minute per account (`DEFAULT_USER_RATE_LIMIT`) unless they declare one, counted after the
     session is read.
   - Every account route is also limited to 300 a minute per IP (`USER_ROUTE_IP_LIMIT`, counted under
     `<plugin>:<METHOD> <path>:ip`) before the session is read, so requests without a session, or with a new forged
     cookie each time, cannot make the API read sessions endlessly. Any other limit is counted before the session is
     read.
   - Public routes of trusted plugins must declare a limit, as untrusted plugins' already must.
   - The counters are in Redis; while Redis is down every limited request gets 503, never let through uncounted
     ([0007](0007-postgres-and-redis.md)).
18. **Cookies and CSRF.**
   - The Site URL's origin ([0016](0016-frontends-and-the-rendering-core.md)) is the only one trusted with an account's
     session: credentialed CORS on the accounts' endpoints and the plugins' account routes, for that origin only.
     Other frontends may call public routes, never with the cookie. The plugins' public routes also take credentialed
     calls from that origin, for the plugins' starter components: a page's route call sends the cookie whatever the
     route ([0015](0015-pages-are-typed-data.md)), and a public route never reads it. Preflights are matched
     against the route the browser asks to call.
   - Any method but GET and HEAD needs an `Origin` header that is the site's (403 otherwise, also without one).
   - `Sec-Fetch-Site: cross-site` is refused on every method (403): the cookie is SameSite=Lax and rides along on
     another site's link or redirect. Same-site requests and callers that send no such header (servers) pass.
   - Both checks run before the session is read.
   - An `idempotent` account route keeps its keys per account.
   - Frontends reach the account API on their own domain through path routing for `/api/v1/account/*` (any reverse proxy),
     which keeps the session cookie first-party. A frontend on a domain that is neither the site's nor a subdomain of
     it goes through that routing.
19. **The client and the OpenAPI document.** `callAccountRoute(plugin, path, options)` in `@shadestack/client`
   (`@shadestack/client/account`) sends credentials and throws `ShadeApiError` for a refusal; it refuses a path that
   could leave the plugin's routes once a browser resolves it (`..`, `%2e%2e`, a backslash or `%5c` in any case, `?`
   or `#`). A frontend server finds the account API at `SHADE_ACCOUNT_URL`. The public and account routes of enabled trusted
   plugins loaded at start are in the OpenAPI document (untrusted plugins' routes stay out), one tag per plugin, under
   the `Account` tag's routes and the `accountSession` scheme, each with its own `doc` when it gives one. The document is
   kept until a plugin switches. It is served once start-up is done (a plugin load that fails stops start-up); in
   maintenance mode, with no plugins loaded, it describes core's routes
   ([0004](0004-an-instance.md) point 14).
20. **Personal content renders on the server**: a frontend shows an account's own data through account routes and server
    islands ([0016](0016-frontends-and-the-rendering-core.md)), never built into a static page. Account sessions live on
    the frontend's server and the account routes, never on the team's side (old 0014).

### Account roles
21. **An organisation is a group of accounts, kept by core's accounts part.** It has a name and members. It is a
   customer company of the instance's business, not a business of its own.
22. **Never tenancy.** One instance is one business, one database and one admin. Organisations get no admin, no
   settings, no content, no plugins, no domain and no data of their own outside plugins' tables. The team sees every
   organisation. A product that needs separate businesses runs an instance each (0004).
23. **Membership: three places.** A member is `owner`, `manager` or `member`, in that rank.
   1. An **owner** may do everything: invite, remove and change anyone's place, rename the organisation and delete it.
   2. A **manager** invites and removes members, and nothing above that: never an owner or another manager, never a
      change of place to manager or owner, never deleting the organisation.
   3. A **member** belongs.
   4. An organisation always has an owner. The last owner can't leave or be removed; they make someone else owner
      first.
   5. When the last owner's account is deleted or erased, the next in rank becomes owner in the same step: the
      longest-standing manager, else the longest-standing member. Only when no one is left is the organisation deleted
      with what it owns (point 27).
   6. An account may belong to several organisations. Memberships are personal data of the account: found, exported
      and erased with it, as account role memberships are (0010 point 21).
24. **Invites by email.** An invite is a membership waiting for an accepted address: an owner or a manager (or the
   team) names an email and a place (a manager invites members only); core sends the link through notify; it lasts 7 days and can be withdrawn. Accepting needs an
   account with that address, confirmed, or signing up with it. The answer to an invite never says whether the address
   has an account. Invites are rate limited per organisation and per inviter.
25. **One scope kind of core's own: `organisation`.** Beside a plugin's own scope tables (0010 point 22), an account role
   may declare `scope: 'organisation'`. A membership of such a role names an organisation the account belongs to;
   leaving the organisation ends it. `inScope` matches it as any scope. The rules of 0010 stay: one ability, one scope
   kind, no nesting, no roles across plugins. Places give no plugin's abilities: they govern membership only. A plugin's
   role per organisation is given there by its owners, or its owners and managers, only where the plugin says so
   (`givenByRank: 'owner' | 'manager'`), to the organisation's members, never to themselves; the team gives it too, to a
   member. (`accounts.roles.give` stays the way a role's own members give lower roles.)
26. **Data owned by an organisation.** The SDK gets `organisationReference(name)`, a column referring to an
   organisation (on delete cascade), and `ownedBy` grows its twin, `ownedByOrganisation(column, account, ability)`: the
   rows of the organisations the account belongs to where its role per organisation gives the ability (with `{ email }`,
   those of every organisation of that address, for a person's export). It is its own function, not `conditionsOf`,
   which stays the team's `entries` condition of 0010: the two sides stay apart. A row the law keeps (an order) uses
   `organisationReference(name, { keep: true })`: the column becomes null when the organisation is deleted, and the row
   copies what it must still say (the organisation's name).
27. **Erasure.** A plugin table with a cascading `organisationReference` must be in a personal data source's tables, or
   the plugin does not load, as for `accountReference` (point 15): the source finds the rows for a person and says
   they are the organisation's (`keepReason`), or erases them. Deleting an organisation first says what goes (its
   members, invitations and each plugin's rows), then every member leaves (ending their roles there), and its rows go
   with it on delete cascade. Erasing a person erases their memberships and what they own themselves, never what their
   organisation owns.
28. **The admin.** The Accounts screen gets Organisations: members, invites and what each plugin keeps for an
   organisation, as panels ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 27). The team's actions are
   `accounts.organisations.read` and `accounts.organisations.manage`, with classes as 0010 gives them.
29. **Organisations and contacts.** A contact is a person before or beside an account
   ([0002](0002-what-belongs-in-core.md) point 24); an organisation groups accounts. An organisation holds no
   contacts. An invite names an email address; once accepted, it is the account that is a member.
30. **Accounts and the team never cross.** Organisations are to accounts what team groups are to team members, and they stay
    apart: an account can't hold a team action, a team member is no organisation member (0009).
31. **Built with its accounts.** First an `organisation-probe` fixture following a client portal's flow, then a second,
    official plugin. It stays experimental until that second account adopts it (Q4).

## The advisory check (19 October, 5, 12 and 26 November 2026)
Each check is done with `pnpm advisories:better-auth` and by hand, on both lists. The latest one is for the pinned
version. Where the two lists give different fixed versions, both are given (repository / Advisory Database).

### 19 October 2026: 1.7.10
Against `1.7.10`, on the repository's advisory list (37 advisories) and the GitHub Advisory Database (24 for the Better
Auth packages in the lockfile). The same day's check against 1.7.6, the version before, found four that covered it;
1.7.10 fixes three of them.

| Advisory | What | Fixed in | SHADE on 1.7.10 |
| --- | --- | --- | --- |
| GHSA-fmh4-wcc4-5jm3 | Organisation invitations accepted by an unconfirmed account | needs `requireEmailVerificationOnInvitation` | **Covers it** (no fixed version), but only with the organisation plugin: not used (point 4 names the setting for later) |
| GHSA-44jh-23m7-hpcf (September, low) | Database-backed rate limits on PostgreSQL exceeded under concurrency (`better-auth`, `@better-auth/drizzle-adapter`) | 1.7.7 | Past it; Better Auth's limiter is in memory (the team) or off (users), and SHADE's counts each attempt in one atomic step |
| GHSA-965c-763c-88jm (September, critical) | OAuth state accepted as a magic link token | 1.7.7 | Past it; no magic link, no social or generic OAuth |
| GHSA-r4xp-prcw-77qf (September) | OAuth Proxy accepts a forged profile | 1.7.7 | Past it; the plugin is not used |
| GHSA-xg6x-h9c9-2m83 (April) | Two-factor skipped through the session cookie cache | 1.4.6 / 1.4.9 | Past it; no cookie cache either |
| GHSA-p6v2-xcpg-h6xw (May) | The limiter keys IPv6 addresses one by one | 1.4.17 | Past it; SHADE's limiter in front, by /64 |
| GHSA-qq9h-g4jm-xgf3 (June) | Pre-account hijacking after magic link or email OTP sign-in | 1.6.22, 1.7.0-beta.10 | Past it; no magic link or email OTP. Users' own case: point 8 |
| GHSA-g38m-r43w-p2q7 (May) | OAuth sign-in links to an account registered in advance | 1.6.11, 1.7.0-beta.4 | Past it; no social sign-in |
| GHSA-2vg6-77g8-24mp (May) | Deleted users stay signed in with secondary storage | 1.6.11 | Past it; no secondary storage |
| GHSA-wxw3-q3m9-c3jr (May) | OAuth state in a cookie accepted forged | 1.6.2 | Past it; no OAuth |
| GHSA-pw9m-5jxm-xr6h, GHSA-9h47-pqcx-hjr4, GHSA-86j7-9j95-vpqj | OIDC provider and MCP plugins: refresh tokens without the secret, plain PKCE and `alg=none`, `javascript:` redirect URIs | 1.6.11–1.6.13, 1.7.0-beta.4 | Past them; never used (point 4) |
| GHSA-cq3f-vc6p-68fh, GHSA-q84f-53jg-9ppm | Device authorisation: anyone approves, the approval doesn't show the client | 1.6.11, 1.7.0-rc.3 | Past them; never used |
| GHSA-392p-2q2v-4372, GHSA-7w99-5wm4-3g79, GHSA-p2fr-6hmx-4528, GHSA-xr8f-h2gw-9xh6 | `@better-auth/oauth-provider` | up to 1.7.0-beta.4 | Not installed |
| `@better-auth/sso`, `@better-auth/scim`, `@better-auth/stripe` (eight in 2026) | SSO, SCIM and Stripe plugins | — | Not installed |

In the reviewed parts of 1.7.10: `onAPIError.onError` is awaited and what it throws is only logged (1.7.9), so the
users' failures on the server's side reach the error log through `handleUserAuth`; a password reset spends its token
only with the new password saved and ends the sessions before writing it, `onPasswordReset` still after (1.7.8); the
Drizzle adapter's database-backed rate limits hold under concurrency (1.7.7); prefixed cookies are always `Secure`.
`hooks.before` still sees `/reset-password/:token`, `disabledPaths` and `beforeEmailVerification` work as before, and
other spellings of `sign-in` still answer 404.

### 5 November 2026: 1.7.14
Against `1.7.14`, on the repository's advisory list (49 advisories) and the GitHub Advisory Database (28 for the Better
Auth packages in the lockfile): 11 cover it, GHSA-fmh4-wcc4-5jm3 (above) and ten published on 3 November 2026, all
fixed in 1.7.16 (3 November 2026). 1.7.16 and 1.7.17 were younger than the week the lockfile waits; none of the ten
touches the parts SHADE uses, so SHADE took 1.7.14 first.

| Advisory | What | Fixed in | SHADE on 1.7.14 |
| --- | --- | --- | --- |
| GHSA-4wq4-2ppv-q3hg (critical) | The `@better-auth/expo` plugin's authorization proxy signs a value it did not issue with the secret; wildcard trusted origins match too much | 1.7.16 | **Covers it**, but only with the `expo()` plugin: not installed. Users' trusted origin is the Site URL's exact origin, no wildcard |
| GHSA-q747-mqgr-4gh7 (high) | The phone number plugin saves a number before it is verified; phone codes share a namespace | 1.7.16 | **Covers it**, but only with the phone number plugin: not used (point 4) |
| GHSA-fvxx-76fc-893x | Revoked sessions stay valid with secondary storage, or with the cookie cache on passkey registration and two-factor enrolment | 1.7.16 | **Covers it** (`better-auth`, `@better-auth/passkey`), but only with `secondaryStorage` or `session.cookieCache`: neither is on, held by the core options test. A revoked session is gone from Postgres and every request reads it there |
| GHSA-gv75-j3v8-3crm (low) | Passkeys checked against the request's origin, and `userVerification: "required"` not enforced | 1.7.16 | **Covers it**, but not SHADE's case: the team's passkeys set `origin` to the admin's own (`SHADE_ADMIN_URL`), which 1.7.14 uses before the request's, and keep the default `preferred`. Held by the core options test |
| GHSA-hwq2-v29r-p69r | Email change links stay valid after the old address changes hands | 1.7.16 | **Covers it**, but only with `user.changeEmail`: off for the team and users, held by the core options test. SHADE's confirmation refuses a change link (`confirmUserAddress`) and needs the account's password |
| GHSA-2f9c-7xj7-gh55 | The email OTP plugin's attempt limit can be raced; change codes loosely bound; lookups on accent-insensitive collations | 1.7.16 | **Covers it**, but only with the `emailOTP()` plugin: not used. Postgres compares addresses exactly, and a reset email goes to the account's own address |
| GHSA-9hm7-xhfp-cx58 | OAuth sign-in reads a string `email_verified` of `"false"` as verified | 1.7.16 | **Covers it**, but only with social or generic OAuth sign-in: none (`socialProviders`, held by the test) |
| GHSA-c85h-5mrr-mgx4 | Organisation admins invite an owner with a padded role name | 1.7.16 | **Covers it**, but only with the organisation plugin: not used |
| GHSA-g95c-wqvr-8c3j | The admin plugin's `update-user` changes a phone number with `user:update` alone | 1.7.16 | **Covers it**, but only with the admin and phone number plugins: neither is used |
| GHSA-48c2-w96j-mv3m | MySQL with `generateId: "serial"` returns another request's record (`better-auth`, the Kysely and Drizzle adapters) | 1.7.16 | **Covers it**, but only on MySQL or MariaDB with serial ids: SHADE is on Postgres with `generateId: 'uuid'` |

Between 1.7.10 and 1.7.14 the reviewed parts changed little: imported Base32 two-factor secrets are accepted (1.7.14),
type-only exports are no longer declared as values (1.7.13), `getSession` keeps the database error as its `cause`
(1.7.12); the rest is in providers and plugins SHADE doesn't use.

### 5 November 2026: 1.7.17
Against `1.7.17`, on the repository's advisory list (49 advisories) and the GitHub Advisory Database (28 for the Better
Auth packages in the lockfile): none covers it. Each of the ten advisories of 3 November 2026 above was checked again
against its vulnerable ranges: every range for `better-auth`, `@better-auth/passkey`, `@better-auth/expo` and the
Kysely and Drizzle adapters ends before 1.7.16 (and the 1.8 betas before 1.8.0-beta.5). The repository's list now also
gives GHSA-fmh4-wcc4-5jm3 a fixed version, 1.7.16. 1.7.17 (4 November 2026) was younger than the week the lockfile
waits; Dimitri approved taking it before, for that version only (`minimumReleaseAgeExclude`, with the Better Auth
packages and `better-call` 1.4.5, which 1.7.17 pins exactly, until 11 November), after checking that each was published
by Better Auth's usual maintainers from its own repository's release workflow (npm provenance).

What changed in the reviewed parts between 1.7.14 and 1.7.17:
- Email verification links carry the account they were sent to (`userId`, 1.7.16), and Better Auth's `verifyEmail`
  refuses one for another account, even with the same address. `confirmUserAddress` checks the `userId` itself, before
  the password (point 8); Better Auth's own refusal would be a 401. A change link, which `confirmUserAddress` refuses
  anyway, no longer makes a session without one.
- A `hooks.before` hook that returns nothing now passes on the headers and cookies it set (1.7.15); the users' hook
  only refuses Better Auth's reset redirect, by throwing.
- Passkeys take the expected origin from the server's configuration, never the request, and enforce
  `userVerification: "required"` (1.7.16); the team's passkeys already set `origin` to the admin's own and keep
  `preferred`. A `passkey()` plugin shared between auth instances (1.7.17): SHADE makes one per team instance.
- A remembered sign-in refreshes its session after an earlier one with `rememberMe: false` (1.7.17); the team signs
  in with `rememberMe: true`.
- The rest is in plugins, providers and adapters SHADE doesn't use (phone number, email OTP, organisation, admin,
  Expo, Electron, Stripe, API keys, MySQL with serial ids), or in `secondaryStorage` and the cookie cache, which stay
  off.

### 12 November 2026: 1.7.18
Against `1.7.18`, on the repository's advisory list (49 advisories) and the GitHub Advisory Database (28 for the Better
Auth packages in the lockfile): none covers it; none was published after 3 November 2026. 1.7.18 (5 November 2026) was
a week old when it was taken, so nothing was let past `minimumReleaseAge`. What changed between 1.7.17 and 1.7.18
touches none of the reviewed parts: revoking all sessions with `secondaryStorage` and `storeSessionInDatabase` (both
off), `getTestInstance` from `better-auth/test` (not used), and resource servers verifying introspected tokens (not
used).

With point 10 (24 November 2026) the team signs in through `generic-oauth`, so the OAuth advisories above were read
again for 1.7.18: GHSA-9hm7-xhfp-cx58 (a string `email_verified` of `"false"`), GHSA-965c-763c-88jm,
GHSA-g38m-r43w-p2q7 and GHSA-wxw3-q3m9-c3jr are all fixed before 1.7.18. SHADE reads `email_verified` itself as well
(`oidcAddressProblem`: only `true` or `"true"` count), and links nothing by address alone: the account must be an
invited team member's with the same address, and the provider's tokens are not kept.

### 26 November 2026: 1.7.26
Against `1.7.26`, on the repository's advisory list (49 advisories) and the GitHub Advisory Database (28 for the Better
Auth packages in the lockfile): none covers it; none was published after 3 November 2026. 1.7.26 (18 November 2026)
was a week old when it was taken, and so was `better-call` 1.4.6, which it pins exactly; both were published from
their own repositories' release workflows (npm provenance), so nothing was let past `minimumReleaseAge`. The lockfile
holds one copy of `better-call`.

What changed in the reviewed parts between 1.7.18 and 1.7.26:
- A sign-up's confirmation email is sent once the new account is saved, and an error thrown from
  `sendVerificationEmail` or `onExistingUserSignUp` is logged and the sign-up still answers as usual (1.7.21). SHADE
  never relied on that throw: `sendAccountMail` sends through the email service, which records a failed delivery on
  the Email screen and does not throw, so a sign-up whose email fails answers like any other, the account stays
  unconfirmed, and an admin can send the confirmation again. The users' flow test holds it ("answers a sign-up whose
  email could not be sent like any other"). The accounts limit refuses in `databaseHooks.user.create.before`, as
  Better Auth now advises.
- Sessions: `getSession` no longer leaves an expired session in the request's context, and `revokeSession`,
  `revokeSessions` and `deleteUser` expire the session cookie when they end the current session (1.7.22). Deleting
  one's own account passes those headers on, so the cookie is cleared by Better Auth as well as by the session's end.
- Verification values: expired ones are deleted when a lookup finds them, at most once a minute per process for the
  sweep (1.7.24, 1.7.26). Two-factor sign-in refuses an expired challenge before checking a code or counting a failed
  attempt (1.7.26); SHADE's team still answers "Invalid code" and audits `team.login-failed`, as for any refusal.
- One plugin's schema names (`modelName`, fields) no longer leak into another instance of the same plugin in one
  process (1.7.19): the team's two-factor and passkey plugins are made per instance with SHADE's table names.
- `generic-oauth`: discovery follows redirects only within the `discoveryUrl`'s origin (1.7.21); Google's, Entra ID's
  and Keycloak's discovery documents answer at their own address. OAuth state stored in the database survives the
  hour the clocks go back (1.7.19). Token refresh and `authorizationHeaders` (1.7.21) are not used: no provider's
  tokens are kept.
- A failed join's fallback query no longer prints the raw database error, with its SQL and values, to `console.error`
  (1.7.19).
- Passkeys: a wildcard in `baseURL.allowedHosts` no longer needs `origin` (1.7.21); the team's passkeys set `origin`
  and use no `allowedHosts`. `Access-Control-Expose-Headers` set before an error are kept (1.7.25); SHADE's own
  routes answer the browser, not Better Auth's.
- No change to the schema or the Drizzle adapter's tables, so no migration; password hashing is SHADE's own and Better
  Auth's limiter is unchanged. The rest is in plugins, providers and adapters SHADE doesn't use (the OAuth provider,
  MCP, CIMD, DPoP, SSO, SCIM, Stripe, Expo, Electron, SIWE, organisation, admin, Prisma, MongoDB, Kysely), the CLI and
  `getTestInstance`.

## Rejected alternatives
- **Plugins building their own sign-in or role columns**: each is a new place to get access control wrong, unseen by
  core.
- **Per-plugin account tables** (each plugin keeping its own accounts): one person would have two sign-ins, and privacy
  and sign-in security would be built again, per plugin. One account per instance; a plugin keeps roles and at most a
  profile table keyed to the account.
- **Team members for frontend host**: the admin is where SHADE is run, not where a client's system is used; an account
  must never reach it.
- **An account's session reaching the admin**: refused by separate instances, cookies and mounts.
- **Roles kept in the session cookie**: taking a role away would not count until the session ended.
- **`scoped: true` with the table named elsewhere**: `scope: '<table>'` says both in one key.
- **Moving a membership over when an update changes its scope**: the old scope may mean nothing in the new table.
- **`inScope` taking a table**: roles per different tables simply may not share an ability.
- **`inScope` counting roles without a scope** (an "every location" role): deny by default; such a role is one without
  a scope that the plugin checks itself.
- **An SDK call to list who has a role**: plugins don't read the table; none was needed.
- **Unguessable ids and HMAC links as the way to reach an account's data**: they were workarounds; moving commerce and
  appointments off them is those plugins' own work.
- **A route call per message** (0014 point 15): works, but every message pays a full request with auth; too slow and heavy
  for chat or co-editing.
- **A hosted real-time service** (0014 point 15): SHADE runs with no outside services ([0001](0001-what-shade-is.md)); an
  instance must work on its own.
- **WebSockets for everything, live updates included** (0014 point 15): Server-Sent Events are simpler, pass proxies more
  easily and already work.

- **(b) An official plugin** declaring organisation roles through `shares.accountRoles`: scoping and erasure across
  plugins would depend on a plugin being on (0002 point 1).
- **(c) Not now**, saying plainly that products with many customer companies outgrow one instance: it rules out the
  B2B products the MVP card names, for a part that stays small.
- **Multi-tenancy** (an admin, settings or content per organisation): a second product inside one instance, against
  0004's one business per instance.
- **Nested organisations, departments or custom places beyond owner, manager and member**: plugins' own scope tables
  cover groups within a company where a product needs them.
- **The team choosing a new owner when the last one goes**: an organisation would wait on the team with nobody able to
  manage it; the next in rank takes over instead (point 23.5).
- **`admin` for the place below owner**: the word is the team's role (0010); `manager` says what the place does.
- **Organisations of contacts**: a company known only by addresses is a CRM, a plugin of its own.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Calling an account route without a session, with a forged cookie, or an unconfirmed address | 401 | `apps/api/test/http/controllers/plugins.account-routes.test.ts`: "answers 401 …" |
| Signing up with someone else's address to read their rows | Only a confirmed address counts; confirming needs the token and the password ([0010](0010-permissions.md)) | `plugins.account-routes.test.ts`: "answers 401 …"; `apps/api/test/flows/account-confirm.test.ts`: "gives a stranger who signed up with someone else's address nothing, even when the link is opened" |
| Another site posting with the account's cookie (CSRF) | `Origin` must be the site's on every change, before the session is read | `plugins.account-routes.test.ts`: "refuses a change from another site …"; e2e `e2e/tests/account-routes.spec.ts` |
| Another site linking to an account GET route that changes something | `Sec-Fetch-Site: cross-site` refused on every method | `plugins.account-routes.test.ts`: "refuses a request another site made, whatever its method …" |
| Another site reading an account's answers | Credentialed CORS for the Site URL's origin only | `plugins.account-routes.test.ts`: "sends the session cookie cross-origin …" |
| An account reading or deleting another account's rows | `ownedBy(column, request.account)` | `plugins.account-routes.test.ts`: "keeps each account to their own rows, …" |
| An account's session reaching the admin, or a team route on the account mount | Each mount serves only its own auth kinds (404) | `plugins.account-routes.test.ts`: "never answers an account route on the admin mount, …"; e2e `account-routes.spec.ts` |
| Replaying another account's idempotent answer | Keys kept per account | `plugins.account-routes.test.ts`: "keeps idempotency keys apart per account, …" |
| Flooding an account route as an account | 60 a minute per account by default | `plugins.account-routes.test.ts`: "limits account routes per account: …" |
| Flooding an account route without a session, or a new forged cookie each time | 300 a minute per IP before the session is read | `plugins.account-routes.test.ts`: "limits account routes per IP before the session is read, …" |
| Escaping a public route's limit with a new token each time, or a limit of 0, `Infinity` or 1 ms | Public routes per IP only; limits at least 1 per second | `shade/test/kernel/plugins/loader.test.ts`: "requires a rate limit on public routes …" |
| A plugin keeping accounts' data privacy tools can't find or erase | An account column must be covered by an erasing personal data source | `loader.test.ts`: "refuses a table referring to accounts …" |
| A package gaining account identity or data without the admin knowing | On the consent; installing needs consent to what is new | `shade/test/features/plugin-manager/server/packages.test.ts`: "installs only with consent …", "takes effect after a restart …"; e2e `e2e/tests/plugins-packages.spec.ts` |
| A package whose list hides what its code does | The signature covers the list; a manifest that does more is left out | `shade/plugin-sdk/test/tools/package.test.ts`: "writes what the plugin can do …"; `apps/api/test/plugins/plugin-packages.test.ts`: "refuses a package whose manifest needs more than its signed capabilities declare"; `packages.test.ts`: "finds what the manifest can do that the signed list leaves out, …" |
| A package listing a kind this SHADE can't show | Strict schema | `packages.test.ts`: "installs only what a trusted key signed …" |
| An untrusted plugin asking for account identity | Only public and session routes | `loader.test.ts`: "refuses account routes in an uploaded plugin: …" |
| A frontend's call leaving the plugin's routes (`/../auth/…`, `%5c`) | `callAccountRoute` refuses such paths; `matchPluginRoute` refuses `..` | `packages/client/test/account.test.ts` |
| Making the OpenAPI document rebuild on every request | Kept until a plugin switches; in maintenance mode core's routes only | `apps/api/test/http/openapi.test.ts`: "is built once and kept until a plugin is switched, or other plugins are loaded"; `apps/api/test/http/middleware/maintenance.test.ts`: "always serves the health checks, security.txt and the OpenAPI document, …" |
| An account calling a host route without the role | 403 before the handler; 401 first without a session | `apps/api/test/http/controllers/plugins.account-roles.test.ts`: "answers 403 before the handler to an account without the role, and lets a member in"; e2e `e2e/tests/account-roles.spec.ts`; appointments `e2e/site/host.spec.ts`: "without signing in, or without a role, …" |
| Host of location A reading location B | `inScope` with the memberships' scopes | `plugins.account-roles.test.ts`: "keeps a helper of one place to that place's rows (inScope) …"; `shade/test/features/accounts/server/roles.test.ts`: "narrows rows to the scopes …"; appointments `test/server/service.test.ts`: "shows host the appointments of their own location only, …", `host.spec.ts`: "a host member sees and cancels the appointments of their own location only" |
| A manager making themselves or others a manager, giving host elsewhere, or another plugin's role | `assignAccountRole`'s checks; `accounts.roles.give` kept below by the loader | `plugins.account-roles.test.ts`: "lets a keeper give the helper role in their own place only, never their own level, another plugin's role or to themselves"; `roles.test.ts`: "lets a keeper give and take …"; `shade/test/features/accounts/server/manifest.test.ts`: "refuses canGive of a role at the same level or above, …"; appointments `service.test.ts`: "lets a manager give and take the host role in their own location only, …" |
| A plugin without `accounts.roles.give` giving roles, or another way | The SDK's only write path; the table is outside the SDK | `plugins.account-roles.test.ts`: "refuses a plugin without accounts.roles.give giving roles, its own or another plugin's"; `roles.test.ts`: "refuses giving roles through the SDK for a plugin without canGive, …" |
| A plugin giving roles in a schedule, on a public or session route, or with a `by` from the body | Only as the request's own account | `roles.test.ts`: "gives roles only as the account of the request: never …"; `plugins.account-roles.test.ts`: "gives roles only as the account who called the route: …" |
| Another plugin's hook giving roles as the request's account | `requestAccountOf` answers only for the route's plugin | `roles.test.ts`: "never lets another plugin's hook, run inside a plugin's account request, give roles as that request's account" |
| Shipped code making an account route's context with `accountRouteContext` | The build refuses the import; the API's module hooks refuse loading it | `shade/plugin-sdk/test/tools/package.test.ts`: "refuses a plugin whose shipped code imports the SDK's testing entry; …"; `apps/api/test/plugins/plugin-modules.test.ts`: "never loads the SDK's testing entries for a package, however it names them …" |
| A manager giving host while an admin takes their manager role | The giver's memberships read `FOR SHARE` | `roles.test.ts`: "makes a giver's role taken away while they give count: …" |
| An update changing a scope so members count everywhere or in the wrong rows | A membership counts only while it fits the role as declared now | `roles.test.ts`: "counts a membership only while it fits its role's scope as declared now: …", "matches no row for a scope that is no id of a uuid column, …"; `manifest.test.ts`: "refuses roles per different tables that include each other or give one ability, …" |
| A route with an unreadable ability letting every account in | 403; the loader refuses it first | `plugins.account-roles.test.ts`: "closes a route whose ability SHADE cannot read, …" |
| A plugin reading another plugin's roles | Only its own, or shared roles of a required plugin | `roles.test.ts`: "shows each plugin its own roles and the shared roles of the plugins it requires, never any other"; `plugins.account-roles.test.ts`: "shows a plugin another plugin's roles only when …"; `manifest.test.ts`: "refuses a route needing an ability no role gives, and another plugin's ability unless …" |
| A removed member keeping access with an old session | Memberships read on every request | `plugins.account-roles.test.ts`: "refuses a removed member at once, with the session they still have"; e2e `account-roles.spec.ts` |
| An update quietly adding a powerful role or ability | A line each on the consent; a new line asks again | `packages.test.ts`: "asks again when an update adds an account role, an ability of one, or widens what a role can …"; `manifest.test.ts`: "lists the roles on the consent, …" |
| A manifest with prototype names, unknown keys or oversized lists | Short names, own entries, unknown keys refused, limits | `manifest.test.ts`: "refuses prototype names, unknown keys, malformed parts and oversized lists", "refuses includes of an unknown role, of itself, and includes in a cycle" |
| Giving a role that gives roles without the admins knowing | Audited; an alert | `roles.test.ts`: "raises a security alert when a role that can give others is …"; `shade/test/features/errors/server/alerts.test.ts`: "raises the account-roles rule …" |
| A team member with the `editor` role, a custom role or a plugin giving roles in the admin | `accounts.roles` is the admin's alone | `roles.test.ts`: "lets admins only give and take roles: a permission no custom role and no plugin can hold" |
| Squatting an address to inherit a role given to it | Roles go to confirmed accounts | `roles.test.ts`: "gives a scoped role only for a row of its scope table, …, to a confirmed account, once" |
| An account's roles kept after they asked to be forgotten | Registered personal data | `roles.test.ts`: "is personal data: found, exported to the account, erased, and gone with the account" |
| An untrusted plugin asking for account roles | Not one of its parts | `manifest.test.ts`: "is no part of an uploaded plugin, …" |
| An ability passing for a team action, or a team action for an ability | Abilities are checked only on account routes, sockets and by `inScope`; `can()` knows only registered actions; a route needing an ability no role gives is refused at load | `roles.test.ts`: "keeps abilities and team actions apart, both ways: no ability passes can(), and no action is an ability (decision 0009)"; the access table (`apps/api/test/sweep/access.test.ts` to `access-4.test.ts`, from `access-sweep.ts`: "answers every route as the table says, for every actor": an account's cookie opens no admin route, a team member's session no account route) |
| A default role letting every account give roles, or widening a scoped role to everywhere | A default role has no scope, gives no roles, includes no scoped or giving role, and no role gives it | `manifest.test.ts`: "refuses a default role with a scope, giving roles, including a scoped or giving role, or given by another role" |
| An unconfirmed account holding a default role | Read from the account on every request | `roles.test.ts`: "gives a default role to every confirmed account without a membership, never to an unconfirmed one, and nobody gives it (decision 0010 point 20)" |
| A profile row outliving its account or its person's erasure, or a profile table holding other accounts' data | Erased and exported by core with the account; one unique, required column referring to accounts | `roles.test.ts`: "finds, exports and erases a plugin's profile row with the account, …"; `manifest.test.ts`: "refuses a profile that is no table of the plugin's, …" |
| A burst of requests passing an account route's limit after Redis restarts | Per-account and per-IP limits stay; a restart resets only the counters, and while Redis is down every limited request gets 503, never let through uncounted ([0007](0007-postgres-and-redis.md)) | `apps/api/test/http/middleware/protection.rate-limits.test.ts`: "refuses every other limited route with 503 too, quickly once the connection is known to be down"; `shade/test/kernel/protection/protection.test.ts`: "refuses as UNAVAILABLE, counting nothing, without the counters or while they fail (fails closed)" |
| Another site opening a socket with a visitor's cookie (cross-site WebSocket hijacking) (0014 point 15.2) | Origin checked against the site's addresses before upgrading; `Sec-Fetch-Site`; the cookie's SameSite | `apps/api/test/http/sockets.test.ts`: "refuses an upgrade like a call, as ordinary HTTP, before anything opens (point 12)" |
| A visitor flooding a container through sockets (0014 point 15.3) | 64 KB per message, 20 a second, 10 connections per address, at most 50 waiting, a schema per message type | `sockets.test.ts`: "closes on a message that is not valid: text, JSON, a declared type and its schema (point 13)", "limits what one connection and one address may do (point 13)", "keeps ten connections per address, whatever the socket says" |
| A socket message reaching people it shouldn't (0014 point 15.4) | Topics are the plugin's; the handler runs with the visitor and their abilities as they are now | `sockets.test.ts`: "passes a visitor's message to the plugin as the visitor, and sends to every connection of the topic only (points 13 and 14)" |
| An untrusted plugin passing data to visitors through a socket (0014 point 15.1) | `realtime` refused at load and install for an untrusted plugin | `shade/test/features/realtime/server/sockets.test.ts`: "refuses an untrusted plugin that has sockets"; a sandbox package's strict manifest schema has no `sockets` key |
| A socket outliving a sign-out or a lost ability (0014 point 15.5) | Checked every 15 seconds; closed on sign-out, on losing the ability, after 30 minutes, when the plugin or realtime is switched off | `sockets.test.ts`: "closes when the visitor signs out or loses the ability (point 15)", "closes after the connection's time is up, and when the container stops (point 15)", "closes when the plugin or the live feature is switched off (point 15), and refuses new connections" |

| Threat | Answer | Test |
| --- | --- | --- |
| A member of one organisation reads another's data | `ownedBy` and `conditionsOf` filter by the account's memberships; without an account they throw, as `ownedBy` does today | `organisation-roles.test.ts` (a forged scope matches nothing) |
| An invite takes over an account or reveals who has one | Accepting needs a confirmed address; the invite's answer is the same either way; invites expire and are rate limited | `organisations.test.ts` (links with and without a confirmed account, limits) |
| An owner widens their own rights | Owners give only roles a plugin lets them give, in their own organisation, never above their own (0009's `accounts.roles.give` rules) | `organisation-roles.test.ts` (never their own, a manager not the owners' roles) |
| A manager removes an owner or another manager, or makes themselves owner | A manager acts on members only and gives no place above member (point 23.2) | `organisations.test.ts` (each Membership's rights) |
| An organisation is left without an owner while it has members | The last owner can't leave or be removed; when their account is deleted or erased, the longest-standing manager, else member, becomes owner in the same transaction; with no one left the organisation is deleted (point 23.5) | `organisations.test.ts` (the next in rank, deleted with its last member) |
| An organisation's data outlives its deletion | Tables with an `organisationReference` must be in an erasing source or the plugin does not load | `organisation-roles.test.ts` (refused without a source; deleted with it) |
| Erasing one person removes their company's records | Erasure of a person reaches their memberships and own rows only | `organisation-roles.test.ts` (the documents stay, `keepReason`) |
| An organisation drifts into a tenant | point 22: no admin, settings, content or plugins per organisation; the review of each batch checks it | To be built |

## Consequences
- Plugins build "my orders", "my bookings" and host screens on SHADE's own sign-in, and layered access by declaring
  it; core's tests cover the checks once for every plugin. The appointments plugin is the first account of roles
  (locations, `host`, `manager`, a host block on the site).
- Each account route of a plugin with roles costs one indexed query.
- An installed plugin whose public route has no rate limit, or one counted per token, does not load.
- The plugins guide, "Build a client plugin", the frameworks guides (sign-in through accounts) and the admin
  guide's Accounts page describe this.
- The architecture map lets the plugin manager use the accounts part. The SDK's contract names `PluginAccountRole`,
  `PluginAccountRoleDefinition` and `PluginAccountRoles` ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)).
- The profile table and default roles are built (batch C12), with commerce's delivery address and appointments'
  customers as their first accounts.
- Chat, co-editing and live collaboration are possible for a plugin without an outside service (0014 point 15).
- The public container role keeps open connections: its memory and connection limits matter, and the reverse proxy
  must pass WebSocket upgrades (documented for Caddy, Traefik and nginx in the docs' *Run SHADE*, *Self-hosting
  without Coolify*) (0014 point 15).
- The manifest has a `realtime` part with its `sockets`, the SDK a handler type and `sendRealtimeMessage`; changes to them follow the SDK's
  contract ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)) (0014 point 15).

- New in core's accounts part: the organisations and memberships tables, invites, the `organisation` scope kind,
  `organisationReference`, `ownedBy`'s organisation twin, the Organisations screen and two team actions.
- C12 is built so a default role and a profile table don't assume a scope is always a plugin's table.
- The glossary gets **organisation** (NL organisatie): a group of accounts, never a tenant.
- The batch plan gets M4 after phase C; the MVP plan's M4 reads "decided (a), 17 November 2026".

## What this is not
- Not multi-tenant: one instance serves one client's system; scopes are places inside it, not separate customers.
- Not a replacement for team roles: people who work in the admin are team members with a role or custom role
  ([0010](0010-permissions.md)).
- Not single sign-on: accounts sign in with email and password. SSO for a client's host is a later decision, through
  Better Auth's reviewed plugins ([0010](0010-permissions.md)).
- Not a sandbox: a trusted plugin that queries without `ownedBy` or `inScope`, or writes `account_roles` with its
  own SQL, can do what it likes. Core makes the safe path the easy one and checks the route; the plugin's own queries
  are its author's responsibility. The consent lists what the manifest declares, not everything trusted code could do.

## Revisit when
- A client needs SSO for its host, or separate organisations with their own data in one install.
- A system needs more than one scope dimension, or roles across plugins that `shares` doesn't cover.
- Membership queries show up in response times or the error log.
- One container's connections are not enough for a client: then a dedicated container role for sockets, and a cap on
  connections per container, not just per address (0014 point 15).
- A frontend framework can't hold a WebSocket where it renders islands (0014 point 15.6).
- A plugin needs a required plugin's abilities on a socket, or a renewed session cookie passed on in the upgrade's
  answer (0014 point 15).

- A client needs separate businesses in one instance: that is a second instance, or a new record.
- Owner, manager and member are not enough for a second account: plugins' roles scoped to the organisation come first.
