# Team

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

## Team members and roles

What [Team and roles](https://docs.shadehq.dev/guide/users-and-security/users) in the docs is made of in the code, and its tests.

### Code

- **Code**: `shade/features/team/` — `shared/auth.ts` (Role, TeamMember, Actor, CreateTeamMemberInput, UpdateTeamMemberInput,
  TeamListQuery, ChangePasswordInput, Password), `server/team.ts` (services), `server/team.sql.ts` (sign-in and token tables; `team_members` and `custom_roles` are in `kernel/identity/identity.sql.ts`),
  `server/auth.ts` ([Better Auth](https://www.better-auth.com) setup),
  `admin/pages/team.vue` (the Team screen, route `/team`), `admin/pages/account.vue`,
  `admin/components/TeamMemberFormModal.vue`, `TeamMemberPasswordModal.vue`, `AccountSecurity.vue`, `admin/composables/useSession.ts`.
- **Services**: `listTeamMembers`, `createTeamMember`, `updateTeamMember`, `changePassword`, `resetTwoFactor`, `getCurrentTeamMember` (plus
  sign-in, two-factor and token services documented in [Sign-in](https://docs.shadehq.dev/guide/users-and-security/sign-in)
  and [API tokens](https://docs.shadehq.dev/guide/users-and-security/api-tokens)).
- **API routes** (`apps/api/src/http/controllers/team.ts`, `auth.ts`):
  - `GET /api/team` (`search`, `role`, `page`, `perPage`), `POST /api/team`, `PATCH /api/team/:id`,
    `POST /api/team/:id/reset-two-factor`
  - `GET /api/auth/me`, `PUT /api/account/locale`, `POST /api/account/password` (own password, or another team member's with
    `userId`)
- **Tables**: `team_members` (`teamMembers`; email, name, role, active, two_factor_enabled, last_login_at, locale…), plus Better Auth's
  `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_two_factors`, `auth_passkeys`, and `api_tokens`.
  Postgres enum `role` = admin, editor, ai (`TeamRole`). An actor's `Role` adds `plugin`, a plugin acting as itself
  (decision 0008), which no account can have: the team schemas take `TeamRole`.
- **Permissions**: `shade/kernel/actions.ts` (`CORE_ACTIONS`, the `ActionRegistry` interface that plugins extend
  by declaration merging), `shade/kernel/permissions.ts` (`ROLE_PERMISSIONS`, `can`, `assertCan`,
  `registerActions`, `registerCollectionActions`, `listActions`; for plugin actors `setPluginGrants` and
  `isForbiddenToPlugins`, decision 0008). `assertCan` throws UNAUTHORIZED without an actor and FORBIDDEN when the
  role lacks the action; a plugin actor holds only its plugin's `uses`. `can` also returns false for actions of plugins that are off
  (`isAvailable` in `shade/kernel/plugins/switch.ts`).
- **Plugin permissions**: a plugin's manifest has `permissions: { actions, grants }`; the plugin loader calls
  `registerActions(name, actions, grants)` at startup. Every action must start with `<plugin>.` and be new
  (otherwise it throws); admin gets every registered action; `grants.admin` is ignored; granting to `ai` is the
  plugin author's explicit choice. The admin repeats the same registration in the browser
  (`apps/admin/app/plugins/plugin-permissions.ts`, from `apps/admin/modules/shade-plugins.ts`). See
  [Writing a plugin](https://docs.shadehq.dev/developers/plugins).
- **Custom roles** (decision 0006):
  - shared: `shared/roles.ts` (`isAssignable`, `CustomRole`, the inputs); `RoleKey` and the `customRole` fields of
    `TeamMember`, `Actor`, `CreateTeamMemberInput` and `UpdateTeamMemberInput` in `shared/auth.ts`;
  - table: `custom_roles` and the column `team_members.custom_role` (FK, restrict) in `kernel/identity/identity.sql.ts`;
  - service: `server/roles.ts`, which lists, creates, changes and deletes roles (audit `roles.*`);
    `loadCustomRoles` hands them to the permission check;
  - permission check: `setCustomRoles` and `customRoleOf` in `shade/kernel/permissions.ts`. `can` checks an
    editor with a custom role against that role's actions only;
  - session and tokens: Better Auth's `additionalFields.customRole`, and `actorOf` / `resolveApiToken` carry it in
    the actor;
  - loading: the API loads the roles at start (`runtime.plugins()` in `apps/api/src/bootstrap/runtime.ts`) and right
    after each change in that process, which announces it on the `roles` channel; every other process re-reads them
    at once, and every 60 seconds in case the message was lost (`Runtime.follow()`;
    [Redis and the ports](https://docs.shadehq.dev/developers/redis#messages-replacing-polling));
  - API: `GET /api/roles`, `GET /api/roles/actions`, `POST /api/roles`, `PUT` and `DELETE /api/roles/:key`
    (`controllers/roles.ts`);
  - admin: `admin/pages/roles.vue`, the custom role in `TeamMemberFormModal.vue` and in the Team list. `useCan`
    registers the signed-in team member's own role from `/api/auth/me`.
- **First admin**: `apps/api/src/console/create-admin.ts`. Run `pnpm create-admin` in the repository root or `apps/api`
  (loads `../../.env`), or `node console/create-admin.mjs` in the production container. It first names the database
  it writes to (host, port and name, no credentials), then asks on the terminal for whatever `--email` and `--name`
  leave out, checking each answer with the API's rules (`CreateTeamMemberInput`, `Password`) and asking again until it
  passes. The password is asked twice without echo, again when the two differ, or piped in with `--password-stdin`
  (then `--email` and `--name` are required, as without a terminal); there is deliberately no `--password` flag. It
  calls `createTeamMember` as the system actor via `cli`, so validation and the audit entry are the same as in the admin. It
  can also add further admins. See [Setting up an instance (Coolify)](https://docs.shadehq.dev/getting-started/deployment).

### Tests

- `shade/features/team/server/roles.test.ts` (Postgres): what a role may hold; an editor with a role has exactly
  its actions (a plain editor keeps the defaults); the role reaches the session from a real sign-in; changes apply at
  once and the role is cleared for non-editors; admins' and unknown actions, taken keys, roles for AI users and
  deleting a role in use are refused.
- `e2e/tests/roles.spec.ts`: the Roles screen makes "Blog editor" with the posts' actions; an editor with it signs
  in, sees Posts but not Pages, and the API refuses pages (403) and accepts a post (201).
- `shade/features/team/server/team.test.ts` (Postgres): sign-in and sessions; deactivation ends sessions; the
  last active admin and self-lockout rules; two simultaneous demotions leave one admin; createTeamMember rules
  (duplicate email, ai with password, short password, empty name, FORBIDDEN for editors, UNAUTHORIZED anonymous,
  no password in the audit log); becoming ai removes sessions and password, leaving ai revokes MCP tokens; own
  and admin password changes; listing with filters, pagination and permissions.
- `shade/features/team/server/two-factor.test.ts` (Postgres): turning two-factor on and off, and an admin reset.
- `shade/kernel/permissions.test.ts`: what ai, editor and admin may do; `assertCan` errors; `registerActions`
  grants admin automatically, others only when listed, denies unregistered actions and refuses names outside the
  plugin's namespace or duplicates.
- Plugin switch: each plugin's `server/turn-off.test.ts` and `shade/features/plugin-manager/server/plugins.test.ts`.
- `apps/api/src/console/create-admin.test.ts`: argument parsing (what may be asked for), the answers' rules, the
  database's description and reading the piped password.
- `shade/features/team/server/password-links.test.ts` also: inviting on create (refused without email, with a
  password or for AI users); own name, and own email confirmed from the new address; no resetting your own
  two-factor.
- `e2e/tests/team.spec.ts`: the three tabs filter by role (and set `?role=`); creating an editor from the Editors
  tab; the invitation ticked by default (and gone once a password is typed); your own role locked; *Set password*,
  then that editor refused the Team and API tokens screens; deactivation ends their session.
  `e2e/tests/team-account.spec.ts`: changing your own name; an email change refused with a wrong password, then sent;
  an invalid confirmation link. `e2e/tests/security.spec.ts`: two-factor and passkeys on the Account page; an admin
  resetting someone's two-factor on the Team screen, after which the password is enough.

## Signing in

What [Signing in (team)](https://docs.shadehq.dev/guide/users-and-security/sign-in) in the docs is made of in the code, and its tests.

### Code

- Better Auth setup: `shade/features/team/server/auth.ts` (`teamBetterAuth`). It holds the AI/inactive refusal
  (session `create.before` hook), the `team.login` audit and `last_login_at` update (`create.after`), and the passkey
  audit entries. Better Auth and its passkey plugin take about a second to import, so nothing imports `auth.ts`
  directly: `auth-loader.ts` does on the first `createTeamAuth(options)` (async), and is what core's barrel exports,
  with `isAuthRefusal`, `confirmWithPasskey` and, from `auth-common.ts`, the settings both read (`TeamAuthOptions`,
  `SESSION_TTL_SECONDS`, `SESSION_UPDATE_AGE_SECONDS`, `PUBLIC_AUTH_PATHS`…). A plugin's manifest, the admin's
  build and the worker never load Better Auth.
  Created lazily in `apps/api/src/bootstrap/runtime.ts` (`runtime.auth` is a promise, awaited where it is used; the
  `admin` and `all` roles start loading it once they listen) from `APP_SECRET` and `SHADE_ADMIN_URL` (else `SHADE_API_URL`): Better Auth answers, and binds passkeys, on the admin's address. With an address of its own, `apps/api/src/http/controllers/admin.ts` leads admin screens opened elsewhere there (308), and `apps/api/src/routes/addresses.test.ts` and e2e `admin-address.spec.ts` test it.
- Hashing: `shade/features/team/server/crypto.ts` (`hashPassword`, `verifyPassword`; also API token helpers).
  Every scrypt call waits its turn: at most `DEFAULT_PASSWORD_HASH_CONCURRENCY` (2) at once per process, set at start
  by `createRuntime` with `limitPasswordHashing(config.PASSWORD_HASH_CONCURRENCY)` (`apps/api/src/config.ts`,
  `.env.example`). The places are shared, the waiting is in two lines (`PasswordHashLine`: `team`, the default, and
  `users`, which the users' Better Auth instance passes as `{ line: 'users' }` to `hashPassword` and
  `verifyPassword`); a freed place goes to the team's line first, each line first come first. `PASSWORD_HASH_LINE`:
  at most 50 waiting per line and 10 s of waiting (not of hashing) each; past either the hash is refused with
  `ShadeError('UNAVAILABLE', 'Too many passwords are being checked at once. Try again in a moment.')`
  (`serviceUnavailable()` in `shade/kernel/errors.ts`), which `onError` (`apps/api/src/http/errors.ts`) answers with 503
  and records in the error log, and which the admin shows in Dutch by its key (`team.errors.passwordsBusy`).
  `passwordHashing()` tells how many hashes run and wait in each line. `verifyPassword` returns false only for a wrong password or a malformed
  hash (including parameters scrypt refuses, `ERR_CRYPTO_INVALID_SCRYPT_PARAMS`); anything else, such as Node's
  "Deriving bits failed" when the memory cannot be allocated, is thrown. `signIn` passes errors that are not Better
  Auth's `APIError` on, so the API answers 500 and records it in the error log (`onError`), without a
  `team.login-failed` entry.
- Services in `shade/features/team/server/team.ts`: `signIn`, `verifyTwoFactor`, `startTwoFactor`,
  `confirmTwoFactor`, `disableTwoFactor`, `resetTwoFactor`, `signOut`, `resolveSession`, `getCurrentTeamMember`,
  `changePassword`. They call `auth.api` and map Better Auth's refusals to `ShadeError`, telling them from failures
  with `isAuthRefusal` (and the `AuthRefusal` type) from `auth-loader.ts`: the service imports nothing of Better Auth
  itself.
- **Better Auth within bounds** (decision 0006): only `team/server/auth.ts`, `users/server/auth.ts` and the
  admin's `team/admin/composables/usePasskeys.ts` import Better Auth. The team's instance loads `two-factor`,
  `passkey` and SHADE's `shade-sign-in`; the users' none. `better-auth` and `@better-auth/passkey` are pinned to
  exactly 1.7.17 (`shade/package.json`). `pnpm advisories:better-auth` (`scripts/better-auth-advisories.mjs`) reads
  Better Auth's advisories on GitHub (the repository's and the Advisory Database's) for every Better Auth package in
  the lockfile and fails on one that covers an installed version and is not named in 0006 (`GITHUB_TOKEN` optional,
  for GitHub's rate limit). An advisory that names no package (no `vulnerabilities`, or a package without a name)
  counts as covering `better-auth`, so it shows as UNREVIEWED instead of being dropped. CI runs it weekly and by hand
  (`.github/workflows/ci.yml`, the `advisories` job, with `GITHUB_TOKEN`; not running while GitHub Actions is blocked
  by billing).
- Schemas: `shade/features/team/shared/auth.ts` (`LoginInput`, `LoginResponse`, `TwoFactorCodeInput`,
  `PasswordConfirmInput`, `TwoFactorSetup`, `ChangePasswordInput`, `Password`).
- HTTP: `apps/api/src/http/controllers/auth.ts` and `apps/api/src/http/middleware/auth.ts`
  (`contextFromSession`, `forwardAuthHeaders`, `withSession`). Routes (admin role only):
  - `POST /api/auth/login`, `POST /api/auth/two-factor` (rate limited), `POST /api/auth/logout`, `GET /api/auth/me`
  - `GET|POST /api/auth/passkey/*` (Better Auth's handler; `generate-authenticate-options` and
    `verify-authentication` rate limited first, the path read by `teamAuthPath`: repeated slashes as one, lower case)
  - `POST /api/account/password`, `POST /api/account/two-factor/start|confirm|disable`
  - `POST /api/team/:id/reset-two-factor` (`apps/api/src/http/controllers/team.ts`)
- Tables: `users` (`two_factor_enabled`, `last_login_at`) in `shade/kernel/identity/identity.sql.ts`;
  in `shade/features/team/server/team.sql.ts` `auth_sessions`, `auth_accounts`, `auth_verifications`, `auth_two_factors`, `auth_passkeys`.
- Admin: `shade/features/team/admin/pages/login.vue`, `pages/account.vue`, `components/AccountSecurity.vue`
  (QR code rendered with `uqr`), `composables/useSession.ts`, `composables/usePasskeys.ts` (Better Auth's browser
  client with the passkey plugin); route guard `apps/admin/app/middleware/auth.global.ts`; *Log out* in
  `apps/admin/app/components/UserMenu.vue`.
- Rate limiting: `apps/api/src/http/middleware/protection.ts` (`applyRateLimit`).

### Tests

- `shade/features/team/server/team.test.ts` (Postgres): case-insensitive sign-in with session and `team.login`
  audit; identical failures for wrong password, unknown, inactive, AI and password-less accounts, with a timing
  check; sliding expiry and renewal; bad cookies; idempotent sign-out audited once; deactivation and becoming an
  AI user end sessions; own password change ends other sessions; admins setting passwords.
- `shade/features/team/server/two-factor.test.ts` (Postgres): setup with password and first code, the code step
  at sign-in with no session before it, single-use backup codes, turning off with the password, admin reset and
  its permission check; exactly one `team.login` per sign-in (turning two-factor on is none; a password plus code
  is one, method `two-factor`).
- `apps/api/src/http/controllers/auth.test.ts`: ten password attempts per IP in fifteen minutes, then 429
  without trying the password; the code step's own budget, backup codes included; passkey sign-in's budget.
- `scripts/architecture/better-auth.test.ts` (unit, decision 0006): the plugins each Better Auth instance loads,
  exactly (`EDITOR_PLUGINS`, `VISITOR_PLUGINS`); the OIDC provider, MCP and device authorisation plugins neither
  loaded nor imported anywhere; every Better Auth import in `shade/`, `apps/`, `packages/`, `e2e/` and `scripts/`
  (imports, re-exports, `import()`, `require()`, type imports; `.ts`, `.js`, `.vue`, `.svelte`, `.astro`) by file,
  module and name against `ALLOWED_IMPORTS`; every `package.json` pinning Better Auth to exactly `REVIEWED_VERSION`
  and the lockfile resolving every Better Auth package to it; the security-relevant core options of both instances
  (no `socialProviders`, `session.cookieCache`, `secondaryStorage`, `account.accountLinking` or database rate-limit
  storage; the team's `disableSignUp`; the users' limiter off, `requireEmailVerification`, `/verify-email` disabled,
  `beforeEmailVerification`, `autoSignInAfterVerification: false`, `onPasswordReset`,
  `revokeSessionsOnPasswordReset`); decision 0006 naming every plugin id, importing file and module in backticks, and
  its latest advisory check being for `REVIEWED_VERSION` (the section *The advisory check of …*, or a later dated
  *Since then* note under the Status line once 0006 is accepted, since an accepted record's body is not rewritten).
  Checked to fail with `deviceAuthorization()` loaded for visitors,
  with an `APIError` import in the users service, with `^1.7.6`, with the cookie cache on and with `REVIEWED_VERSION`
  changed without 0006.
- `scripts/better-auth-advisories.test.ts` (unit): the advisory check's version order (prereleases included),
  GitHub's vulnerable ranges, the installed packages read from the lockfile, the advisories that cover them from both
  lists once each (withdrawn ones left out), an advisory from Better Auth's repository that names no package counted
  as covering `better-auth` (checked to fail when it was dropped), and the GHSA ids 0006 names.
- `apps/api/src/routes/auth-limits.test.ts` (Postgres and Valkey, the real app, Better Auth replaced by a stand-in that lets
  every attempt through): the team's password sign-in and users' sign-in and sign-up are refused by SHADE's limiter
  after ten attempts from one IPv4 address, from ten addresses of one IPv6 /64, and from an address and its
  IPv4-mapped form (dotted and hex), without reaching Better Auth, while another network still gets in; 25 attempts at
  once let exactly 10 through; other spellings of the passkey and user paths (`//`, upper case, a trailing slash)
  never reach Better Auth past the budget; sign-in and sign-up have a budget each; per user account, 20 sign-ins
  from as many /64s, 3 sign-up and confirmation emails an hour together and 3 reset links an hour of their own (a
  spent sign-up budget never blocks a reset), then 429, other accounts unaffected.
- `shade/features/team/server/crypto.test.ts`: hash round trip, fresh salts, parameters read from the stored
  hash and refusal of malformed or oversized ones (also parameters scrypt itself refuses).
- `shade/features/team/server/crypto-limit.test.ts` (scrypt stubbed through `vi.mock('node:crypto')`): two hashes
  at once by default and the rest in turn; `limitPasswordHashing` raises the limit for those already waiting and
  refuses 0; an allocation failure ("Deriving bits failed") is thrown by `verifyPassword` and `hashPassword` instead
  of reported as a wrong password, frees its place, and a wrong password is still `false`. The lines: 50 users
  waiting, the 51st refused as UNAVAILABLE (`verifyPassword` throws, never `false`), team members still let in and
  started before the users who came first, a full team line refusing the same way; with fake timers, a hash that waited
  10 s refused and taken out of the line (the running one never timed out, its place freed after), and one that
  started in time not refused later, nor anyone behind it.
- `apps/api/src/http/controllers/sign-in-errors.test.ts` (Postgres, the real app and Better Auth): when the
  password hash fails, `POST /api/auth/login` answers 500, the error log records it and no `team.login-failed` is
  written; once hashing works the right password signs in and a wrong one is a 401 with one failed sign-in. The same
  for a visitor's `POST /api/v1/user/auth/sign-in/email` (500 in the error log; then 200, and a wrong password
  Better Auth's 401, not logged). With one place and the visitors' line full, a visitor's sign-in answers 503
  `UNAVAILABLE`, recorded in the error log, while an editor's sign-in waits in their own line and gets in.
- `apps/api/src/bootstrap/app.test.ts`: malformed JSON (422) and oversized bodies (413) on `/api/auth/login`.
- `e2e/tests/login.spec.ts`: redirect to the login page when signed out; wrong password message.
  `e2e/tests/team.spec.ts`: an admin sets an editor's password and the editor signs in with it.
- `e2e/tests/security.spec.ts`: turning on two-factor with the QR code and signing in with a code (wrong code
  refused); adding a passkey and signing in with it (Chromium virtual authenticator).

## API tokens

What [API tokens](https://docs.shadehq.dev/guide/users-and-security/api-tokens) in the docs is made of in the code, and its tests.

### Code

- **Service**: `shade/features/team/server/team.ts`
  - `listApiTokens(ctx)` — `tokens.read`; every token, newest first, without hashes.
  - `createApiToken(ctx, input)` — `tokens.manage`; validates `CreateApiTokenInput`, checks owner and kind, stores
    hash and prefix, audits, returns `{ token, raw }`.
  - `revokeApiToken(ctx, id)` — `tokens.manage`; deletes the row (NOT_FOUND for unknown or malformed ids), audits.
  - `resolveApiToken(ctx, raw, kind)` — turns a bearer token into an actor or `null`; touches `last_used_at`.
  - `listAutomationActions(ctx)` — `tokens.manage`; what the caller may give an automation token (their own actions,
    without `isForbiddenToAutomation`'s).
  - `updateTeamMember` deletes a user's `mcp` tokens when they stop being `ai`.
- **Hashing**: `generateToken`, `hashToken` in `shade/features/team/server/crypto.ts`.
- **Schemas**: `ApiTokenKind` (was `ApiTokenScope`), `ApiToken`, `CreateApiTokenInput`, `CreatedApiToken` in
  `shade/features/team/shared/auth.ts`.
- **Table**: `api_tokens` in `shade/features/team/server/team.sql.ts` — `id`, `user_id` (cascade), `name`,
  `token_hash` (unique), `prefix`, `kind` (enum `api_token_kind`: `read`/`mcp`/`data`/`build`/`service`/`automation`, `automation` since migration 0029; `scope` until migration 0017, naming pull request 8), `last_used_at`, `expires_at`, `created_at`; index on
  `user_id`.
- **Admin screen**: `shade/features/team/admin/pages/tokens.vue`; texts under `users.tokens.*` in
  `shade/features/team/admin/locales/{en,nl}.json`; sidebar entry in `shade/features/team/admin/nav.ts`.
- **API routes** (`apps/api/src/http/controllers/team.ts`, session cookie):
  - `GET /api/tokens` — the list.
  - `POST /api/tokens` — create; 201 with `{ token, raw }`.
  - `GET /api/tokens/actions` — the actions the caller may give an automation token.
  - `DELETE /api/tokens/:id` — revoke; 204.
- **Token authentication** (`apps/api/src/http/middleware/auth.ts`): `contextFromToken(c, kind)` and the middleware
  `withToken(kind)`. Each route group in `apps/api/src/routes/` brings its own authentication (decision 0004):
  `api.ts` the session cookie, and:
  - `/api/v1/content/*` → `withToken('read')` (`routes/content.ts`, actions in `controllers/content.ts`); a build
    token passes too (`resolveApiToken` accepts `build` where `read` is required).
  - `/api/mcp` → `withToken('mcp')` and the rate limit (`routes/mcp.ts`); `controllers/ai.ts` (`mcp`) also refuses any
    actor that is not `ai`, then hands over to `handleMcpHttpRequest` in `shade/features/ai/server/mcp/http.ts`
    (stateless Streamable HTTP).
  - `/api/plugins/<plugin>/*` routes with `auth: 'token'` → `contextFromToken(c, 'read')`
    (`apps/api/src/http/controllers/plugins.ts`). See [Writing a plugin](https://docs.shadehq.dev/developers/plugins).
- **Build tokens**: kind `build`. `resolveApiToken` gives the actor `readOnly` and
  `build`; `can` (`shade/kernel/permissions.ts`) grants `build.report` only to an actor with `build`, within the
  owner's role (admin, editor), and otherwise treats it as a read token. `reportBuild`
  (the website plugin's `server/builds.ts`) asserts `build.report`. Admin: the kind *Build* on the tokens
  screen.
- **Automation tokens** (decision 0006 point 12):
  - kind `automation`, its actions in `api_tokens.actions` (as a service token's), `actions` on `ApiToken` and
    `CreateApiTokenInput`. `createApiToken` makes one only for the caller, with an expiry and at least one action of
    `automationActionsOf` (the caller's actions that `can` allows now, without `isForbiddenToAutomation`'s);
  - `resolveApiToken` accepts it only where `automation` is required, never for an ai user, and gives the owner's
    actor with `automation` (its actions); `can` (`shade/kernel/permissions.ts`) refuses anything not in that list or
    in `AUTOMATION_FORBIDDEN_PREFIXES` (`team.`, `tokens.`, `services.`) and `AUTOMATION_FORBIDDEN_ACTIONS`
    (`users.roles`, `errors.manage`), then checks the owner's role as usual;
  - `assertInPerson` (`permissions.ts`) refuses it on a person's own account: two-factor, password, email, name,
    language (`team.ts`, `password-links.ts`) and signing in again (`currentSessionId`, `confirm-identity.ts`);
  - the admin API (`apps/api/src/routes/api.ts`) has two groups: `api` with `withSession({ tokens: true })`, which
    takes an automation token instead of the session, and `personal` with `withSession()`, which refuses any
    `Authorization` header: auth and account, team, tokens, roles, services, users, plugin packages and approvals.
    `contextFromSession` (`http/middleware/auth.ts`) reads no cookie when an `Authorization` header is there and
    refuses a request with both; the plugins' session routes take it too (`controllers/plugins.ts`);
  - admin: the kind *Automation*, the `ActionPicker` component (shared with the Roles screen) and the action count
    in the list.
- **Site**: `SHADE_API_TOKEN` (a build token) in `.env.example`, `site/astro.config.mjs`, `site/src/lib/shade.ts`.
- **Data tokens** (decision 0017):
  - kind `data` and `TokenGrants` (collection slug → `read` | `write`) in `shared/auth.ts`; `api_tokens.grants`. `createApiToken` requires grants for data tokens (existing collections, not
    `pages`) and refuses them for the other kinds;
  - `resolveApiToken` gives the actor `grants`; `can` (`shade/kernel/permissions.ts`) then allows only
    `collections.<slug>.read` for `read`, and also create, update, delete and publish for `write`, still within the
    owner's role;
  - routes: `apps/api/src/routes/data.ts`, `/api/v1/data/collections/:slug[/:id[/publish|/unpublish]]` with
    `withToken('data')`, reusing `controllers/collections.ts`; described in the OpenAPI document (tag *Data*,
    security `dataToken`);
  - admin: the kind *Data* and a list of collections with *No access*, *Read* or *Read and write* on the tokens
    screen.

### Tests

- `shade/features/team/server/team.test.ts` (Postgres integration):
  - "creates, limits by kind, expires and revokes API tokens": prefix equals the first 10 characters; the owner defaults to
    the creator; a read token does not resolve as `mcp`; an `mcp` token for a non-ai user is refused; an `mcp`
    token for an ai user resolves to the ai actor; a past expiry is refused and an expired token no longer
    resolves; a read token does not resolve as `build` and cannot report; a build token resolves where `read` is
    required, with `readOnly` and `build`, reads and reports but nothing else, and not as `mcp` or `data`; the list is newest first, records last use and never contains the hash; revoked tokens stop working;
    revoking twice or with a malformed id is NOT_FOUND.
  - "ends sessions and removes the password when becoming ai, revokes mcp tokens when leaving it": an `mcp` token
    stops resolving after its owner becomes an editor.
- `shade/features/team/server/team.test.ts`: "makes automation tokens that act as their owner, within the actions
  chosen and never past them": what is offered (never `team.*`, `tokens.*`, `services.*`, `users.roles`,
  `errors.manage`, `build.report`); expiry, actions and owner required; it resolves only as `automation`, within its
  actions and its owner's role as it changes, never on the owner's account or signing in again, and stops with a
  deactivated or deleted owner. "expires and revokes automation tokens like the others".
- `apps/api/src/routes/access-table.ts` (the access sweep): the column `automation`, an admin's automation token on
  every route; and "takes an automation token or a session on the admin API, never both, and never mixes them up"
  (`testing/access-sweep.ts`): both at once, a stray `Authorization` beside a session, other kinds, session-only
  routes, the same-origin check and the audit entry's `via: api`.
- `shade/kernel/permissions.test.ts`: `build.report` only for a build token (not a read token, not a session,
  never beyond the owner's role); a data token's grants (read, write, other collections, other actions, within
  the owner's role).
- `apps/api/src/routes/data.test.ts` (Postgres): creating, publishing and reading posts with data tokens; another
  collection, writing with a read grant, no token and the admin API refused; grants required and checked on
  creation; the routes in the OpenAPI document.
- `e2e/tests/tokens.spec.ts` (Playwright): a data token for the posts created on the screen writes a post through
  `/api/v1/data` and is refused for forms. Also: creates a read token on the screen, checks the value is shown once and
  works on `/api/v1/content/site`, that the row does not contain the value, and that after **Revoke** the content API
  answers 401.
- `e2e/tests/ai-changes.spec.ts` (Playwright): creates an AI user and an `mcp` token through the API and makes an
  MCP tool call with it.
- `e2e/tests/tokens.spec.ts` also: a build token created on the screen reads `/api/v1/content/site` and reports a
  build; a read token's report is 403.
- `e2e/site-server.ts` creates a build token for the e2e site build.
- `e2e/tests/tokens.spec.ts` also: an automation token made on the screen (no *Never*, always the admin) reads media
  through the admin API with no cookie, is refused the settings it was not given, the tokens, `/api/auth/me` and the
  content API, shows its action count, and stops once revoked.
- `retention.test.ts`: tokens go 90 days after they expired, never tokens without an expiry.
- `e2e/tests/tokens.spec.ts` also: a deactivated user's token is marked, and that user is not offered.
