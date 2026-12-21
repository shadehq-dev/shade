# Team

A map of the code and tests for team members, roles, signing in, API tokens and appearance. Keep it true in the same
pull request as the code it describes.

The team feature owns the people who run an instance: members and their roles (built-in and custom, plus groups and
module roles), the editors' sign-in (password, passkeys, two-factor, an identity provider), API tokens with presets
and recent calls, each member's appearance, and the first-run owner setup. Better Auth is used only here and in the
accounts feature. The guides are [Team](https://docs.shadehq.dev/guide/people-and-security/team),
[Signing in](https://docs.shadehq.dev/guide/people-and-security/sign-in),
[API tokens](https://docs.shadehq.dev/guide/people-and-security/api-tokens) and
[Appearance](https://docs.shadehq.dev/guide/people-and-security/appearance).

## Code (`shade/modules/team/team/`)

| Folder or file | What it holds |
| --- | --- |
| `feature.ts` | The feature's registration. |
| `shared/` | `auth.ts` (roles, members, actor, inputs), `roles.ts`, `groups.ts`, `permissions.ts` (`team.*`, `tokens.*`, `team.sign-in`), `appearance.ts` (the theme schema with its contrast check and presets), `pinned-pages.ts`, `take-data.ts`. |
| `server/team.ts`, `team.sql.ts`, `directory.ts` | Members, links and tokens tables, the member services and the directory other parts ask. |
| `server/roles.ts`, `groups.ts`, `scope.ts`, `member-runs.ts` | Custom roles, team groups, scoping, runs made as a member. |
| `server/auth.ts`, `auth-common.ts`, `auth-loader.ts`, `auth-store.ts`, `oidc.ts`, `passkey-addition.ts`, `confirm-identity.ts` | The editors' Better Auth instance, identity-provider sign-in, passkeys and identity confirmation. |
| `server/passwords.ts`, `password-links.ts`, `crypto.ts`, `owner-setup.ts` | Passwords, reset and invitation links, token hashing, the owner's first account. |
| `server/token-requests.ts`, `program-tokens.ts`, `actor.ts` | Recent calls of a token, tokens for programs, the actor of a request. |
| `server/appearance.ts`, `pinned-pages.ts` | Each member's theme and pinned pages. |
| `server/take-data.ts`, `export.ts`, `audit-export.ts`, `secrets-rotation.ts`, `kept-data.ts`, `limit-counts.ts`, `alerts.ts`, `events.ts` | Taking a copy of the data, export, audit export, `APP_SECRET` rotation, usage limits, alerts, events. |
| `dash/pages/` | `login.vue`, `create-owner.vue`, `forgot-password.vue`, `reset-password.vue`, `confirm-email.vue`, `profile.vue`, `team.vue`, `roles.vue`, `appearance.vue`, `tokens/`. |
| `dash/components/`, `composables/`, `utils/` | Member, group, role and token screens and pickers; session and passkey composables; token presets and action groups. |

Related code elsewhere: `apps/api/src/http/controllers/team.ts` and `auth.ts` (routes),
`apps/api/src/http/middleware/auth.ts` (token authentication), `apps/api/src/console/` (`create-admin`,
`create-member`, `create-token`), `shade/kernel/actor.ts`, `permissions.ts` and `modules/team-roles.ts`.

## Tests

- Server and shared tests are in `shade/test/modules/team/team/`, mirroring the source paths: `server/auth.test.ts`,
  `team.test.ts` (with `.tokens`, `.passkeys`, `.two-factor` and `.module-roles` variants), `roles.test.ts`,
  `groups.test.ts`, `oidc.test.ts`, `owner-setup.test.ts`, `password-links.test.ts`, `take-data.test.ts` and
  `shared/appearance.test.ts`.
- `server/auth.test.ts` reads the advisory check below: its last entry must be for the pinned Better Auth version.
- Routes and access: `apps/api/test/`; browser tests: `e2e/` specs for sign-in, the team, tokens and appearance.

## Decision records

- [0010 Permissions](../../../../docs/decisions/0010-permissions.md): roles, groups, tokens and presets.
- [0009 Signing in](../../../../docs/decisions/0009-signing-in.md): the editors' sign-in and how Better Auth is held.
- [0007 Postgres and Redis](../../../../docs/decisions/0007-postgres-and-redis.md): secrets, export and taking a copy.
- [0004 An instance](../../../../docs/decisions/0004-an-instance.md): usage limits.
- [0003 The code and the API](../../../../docs/decisions/0003-the-code-and-the-api.md): naming and the directory.

## The advisory check (19 October, 5, 12 and 26 November, and 21 December 2026)
Each check is done with `pnpm advisories:better-auth` and by hand, on both lists. The latest one is for the pinned
version. Where the two lists give different fixed versions, both are given (repository / Advisory Database).

### 19 October 2026: 1.7.10
Against `1.7.10`, on the repository's advisory list (37 advisories) and the GitHub Advisory Database (24 for the Better
Auth packages in the lockfile). The same day's check against 1.7.6, the version before, found four that covered it;
1.7.10 fixes three of them.

| Advisory | What | Fixed in | SHADE on 1.7.10 |
| --- | --- | --- | --- |
| GHSA-fmh4-wcc4-5jm3 | Organisation invitations accepted by an unconfirmed account | needs `requireEmailVerificationOnInvitation` | **Covers it** (no fixed version), but only with the organisation module: not used (point 4 names the setting for later) |
| GHSA-44jh-23m7-hpcf (September, low) | Database-backed rate limits on PostgreSQL exceeded under concurrency (`better-auth`, `@better-auth/drizzle-adapter`) | 1.7.7 | Past it; Better Auth's limiter is in memory (the team) or off (accounts), and SHADE's counts each attempt in one atomic step |
| GHSA-965c-763c-88jm (September, critical) | OAuth state accepted as a magic link token | 1.7.7 | Past it; no magic link, no social or generic OAuth |
| GHSA-r4xp-prcw-77qf (September) | OAuth Proxy accepts a forged profile | 1.7.7 | Past it; the module is not used |
| GHSA-xg6x-h9c9-2m83 (April) | Two-factor skipped through the session cookie cache | 1.4.6 / 1.4.9 | Past it; no cookie cache either |
| GHSA-p6v2-xcpg-h6xw (May) | The limiter keys IPv6 addresses one by one | 1.4.17 | Past it; SHADE's limiter in front, by /64 |
| GHSA-qq9h-g4jm-xgf3 (June) | Pre-account hijacking after magic link or email OTP sign-in | 1.6.22, 1.7.0-beta.10 | Past it; no magic link or email OTP. Accounts' own case: point 8 |
| GHSA-g38m-r43w-p2q7 (May) | OAuth sign-in links to an account registered in advance | 1.6.11, 1.7.0-beta.4 | Past it; no social sign-in |
| GHSA-2vg6-77g8-24mp (May) | Deleted accounts stay signed in with secondary storage | 1.6.11 | Past it; no secondary storage |
| GHSA-wxw3-q3m9-c3jr (May) | OAuth state in a cookie accepted forged | 1.6.2 | Past it; no OAuth |
| GHSA-pw9m-5jxm-xr6h, GHSA-9h47-pqcx-hjr4, GHSA-86j7-9j95-vpqj | OIDC provider and MCP modules: refresh tokens without the secret, plain PKCE and `alg=none`, `javascript:` redirect URIs | 1.6.11–1.6.13, 1.7.0-beta.4 | Past them; never used (point 4) |
| GHSA-cq3f-vc6p-68fh, GHSA-q84f-53jg-9ppm | Device authorisation: anyone approves, the approval doesn't show the client | 1.6.11, 1.7.0-rc.3 | Past them; never used |
| GHSA-392p-2q2v-4372, GHSA-7w99-5wm4-3g79, GHSA-p2fr-6hmx-4528, GHSA-xr8f-h2gw-9xh6 | `@better-auth/oauth-provider` | up to 1.7.0-beta.4 | Not installed |
| `@better-auth/sso`, `@better-auth/scim`, `@better-auth/stripe` (eight in 2026) | SSO, SCIM and Stripe modules | — | Not installed |

In the reviewed parts of 1.7.10: `onAPIError.onError` is awaited and what it throws is only logged (1.7.9), so the
accounts' failures on the server's side reach the error log through `handleUserAuth`; a password reset spends its token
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
| GHSA-4wq4-2ppv-q3hg (critical) | The `@better-auth/expo` module's authorization proxy signs a value it did not issue with the secret; wildcard trusted origins match too much | 1.7.16 | **Covers it**, but only with the `expo()` module: not installed. Accounts' trusted origin is the Site URL's exact origin, no wildcard |
| GHSA-q747-mqgr-4gh7 (high) | The phone number module saves a number before it is verified; phone codes share a namespace | 1.7.16 | **Covers it**, but only with the phone number module: not used (point 4) |
| GHSA-fvxx-76fc-893x | Revoked sessions stay valid with secondary storage, or with the cookie cache on passkey registration and two-factor enrolment | 1.7.16 | **Covers it** (`better-auth`, `@better-auth/passkey`), but only with `secondaryStorage` or `session.cookieCache`: neither is on, held by the core options test. A revoked session is gone from Postgres and every request reads it there |
| GHSA-gv75-j3v8-3crm (low) | Passkeys checked against the request's origin, and `userVerification: "required"` not enforced | 1.7.16 | **Covers it**, but not SHADE's case: the team's passkeys set `origin` to the admin's own (`SHADE_DASH_URL`), which 1.7.14 uses before the request's, and keep the default `preferred`. Held by the core options test |
| GHSA-hwq2-v29r-p69r | Email change links stay valid after the old address changes hands | 1.7.16 | **Covers it**, but only with `user: { changeEmail }`: off for the team and accounts, held by the core options test. SHADE's confirmation refuses a change link (`confirmUserAddress`) and needs the account's password |
| GHSA-2f9c-7xj7-gh55 | The email OTP module's attempt limit can be raced; change codes loosely bound; lookups on accent-insensitive collations | 1.7.16 | **Covers it**, but only with the `emailOTP()` module: not used. Postgres compares addresses exactly, and a reset email goes to the account's own address |
| GHSA-9hm7-xhfp-cx58 | OAuth sign-in reads a string `email_verified` of `"false"` as verified | 1.7.16 | **Covers it**, but only with social or generic OAuth sign-in: none (`socialProviders`, held by the test) |
| GHSA-c85h-5mrr-mgx4 | Organisation admins invite an owner with a padded role name | 1.7.16 | **Covers it**, but only with the organisation module: not used |
| GHSA-g95c-wqvr-8c3j | The admin module's `update-user` changes a phone number with `user:update` alone | 1.7.16 | **Covers it**, but only with the admin and phone number modules: neither is used |
| GHSA-48c2-w96j-mv3m | MySQL with `generateId: "serial"` returns another request's record (`better-auth`, the Kysely and Drizzle adapters) | 1.7.16 | **Covers it**, but only on MySQL or MariaDB with serial ids: SHADE is on Postgres with `generateId: 'uuid'` |

Between 1.7.10 and 1.7.14 the reviewed parts changed little: imported Base32 two-factor secrets are accepted (1.7.14),
type-only exports are no longer declared as values (1.7.13), `getSession` keeps the database error as its `cause`
(1.7.12); the rest is in providers and modules SHADE doesn't use.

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
- A `hooks.before` hook that returns nothing now passes on the headers and cookies it set (1.7.15); the accounts' hook
  only refuses Better Auth's reset redirect, by throwing.
- Passkeys take the expected origin from the server's configuration, never the request, and enforce
  `userVerification: "required"` (1.7.16); the team's passkeys already set `origin` to the admin's own and keep
  `preferred`. A `passkey()` module shared between auth instances (1.7.17): SHADE makes one per team instance.
- A remembered sign-in refreshes its session after an earlier one with `rememberMe: false` (1.7.17); the team signs
  in with `rememberMe: true`.
- The rest is in modules, providers and adapters SHADE doesn't use (phone number, email OTP, organisation, admin,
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
  unconfirmed, and an admin can send the confirmation again. The accounts' flow test holds it ("answers a sign-up whose
  email could not be sent like any other"). The accounts limit refuses in `databaseHooks.user.create.before`, as
  Better Auth now advises.
- Sessions: `getSession` no longer leaves an expired session in the request's context, and `revokeSession`,
  `revokeSessions` and `deleteUser` expire the session cookie when they end the current session (1.7.22). Deleting
  one's own account passes those headers on, so the cookie is cleared by Better Auth as well as by the session's end.
- Verification values: expired ones are deleted when a lookup finds them, at most once a minute per process for the
  sweep (1.7.24, 1.7.26). Two-factor sign-in refuses an expired challenge before checking a code or counting a failed
  attempt (1.7.26); SHADE's team still answers "Invalid code" and audits `team.login-failed`, as for any refusal.
- One module's schema names (`modelName`, fields) no longer leak into another instance of the same module in one
  process (1.7.19): the team's two-factor and passkey modules are made per instance with SHADE's table names.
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
  Auth's limiter is unchanged. The rest is in modules, providers and adapters SHADE doesn't use (the OAuth provider,
  MCP, CIMD, DPoP, SSO, SCIM, Stripe, Expo, Electron, SIWE, organisation, admin, Prisma, MongoDB, Kysely), the CLI and
  `getTestInstance`.

### 21 December 2026: 1.7.30
Against `1.7.30`, on the repository's advisory list (49 advisories) and the GitHub Advisory Database (28 for the
Better Auth packages in the lockfile): none covers it; none was published after 3 November 2026, so both lists are
unchanged since the 26 November check. 1.7.30 (7 December 2026) was two weeks old when it was taken, past
`minimumReleaseAge`; 1.7.31 (18 December) is younger than the week and stays out. Both packages were published from
Better Auth's own release workflow (npm provenance), and `better-call` stays 1.4.6, which 1.7.30 pins exactly.

What changed in the reviewed parts between 1.7.26 and 1.7.30:
- Deletion and revocation answer honestly (1.7.28): a deletion returns `FAILED_TO_DELETE_USER` when a hook vetoes
  or the database skips the delete, and `/revoke-session` stops reporting success when the session survives. The
  accounts erase their own data in `deleteUser.beforeDelete` and stop the delete when the erase fails (review F2),
  so the refusal surfaces that stop instead of a false success; the accounts' and team's deletion tests pass on 1.7.30.
- Two-factor backup codes read fresh state (1.7.28, `generateBackupCodes`), so a session cached before
  enrolment cannot generate codes and revoked sessions are rejected: the team issues and stores backup codes
  (`startTeamTwoFactor`), a reviewed part.
- Two-factor enable, disable and enrolment keep the original session creation time, so `session.freshAge` is
  respected (1.7.29): deleting one's account needs a session younger than an hour or the password, and enrolling a
  second factor no longer makes the session fresh, so the password is asked where it was not before.
- Sign-out and session revocation with no request body no longer answer 415 on servers that pass an empty body
  stream (1.7.27); the API is hono on Node, and the sign-in flows are held by the API's tests and the browser specs.
- Verification values: `createVerificationValue` and `updateVerificationByIdentifier` return `null` when a hook
  blocks (1.7.29, upstream's action required), and flows stop handing out links, codes or tokens a
  `verification.create.before` hook kept from being stored. SHADE keeps no verification database hooks (only the
  schema's `modelName`), so there is nothing to handle and the blocked case cannot arise.
- Unique violations are no longer detected by the error's message text but by the driver's code (1.7.29,
  `@better-auth/core`): the accounts' limit refuses in its own `databaseHooks.user.create.before` hook, before Better
  Auth inserts, so nothing SHADE reads changes.
- Passkey registration can choose the offered algorithms (1.7.30, new `registration.supportedAlgorithmIDs`): the
  default offer is unchanged and SHADE's passkeys keep it.
- Not SHADE's parts: the JWT/JWKS algorithm preference and `originBoundFields` default (no OAuth provider, no cookie
  cache, SHADE issues no ID tokens itself), `/sign-in/anonymous`, the phone number, username, email OTP, one-tap,
  organisation and admin modules, magic link, SSO/SIWE, DPoP/CIMD, and every `secondaryStorage` and cookie-cache fix
  (both stay off).
