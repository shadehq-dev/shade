# 0006 — The team and users: sign-in, roles and permissions; Better Auth within bounds; the system actor

**Status: Accepted** (21 October 2026). Built. Consolidates who signs in and what they may do: old records 0016
(Better Auth), old 0069 (Better Auth within bounds), old 0036 (custom roles), old 0041 section 1 (data tokens), with the
parts of old 0007 (the auth rules kept from the Go attempt), old 0008 (the AI cannot draft the layout), old 0031 point 6
(MCP's safety), old 0054 point 5 (failed sign-ins audited), old 0055 points 1 and 2 (the plugin role) and old 0070
point 5 (`visitors.groups`). On 13 November 2026 it took in 0027 (point 14), which was a record of its own.

## Context
The team had a hand-written sign-in (sessions, passwords, API tokens, the last-admin guard). User accounts were needed
for bookings, orders and memberships, with confirmation, password reset and more. Better Auth provides these, runs in
the API's process on SHADE's own database (no identity server per client), has a Drizzle adapter for Postgres and
configurable table names, and its plugins cover where SHADE may go (organisations, an OAuth 2.1 provider, SSO).

Reviewed on 18 October 2026, it still fits. But it moves fast, and had a steady stream of security advisories in 2026,
mostly in plugins SHADE doesn't use: device authorisation, the OIDC provider and MCP plugins (refresh-token replay, weak
crypto defaults), an IPv6 rate-limit bypass, and pre-account hijacking when email and password sign-up is open. So SHADE
keeps Better Auth to the parts it reviewed, and keeps everything that decides what someone may do out of it.

Work that nobody signed in started (the worker's schedules, core's background work, notify's notification methods) used to run
with a context built by hand, each a little differently: a made-up admin (`{ id: SYSTEM_ACTOR_ID, role: 'admin' }`)
that could do anything and showed in the audit log as an admin, or no actor at all (`actor: null`), which passed only
because the email service checked no permission. Plugins have their own actor, `pluginActor`, holding only their `uses`
([0008](0008-one-capabilities-declaration.md)); core's own work had none (point 14).

What changed against the old records:
- Redis is required on every instance ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)). SHADE's
  rate-limit counters count in Redis behind the counters port (`apps/api/src/redis/counters.ts`). Custom roles and the
  plugin switch are announced between containers instead of re-read by polling; the roles themselves stay in Postgres.
  Better Auth's own `secondaryStorage` and database rate limits stay off: Redis being there changes nothing for them.
- The theme and redirect actions went to the website plugin as its own actions
  ([0013](0013-website-editing-is-an-official-plugin.md)); the header and footer are its collections, which the AI may
  read and not draft.
- Releases go through GitHub ([0020](0020-releases-licence-and-names.md)), not RG Digital's own server; the advisory
  check is one of its gates.
- User roles (was visitor groups) are in [0011](0011-visitors-routes-and-groups.md); what a plugin acting as itself may
  do is in [0008](0008-one-capabilities-declaration.md). This record keeps the role and the permission they rest on.
- **Names** (the glossary is shade-docs `content/1.start/3.glossary.md`): the **team** and **team members** (was
  editors, as people; `editor` stays a role), **users** (was visitor accounts: a visitor who signed in; a visitor is
  anyone on a frontend). The team's table is `team_members` (was `users`; the `auth_*` tables keep their `user_id`
  columns, Better Auth's `userId`), its part `features/team`, its actions `team.*` (was `users.*`), its admin API
  `/api/team`. Users' tables are `users`, `user_sessions`, `user_accounts` and `user_verifications` (were `visitors` and
  `visitor_*`), their part `features/users`, their actions `users.*` (was `visitors.*`; giving roles is `users.roles`,
  was `visitors.groups`), their admin API `/api/users`. The user API is `/api/v1/user/*` (was `/api/v1/visitor/*`), the
  users' cookie `shade_user.*`, their rate limits `user.auth.*` and `user.account.*`. A token's **kind** is
  `api_tokens.kind` (type `api_token_kind`, `ApiTokenKind`; was `scope`). `build.report` and `rebuild.*` were
  `deploy.report` and `deploy.*`; `SHADE_ADMIN_URL` was `PUBLIC_URL`. "Visitor" still means anyone on the site, signed
  in or not: the render context's `visitor`, the tree's `visitor` bindings, the content API's `visitorAccounts` and the
  signed `abilities` kinds (`visitorRoutes`…) keep the word.

## Decision
1. **Better Auth answers "who is this"; SHADE decides "what may they do".** Better Auth signs in **the team** and
   **users**, as two separate instances with their own tables, cookies, signing keys and paths. A user account never
   reaches the admin. SHADE keeps its own roles, permissions (`can()`, `assertCan`, deny by default), custom roles, API
   tokens, the plugin and system actors and the audit log.
   - **One user account per instance, kept by core.** Sign-in, its security, and privacy's export and erase are core's;
     plugins never keep accounts of their own. A plugin declares roles for users and may keep a profile table keyed to
     the account ([0011](0011-visitors-routes-and-groups.md)).
   - **Actions and abilities never cross.** What team members may do are **actions**, checked by `can()` in the admin,
     the admin API, tokens and services. What users may do are **abilities**, checked on user routes and by `inScope`
     ([0011](0011-visitors-routes-and-groups.md)). An ability never passes `can()`, and an action never opens a user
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
     ([0004](0004-the-code-and-the-api.md)): every bad sign-in fails the same way and in the same time (a dummy hash for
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
     audits the attempts. The steps that need it: approving a plugin ([0007](0007-trusted-and-untrusted-plugins.md)
     point 6) or a client's service ([0002](0002-an-instance-anywhere-docker-runs.md) point 14), downloading a backup
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 10), exporting the instance
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 11) and exporting the audit log
     ([0019](0019-errors-alerts-and-security-testing.md) point 12).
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
     route at a subdomain of it gets it, for a site on a static host, [0017](0017-frontends-and-the-rendering-core.md),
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
     reaches the account only through the account action ([0014](0014-pages-are-a-typed-node-tree.md)): its fixed steps
     call SHADE's own routes under the user API and nothing else. The island runtime reads an email link's token
     (`#confirm=`, `#reset=`) once, takes it off the address bar and gives it only to the step it is for, so neither a
     binding, the state nor the page ever holds it. A frontend in another framework gets the same from
     `@shadestack/render`.
   - CORS sends cookies for the Site URL's origin only, on the user accounts' routes and the plugins' user routes
     ([0011](0011-visitors-routes-and-groups.md)); every sign-in route refuses a request from another site, as the
     confirm route does.
4. **Only reviewed parts of Better Auth.** Better Auth's core (email and password, sessions, email confirmation and
   password reset), two-factor and passkeys, nothing else:
   - the team: the plugins `two-factor` (Better Auth's), `passkey` (`@better-auth/passkey`, with its
     `authentication.afterVerification` option for signing in again, point 2), `generic-oauth` (Better Auth's, from
     `better-auth/plugins/generic-oauth`, for the client's identity providers, point 18; loaded with no provider when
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
   proved (point 18: no provider trusted by name, never another address, no provider tokens kept,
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
   | `shade/features/team/server/auth.ts` | `better-auth` (`betterAuth`; the types `Auth`, `BetterAuthOptions` and `BetterAuthPlugin`, which name the team's instance inside this file only: everything else gets an opaque handle), `better-auth/adapters/drizzle`, `better-auth/api` (`APIError`, `createAuthMiddleware`), `better-auth/plugins` (`twoFactor`), `better-auth/crypto` (`symmetricDecrypt`, `symmetricEncrypt` and the type `SecretConfig`, to encrypt two-factor secrets again when `APP_SECRET` is rotated, [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 12), `@better-auth/passkey` |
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
   ([0019](0019-errors-alerts-and-security-testing.md)).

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
   - Before each release, the release steps ([0020](0020-releases-licence-and-names.md)) check Better Auth's GitHub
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
   - The counters live in Redis, on the counters port ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)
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
   User roles go only to confirmed accounts ([0011](0011-visitors-routes-and-groups.md)).
9. **Password hashing has a limit.** The team and users share the process's places (`PASSWORD_HASH_CONCURRENCY`, 2 by
   default; a hash takes about 128 MiB) but wait in lines of their own, and a freed place goes to the team's line
   first, so a flood of user sign-ins never keeps a team member out for longer than one hash. Each line holds at most 50
   (`PASSWORD_HASH_LINE`) and none waits longer than 10 seconds; past either the request fails with 503 (`UNAVAILABLE`,
   recorded in the error log), never as a wrong password. Hashes are SHADE's scrypt format (`crypto.ts`, plugged into
   Better Auth).
10. **Roles of the team.** `TeamRole` is what a team account can have: `admin` (everything), `editor` (content,
    publishing, media and rebuilds; no team, tokens, settings or audit log) and `ai` (reads and drafts; never
    publishes, deletes, uploads or touches the site's configuration; `media.update` limited to alt text). `Role`
    (`shade/kernel/actor.ts`) is `TeamRole` plus three roles no account can have (the team's schemas and the database
    enum refuse them): `plugin`, a plugin acting as itself, whose rights come only from what its plugin declares
    ([0008](0008-one-capabilities-declaration.md)); `system`, core's own work that no person started, holding only
    `SYSTEM_ACTIONS` (point 14); and `program`, one of the client's programs calling the API with its own token,
    holding exactly the actions its approved declaration uses ([0002](0002-an-instance-anywhere-docker-runs.md) point
    14). A person's name may not start with `plugin:` or `program:`. None of them gets a custom role. These roles, and
    custom roles, are the team's only; users have the roles plugins declare ([0011](0011-visitors-routes-and-groups.md)).
11. **Custom roles**: a named set of grants ([0050](0050-one-permission-model.md) point 2: actions with their
    conditions), stored in `custom_roles` (a key such as `blog-editor`, a name, a description, its grants), made on the
    Roles screen by admins, where the built-in roles show beside them, read only.
    - It replaces an editor's defaults: a team member with the `editor` role and a custom role has exactly its actions.
      Admins, AI accounts, plugins, the system and services cannot get one.
    - It may hold every registered action (core's, each collection's, the plugins'), except what stays with admins:
      `team.*`, `roles.*`, `tokens.*`, `audit.*`, `errors.*`, `plugins.*`, `features.*`, `maintenance.*`, `services.*`,
      `settings.update`, `private.read`, `users.roles` (giving users' roles), `backups.download`, `instance.export` and
      `email.send` (core's own email, point 14.3). `settings.read` may be held (for the settings screens), never the
      records behind `private.read`. These are the actions of class `admin` ([0050](0050-one-permission-model.md)
      point 4: `CORE_ACTION_CLASSES` in `kernel/actions.ts`, `CEILINGS.member` in `kernel/permissions.ts`): the Roles
      service refuses them when a role is written, and `decide()` refuses them to a custom role whatever its stored row
      lists (a role saved before an action became admin-only).
    - Deny by default stays: an action a role does not list is refused, actions of plugins that are off are refused, and
      an action that no longer exists (a removed plugin) is ignored.
    - It takes effect at once: the API reads the roles at start and after each change, and announces the change; the
      other containers re-read them when told, and every 60 seconds in case a message was lost
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 3). A team member's permissions follow
      their role on their next request; the admin's `useCan` gets them from `/api/auth/me`.
    - A role in use cannot be deleted: its team members are listed first, to move them.
    - Every change is audited (`roles.create`, `roles.update`, `roles.delete`, and `team.update` when a team member's
      role changes), and raises the `admins` security alert.
12. **API tokens are SHADE's own**, for systems, not people: hashed, shown once, with expiry, revocation and last use
    tracked (to the minute: written only when the one stored is older, so a request sends no write for it most of the
    time); managed on the API tokens screen with `tokens.manage`, where a token's **kind** and, for a data token, its
    collections and their access, or for an automation token its actions, are chosen.
    - **read**: only reads, whatever its owner may do. **build**: reads like a read token and may report builds
      (`build.report`); no other token does. **mcp**: for AI accounts' MCP clients; an account leaving the `ai` role
      loses them.
    - **data**: grants per collection, `read` or `write`, for other systems to manage content at
      `/api/v1/data/collections/<slug>/…` (list, read, create, update, delete, publish, unpublish), in the OpenAPI
      document. It acts as its owner, with the owner's permissions **and** only what its grants allow: `read` allows
      `collections.<slug>.read`; `write` also create, update, delete and publish. Nothing else (no media, team, users or
      settings), never a collection whose entries have an address
      ([0005](0005-collections-fields-languages-and-media.md)). The same services, checks and audit as the team, with
      `via: api`.
    - **automation**: for an admin's own trusted scripts that write content, such as the workspace's
      `pnpm site:content`, which would otherwise sign in with a password and meet the sign-in limit on repeated runs. An
      admin makes one for themselves, never for another team member, always with an expiry date and with an explicit
      list of actions chosen from their own. It is accepted only on the admin API, with `Authorization: Bearer`, and
      acts as its owner: what the owner's role allows now **and** what its list allows, so a right the owner loses, or
      an owner deactivated or removed, ends it too. What stays with people is enforced twice: actions no automation
      token can hold (the class `in-person`, under `CEILINGS.token`, [0050](0050-one-permission-model.md) point 4:
      `team.*`, `tokens.*`, `programs.*`, `maintenance.*`, `users.roles`, `errors.manage`, `backups.download`,
      `audit.export`, `instance.export`, `instance.import`; since 16 November 2026 no token of any kind holds them, so a
      read or build token no longer reads the team, tokens or programs), and route
      groups that take a session only and refuse any `Authorization` header (`apps/api/src/routes/api.ts`: signing in
      and a person's own account, the team, roles and tokens, users' accounts, privacy's find and erase, the client's
      services, plugin packages and approvals). A person's own-account services and signing in again refuse a token as
      well (`assertInPerson`). A request is a token's or a session's, never both: one with an `Authorization` header
      never has its cookie read, and one sending a token and a cookie is refused. Shown on the tokens screen with its
      actions, expiry and last use; made and revoked under `tokens.manage`, audited like the others.
    - **program**: made only when an admin approves one of the client's programs
      ([0002](0002-an-instance-anywhere-docker-runs.md) point 14), never on the API tokens screen. It is accepted where
      a read or data token is (never on MCP) and acts as the program (`Role` `program`, `programActor`,
      `program:<name>` in the audit log) with exactly the actions its declaration uses, never one a plugin may not hold.
      It belongs to the admin who approved it, so it ends with that admin's account like their other tokens; it is
      revoked with its program on the Programs screen, not on the tokens screen. `programs.*` stays with admins
      (point 11).
    - **Recent calls** (as built, 14 November 2026): every call a token authenticated is kept with when, the method,
      the route's pattern (never the path with its ids or its query string), the status, how long it took and the
      client as a keyed hash (`clientKey`), never the IP (`api_token_requests`). The API buffers them per container
      and writes them in batches every few seconds and at shutdown, so a request never waits and a failed write is
      only logged; at most 10,000 per token are kept, the newest, and retention purges them (`token-requests`, 30
      days, at least 7; [0018](0018-privacy-and-the-european-market.md) point 4). Admins see them on the tokens screen
      (`tokens.read`), newest first, by status class. They are left out of the instance export, as tokens are
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 11.3), and of a person's own export:
      tokens are the team's.
    - Better Auth's API keys plugin is not used: it would add a plugin without adding anything needed.
13. **The AI drafts, a person decides.** MCP is a route group of the API with its own token, actor and rate limit
    ([0004](0004-the-code-and-the-api.md)). Its safety comes from these permission checks, not from a process: deny by
    default, drafts only, and the ceiling of the AI ([0050](0050-one-permission-model.md) point 4: the classes `admin`
    and `never-ai`, `CEILINGS.ai`), which no tool may use and no grant gives the `ai` role: plugins, releases, uploading
    and deleting media, settings, `private.read`, `users.roles` (user roles), the team, tokens, the audit and error
    logs, rebuilds; and publishing or deleting any collection's entries, a plugin's included (`isMcpForbidden` reads
    it). A collection whose `access` gives the `ai` role publishing or deleting is refused when it is registered. The AI cannot draft the site's header and footer: the
    website plugin's navigation and footer give it `read` only.
14. **A system actor for core's own work.** Work that no person started acts as the system, never as a made-up admin
    or as nobody, so the audit log tells it from a person and a bug in it cannot do what an admin can.
    - 14.1. **A `system` role**, beside the team's roles and `plugin` (point 10). It holds the actions core's background
      work needs, listed in one place (`SYSTEM_ACTIONS` in `kernel/permissions.ts`: reading content, media, settings,
      the error log and plugins; updating settings; managing plugins; `email.send`) and reads every collection, never
      writing, publishing or deleting one, and never holding a plugin's actions. A background job that tries anything
      else is refused like any actor. `assertSignedIn` refuses it: core's own work is never a signed-in person.
    - 14.2. **`systemContext(ctx, name, via)`** (`kernel/context.ts`) builds it, once, from the context it is given (as
      `asPlugin` does): the schedules' and the queue's contexts on the worker, sending core's email for a person,
      reading the site's public addresses. No context is built by hand any more. The audit log shows `system: <name>`
      (`system: content-delivery.build-hooks.sweep`, `system: retention`). Made over a plugin's context it is no plugin's
      (`pluginOfContext` answers null): the system's actions never mix with the plugin's checks (its email, its
      capabilities).
    - 14.3. **The email service checks a permission** like every service ([0004](0004-the-code-and-the-api.md)):
      `email.send` for core's own mail, held by `system` (and admins, who hold every action). A service that sends mail
      on a person's behalf (an invitation, a password link, a form's notification) checks its own action first, then
      sends as the system. A plugin's mail keeps its `email` capability; `email.send` is never a plugin's, MCP's or a
      custom role's.
    - 14.4. A plugin's own work keeps `pluginActor` ([0008](0008-one-capabilities-declaration.md)); nothing here widens
      a plugin.
15. **Plugin roles** (13 November 2026). A plugin may declare team roles of its own, as many as it needs, in its
    manifest's `permissions.roles` ([0009](0009-the-sdk-contract-and-where-plugins-appear.md): a part of the manifest and
    the SDK's `PluginTeamRole`). They are custom roles of that plugin (point 11), kept in `custom_roles` with the
    plugin's name, under `<plugin>.<role>`, and given to an editor like any custom role. So "not too many admins" is
    solved without widening any role.
    - 15.1. **Only the plugin's own.** Each role has a label and description, `required` (the plugin's actions it
      always holds), `actions` (the plugin's actions it holds by default) and, optionally, in `required`, the grant
      `{ action: 'team.roles.give', roles: [...] }` (the plugin's roles whose members a holder may manage; `manages`
      until 16 November 2026, read until batch K2 removed it, [0050](0050-one-permission-model.md) point 3). A core action, another
      plugin's action or another plugin's role is refused when the plugin loads. Untrusted plugins have no `permissions`, so no roles.
    - 15.2. **On the Roles screen**, as "<Plugin>: <Role>". An admin may rename a role and add or remove the plugin's
      other actions; the required ones are locked, nothing outside the plugin is offered, and the role service refuses
      both, a forged request included. The roles it gives are shown and fixed by the plugin. A plugin's role can't be deleted
      while the plugin is installed.
    - 15.3. **Managing the plugin's members.** A holder of a role with `team.roles.give` may, on the Team screen, list, invite
      and create (with an invitation, never a password), move between the listed roles, deactivate and delete the team
      members whose role is listed, and nobody else; never give another role or make an admin, never change the roles,
      never reach another core screen. Core's team services check it (`teamScopeOf`, `features/team/server/scope.ts`):
      a non-admin manages a member only when the member's current role and the role given are both among the roles
      the `team.roles.give` grant of the role the caller holds names (`givableRolesOf`: a person signed in, never a
      token or the AI, as the action is `in-person` and `never-ai`). The same invitation, expiry and rate limits as an admin's; each change audited as
      `team.manage` with the plugin's name. It is no grant the plugin's code can use: there is no SDK service for it
      yet (an `inviteTeamMember`, limited to the roles the caller's role manages, may come later).
    - 15.4. **Updates, turning off and removal.** The roles are a consent entry (`teamRoles`,
      [0008](0008-one-capabilities-declaration.md)): an update that adds a role, a required or default action or a
      managed role asks again. At start, an update's newly declared actions are added; what an admin chose is never
      undone, and `required` and the roles it gives follow the manifest. Turned off, nothing changes. Removed, the plugin's roles
      go and their members are deactivated: kept, with their audit history, unable to sign in until an admin gives them
      another role. They are marked (`team_members.needs_role`), and reactivating one needs a role in the same request
      (the editor defaults count when chosen on purpose), never the fallback.
16. **Field rules of custom roles** (14 November 2026). On the Roles screen, each collection a custom role may read
    expands to its fields, each **Edit**, **Read only** or **Hidden** (Dimitri, 14 November 2026). Edit is the
    collection's own permission and is never stored, so a role changes nothing until someone sets a field.
    - 16.1. **Stored with the role**, as the `fields` condition of its grants of that collection (`custom_roles.grants`
      since migration `0071_team_role_grants`, [0050](0050-one-permission-model.md) point 2; `custom_roles.field_rules`
      before): per collection slug, the top-level fields that are read
      only or hidden. Rules are per top-level field: the fields inside a group, repeater or blocks field follow theirs,
      as the permission model never went below a collection. The Roles service refuses a collection or field that does
      not exist, Hidden for a collection's title field (it shows in briefs, pickers, the trash and the audit log, so it
      may only be read only; Dimitri, 14 November 2026), and any rule on a plugin's role (point 15), which holds no
      collection's actions. A change is audited (`roles.update` with the new rules) and reaches every container as
      custom roles do (point 11).
    - 16.2. **Who it applies to.** An editor with the custom role, and every token of theirs (read, data, automation),
      since a token acts within its owner's role: a data token keeps its grants and its owner's field rules on top.
      Admins, editors with the defaults, AI accounts (MCP), plugins, services and core's own work have none
      (`fieldRulesOf`, `kernel/permissions.ts`).
    - 16.3. **Enforced in the entry services**, not only the admin (`features/entries/server/field-rules.ts`). A hidden
      field is left out of every admin read: lists, entries, singletons, related entries read with `depth`, versions
      with their translations, and what changed between versions (the version history, reviews and AI changes). A list
      refuses a `where` or `sort` on it, and searches with its own text filter over the visible fields instead of the
      index (which holds every field), so a search never finds an entry by it. The content API (published content) is
      unaffected: field rules are about team members.
    - 16.4. **Writes keep what is stored.** A read-only or hidden field left out of a save keeps its value; a create
      gives it its default. A read-only field sent with another value, and a hidden field sent at all (whatever its
      value, since an answer that depended on it would tell what it holds), refuse the save with VALIDATION naming it
      (`entries.errors.fieldReadOnly`, `entries.errors.fieldHidden`): more honest than ignoring it, and the admin's form
      sends neither. A language's text is guarded the same way. Restoring a version restores the other fields and keeps
      the locked ones as they are now, in every language. Publishing and unpublishing change no field. There are no
      bulk edits or duplicates of entries; exports of entries (the instance export) stay with admins. Known limit
      (Dimitri, 14 November 2026): a hidden required field without a default refuses a create, or a publish, naming a
      field the member doesn't see; the docs advise against it.
    - 16.5. **The admin.** The entry editor leaves hidden fields out and shows read-only ones disabled, with a note
      read with the field; the list has no column for a hidden field.
17. **Team groups and entry limits of custom roles** (14 November 2026). Beside field rules (point 16), which limit
    fields, a custom role may limit which entries its members change (Dimitri, 14 November 2026).
    - 17.1. **Team groups.** Admins (`team.manage`) make groups on the Team screen's Groups tab and put team members in
      them; a member may be in several. Tables `team_groups` (a unique name) and `team_group_members`, the team's
      (`features/team/server/groups.ts`). Creating, renaming, changing members and deleting are audited (`groups.create`,
      `groups.update` with the members added and removed, `groups.delete`). Deleting a group takes it off its members and
      off every entry (the foreign keys cascade); a member who is deleted leaves their groups.
    - 17.2. **An entry belongs to its creator's groups** as they are when it is made, copied in the create's
      transaction; nothing is picked when creating. Entries live in a table per collection, a plugin's too, so their
      groups are kept in one table of core's, `entry_groups (collection, entry_id, group_id)`, like the trash
      (`entry_trash`), without a foreign key to the entry; deleting an entry forever forgets its groups, and a plugin's
      are backed up and forgotten with its collections. The creator is the team member behind the actor: a person, or
      the owner of the token that made it (an automation or a data token acts as its owner, so `createdBy` is theirs
      too). Core's own work, a plugin acting as itself and a service have no team member, so their entries start in no
      group. Singletons have no groups: nobody owns their one entry. Admins change an entry's groups in the entry editor
      (`GET`/`PUT /api/collections/:slug/:id/groups`, session only), audited as `collections.<slug>.groups`.
    - 17.3. **The limit.** Per collection the role may edit, delete or publish (not singletons), one setting for all
      three: **All entries** (the default, never stored, so nothing changes until it is set), **Their group's entries**
      (`group`: an entry sharing at least one group with the member, and the entries they created) or **Only their own**
      (`own`: `createdBy` is the member). One setting rather than one per action: an editor who may publish only some
      entries but edit all of them is what reviews already give (a role without publish). Stored with the role,
      as the `entries` condition of its update, delete and publish grants of that collection (`custom_roles.grants`
      since migration `0071_team_role_grants`; `custom_roles.entry_limits` from migration
      `0057_team_groups_and_entry_limits`), checked like field rules (a collection
      that does not exist, a singleton, or any limit on a plugin's role is refused) and announced to every container as
      custom roles are (point 11). `canOnEntry` (`kernel/permissions.ts`) is `can` with the condition.
    - 17.4. **Enforced in core's services.** Saving (every language), restoring a version (and so reverting an AI
      change), publishing and its prechecks, unpublishing, deleting (to the trash), restoring from the trash and deleting
      forever each check the limit after their own permission check, on the entry's row as they lock it
      (`assertWithinLimit`, `features/entries/server/entry-groups.ts`); so do scheduling and canceling a schedule (a
      schedule's publish runs as its maker, checked again), submitting for review (`update`), approving, sending back
      and a reviewer's withdrawing (`publish`), and a release's publish of each item. Refused with FORBIDDEN
      `entries.errors.onlyOwn` or `entries.errors.onlyGroup`, naming the collection's entries. Emptying the trash keeps
      what the member may not delete. Viewing stays as the collection allows: lists, entries, versions and the trash
      show these entries, marked (`meta.limited`, a trash item's `limited`). Creating is unaffected.
    - 17.5. **Who it applies to.** An editor with the custom role and every token of theirs (automation and data
      tokens follow their limits, as with field rules). Admins, editors with the defaults and AI accounts are unaffected;
      plugin roles hold no collection actions, so they have none; plugins acting as themselves, services and core's own
      work have no custom role.
    - 17.6. **The admin.** The role dialog's "Which entries" section, per collection; the entry list shows a lock on an
      entry the member may only view, and the entry editor says so and offers nothing that changes it; the Trash screen
      marks such entries with their actions off. Bulk publish, unpublish and delete send each item on its own, so each is
      checked, and those refused are counted in one message with the first reason.

18. **Team sign-in through the client's identity provider** (OpenID Connect; Dimitri, 14 November 2026, providers
    widened to three in the G1 triage of 18–19 November 2026; built in batch KA4). An instance may let its team sign in
    with the client's own Microsoft Entra ID, Google Workspace or Keycloak, through Better Auth's `generic-oauth` plugin
    on the team's instance only; users keep their own sign-in (point 3). `@better-auth/sso` is not used: one client per
    instance means one tenant and a provider or two, so SAML, providers per organisation and routing by domain bring
    nothing.
    - 18.1. **The operator sets it in the environment**, read only by the API's `config.ts`: a provider is on when its
      client id is set (`SHADE_OIDC_MICROSOFT_*` with the tenant's GUID, `SHADE_OIDC_GOOGLE_*`, `SHADE_OIDC_KEYCLOAK_*`
      with the realm's issuer), at most one of each, any of them together, and `SHADE_OIDC_DOMAINS`, the email domains
      the team signs in with, is required with any. A setting given in part, a tenant that isn't a GUID or an issuer that
      isn't https refuses to start. The Team screen shows them to admins, with each redirect address, and nobody can change them there: who may sign in is a security boundary,
      and an admin who could change the tenant or the domains could leave a way in that outlives their removal (as with
      the limits, [0002](0002-an-instance-anywhere-docker-runs.md) point 17).
    - 18.2. **The ID token is always verified** against the keys the provider publishes: signature, issuer, audience,
      expiry and the nonce, with PKCE and state, all Better Auth's (`requireIdTokenVerification`; while a provider's keys
      can't be read, its sign-in fails and signs nobody in). Only `openid email profile` is asked for, and the provider's tokens are not kept.
      Microsoft is pinned to the client's tenant by its issuer and its `tid`; for Microsoft only the ID token's claims
      are read, never Graph.
    - 18.3. **Nobody is created this way.** The provider's address (its `email` claim, never a display name or UPN) must
      be in an allowed domain and proved by SHADE's rule: Microsoft's tenant, Google's `email_verified` with a hosted
      domain (`hd`) equal to the address's, Keycloak's `email_verified`. It must be the current address of an active
      team member who isn't an AI account, checked on the first link and on every sign-in after (`validateUserInfo`, so a
      refused sign-in writes nothing). The first sign-in links the provider's account (`oid` for Microsoft, `sub` for the
      others); later sign-ins go by the link. Changing a member's address, or making them an AI account, removes their
      links. A member who was invited and has no password yet may sign in this way, which accepts the invitation.
    - 18.4. **Refused like a wrong password**: back to the sign-in page with one message, audited as
      `team.login-failed` (`method: oidc`, with the provider). A sign-in is `team.login` with `method: oidc`. The start
      and the provider's answer each count against the team's sign-in budget (point 7).
    - 18.5. **The provider's two-factor counts.** SHADE asks no code after a provider's sign-in; requiring MFA at the
      provider is the operator's job, and the docs say so. SHADE's two-factor stays for password sign-in.
    - 18.6. **Only SHADE's start route and the provider's answer (`/callback/<provider>`) are reachable.** Better Auth's
      `/sign-in/social` is not served, and signing in with an ID token the browser sends is refused there as well.
      Signing out of SHADE does not sign the person out of the provider, and sign-ins the provider starts are refused.
    - 18.7. **`SHADE_OIDC_REQUIRED`**: team members other than admins sign in through a provider only. Their password,
      code and passkey sign-ins are refused (a right password is told to use the provider), they get no reset links,
      and they need no invitation. Admins keep a password and a second factor, for an outage at the provider and for
      signing in again for one step (point 2).
    - 18.8. **Turning someone off at the provider doesn't end their SHADE sessions** (they last up to 14 days).
      Deactivate them in SHADE as well; the docs say so.

### The numbers

| What | Value | Where |
| --- | --- | --- |
| The team's password sign-in | 10 per address per 15 minutes, and 20 per account | `signInLimit`, `accountLimit` (`controllers/auth.ts`); `LIMITS.teamSignIn`, `teamSignInAccount` (`apps/api/src/http/limits.ts`) |
| The team's code step, passkey sign-in (each endpoint), reset and confirmation links | 10 per address per 15 minutes; reset emails also 3 per account an hour | `signInLimit`, `accountLimit`; `LIMITS.teamResetAccount` |
| The team's sign-in through an identity provider: the start and the provider's answer (point 18) | 10 per address per 15 minutes each | `auth.oidc`, `auth.oidc-callback` (`controllers/auth.ts`) |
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

With point 18 (24 November 2026) the team signs in through `generic-oauth`, so the OAuth advisories above were read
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
- **Keeping the hand-written sign-in.** Users need confirmation, reset and later more; Better Auth gives them
  reviewed and maintained. Its rules were carried over as requirements and tests.
- **Better Auth deciding permissions** (its admin, organisation, API key or access-control plugins). They would sit
  beside `can()` and the audit log, so a check could pass one and not the other.
- **Better Auth's API keys for SHADE's tokens.** A plugin more, nothing gained: tokens are for systems and AI clients.
- **Better Auth's plugins beyond the reviewed ones**, the OIDC provider, MCP and device authorisation above all: most of
  2026's advisories were there. Each new plugin needs its own decision and review.
- **`@better-auth/sso` for the team's identity providers** (point 18): SAML, providers stored per organisation and
  routing by domain, none of which one client per instance needs; one more package to review.
- **Identity providers set by an admin in the settings** (point 18.1): an admin could add their own tenant beside a
  member's address and keep a way in after their removal; and the team's sign-in would be rebuilt on every save.
- **Trusting a provider by name to link accounts, or matching on the UPN** (point 18.3): Microsoft doesn't verify every
  address it puts in a token, and the UPN can change; SHADE's own rule decides, on the address only.
- **Asking for SHADE's code after a provider's sign-in** (point 18.5): a second MFA nobody wants, and Better Auth's
  callback can't take a step after it.
- **Better Auth's `secondaryStorage` in Redis**, now that every instance has Redis. It would move sessions out of the
  database of record and bring GHSA-2vg6-77g8-24mp's case back; sessions stay in Postgres.
- **Confirming an address by opening a link (a GET).** Mail scanners open links; a stranger who signed up first would
  get the account confirmed with their password.
- **Admins confirming an address by hand.** It confirms whatever password the account has, whoever chose it.
- **One budget for every user email.** Anyone could keep an owner from the reset that gives the address back.
- **Leaving the per-address limits shared behind a static host's proxy.** One visitor could use up every visitor's
  budget. Netlify's own means were not enough: its proxy rules' custom headers are fixed text in `netlify.toml` (a
  secret only by rewriting the file during the build), its signed proxy redirects (`X-Nf-Sign`) prove a request came
  from Netlify but carry no visitor address, and it documents no header with the visitor's address that a visitor
  could not also send. Hence the Edge Function (point 7).
- **Roles per team member as their own lists of actions.** Named sets are seen, reused and audited as one thing; a team
  member keeps one fixed role plus at most one custom role.
- **Custom roles for admins, AI accounts or plugins.** Admin stays everything, `ai` keeps its hard limits, and a
  plugin's rights come from its declaration only.
- **Per-plugin account tables** (each plugin signing its own users in): one person would have two sign-ins, and
  privacy and sign-in security would be built again in every plugin, unseen by core. One account per instance, kept by
  core; a plugin keeps roles and at most a profile table ([0011](0011-visitors-routes-and-groups.md)).
- **Keeping the made-up admin for background work** (point 14): background work could do whatever an admin can, and a
  mistake in it would be a mistake with every right.
- **No actor for background work** (point 14): every service would need a second way to say "core may do this", which
  is what a role already is.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A Better Auth plugin with a flaw | Only reviewed plugins load; the OIDC provider, MCP and device authorisation plugins never | `shade/test/features/team/server/auth.test.ts`: "loads exactly the reviewed plugins for editors and for visitors", "never loads the OIDC provider, MCP or device authorisation plugins", "never imports the OIDC provider, MCP or device authorisation plugins anywhere" |
| A core option switched on (social sign-in, cookie cache, secondary storage, database rate limits, account linking, changing the address), making a harmless advisory apply | The core options test | `auth.test.ts`: "keeps the core options the advisory check relied on" |
| A forged or replayed ID token, one for another client or tenant, or a provider answer meant for another browser (point 18) | Better Auth verifies the token against the provider's keys (issuer, audience, expiry, nonce) with PKCE and state; providers can't skip it; Microsoft is pinned to the tenant | `apps/api/test/flows/team-oidc.test.ts`: "refuses a token signed with another key, and an answer whose state is not this browser's"; `auth.test.ts`: "holds every identity provider to the reviewed options (decision 0006 point 18)"; `shade/test/features/team/server/oidc.test.ts` |
| Someone without a team member's place signing in through the provider: an unknown address, another domain, an unverified address, a personal Google account, an inactive or AI member (point 18) | Nobody is created; SHADE's rule and the member's state are checked before anything is linked | `team-oidc.test.ts`: "refuses an unknown address, another domain, an unverified address, an inactive or AI team member: nothing is created or linked"; `oidc.test.ts` |
| The provider's account still opening the member after their address changed hands (point 18) | The links go with the address; the address must still be the member's on every sign-in | `team-oidc.test.ts`: "ends the link when the team member's address changes, and refuses the provider's account for the new one until it matches" |
| An ID token sent by the browser, or a stored provider token, used to sign in (point 18) | `/sign-in/social` is not served and refuses an ID token; provider tokens are not kept | `team-oidc.test.ts`: "never serves Better Auth's own social sign-in, so an ID token from the browser signs no one in", "signs an invited team member in by their verified address, accepts the invitation and keeps no provider tokens" |
| An editor keeping a password way in where the team must use the provider (point 18.7) | Password, code and passkey sessions refused for non-admins; no reset links or invitations | `team-oidc.test.ts`: "refuses an editor's password, sends them no reset link or invitation, and lets admins keep theirs" |
| Permissions slipping into Better Auth | Only the three files above import it, with the names listed | `auth.test.ts`: "keeps Better Auth’s imports to the team and users parts’ auth files, and to what they import today", "has decision 0006 name every plugin, every file that imports Better Auth, and the reviewed version" |
| An unreviewed version | The exact pin, the lockfile, `REVIEWED_VERSION` matching this record; the advisory check before each release | `auth.test.ts`: "pins Better Auth to one exact version everywhere, the one its advisories were checked against"; `test/scripts/better-auth-advisories.test.ts`: "keeps the advisories that cover a pinned package, from both lists, once each", "counts an advisory from Better Auth’s repository that names no package as covering better-auth, so it is never skipped" |
| Guessing passwords around a limit: rotating IPv6 addresses in a /64 or /64s in a /48, mixing IPv4 and mapped spellings, a burst at once, another spelling of the path | SHADE's limiter in front, by `rateLimitSubject`, counted in one step, by the normalised path, and per account | `apps/api/test/http/middleware/protection.auth-limits.test.ts`: "is limited per IPv6 /64: a fresh address in the same network gets no new budget", "counts an IPv4-mapped IPv6 address as its IPv4 address", "holds under a burst of attempts at once: each one is counted in one statement (unlike GHSA-44jh-23m7-hpcf)", "is counted however the path is spelled", "gets no budget of its own from another spelling of the path", "limits signing in to 20 a quarter hour for one address, from 21 networks; other accounts still get in"; `apps/api/test/http/client-ip.test.ts`: "counts every address of one /64 as one, and the next /64 apart (decision 0006)" |
| Sharing one budget for every visitor behind a static host, or a visitor posing as that host's proxy to pick their own address | `X-Shade-Client-Ip` counts only with `SHADE_PROXY_SECRET`'s value in `X-Shade-Proxy-Secret`, compared in constant time; the worker and the Edge Function drop both headers when a visitor sends them and send the secret to the user API only; plugins never get the secret header | `apps/api/test/http/client-ip.test.ts`: "takes the visitor the proxy names only with the right secret, and only one valid address", "counts the visitor the proxy names, and ignores the header without the secret"; `packages/client/test/forward.test.ts`: "sends SHADE_PROXY_SECRET and the visitor's address to the user API only, never what the visitor wrote"; `packages/cloudflare/test/worker.test.ts`: "forwards the user API to USER_API_URL when switched on, with the proxy secret and Cloudflare's visitor address"; `packages/astro/test/static-host/files.test.ts`: "reads SHADE_PROXY_SECRET from Netlify.env and the visitor's address from context.ip, never from the file or a header"; `apps/api/test/http/controllers/plugins.user-routes.test.ts`: "never hands a plugin the static host’s proxy secret, and takes the visitor it names only with that secret" |
| Signing in again with a stolen session: the password alone, a passkey or code of another account, or a confirmation that opens a session | The password and a second factor the team member set up; no session made; the step limits and audits attempts | `shade/test/features/plugin-manager/server/approvals.test.ts`: "approves only after signing in again within five minutes: the password with two-factor or a passkey, never the password alone", "refuses an admin with neither two-factor nor a passkey, and tells them to set one up", "uses a ticket once, for one session and one package hash"; `e2e/tests/plugins-approvals.spec.ts`: "approves a server package nobody signed after signing in again with a passkey, and revokes it (decision 0007)" |
| A stolen session adding a passkey, which then signs in without the password | Adding one needs the password first, for that session and five minutes | `shade/test/features/team/server/team.passkeys.test.ts`: "needs the password first, for this session only and for five minutes", "is for a person who is signed in, never without a session" |
| An old invitation or password link used after the address changed hands | Links go when the address is no longer the member's, or an admin sets the password | `shade/test/features/team/server/password-links.test.ts`: "forgets every password link once the address it went to no longer belongs to the member, or an admin sets the password" |
| A rate-limit counter reset by a Redis restart letting a burst through, or sign-in let through while Redis is down | Per-account limits and audited refusals still hold; counting stays atomic per attempt; while Redis is down sign-in is refused with 503, never uncounted | `protection.auth-limits.test.ts`, on Valkey; `apps/api/test/http/middleware/protection.rate-limits.test.ts`: "refuses signing in with 503 before Better Auth sees it, for the team and for users, recorded in the error log"; `approvals.test.ts`: "refuses signing in again as UNAVAILABLE while its attempts cannot be counted, before the password is checked" |
| Keeping the owner from a reset by spending the inbox's budget | Reset links have a budget of their own | `protection.auth-limits.test.ts`: "gives reset emails a budget of their own, so sign-up and resend requests never keep the owner from a reset", "sends one inbox 3 sign-up and confirmation emails an hour together; other inboxes still get theirs" |
| Pre-account hijacking with open user sign-up | Confirming takes the token and the password; Better Auth's link is off; a reset confirms and ends every session; a second sign-up sends the owner a link | `shade/test/features/accounts/server/users.test.ts`: "never confirms through Better Auth’s own link, however it is reached (decision 0006)", "gives the address to its owner when someone signed up with it first (pre-account hijacking, decision 0006)", "ends every session when the password is reset, so nobody keeps a way in (decision 0006)", "sends the password link as a reset email that confirms the address once used"; `apps/api/test/flows/user-confirm.test.ts`: "gives a stranger who signed up with someone else’s address nothing, even when the link is opened", "runs the whole flow from the email as sent: sign-up, the link in it, the account page with a wrong and the right password", "refuses another site’s page, malformed input, and works only while accounts are on", "limits guessing the password with one link to ten a quarter hour, however many addresses ask" |
| A reset token in a log, analytics or browser history | The token travels in the fragment; Better Auth's redirect answers 404; a reset with the token in the query string is refused (400) | `users.test.ts`: "leads to the account page the user came from, on the site only, with the token in the fragment (decision 0006)"; `apps/api/test/flows/user-reset.test.ts`: "runs the whole reset from the email as sent: the token only in the fragment, Better Auth’s redirect refused" (which also posts the token in the query string and expects 400), "sends the user the site’s account page with the token in the fragment, and the reset works", "refuses an editor without the permission (403), an unknown user (404), and no session (401)" |
| A user's session reaching the admin, or a team member's the user routes | Two instances with their own cookies and keys | `users.test.ts`: "keeps users out of the admin: an editor session is not a user session, and the other way round" |
| Telling accounts apart by timing or by the answer | Every bad sign-in fails the same way; reset links never say whether an account exists | `shade/test/features/team/server/team.test.ts`: "fails every bad sign-in identically, without revealing accounts by timing"; `password-links.test.ts`: "never tells whether an account exists, and sends nothing to unknown, inactive or AI accounts" |
| Locking every admin out | The last active admin is never removed, under row locks | `team.test.ts`: "never removes the last active admin and blocks self-lockout", "keeps one admin when two are demoted at the same moment", "never deletes the last active admin" |
| A flood of user sign-ins keeping the team out, or exhausting memory | Two lines, the team first, at most 50 waiting and 10 seconds each, then 503 | `shade/test/features/team/server/crypto.limit.test.ts`: "keeps at most 50 waiting in each line, refuses the next as UNAVAILABLE, and lets editors go first", "refuses a hash that waited 10 seconds as UNAVAILABLE and takes it out of the line" |
| A custom role reaching what stays with admins, an admin or AI account given one, or a role in use deleted | The Roles service refuses them; `can()` refuses admins' actions to a custom role whatever its stored row lists | `shade/test/kernel/permissions.test.ts`: "never grant an action that stays with admins, whatever the stored role lists", "cannot be given email.send, which only the system and admins hold"; `shade/test/features/team/server/roles.test.ts`: "keeps users, tokens, the audit log, settings and plugins with admins", "lets a role read the settings, but not the records with personal data behind them", "refuses admins' actions, unknown actions and keys, roles for non-editors, and deleting a role in use" |
| A plugin's role holding a core action, another plugin's action or another plugin's role (point 15) | The loader refuses the manifest; the Roles service refuses the action, a forged request too, and never takes a required one off | `shade/test/kernel/plugins/loader.test.ts`: "rejects a team role naming a core action, another plugin's action or another plugin's role (plugin roles)"; `roles.test.ts`: "lets an admin rename a plugin role and change its other actions, never its required ones or anything outside the plugin"; `e2e/tests/plugin-roles.spec.ts`: "the Roles screen shows a plugin's role with its required actions locked and only the plugin's actions" |
| A plugin role's holder managing anyone outside its `team.roles.give`, giving a core role, an admin's role or another plugin's, or making an admin (point 15) | Core's team services check the member's role and the role given against the caller's role's `manages` | `shade/test/features/team/server/team.plugin-roles.test.ts`: "refuses giving a role outside the list: core's roles, an admin's role, another plugin's, none", "refuses touching a member outside the list, whatever the request", "lists only the members of the roles it manages"; `e2e/tests/plugin-roles.spec.ts`: "a lead sees only the members of the roles it manages on the Team screen, and invites one" |
| An update undoing an admin's choices, or a removed plugin's members keeping access (point 15) | Updates only add; removal deactivates the members | `roles.test.ts`: "on an update adds what the plugin newly declares, and never puts back what an admin took off", "removing the plugin takes its roles away and deactivates their members, who keep their history" |
| A team member reading, searching or changing a field their custom role hides or makes read only, through the admin, the API, a token, a related entry, a version, a comparison or a restore (point 16) | The entry services apply the role's field rules on every read and write; the Roles service keeps rules to real fields and away from plugin roles | `shade/test/features/entries/server/field-rules.test.ts`: "leaves hidden fields out of what the admin reads: lists, entries, versions and what changed", "refuses filtering, sorting and searching on a hidden field", "leaves hidden fields out of related entries read with depth", "keeps read-only and hidden fields as stored on a save, and refuses one sent changed, naming it", "gives read-only and hidden fields their defaults on a create", "guards another language's text the same way", "restores a version without touching the fields the member may not change", "holds for a token of the member: a data token keeps its grants, within its owner's field rules"; `shade/test/features/search/server/search.test.ts`: "never finds an entry by a field the team member's role hides (decision 0006 point 16)"; `shade/test/kernel/permissions.test.ts`: "apply to an editor with the role and to every token of theirs, and to nobody else"; `permissions.test.ts`: "never hide a collection's title field: it shows in pickers, the trash and the audit log, so it may only be read only"; `roles.test.ts`: "keeps field rules per collection, which reach the permission check, the session and the audit (decision 0006 point 16)"; `e2e/tests/field-rules.spec.ts`: "a custom role hides one field and makes another read only" |
| A team member editing, deleting, publishing or restoring an entry outside their custom role's entry limit, through the admin, the API, a token, a version restore, the trash, a schedule, a review or a bulk action (point 17) | The entry services check the limit on the entry's locked row after their own permission check; publishing's schedules and reviews check it before they act; each item of a bulk action is a request of its own | `shade/test/features/entries/server/entry-limits.test.ts`: "limited to their own entries, lets a member change those, and view but not change the others", "limited to their group's entries, lets a member change those and their own, never another group's", "holds for restoring a version and deleting forever", "checks each item of a bulk action, so a mix of entries is partly done and the refused ones are reported", "holds for a member's tokens: automation and data tokens follow their limits", "holds for schedules and reviews: scheduling, approving and sending back count as publishing"; `shade/test/kernel/permissions.test.ts`: "limit editing, deleting and publishing to their own entries, or their groups' (and their own), never viewing or creating", "apply to an editor with the role and every token of theirs, and to nobody else"; `e2e/tests/entry-limits.spec.ts`: "a custom role limited to the group's entries: another group views, the same group edits" |
| A member putting an entry in their group to reach it, or joining a group (point 17) | Only admins (`team.manage`) change groups and an entry's groups, on session-only routes; an entry takes its creator's groups once, when it is made | `shade/test/features/team/server/groups.test.ts`: "is for admins only: editors, custom roles and nobody signed in are refused"; `entry-limits.test.ts`: "lets admins change an entry's groups, audited, which moves it in or out of a member's reach", "copies the creator's groups onto a new entry, for a person and their tokens, never for core, plugins or services"; `apps/api/test/sweep/access-table.ts`: the `/api/team/groups` and `/api/collections/:slug/:id/groups` lines |
| A deleted group still opening entries to its former members (point 17) | Deleting a group cascades to `entry_groups` and `team_group_members` | `entry-limits.test.ts`: "takes a deleted group off every entry, and a member then reaches only their own" |
| A role taken away still working | Roles take effect on the next request | `roles.test.ts`: "changes take effect at once, and the role can be taken away"; `e2e/tests/roles.spec.ts`: "a custom role gives an editor exactly the chosen actions" |
| An account given the `plugin` role to escape custom roles, or a person passing as a plugin | `TeamRole` refuses `plugin`; `TeamMemberName` refuses `plugin:` names | `permissions.test.ts`: "cannot be given to an account, so it never gets a custom role either (0006)"; `team.test.ts`: "never lets a person pass as a plugin: no "plugin:" names, and the audit log marks a plugin by its role (decision 0008)" |
| A token doing more than its kind | Read tokens only read; only build tokens report builds; data tokens reach their collections within their owner's role | `permissions.test.ts`: "only read, whatever the owner may do", "never report builds; only a build token does", "reach only their collections, read or write, within the role of their owner"; `apps/api/test/routes/data.test.ts`: "refuses everything else: other collections, writing with a read grant, no token"; `team.test.ts`: "creates, limits by kind, expires and revokes API tokens" |
| An automation token doing what stays with people, outliving its owner's rights, or mixed with a session | The actions no automation token holds; its owner's role **and** its list; session-only route groups; never a token and a cookie together | `team.test.ts`: "makes automation tokens that act as their owner, within the actions chosen and never past them (decision 0006 point 12)", "expires and revokes automation tokens like the others"; `apps/api/test/sweep/access-sweep.ts` (run by `access.test.ts`): "takes an automation token or a session on the admin API, never both, and never mixes them up (decision 0006 point 12)"; `e2e/tests/tokens.spec.ts`: "creates an automation token that may use the admin API with only the actions chosen" |
| The AI publishing, deleting or touching configuration | The AI's ceiling (`CEILINGS.ai`, classes `admin` and `never-ai`), read by `decide()` and `isMcpForbidden`; the `ai` role drafts only | `shade/test/features/ai/server/mcp/tools.test.ts`: "never uses a forbidden action", "classifies every action as allowed or forbidden (new actions must be decided explicitly)", "never lets MCP publish or delete entries of any collection, a plugin's too", "drafts entries, never publishing them" |
| An account step called on a visitor's behalf by a page: signing out, deleting, or reading who is signed in for another site | The account action reaches only SHADE's own routes, by fixed steps; only reading who is signed in runs on load; the user API answers the site's origin only ([0011](0011-visitors-routes-and-groups.md)) | `packages/render/test/account.test.ts`: "reaches only SHADE's own account routes"; `packages/tree/test/events.test.ts`: "account reads who is signed in on load, and changes the account only from a form a visitor sends with its fields" |
| An email link's token reaching the page, a binding, the state, analytics or the history | Read once by the island runtime, taken off the address bar at once (also an older `?token=`), kept in memory, given only to its step | `account.test.ts`: "takes an email link's token off the address bar at once, and gives it only to its own step"; the site's `e2e/site.spec.ts`: "the account pages keep the token of a link off the address bar, and out of the page" |
| More of the visitor than their name and email in the page | The account state holds `name` and `email` only, whatever the session answers | `account.test.ts`: "reads who is signed in, their name and email only, with the visitor's cookie" |
| Learning who has an account from the reset form | A reset request says the same either way | `account.test.ts`: "links emails back to this page, and says a reset link was sent whether the address has an account or not" |
| A bug in background work doing what an admin can (point 14) | The `system` role holds only `SYSTEM_ACTIONS` and reads collections | `permissions.test.ts`: "holds exactly SYSTEM_ACTIONS of core's actions", "reads every collection but never writes, publishes or deletes, and gets no plugin's actions" |
| Background work passing as a signed-in person (point 14) | `assertSignedIn` refuses the system actor | `permissions.test.ts`: "is nobody signed in" |
| Core's own work started in a plugin's context passing as that plugin, or the plugin as the system (point 14) | `systemContext` records its context as no plugin's | `shade/test/kernel/context.test.ts`: "is no plugin’s: core’s own work never carries the plugin it was called in" |
| Core's email sent by any caller (point 14) | `sendEmail` checks `email.send` for core's own mail | `shade/test/features/email/server/email.test.ts`: "sends core's own email only as the system or an admin, never as an editor or nobody" |

What is left: the owner's own mailbox. Whoever reads it can confirm or reset any account for that address, as with every
email-based sign-in. A confirmed account whose password the stranger chose can still come about, but only with the
owner's help (entering a password the stranger gave them, or passing the link on); the confirmation email says to ignore
it when one didn't make an account, and a reset ends it. Better Auth's limiter for the team keeps its counts per
process: a second line only, SHADE's is the one that holds. The advisory check reads GitHub; reviewing what it finds
stays a person's work. Trusted plugins and `shade-site` could import Better Auth or reach the users' auth through the
API's process: a trusted plugin can do anything that process can
([0007](0007-trusted-and-untrusted-plugins.md)); the official plugins and the site can run the same import scan
(`modulesIn` in `shade/test/features/team/server/auth.test.ts`) in their own tests, and until they do their reviews
check it.

## Consequences
- A new Better Auth plugin, a new import of it, a changed security option or another version is a reviewed change: the
  test fails until its list, `REVIEWED_VERSION` and this record say so. The test and `better-auth-advisories.mjs` read
  this record: its file name, the backticked names above, the section *The advisory check* (its last
  "Against `<version>`" line is the version checked) and every GHSA id it names.
- The way out stays open. SHADE owns its team, roles, custom roles, API tokens, user tables, links and user API, and
  its own password hashes (scrypt). Replacing Better Auth means swapping each part's `auth.ts` and `auth-store.ts` and
  Better Auth's tables (`auth_users`, `auth_sessions`, `team_credentials`, `auth_verifications`, `auth_two_factors`,
  `auth_passkeys`, `user_logins` and the users' session, account and verification tables) in one migration, not the
  accounts, the frontends or the API.
- Every frontend with user accounts needs the confirm and reset steps, with the token read from the fragment
  (`location.hash`) and cleared with `history.replaceState`: `@shadestack/render`'s account action does this, and the
  website plugin's account starters use it (shade-docs: `content/3.guide/4.users-and-security/2.user-accounts.md`). A
  user who resets is signed out on every device.
- Tables `custom_roles` and `team_members.custom_role`; the actor carries the custom role's key. Review workflows build
  on custom roles that may update but not publish ([0012](0012-drafts-schedules-reviews-and-releases.md)).
- `api_tokens` has a `grants` column, the automation token's actions and the kinds `read`, `build`, `mcp`, `data`,
  `automation` and `service`.
- A site behind a static host's proxy sets `SHADE_PROXY_SECRET` on both sides, or its visitors share one budget.
- The audit log tells core's background work from a person (`system: <name>`), and a bug in a schedule cannot do what an
  admin can. `SYSTEM_ACTIONS` is one more list to keep: a new background job adds what it needs there, in the same
  change.

## Revisit when
- A client needs another Better Auth plugin: organisations, an identity provider (the OAuth 2.1 provider plugin) or SSO.
  Each gets its own decision and review first.
- A release's advisory check finds an advisory that touches SHADE's parts.
- A client's identity provider speaks only SAML (an old ADFS, some government providers), or a client wants people
  turned off at the provider to lose SHADE at once (SCIM) (point 18).
- CI runs again on GitHub's runners ([0020](0020-releases-licence-and-names.md)): the weekly `advisories` job then runs
  too; see that a failure reaches someone.
- The owner being kept from a reset link shows in the audit log for real: a reset only an admin can send, or a budget a
  used link restores, would be next.
- A client's frontend can't ask for the password on confirming: only with a confirmation that proves more than a GET,
  never by switching `/verify-email` back on.
- Redis outages make the 503 on sign-in a real cost.

## History
- 19 October 2026: Better Auth 1.7.10 taken after the advisory check, approved by Dimitri (1.7.6 before).
- 20 October 2026: written, consolidating the old records named above.
- 21 October 2026: accepted; names revised (the team, users, a token's kind); paths and names follow naming pull
  requests 2 and 3.
- 22 October 2026: custom roles announced between containers through Redis instead of re-read by polling (point 11).
- 22 October 2026: the team and users rename built (naming pull requests 6 and 7; migration
  `0011_users_team_and_users_renamed`, which also rewrote the names stored in custom roles and the audit log).
- 22 October 2026: the visitor API became the user API: its paths, the users' cookie, the label of their signing key
  (so sessions from before ended) and the rate limits' names (point 3).
- 23 October 2026: signing in again for one step, first for approving a plugin (point 2), with the passkey plugin's
  option (point 4).
- 23 October 2026: rate limits count in Redis, `rate_limits` dropped; sign-in fails closed (point 7).
- 24 October 2026: a token's kind is `api_tokens.kind` (was `scope`; migration 0017, naming pull request 8);
  `rebuild.*` and `build.report` (were `deploy.*` and `deploy.report`; migration 0018, naming pull request 9).
- 31 October 2026: the site's account pages became pages of the site, from the website plugin's starters, reaching the
  account through the account action (point 3).
- 4 November 2026: the system actor accepted and built (point 14; was 0027): `Role` gains `system` (point 10), core's
  email needs `email.send` (point 11).
- 4 November 2026: the token kind `service` and the role `service`, for the client's services (points 10 and 12;
  [0002](0002-an-instance-anywhere-docker-runs.md) point 14).
- 5 November 2026: Better Auth 1.7.14, then 1.7.17 (approved by Dimitri before it was a week old), each after its
  advisory check; `confirmUserAddress` refuses a link sent to another account with the same address (point 8).
- 5 November 2026: behind a static host, the proxy names the visitor with `SHADE_PROXY_SECRET` (point 7): first for
  Cloudflare Pages' worker, then for Netlify through an Edge Function shaped like the worker.
- 5 November 2026: automation tokens (point 12; migration `0029_team_automation_tokens`).
- 12 November 2026: Better Auth 1.7.18 after its advisory check; the `minimumReleaseAgeExclude` entries for 1.7.17
  removed.
- 12 November 2026: adding a passkey needs the password first; invitation and password links go when the address
  changes or an admin sets the password; privacy's find and erase take a session only (points 2 and 12; codebase
  review F2).
- 13 November 2026: 0027 folded in (point 14); statuses and paths checked against the code.
- 13 November 2026: plugin roles (point 15), approved by Dimitri; built with migration `0047_team_plugin_roles`.
- 14 November 2026: team groups and entry limits of custom roles (point 17), as Dimitri chose; built with migration
  `0057_team_groups_and_entry_limits`.
- 15 November 2026: the token kind and role `service` are `program`, `serviceActor` is `programActor`, actions
  `programs.*` (points 10 and 12) ([0049](0049-what-belongs-in-core.md), batch A5).
- 16 November 2026: the admin-only, automation and MCP lists are classes on each action under one `CEILINGS` table
  (points 3, 12 and 13; [0050](0050-one-permission-model.md) point 4, batch P1b part 1); a read or build token no
  longer holds `team.read`, `tokens.read` or `programs.read`, and no collection gives the `ai` role publishing or
  deleting (Dimitri, 16 November 2026).
- 16 November 2026: a custom role is a set of grants (`custom_roles.grants`, migration `0071_team_role_grants`):
  field rules and entry limits are conditions on its grants, and `manages` is the grant `team.roles.give` (points 15
  to 17; [0050](0050-one-permission-model.md) points 2 and 3, batch P1b part 2).
- 17 November 2026: the Roles screen shows the built-in roles read only beside custom and plugin roles, edits a
  role's grants and answers "why can't they" (points 15 to 17; [0050](0050-one-permission-model.md) points 3 and 7,
  batch P1b part 4).
- 17 November 2026: a plugin role's `manages`, read until 0.1.0, removed: it gives roles only with `team.roles.give` in
  `required` (point 15.1), batch K2 (mess review rank 2).
- 17 November 2026: a token's last use is written only when the one stored is older than a minute, instead of an UPDATE
  on every request (point 12; read and publish speed RP4).
- 18 November 2026: Better Auth behind SHADE's own contract (batch AU1, Dimitri): users sign in through SHADE's own
  user API instead of Better Auth's endpoints at `/api/v1/user/auth/*`; `TeamAuth` and `UserAuth` are opaque handles;
  SHADE's links are in `team_links`; Better Auth's columns moved off `team_members` and `users` into `auth_users` and
  `user_logins` (migration `0019_team_users_auth_tables_apart`); its tables stay behind each part's `auth-store.ts`
  (points 2, 3, 5 and 8).
- 24 November 2026: batch S5 renamed core's `publishing` feature `content-delivery` ([0004](0004-the-code-and-the-api.md) point 18): the system action is `content-delivery.build-hooks.sweep`.
- 24 November 2026: team sign-in through the client's identity provider (point 18; batch KA4): Microsoft Entra ID,
  Google Workspace and Keycloak through Better Auth's `generic-oauth` plugin, set in the environment, with
  `SHADE_OIDC_REQUIRED`; point 4 and the numbers list the plugin, the team's account linking and the limits.
- 26 November 2026: Better Auth 1.7.26 after its advisory check, approved by Dimitri.
