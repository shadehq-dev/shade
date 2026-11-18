# User accounts and personal pages

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [User accounts and personal
pages](https://docs.shadehq.dev/guide/users-and-security/user-accounts) in the docs is made of in the code, and its tests.

## Code

- **Feature folder** `shade/features/users/`:
  - `shared/users.ts`: `User`, `UserAccountSettings` (`{ enabled }`), `UserAccountSettingsView`
    (`+ emailReady`), `UserListQuery` (page, perPage, search), `UpdateUserInput` (a strict `{ name? }`:
    `emailVerified` and anything else is refused, decision 0006), `ConfirmUserAddressInput`
    (`{ token, password }`, at most 4096 and 256 characters), and the user API's sign-in shapes (batch AU1):
    `UserSignInInput`, `UserSignUpInput` (`back`: the page the emails lead back to), `UserPasswordResetInput`,
    `UserNewPasswordInput`, `UserPasswordInput`, `UserSessionView` (`{ user: { name, email } | null }`).
  - `server/users.ts`: `isUserAccountsOn(db)`, `getUserAccountSettings`, `updateUserAccountSettings`,
    `listUsers`, `updateUser` (the name), `resendUserConfirmation`, `sendUserPasswordLink(ctx, id, send)`
    (an admin's link to choose a password: `settings.update`, NOT_FOUND, audited `users.password-link`; the route
    passes `requestUserPasswordReset` in), `signOutUser`, `deleteUser`, `sendUserMail` (kinds
    `verify`, `reset` and `exists`), `linkLanguage` (a Better Auth link's `callbackURL`, or a confirmation or reset
    link's own path when its fragment holds `confirm` or `reset`). The
    on/off setting is stored as provider settings under
    `user-accounts` (`shade/features/providers/server/settings.ts`).
  - `server/sign-in.ts`: `onUserSignIn(listener)`, what other parts do after a user signed in with a confirmed
    address (Better Auth's `session.create.after` in `server/auth.ts` calls `userSignedIn`): contacts confirms the
    contact of the address and links it to the account (decision 0053 point 6.3).
  - `server/auth.ts`: `userBetterAuth(options)`, imported on the first (async) `createUserAuth(options)` of
    `server/auth-loader.ts`, which returns an opaque `UserAuth` handle (`{ address }`) and is what core's barrel
    exports, with the calls on it: `readUserSession`, `signInUser`, `signUpUser`, `signOutUserSession`,
    `requestUserPasswordReset`, `resetUserPassword`, `sendUserConfirmation`, `deleteOwnUserAccount`,
    `confirmUserAddress` and `resolveUserSession` (each answers Better Auth's refusals as SHADE's errors, `refusalOf`:
    `users.errors.passwordWrong`, `notConfirmed`, `passwordLength`, `linkExpired`, `limits.errors.users`; anything
    else goes on to the API's error handler); the settings and links both read are in `server/auth-common.ts`, so nothing that only
    imports core loads Better Auth (Better Auth config; passwords hashed in the `users` line of
    `features/team/server/crypto.ts`; no Better Auth plugins; decision 0006, pre-account hijacking: `disabledPaths: ['/verify-email']`,
    `beforeEmailVerification` refusing any call with a request, `autoSignInAfterVerification: false`,
    `onPasswordReset` confirming the address (audited `users.confirm`), `revokeSessionsOnPasswordReset`,
    `onExistingUserSignUp` sending the `exists` email with a reset link through `requestPasswordReset`; the
    confirmation email's link is `confirmationLink(...)`, every reset email's `resetLink(...)`; `hooks.before`
    answers 404 for Better Auth's `GET /reset-password/:token` (`RESET_REDIRECT_PATH`), the redirect that would put
    the reset token in the site's query string, should anything reach it: nothing serves Better Auth over HTTP;
    `user.create.before` makes SHADE's `users` row first and gives Better Auth's copy, `user_logins`, its id),
    `confirmUserAddress(auth, db, { token, password }, headers)` (checks the token with `verifyJWT` and the
    instance's key, that it was sent to this account (its `userId`, which Better Auth binds a link to since 1.7.16),
    the password against the `credential` account with SHADE's `verifyPassword`, then calls Better
    Auth's `verifyEmail` without a request and `signInEmail`; VALIDATION for a link that doesn't work, UNAUTHORIZED
    for another password; returns the session cookie), `confirmationLink(betterAuthLink, token, siteOrigin)` and
    `accountPage(back, siteOrigin)` (the account page the user came from on the site's origin, else `/account`,
    with the token in the fragment, `#confirm=<token>`, so it never reaches a server's log or analytics),
    `resetLink(betterAuthLink, token, siteOrigin)` (the same page with `#reset=<token>`),
    `USER_AUTH_PATH` (Better Auth's own base path, which its links are built on; nothing is served there),
    `USER_SESSION_TTL_SECONDS`, `resolveUserSession(auth, headers)` (the user `{ id, email }` for
    plugins' user routes, only with a confirmed address, and Better Auth's renewed cookie).
  - `server/account-table.ts`: registers `users` as a table of people's accounts with privacy
    (`registerAccountTable`), so the loader can refuse a plugin table that refers to it without personal data
    covering it. Loaded with every feature part (`shade/exports/manifest-parts.ts`).
  - `server/auth-store.ts`: the only other file that uses Better Auth's tables (batch AU1; core's team
    `auth.test.ts` holds it): whether accounts are confirmed (`confirmedAmong`, `isConfirmed`), Better Auth's copy
    following an admin's name change (`followUser`), sessions (`activeSessionCounts`, `lastSeenOf`,
    `endUserSessions`) and the purge of expired ones (`purgeExpiredUserSignIns`).
  - `server/users.sql.ts`: the tables `users`, `user_logins` (Better Auth's copy of an account: address, name,
    `email_verified`, `image`), `user_sessions`, `user_accounts`, `user_verifications` and `user_memberships`.
  - The user API's sign-in routes (`apps/api/src/routes/user.ts`, `apps/api/src/http/controllers/users.ts`):
    `GET /api/v1/user/session`, `POST /api/v1/user/sign-in`, `sign-up`, `sign-out`, `password-reset`,
    `password-reset/confirm` and `account/delete`, beside `account/confirm`; 404 while accounts are off, the site's
    origin only, each limited per IP (`user.auth.<action>`) and sign-in, sign-up and reset links per address too.
  - `admin/pages/users.vue` (the Users screen, route `/users`), `admin/components/UserRolesModal.vue`,
    `admin/locales/{en,nl}.json`.
- **Runtime**: `apps/api/src/bootstrap/runtime.ts` creates the user auth lazily with `APP_SECRET`,
  `SHADE_USER_URL` (else `SHADE_API_URL`) as base URL, the site origin and `sendUserMail`.
- **API routes** (`apps/api/src/routes/user.ts`, actions in `http/controllers/users.ts` and `privacy.ts`):
  - Public role, SHADE's own sign-in routes (batch AU1, decision 0006), each from the site's own pages only
    (`originGuard(siteRule)`), 404 while accounts are off, limited per IP (`user.auth.<action>`, 10 a minute;
    reading the session `user.auth.read`, 120) before the body is read, then by `ACCOUNT_LIMITS` per address for
    `sign-in` (`user.auth.sign-in-account`), `sign-up` (`user.auth.email-account`) and `password-reset`
    (`user.auth.reset-account`): `GET /session` (`{ user: { name, email } | null }`, no-store, a renewed cookie
    forwarded), `POST /sign-in`, `/sign-up`, `/sign-out`, `/password-reset`, `/password-reset/confirm` (the token in the
    body only) and `/account/delete` (the password). Better Auth itself is never served; `/api/v1/user/auth/*` falls to
    the plugins' dispatcher, where `auth` is a reserved name, and answers 404.
  - Public role: `POST /api/v1/user/account/confirm` → `users.confirm` (decision 0006): 10 per IP a minute
    (`user.account.confirm`, refusals audited), 404 while accounts are off, 403 for an `Origin` other than the
    site's or `Sec-Fetch-Site: cross-site`, `ConfirmUserAddressInput`, 10 per link a quarter hour
    (`user.account.confirm-link`), then `confirmUserAddress`; answers
    `{ ok: true }` with the session cookie and `cache-control: no-store`. Credentialed CORS for the site's origin
    (the `/account/` prefix).
  - Admin role, a team member's session (`apps/api/src/http/controllers/users.ts`): `GET /api/users/settings`,
    `PUT /api/users/settings`, `GET /api/users` (search, page, perPage), `PATCH /api/users/:id` (the name
    only), `POST /api/users/:id/resend-confirmation`, `POST /api/users/:id/password-link` (204; the reset email for the address, back to the site's `/account`, its link `<site>/account#reset=<token>`), `POST /api/users/:id/sign-out`,
    `DELETE /api/users/:id` (204).
  - The public role serves only `/health`, `/api/v1/openapi.json` (`routes/web.ts`), the user API:
    `/api/v1/user/*`, user sign-in (`/api/v1/user/session`, `sign-in` …) included, and the content API to read tokens
    (`routes/content.ts`, decision 0002 point 3). `apps/api/src/bootstrap/app.ts` registers no other route group for it.
- **Site**: the account pages are pages of the site built from the website plugin's account starters (layout plan
  step 2). Their interactive parts use the tree's `account` action; `packages/render/src/account.ts` is its client
  (`accountStep`: SHADE's own routes on a fixed list with the visitor's cookie; `accountLink`: `#confirm=` and
  `#reset=` read once from `location.hash` and cleared with `history.replaceState`, the query left alone, posting to `/account/confirm` and to Better Auth's `reset-password` with the token in the
  body); `packages/astro/src/tree/ShadeServerIsland.astro`
  and `visitor.ts` (`visitorProjection`, `userSessionUrl`: a part per visitor's server island); `site/astro.config.mjs` (`SHADE_USER_URL`);
  `site/Caddyfile`.
- **Plugins' user routes** (decision 0011; [Writing a plugin](https://docs.shadehq.dev/developers/plugins/routes#user-routes)):
  - `auth: 'user'` on `PluginRoute` (`shade/kernel/plugins/define.ts`, with `PluginUser` and
    `DEFAULT_USER_RATE_LIMIT`, `USER_ROUTE_IP_LIMIT`); the loader (`loader.ts`, `validatePlugin`) refuses
    unknown auth modes, public routes without a rate limit, a rate limit counted by a key the route's callers can
    change (`token` on public and user routes, `user` outside user routes), a limit below 1 or a window
    under a second, and user webhooks; `setUntrustedPlugins` refuses any route of an untrusted plugin but public and
    session.
  - The dispatcher (`apps/api/src/http/controllers/plugins.ts`, `pluginDispatcher`): the user mount accepts
    `['public', 'user']`, the admin mount `['session', 'token']`. For a user route: the limit per IP
    (`USER_ROUTE_IP_LIMIT`, 300 a minute) and any limit the route counts per IP, then `signedInUser`: a
    request with `Sec-Fetch-Site: cross-site` (403, any method), the `Origin` check on anything but GET and HEAD
    (403), user accounts on and `resolveUserSession` (401); then the rate limit per user (`{ user: id }`
    in `middleware/protection.ts`), then the handler with `request.user` and `ctx.actor` null;
    `cache-control: no-store`; idempotency keys per user (`withIdempotency`'s `owner`).
  - CORS (`apps/api/src/routes/user.ts`): a request, or a preflight by its `Access-Control-Request-Method`, that
    matches a plugin's user route gets credentialed CORS for the site's origin only (`pluginUser`).
  - The SDK (`shade/plugin-sdk/server.ts`): `userReference(name)` (a user account, on delete cascade),
    `teamMemberReference(name)` (a team member, on delete set null) and `ownedBy(column, user)`. The personal data feature part (`shade/features/privacy/server/manifest.ts`) refuses a
    plugin table with a foreign key to an account table unless an erasing source lists it in `tables`.
  - The OpenAPI document (`apps/api/src/http/openapi.ts`, `pluginRoutesDescribed`): the public and user routes of
    the plugins loaded at start that are on, user ones under `userSession`. `apiDocument` keeps the document
    until the plugins or the ones that are on change; `routes/web.ts` describes core's routes alone when the plugins
    could not be loaded.
  - The consent (`shade/kernel/plugins/capabilities/lines.ts`, `ManifestPart.capabilityLines`;
    `plugin-manager/server/packages.ts`): a package declares its user routes, user roles and users' tables under the
    `users` capability (registered by `features/users/server/manifest.ts`, trusted plugins only), its routes under
    `http` and its personal data under `personalData`; installing needs consent to what is new, and the API refuses a
    package whose manifest needs more (`unlistedCapabilities`).
    See *Writing a plugin*, Packaging and signing.
  - `callUserRoute` in `@shadestack/client` (`packages/client/src/user.ts`), which refuses a path with `..`,
    `%2e%2e`, a backslash or `%5c`.
  - The appointments plugin's staff routes use them, with user roles (below). A part of a page becomes personal as a
    server island (a **Part per visitor**, editor plan C4b).
- **An instance's export** (decision 0003 point 11): `server/export.ts`, `exportedUsers(db)` (an allow-list: name, address, verified, user roles, created, last seen by a kept session). No actor: `instance-export` checks first. Tested in `shade/test/features/instance-export/server/export.test.ts`.

### User roles (decision 0011)

- `shade/kernel/plugins/user-roles.ts` (kernel, browser-safe): `PluginUserRoleDefinition`, the names
  (`isUserRoleName`, `isAbilityName`, never a prototype member), `userRolesOf` (own entries only),
  `includedUserRoles`, `userRoleAbilities`, `abilityRef` (`bookings.read` or
  `appointments:bookings.read`), the limits (`USER_ROLE_LIMITS`) and the consent lines
  (`userRoleLines`).
- `shade/kernel/plugins/define.ts`: `PluginRouteAuth` gains `{ user: '<ability>' }` (`routeAuthKind`,
  `routeUserAbility`); `PluginUser.roles` (`{ role, scope, abilities }`); `shares.userRoles`. `loader.ts` checks the auth's shape and
  `shares`; `requires.ts` `sharedUserAbilityProblems` (another plugin's ability only through a role it shares,
  also in `withRequirementsMet`); the `users` capability's lines `role …` and `shared role …` (the kinds
  `visitorGroups` and `sharedVisitorGroups` of a package built before).
- `features/users/server/manifest.ts`: the manifest part `users` (`roles` with `can`, `includes`, `scope`
  and `default`; `profile`; a role gives roles with `{ ability: 'users.roles.give', roles }` in `can`): its checks (includes, cycles, the give grant below the role, scopes on the plugin's own
  tables, no roles per different tables including each other or giving one ability, route abilities a role gives,
  shared roles its own; a default role without a scope, giving or a scoped or giving role below it, and given by no
  role; no scope named `organisation`, core's own scope kind of decision 0054; a profile table of the plugin's own,
  keyed to the account by one unique, required `userReference` column), registration and consent lines (`role manager
  can give staff`, `role customer for every account`; a package signed before says `assigns`, read the same).
- `features/users/server/profiles.ts`: the registry of loaded plugins' profile tables (decision 0011 point 6); the
  account data kind `user-profiles` finds, exports and erases their rows with the account, and the privacy part's
  `registerCoveredAccountTables` lets a profile table refer to accounts without a `personalData` source of the plugin's.
- `features/users/server/users.sql.ts`: `user_memberships` (columns `user_id`, `role`, `given_by_team_member`,
  `given_by_user`), with the scope's table name (`scope_table`) beside
  the scope; `membershipFits` in `roles.ts` counts a membership only while it fits its role's scope as declared now (`outdated` for the admin otherwise).
- `features/users/server/roles.ts`: the registry of loaded plugins' roles; `userRolesFor` (a user's
  roles as one plugin sees them, read by the dispatcher on every request, with the default roles of a confirmed
  account added without a membership); `assignUserRoleAs` (behind the SDK's
  `assignUserRole`: only as the user `bindRequestUser` recorded on the request's context with the plugin
  whose route it is (`requestUserOf` answers only for that plugin's context, never another plugin's hook), in
  `kernel/context.ts`, with the giver's roles read `FOR SHARE`); the admin's `listUserRoleOptions`, `listUserMemberships`, `giveUserRole`,
  `takeUserRole` (`users.roles`); `forgetUserRolesOf` and `userRolesBackupOf` for uninstalling
  (`features/users/server/index.ts`, used by plugin-manager's `turn-off.ts`). `kept-data.ts` registers the
  personal data `user-roles`.
- `apps/api/src/http/controllers/plugins.ts`: records the user and the route's plugin on the request's context
  (`bindRequestUser`); the ability check before the handler, 403 ("Your user roles do not allow this"), also
  for an ability it cannot read; `controllers/users.ts` and `routes/api.ts`: the admin's routes.
- `shade/plugin-sdk/server.ts`: `inScope(column, user, ability)` and `assignUserRole(ctx, by, { user, role, scope, take })`.
- `features/errors/server/alerts.ts`: the rule `user-roles`.
- The fixture `shade/test/testing/fixtures/plugins/user-probe` (was `visitor-probe`): roles `member`, `helper` and
  `keeper` per place (`user_probe_places`), routes that need their abilities.
- Usage limits (decision 0002 point 17, `../limits/README.md`): `server/limit-counts.ts` counts users; a sign-up past the limit is refused in Better Auth's `user.create.before` with 409, `LIMIT_USERS` and `limits.errors.users` (a 403 there turns into Better Auth's made-up success). Tested in `users.test.ts`.

## Tests

- User roles (decision 0011): `shade/test/features/users/server/manifest.test.ts` (the manifest's checks and consent
  lines), `roles.test.ts` (admins giving and taking, scopes, a keeper's rules, the SDK's refusals, what each plugin
  sees, `inScope`, the alert, personal data, uninstalling, another plugin's hook in a user's request),
  `apps/api/test/http/controllers/plugins.user-roles.test.ts` (the dispatcher: 403 before the handler, a removed member's old
  session, giving through a route, shared roles), `shade/test/features/plugin-manager/server/packages.test.ts` (the consent asks again),
  `shade/plugin-sdk/test/tools/package.test.ts` (`shade-plugin build` refuses shipped code that imports the testing entry),
  `apps/api/test/plugins/plugin-modules.test.ts` (a server package's `import()` of it fails), `shade/test/features/errors/server/alerts.test.ts`, and the browser
  test `e2e/tests/user-roles.spec.ts` (the Roles dialog, the route following at once).

- `shade/test/features/users/server/export.test.ts` (Postgres): users in the instance export: name, address, roles
  and last activity, never a password or session, every user page after page.
- `shade/test/features/users/server/users.test.ts` (Postgres integration):
  - sign-up sends a confirmation email whose link is the page signed up on, without a query, with `#confirm=` only
    in its fragment (checked to fail with `?confirm=`); an unconfirmed
    user cannot sign in; Better Auth's `verify-email` answers 404 and a wrong password is refused; the token with
    the password confirms (audited `users.confirm`, without the address) and signs in; the cookie is
    `shade_user.session_token`; a spent link still needs the password;
  - Better Auth's link opened in any spelling confirms nothing and sets no cookie, and its endpoint reached with a
    request answers 403 (`beforeEmailVerification`); a token signed by another key, or none, is VALIDATION;
  - a link sent to an account that is gone is VALIDATION for a new account with the same address and password,
    which stays unconfirmed, and its own link confirms it (Better Auth 1.7.16 binds links to the account);
  - password reset by email, after which only the new password works: the link is the site's `/account` with the
    token only in its fragment (`#reset=`), Better Auth's `GET /reset-password/<token>` answers 404 without a
    redirect (checked to fail without `resetLink` and without the `hooks.before`), the token posted in the body
    resets; the `exists` email and the admin's link are the same (`<site>/en/account#reset=…` for the page she signed
    up on, in English);
  - pre-account hijacking (decision 0006): someone signs up with another person's address; opening the link and a
    guessed password confirm nothing; the owner's own sign-up sends an `exists` email back to the page she came from;
    her reset confirms the address, she signs in and the stranger's password and old link no longer work (checked to
    fail with `onPasswordReset` off, and with `disabledPaths`, `beforeEmailVerification` and
    `autoSignInAfterVerification: false` taken out); a reset ends every session (checked to fail with
    `revokeSessionsOnPasswordReset` off);
  - `confirmationLink` and `accountPage`: the page the user came from on the site only, else `/account`, never
    another origin, without query, the token in the fragment; `resetLink` the same with `#reset=`; `linkLanguage` reads
    a confirmation or reset link's own path;
  - a user's session does not verify as a team member's, also with the cookie renamed to `shade.session_token`;
  - switching on is refused without email (CONFLICT) and for editors (FORBIDDEN); listing with search; deleting,
    and NOT_FOUND on a second delete.
- `apps/api/test/flows/user-confirm.test.ts` (Postgres, the real app): a stranger who signed up with someone
  else's address gets 404 for every spelling of `verify-email` and no cookie, is refused at sign-in and gets 401 from
  `/account/data`; `/account/confirm` answers 401 for another password and 200 with the cookie for the right one,
  after which `/account/data` answers; 403 from another origin or `Sec-Fetch-Site: cross-site`, 422 for bad input,
  404 while accounts are off; 10 a minute per address, the refusal audited; 10 guesses per link a quarter hour from
  any number of addresses; and the whole flow from the email as SHADE writes it (`sendUserMail`, caught by the
  email driver in the context's `mail`): sign-up, the one link in the email (the site's `/account`, the token in its
  fragment), `/account/confirm` refusing a wrong password and confirming and signing in with the right one, audited.
- `apps/api/test/flows/user-reset.test.ts` (Postgres, the real app, emails as SHADE writes them): the reset
  email's one link is the site's `/account` with the token only in its fragment; Better Auth's reset redirect
  answers 404 in any spelling, without a `Location`; the token posted in the body resets once, and only the new
  password signs in. `POST /api/users/:id/password-link` with an admin's session asks Better Auth for the site's
  own `/account` (`redirectTo`), sends the fragment link, and the reset works (audited `users.password-link`);
  403 for an editor without `settings.update`, 404 for an unknown user, 401 without a session, sending nothing.
  Checked to fail without `resetLink` and, for the 404, without both the hook and the route's check.
- `apps/api/test/http/middleware/protection.auth-limits.test.ts` (Postgres and Valkey): per user account, 20 sign-ins from 21 different /64s (the
  21st refused, also in another spelling of the address), 3 sign-up and confirmation emails an hour together, 3 reset
  links an hour of their own (still sent once the sign-up and confirmation budget is spent; checked to fail with the
  shared budget), 422 without an address, other accounts unaffected (see [Request
  protection](../../kernel/protection/README.md)).
- `e2e/tests/users.spec.ts` (Playwright, admin): switches accounts on, a user signs up through the API, the
  admin finds them ("Not confirmed", "Not signed in"), sends the confirmation again, sends a link to choose a
  password (there is no "Confirm address by hand"; the address stays unconfirmed, and `PATCH` with `emailVerified`
  answers 422), changes the name and deletes the account. `e2e/tests/user-routes.spec.ts` confirms its user in
  the database, as the confirmation would.
- `users.test.ts` also: an admin resends the confirmation (refused once confirmed), can't confirm by hand
  (VALIDATION, checked to fail while `emailVerified` was accepted), sends a link to choose a password (audited
  `users.password-link`; NOT_FOUND for an unknown user), corrects the name and signs the user out
  everywhere; audited without the address; editors are refused. The link an admin sends is a reset email: once used,
  the address is confirmed and the stranger's password no longer works.
- `site/e2e/site.spec.ts` (Playwright, site, on the account pages the website plugin's site seed builds from its
  starters; it does not open a confirmation link yet, its user is confirmed by `e2e/site-server.ts`): sign-up on
  `/sign-up` asks to confirm, a wrong password is refused on `/account` (and its field emptied), sign-in opens the
  account and survives a reload, their data can be downloaded, and sign-out shows signing in again;
  `/reset-password#reset=…` shows the reset form, takes the fragment off the address bar, keeps the token out of the
  page and posts it in the body (an unknown token: "no longer works"), and `/account?token=…` loses its query at
  once. `e2e/site-server.ts` seeds accounts on and one confirmed user.
- `packages/render/test/account.test.ts`: the account action's client (only SHADE's routes, the cookie, each answer
  as a status, the link's token off the address bar and only for its step, name and email only).
- `site/e2e/a11y.spec.ts`: `/account`, `/sign-up` and `/reset-password` meet WCAG 2.1 AA.
- `apps/api/test/bootstrap/app.test.ts`: the admin role does not serve the user API; CORS preflight for user
  routes only from the site origin.
- `users.test.ts` also: a user deletes their own account (with the password once the sign-in is older than an
  hour), audited without the address.
- `apps/api/test/bootstrap/app.test.ts`: the start-up warning when users' links would not go to the site.
- `apps/api/test/http/controllers/auth.sign-in-errors.test.ts` (Postgres, the real app): a user's sign-in whose password
  hash fails answers 500 and is in the error log, a wrong password stays Better Auth's 401; with the users' line
  full, 503 `UNAVAILABLE` in the error log while a team member still signs in.
- `apps/api/test/http/controllers/plugins.user-routes.test.ts` (Postgres, the real app with core's `user-probe` fixture):
  the handler gets `request.user` and no actor; 401 without a session, with a forged cookie, with an unconfirmed
  address and while accounts are off; 403 for a change from another origin, `null` or none, before anything is
  written; each user only their own notes (another's is not found), audited without an actor; a user route
  is 404 on the admin mount and a session route 404 on the user mount; 60 a minute per user by default and
  the route's own limit, another user unaffected; idempotency keys per user; credentialed CORS for the site's
  origin only, not for other frontends; the routes in the OpenAPI document; the notes in the user's own data and
  erased with the account.
- `shade/test/kernel/plugins/loader.test.ts`: public routes need a rate limit, `key: 'user'` only on user routes,
  unknown auth modes and user webhooks refused, a user column without an erasing personal data source refused
  (a `keepReason` source is not enough), untrusted plugins' user routes refused.
- `packages/client/test/user.test.ts`: `callUserRoute` sends credentials, JSON and an idempotency key, throws
  `ShadeApiError` for a refusal, and refuses a path that would leave the plugin's routes (`..`, `%2e%2e`).
- `e2e/tests/user-routes.spec.ts` (Playwright, the built API with `user-probe` installed as a signed package by
  `e2e/server.ts`): a user signs up, is confirmed, signs in and keeps notes; another origin is refused; the notes
  are in their own data; a team member's session gets 401, the admin mount 404; the route is in the OpenAPI document.

**Planned** ([roadmap](https://docs.shadehq.dev/project/roadmap), a first instance on Coolify): the Coolify routing for `/api/v1/user/*`. The
full path (link → site's Caddy → API → cookie on the site) has been rehearsed locally in Docker, not yet on a real
Coolify server.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- A part per visitor is a server island: `ShadeTree` renders it through `ShadeServerIsland.astro`
  (`@shadestack/astro/tree`) with Astro's `server:defer`; the static page holds an empty placeholder and the browser
  asks `/_server-islands/*`, which the site's Node server renders for this visitor. It detects a user by a
  `shade_user.` cookie in the request; with one it calls `/api/v1/user/session` on the API's public role
  (`SHADE_USER_URL`, else `SHADE_API_URL`: in a split deployment the admin role doesn't serve the user API;
  `userSessionUrl`) and its formulas read `visitor.signedIn` and the allowed `name` and `email` (`visitorProjection`);
  otherwise `visitor.signedIn` is no; an unreachable API renders as signed out. The island's response is
  `cache-control: private, no-store`; Caddy sets the same on `/_server-islands/*`.
- The users' Better Auth instance has its own tables (`users`, `user_sessions`, `user_accounts`, `user_verifications`),
  cookie prefix `shade_user` (`Secure` when `SHADE_USER_URL`, else `SHADE_API_URL`, is https) and its own signing key
  derived from `APP_SECRET` (`sha256("shade:user-auth:" + APP_SECRET)`); a user's session never verifies as a team
  member's, also with the cookie renamed. The endpoints are mounted only on the `public` (or `all`) role; the admin
  role answers 404. CORS allows only the site's origin (Site URL), with credentials, `GET`/`POST`, on these endpoints
  and on plugins' user routes only; other user API routes never get credentials. Better Auth also trusts only that
  origin. Rate limits are SHADE's own limiter in Redis before Better Auth sees the request (Better Auth's is off).
- Users' passwords are hashed with the team's function (`shade/features/team/server/crypto.ts`) in their own waiting
  line behind the team's (at most 50 waiting, 10 s each; past that 503 "Too many passwords are being checked at once.
  Try again in a moment."); a sign-in that fails on the server's side answers 500 or 503 and is recorded in the error
  log.
- User sessions last 30 days (`USER_SESSION_TTL_SECONDS`), extended once a day of use. Deleting a user removes the
  `users` row; sessions and sign-in records go with it (`on delete cascade`); the admin's delete is audited
  `users.delete` on target type `user` with only the id. A user's own delete needs a sign-in younger than an hour or
  the password (`freshAge`).
- Reserved page slugs `account`, `preview`, `pagefind`, `_astro`, `_server-islands` are `RESERVED_SLUGS` in the website
  plugin's `server/pages.ts`.
- Admin's user roles routes: `GET /api/users/roles` (the plugins' roles with their places), `GET /api/users/:id/roles`,
  `POST /api/users/:id/roles` (`{ role, scope }`) and `DELETE /api/users/:id/roles/:membership`. A role given per place
  lists the plugin's table rows by name. A route's role is checked before the plugin's code runs (403 otherwise).
- Plugins' user routes live at `/api/v1/user/<plugin>/…`; they answer 401 without a signed-in user with a confirmed
  address or while accounts are off, 403 for a change not from the site's own address; a user's rows are kept in a
  column that refers to the account, and SHADE loads such a plugin only when its personal data covers that table.
- The account page calls the user auth endpoints at `SHADE_USER_URL` (else `SHADE_API_URL`), and the sign-in cookie is
  set on `SHADE_USER_URL`, so it must be on the site's host; SHADE warns at start when it is not. With
  `SHADE_USER_COOKIE_DOMAIN` (off unless set) the cookie is set for that domain instead (Better Auth's
  `crossSubDomainCookies`): the user address's own host, so the site's island route at a subdomain of it gets it (a
  site on a static host, plan FK1: `islands.api.example.com`), never the static host. The domain must be the user
  address's or a parent of it (refused at start otherwise); SHADE warns when it takes in the site's own host, which
  would then get every signed-in visitor's cookie. The admin's *Send
  confirmation email again* on a confirmed address answers CONFLICT.
