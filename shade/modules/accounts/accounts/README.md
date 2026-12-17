# Accounts and personal pages

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Accounts and personal
pages](https://docs.shadehq.dev/guide/people-and-security/accounts) in the docs is made of in the code, and its tests.

## Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the accounts module’s actions
  `accounts.roles`, `accounts.organisations.read` and `accounts.organisations.manage` (`defineModulePermissions`),
  gathered in `shade/exports/permissions.ts`.
- **Names** (decision 0009, the glossary): the manifest part `accounts`, its `can` and `accounts.roles.give`, the route
  auth `'account' | { account: '<ability>' }`, `request.account`, the action `accounts.roles`, the capability
  `accounts` (with `http` for the routes) and the account API under `/api/v1/account/*`. "Visitor" keeps its meaning:
  the render context's `visitor`, the tree's `visitor` bindings and the content API's `visitorAccounts`.
- **Feature folder** `shade/modules/accounts/accounts/`:
  - `shared/accounts.ts`: `Account`, `AccountSettings` (`{ enabled }`), `AccountSettingsView`
    (`+ emailReady`), `AccountListQuery` (page, perPage, search), `UpdateAccountInput` (a strict `{ name? }`:
    `emailVerified` and anything else is refused, decision 0010), `ConfirmAccountAddressInput`
    (`{ token, password }`, at most 4096 and 256 characters), and the account API's sign-in shapes (batch AU1):
    `AccountSignInInput`, `AccountSignUpInput` (`back`: the page the emails lead back to), `AccountPasswordResetInput`,
    `AccountNewPasswordInput`, `AccountPasswordInput`, `AccountSessionView` (`{ account: { name, email } | null }`).
  - `server/accounts.ts`: `isAccountsOn(db)`, `getAccountSettings`, `updateAccountSettings`,
    `listAccounts`, `updateAccount` (the name), `resendAccountConfirmation`, `sendAccountPasswordLink(ctx, id, send)`
    (an admin's link to choose a password: `settings.update`, NOT_FOUND, audited `accounts.password-link`; the route
    passes `requestAccountPasswordReset` in), `signOutAccount`, `deleteAccount`, `sendAccountMail` (kinds
    `verify`, `reset` and `exists`), `linkLanguage` (a Better Auth link's `callbackURL`, or a confirmation or reset
    link's own path when its fragment holds `confirm` or `reset`). The
    on/off setting is stored as provider settings under
    `accounts` (`shade/kernel/providers/settings.ts`).
  - `server/sign-in.ts`: `onAccountSignIn(listener)`, what other parts do after an account signed in with a confirmed
    address (Better Auth's `session.create.after` in `server/auth.ts` calls `accountSignedIn`): contacts confirms the
    contact of the address and links it to the account (decision 0002 point 24.3).
  - `server/auth.ts`: `accountBetterAuth(options)`, imported on the first (async) `createAccountAuth(options)` of
    `server/auth-loader.ts`, which returns an opaque `AccountAuth` handle (`{ address }`) and is what core's barrel
    exports, with the calls on it: `readAccountSession`, `signInAccount`, `signUpAccount`, `signOutAccountSession`,
    `requestAccountPasswordReset`, `resetAccountPassword`, `sendAccountConfirmation`, `deleteOwnAccount`,
    `confirmAccountAddress` and `resolveAccountSession` (each answers Better Auth's refusals as SHADE's errors, `refusalOf`:
    `accounts.errors.passwordWrong`, `notConfirmed`, `passwordLength`, `linkExpired`, `limits.errors.accounts`; anything
    else goes on to the API's error handler); the settings and links both read are in `server/auth-common.ts`, so nothing that only
    imports core loads Better Auth (Better Auth config; passwords hashed in the `accounts` line of
    `modules/team/team/server/crypto.ts`; no Better Auth plugins; decision 0010, pre-account hijacking: `disabledPaths: ['/verify-email']`,
    `beforeEmailVerification` refusing any call with a request, `autoSignInAfterVerification: false`,
    `onPasswordReset` confirming the address (audited `accounts.confirm`), `revokeSessionsOnPasswordReset`,
    `onExistingAccountSignUp` sending the `exists` email with a reset link through `requestPasswordReset`; the
    confirmation email's link is `confirmationLink(...)`, every reset email's `resetLink(...)`; `hooks.before`
    answers 404 for Better Auth's `GET /reset-password/:token` (`RESET_REDIRECT_PATH`), the redirect that would put
    the reset token in the site's query string, should anything reach it: nothing serves Better Auth over HTTP;
    `disabledPaths` compares whole paths, so it can't name a path with a token in it, which is why the reset redirect
    is refused by `hooks.before` instead, and SHADE's own route answers 404 for any spelling of `/verify-email`;
    `account.create.before` makes SHADE's `accounts` row first and gives Better Auth's copy, `account_logins`, its id),
    `confirmAccountAddress(auth, db, { token, password }, headers)` (checks the token with `verifyJWT` and the
    instance's key, that it was sent to this account (its `accountId`, which Better Auth binds a link to since 1.7.16),
    the password against the `credential` account with SHADE's `verifyPassword`, then calls Better
    Auth's `verifyEmail` without a request and `signInEmail`; VALIDATION for a link that doesn't work, UNAUTHORIZED
    for another password; returns the session cookie), `confirmationLink(betterAuthLink, token, siteOrigin)` and
    `accountPage(back, siteOrigin)` (the account page the account came from on the site's origin, else `/account`,
    with the token in the fragment, `#confirm=<token>`, so it never reaches a server's log or analytics),
    `resetLink(betterAuthLink, token, siteOrigin)` (the same page with `#reset=<token>`),
    `ACCOUNT_AUTH_PATH` (Better Auth's own base path, which its links are built on; nothing is served there),
    `ACCOUNT_SESSION_TTL_SECONDS`, `resolveAccountSession(auth, headers)` (the account `{ id, email }` for
    modules' account routes, only with a confirmed address, and Better Auth's renewed cookie).
  - `server/account-table.ts`: registers `accounts` as a table of people's accounts with privacy
    (`registerAccountTable`), so the loader can refuse a module table that refers to it without personal data
    covering it. Loaded with every feature part (`shade/exports/manifest-parts.ts`).
  - `server/auth-store.ts`: the only other file that uses Better Auth's tables (batch AU1; core's team
    `auth.test.ts` holds it): whether accounts are confirmed (`confirmedAmong`, `isConfirmed`), Better Auth's copy
    following an admin's name change (`followAccount`), sessions (`activeSessionCounts`, `lastSeenOf`,
    `endAccountSessions`) and the purge of expired ones (`purgeExpiredAccountSignIns`).
  - `server/accounts.sql.ts`: the tables `accounts`, `account_logins` (Better Auth's copy of an account: address, name,
    `email_verified`, `image`), `account_sessions`, `account_credentials`, `account_verifications` and `account_roles`.
  - The account API's sign-in routes (`apps/api/src/routes/account.ts`, `apps/api/src/http/controllers/accounts.ts`):
    `GET /api/v1/account/session`, `POST /api/v1/account/sign-in`, `sign-up`, `sign-out`, `password-reset`,
    `password-reset/confirm` and `account/delete`, beside `account/confirm`; 404 while accounts are off, the site's
    origin only, each limited per IP (`account.auth.<action>`) and sign-in, sign-up and reset links per address too.
  - `admin/pages/accounts.vue` (the Accounts screen, route `/accounts`), `admin/components/AccountRolesModal.vue`,
    `admin/locales/{en,nl}.json`.
- **Runtime**: `apps/api/src/bootstrap/runtime.ts` creates the account auth lazily with `APP_SECRET`,
  `SHADE_ACCOUNT_URL` (else `SHADE_API_URL`) as base URL, the site origin and `sendAccountMail`.
- **API routes** (`apps/api/src/routes/account.ts`, actions in `http/controllers/accounts.ts` and `privacy.ts`):
  - Public role, SHADE's own sign-in routes (batch AU1, decision 0010), each from the site's own pages only
    (`originGuard(siteRule)`), 404 while accounts are off, limited per IP (`account.auth.<action>`, 10 a minute;
    reading the session `account.auth.read`, 120) before the body is read, then by `ACCOUNT_LIMITS` per address for
    `sign-in` (`account.auth.sign-in-account`), `sign-up` (`account.auth.email-account`) and `password-reset`
    (`account.auth.reset-account`), and a request for these without an email address is refused before Better Auth
    sees it. Per address: 20 sign-ins per 15 minutes; 3 sign-up and confirmation emails an hour together; 3 reset links
    an hour of their own, so an inbox gets at most 6 such emails an hour (`ACCOUNT_LIMITS`). The action is read from the
    path as a router would match it (repeated slashes as one, any case). The routes: `GET /session` (`{ account: { name, email } | null }`, no-store, a renewed cookie
    forwarded), `POST /sign-in`, `/sign-up`, `/sign-out`, `/password-reset`, `/password-reset/confirm` (the token in the
    body only) and `/delete` (the password). Better Auth itself is never served; `/api/v1/account/auth/*` falls to
    the modules' dispatcher, where `auth` is a reserved name, and answers 404.
  - Public role: `POST /api/v1/account/confirm` → `accounts.confirm` (decision 0010): 10 per IP a minute
    (`account.confirm`, refusals audited), 404 while accounts are off, 403 for an `Origin` other than the
    site's or `Sec-Fetch-Site: cross-site`, `ConfirmAccountAddressInput`, 10 per link a quarter hour
    (`account.confirm-link`), then `confirmAccountAddress`; answers
    `{ ok: true }` with the session cookie and `cache-control: no-store`. Credentialed CORS for the site's origin
    (the `/account/` prefix).
  - Admin role, a team member's session (`apps/api/src/http/controllers/accounts.ts`): `GET /api/accounts/settings`,
    `PUT /api/accounts/settings`, `GET /api/accounts` (search, page, perPage), `PATCH /api/accounts/:id` (the name
    only), `POST /api/accounts/:id/resend-confirmation`, `POST /api/accounts/:id/password-link` (204; the reset email for the address, back to the site's `/account`, its link `<site>/account#reset=<token>`), `POST /api/accounts/:id/sign-out`,
    `DELETE /api/accounts/:id` (204).
  - The public role serves only `/health`, `/api/v1/openapi.json` (`routes/web.ts`), the account API:
    `/api/v1/account/*`, account sign-in (`/api/v1/account/session`, `sign-in` …) included, and the content API to read tokens
    (`routes/content.ts`, decision 0004 point 3). `apps/api/src/bootstrap/app.ts` registers no other route group for it.
- **Site**: the account pages are pages of the site built from the website module's account starters (layout plan
  step 2). Their interactive parts use the tree's `account` action; shade-frontend's `packages/render/src/account.ts` is its client
  (`accountStep`: SHADE's own routes on a fixed list with the visitor's cookie; `accountLink`: `#confirm=` and
  `#reset=` read once from `location.hash` and cleared with `history.replaceState`, the query left alone, posting to `/confirm` and to Better Auth's `reset-password` with the token in the
  body); shade-frontend's `packages/astro/src/tree/ShadeServerIsland.astro`
  and `visitor.ts` (`visitorProjection`, `accountSessionUrl`: a part per visitor's server island); `site/astro.config.mjs` (`SHADE_ACCOUNT_URL`);
  `site/Caddyfile`.
- **Modules' account routes** (decision 0009; [Writing a module](https://docs.shadehq.dev/developers/modules/routes#account-routes)):
  - `auth: 'account'` on `ModuleRoute` (`shade/kernel/modules/define.ts`, with `ModuleAccount` and
    `DEFAULT_USER_RATE_LIMIT`, `ACCOUNT_ROUTE_IP_LIMIT`); the loader (`loader.ts`, `validateModule`) refuses
    unknown auth modes, public routes without a rate limit, a rate limit counted by a key the route's callers can
    change (`token` on public and account routes, `account` outside account routes), a limit below 1 or a window
    under a second, and account webhooks; `setUntrustedModules` refuses any route of an untrusted module but public and
    session.
  - The dispatcher (`apps/api/src/http/controllers/modules.ts`, `moduleDispatcher`): the account mount accepts
    `['public', 'account']`, the admin mount `['session', 'token']`. For an account route: the limit per IP
    (`ACCOUNT_ROUTE_IP_LIMIT`, 300 a minute) and any limit the route counts per IP, then `signedInAccount`: a
    request with `Sec-Fetch-Site: cross-site` (403, any method), the `Origin` check on anything but GET and HEAD
    (403), accounts on and `resolveAccountSession` (401); then the rate limit per account (`{ account: id }`
    in `middleware/protection.ts`), then the handler with `request.account` and `ctx.actor` null;
    `cache-control: no-store`; idempotency keys per account (`withIdempotency`'s `owner`).
  - CORS (`apps/api/src/routes/account.ts`): a request, or a preflight by its `Access-Control-Request-Method`, that
    matches a module's account route gets credentialed CORS for the site's origin only (`moduleAccount`).
  - The SDK (`shade/module-sdk/server.ts`): `accountReference(name)` (an account, on delete cascade),
    `teamMemberReference(name)` (a team member, on delete set null) and `ownedBy(column, account)`. The personal data feature part (`shade/features/privacy/server/manifest.ts`) refuses a
    module table with a foreign key to an account table unless an erasing source lists it in `tables`.
  - The OpenAPI document (`apps/api/src/http/openapi.ts`, `moduleRoutesDescribed`): the public and account routes of
    the modules loaded at start that are on, account ones under `accountSession`. `apiDocument` keeps the document
    until the modules or the ones that are on change; `routes/web.ts` describes core's routes alone when the modules
    could not be loaded.
  - The consent (`shade/kernel/modules/capabilities/lines.ts`, `ManifestPart.capabilityLines`;
    `packages/server/packages.ts`): a package declares its account routes, account roles and accounts' tables under the
    `accounts` capability (registered by `modules/accounts/accounts/server/manifest.ts`, trusted modules only), its routes under
    `http` and its personal data under `personalData`; installing needs consent to what is new, and the API refuses a
    package whose manifest needs more (`unlistedCapabilities`).
    See *Writing a module*, Packaging and signing.
  - `callAccountRoute` in `@shadestack/client` (shade-frontend's `packages/client/src/account.ts`), which refuses a path with `..`,
    `%2e%2e`, a backslash or `%5c`.
  - The appointments module's host routes use them, with account roles (below). A part of a page becomes personal as a
    server island (a **Part per visitor**, editor plan C4b).
- **An instance's export** (decision 0007 point 11): `server/export.ts`, `exportedAccounts(db)` (an allow-list: name, address, verified, account roles, created, last seen by a kept session). No actor: `instance-export` checks first. Tested in `shade/test/features/instance-export/server/export.test.ts`.

### Account roles (decision 0009)

- `shade/kernel/modules/account-roles.ts` (kernel, browser-safe): `ModuleAccountRoleDefinition`, the names
  (`isAccountRoleName`, `isAbilityName`, never a prototype member), `accountRolesOf` (own entries only),
  `includedAccountRoles`, `accountRoleAbilities`, `abilityRef` (`bookings.read` or
  `appointments:bookings.read`), the limits (`ACCOUNT_ROLE_LIMITS`) and the consent lines
  (`accountRoleLines`).
- `shade/kernel/modules/define.ts`: `ModuleRouteAuth` gains `{ account: '<ability>' }` (`routeAuthKind`,
  `routeAccountAbility`); `ModuleAccount.roles` (`{ role, scope, abilities }`); `shares.accountRoles`. `loader.ts` checks the auth's shape and
  `shares`; `requires.ts` `sharedAccountAbilityProblems` (another module's ability only through a role it shares,
  also in `withRequirementsMet`); the `accounts` capability's lines `role …` and `shared role …` (the kinds
  `visitorGroups` and `sharedVisitorGroups` of a package built before).
- `modules/accounts/accounts/server/manifest.ts`: the manifest part `accounts` (`roles` with `can`, `includes`, `scope`
  and `default`; `profile`; a role gives roles with `{ ability: 'accounts.roles.give', roles }` in `can`): its checks (includes, cycles, the give grant below the role, scopes on the module's own
  tables, no roles per different tables including each other or giving one ability, route abilities a role gives,
  shared roles its own; a default role without a scope, giving or a scoped or giving role below it, and given by no
  role; no scope named `organisation`, core's own scope kind of decision 0009; a profile table of the module's own,
  keyed to the account by one unique, required `accountReference` column), registration and consent lines (`role manager
  can give host`, `role customer for every account`; a package signed before says `assigns`, read the same).
- `modules/accounts/accounts/server/profiles.ts`: the registry of loaded modules' profile tables (decision 0009 point 16); the
  account data kind `account-profiles` finds, exports and erases their rows with the account, and the privacy part's
  `registerCoveredAccountTables` lets a profile table refer to accounts without a `personalData` source of the module's.
- `modules/accounts/accounts/server/accounts.sql.ts`: `account_roles` (columns `account_id`, `role`, `given_by_team_member`,
  `given_by_account`), with the scope's table name (`scope_table`) beside
  the scope; `membershipFits` in `roles.ts` counts a membership only while it fits its role's scope as declared now (`outdated` for the admin otherwise).
- `modules/accounts/accounts/server/roles.ts`: the registry of loaded modules' roles; `accountRolesFor` (an account's
  roles as one module sees them, read by the dispatcher on every request, with the default roles of a confirmed
  account added without a membership); `assignAccountRoleAs` (behind the SDK's
  `assignAccountRole`: only as the account `bindRequestAccount` recorded on the request's context with the module
  whose route it is (`requestAccountOf` answers only for that module's context, never another module's hook), in
  `kernel/context.ts`, with the giver's roles read `FOR SHARE`); the admin's `listAccountRoleOptions`, `listAccountRoleGrants`, `giveAccountRole`,
  `takeAccountRole` (`accounts.roles`); `forgetAccountRolesOf` and `accountRolesBackupOf` for uninstalling
  (`modules/accounts/accounts/server/index.ts`, used by packages's `turn-off.ts`). `kept-data.ts` registers the
  personal data `account-roles`. Giving a default role is VALIDATION `accounts.errors.defaultRole`, and the admin's
  Roles offer leaves it out. Each change is audited as `accounts.roles` with `change` (`give` or `take`), the role, the
  scope, `givesRoles` (whether the role gives others, which the `account-roles` alert reads) and who gave it; when an
  account gives it through a module, the module is the actor and the giving account is in the entry (decision 0010
  point 25).
- `apps/api/src/http/controllers/modules.ts`: records the account and the route's module on the request's context
  (`bindRequestAccount`); the ability check before the handler, 403 ("Your account roles do not allow this"), also
  for an ability it cannot read; `controllers/accounts.ts` and `routes/api.ts`: the admin's routes.
- `shade/module-sdk/server.ts`: `inScope(column, account, ability)` and `assignAccountRole(ctx, by, { account, role, scope, take })`.
- `modules/errors/errors/server/alerts.ts`: the rule `account-roles`.
- The fixture `shade/test/testing/fixtures/modules/account-probe` (was `visitor-probe`): roles `member`, `helper` and
  `keeper` per place (`account_probe_places`), routes that need their abilities.
- Usage limits (decision 0004 point 15, `../limits/README.md`): `server/limit-counts.ts` counts accounts; a sign-up past the limit is refused in Better Auth's `account.create.before` with 409, `LIMIT_USERS` and `limits.errors.accounts` (a 403 there turns into Better Auth's made-up success). Tested in `accounts.test.ts`.

### Organisations (decision 0009)

Accounts bundled together: a customer company, club or school: never a tenant (no admin, settings or content of its own).

- `server/organisations.sql.ts`: `organisations` (name), `organisation_members` (`rank`: `owner`, `manager` or
  `member`, shown as the Membership; `created_at` is when they joined), `organisation_invites` (address, rank, who
  invited, `expires_at`; one per address and organisation).
- `shared/organisations.ts`: `ORGANISATION_RANKS`, `OrganisationRank`, `ORGANISATION_INVITE_DAYS` (7), the answers
  (`Organisation`, `OrganisationSummary`, `MyOrganisation`, `MyOrganisationView`, `OrganisationKept`) and the inputs.
- `server/organisations.ts`: one rule for the team (`{ team: true }`, actions `accounts.organisations.read` and
  `.manage`) and for a signed-in account (`{ account }`, as far as its Membership goes): `listOrganisations`,
  `getOrganisation`, `organisationsOfAccount`, `createOrganisation` (the team names the first owner: an account with
  that address, confirmed, becomes owner at once, else it is invited as owner), `myOrganisations`, `myOrganisation`
  (NOT_FOUND for one the account is not in; emails and invitations only for owners and managers),
  `createMyOrganisation` (the setting `createOrganisations`, 5 a day per account), `renameOrganisation`,
  `inviteToOrganisation` (owners any place, managers members; 20 a day per organisation, 10 an hour per inviter),
  `withdrawInvite`, `changeMembership` (owners), `removeMember` (owners anyone, managers members, anyone leaves),
  `organisationKept` and `deleteOrganisation` (owners; for good, not to the trash). The last owner can't leave, be
  removed or be given another place (CONFLICT). Each change locks the organisation's row and is audited as
  `accounts.organisations` (target type `organisation`, without addresses).
- `server/organisation-members.ts`: `leave` (with `onOrganisationLeave` listeners), `leaveAllOrganisations`: an
  account that goes (deleted by the team, by itself, or erased) leaves first; an organisation left without an owner
  gets the longest-standing manager, else member, as owner in the same transaction, and one left with nobody is
  deleted. Registered as the personal data `organisation-memberships` (by account id) in `kept-data.ts`, which also
  registers `organisation-invites` (by address). `deleteAccount` erases by the account's id before deleting it.
- `server/organisation-invites.ts`: `createInvite`, `sendInvite` (the email `accounts.organisation-invite`, in the site's
  default language), `inviteForLink`, `acceptInvite`. The link is a signed link of core's own purpose
  `organisation-invite` (7 days, one use), issued and served by codes (`modules/business/codes/server/organisation-invites.ts`,
  which lends the issuer through `useInviteLinks`: the business layer may use accounts, not the other way round).
  Following it proves the address; pressing its button joins the account with that address, confirmed; without one
  the page says to sign up first and the link keeps working.
- Roles per organisation (decision 0009 point 25, batch M4b): a module's role with `scope: 'organisation'` (core's own
  scope kind, `ORGANISATION_SCOPE` in `kernel/modules/account-roles.ts`; its scope table is `organisations`) is given
  only to a member of that organisation (`checkedScope`). `givenByRank: 'owner' | 'manager'` lets the organisation's
  owners, or owners and managers, give and take it there (`organisationRoles`, `changeOrganisationRole` in
  `server/roles.ts`; never their own). Leaving ends the roles held there (`onOrganisationLeave`), and deleting an
  organisation has every member leave first (`removeOrganisations`).
- What modules keep for an organisation: `server/organisation-tables.ts` finds, as modules load, their tables with a
  cascading `organisationReference`, and `organisationKept` counts their rows (labelled by the personal data source
  that lists the table). Privacy refuses a module whose such table no source lists (`registerOrganisationTable`).
- The SDK (`module-sdk/server.ts`, experimental): `organisationReference(name, { keep })` and
  `ownedByOrganisation(column, account, ability)` (with `{ email }` for a person's export); `organisationsOf(ctx,
  account)` (the account's organisations with its place in each, M4c/M4d) and `accountsWithRole(ctx, role, scope)`
  (who holds one of the module's own roles there, confirmed and, per organisation, still a member: `accountsHoldingRole`
  in `server/roles.ts`, M4d). The fixture
  `shade/test/testing/fixtures/modules/organisation-probe`: a client portal of documents per organisation, roles
  `client` (given by managers) and `editor` (given by owners).
- The setting: `AccountSettings.createOrganisations` (off by default) in the accounts provider settings,
  `mayAccountsCreateOrganisations(db)`.
- API: the team's `/api/organisations` (`routes/api.ts`, session only) and `/api/accounts/:id/organisations`; the
  account API's `/api/v1/account/organisations` (`routes/account.ts`, the site's origin only, limits
  `account.organisations.read` and `.write`), both in `http/controllers/organisations.ts`.
- Admin: `admin/pages/organisations/index.vue` (the list, starting one) and `[id].vue` (members with their Membership,
  invitations, renaming, deleting after a confirm that names what goes); the Accounts screen's setting and an account's
  Organisations dialog.

## Tests

- Organisations (decision 0009): `shade/test/modules/accounts/accounts/server/organisations.test.ts` (Postgres: the team and
  accounts starting one, the setting and its limit, each Membership's rights, the last owner, invitations through the
  link with and without a confirmed account, withdrawn, replaced and expired links, the invitation limits, the next in
  rank when the owner's account is deleted or erased, the organisation deleted with its last member, personal data),
  `organisation-roles.test.ts` (Postgres, with the organisation-probe: giving by Membership, the team giving only to
  members, `ownedByOrganisation` and a forged scope, leaving, what deleting takes with it, the personal data rule) and
  the browser test `e2e/tests/organisations.spec.ts` (the screens, the account API, the setting).
- Account roles (decision 0009): `shade/test/modules/accounts/accounts/server/manifest.test.ts` (the manifest's checks and consent
  lines), `roles.test.ts` (admins giving and taking, scopes, a keeper's rules, the SDK's refusals, what each module
  sees, `inScope`, the alert, personal data, uninstalling, another module's hook in an account's request),
  `apps/api/test/http/controllers/modules.account-roles.test.ts` (the dispatcher: 403 before the handler, a removed member's old
  session, giving through a route, shared roles), `shade/test/modules/packages/packages/server/packages.test.ts` (the consent asks again),
  `shade/module-sdk/test/tools/package.test.ts` (`shade-module build` refuses shipped code that imports the testing entry),
  `apps/api/test/installed/package-imports.test.ts` (a server package's `import()` of it fails), `shade/test/modules/errors/errors/server/alerts.test.ts`, and the browser
  test `e2e/tests/visitor-account-roles.spec.ts` (the Roles dialog, the route following at once).

- `shade/test/modules/accounts/accounts/server/export.test.ts` (Postgres): accounts in the instance export: name, address, roles
  and last activity, never a password or session, every account page after page.
- `shade/test/modules/accounts/accounts/server/accounts.test.ts` (Postgres integration):
  - sign-up sends a confirmation email whose link is the page signed up on, without a query, with `#confirm=` only
    in its fragment (checked to fail with `?confirm=`); an unconfirmed
    account cannot sign in; Better Auth's `verify-email` answers 404 and a wrong password is refused; the token with
    the password confirms (audited `accounts.confirm`, without the address) and signs in; the cookie is
    `shade_account.session_token`; a spent link still needs the password;
  - Better Auth's link opened in any spelling confirms nothing and sets no cookie, and its endpoint reached with a
    request answers 403 (`beforeEmailVerification`); a token signed by another key, or none, is VALIDATION;
  - a link sent to an account that is gone is VALIDATION for a new account with the same address and password,
    which stays unconfirmed, and its own link confirms it (Better Auth 1.7.16 binds links to the account);
  - password reset by email, after which only the new password works: the link is the site's `/account` with the
    token only in its fragment (`#reset=`), Better Auth's `GET /reset-password/<token>` answers 404 without a
    redirect (checked to fail without `resetLink` and without the `hooks.before`), the token posted in the body
    resets; the `exists` email and the admin's link are the same (`<site>/en/account#reset=…` for the page she signed
    up on, in English);
  - pre-account hijacking (decision 0010): someone signs up with another person's address; opening the link and a
    guessed password confirm nothing; the owner's own sign-up sends an `exists` email back to the page she came from;
    her reset confirms the address, she signs in and the stranger's password and old link no longer work (checked to
    fail with `onPasswordReset` off, and with `disabledPaths`, `beforeEmailVerification` and
    `autoSignInAfterVerification: false` taken out); a reset ends every session (checked to fail with
    `revokeSessionsOnPasswordReset` off);
  - `confirmationLink` and `accountPage`: the page the account came from on the site only, else `/account`, never
    another origin, without query, the token in the fragment; `resetLink` the same with `#reset=`; `linkLanguage` reads
    a confirmation or reset link's own path;
  - an account's session does not verify as a team member's, also with the cookie renamed to `shade.session_token`;
  - switching on is refused without email (CONFLICT) and for editors (FORBIDDEN); listing with search; deleting,
    and NOT_FOUND on a second delete.
- `apps/api/test/flows/account-confirm.test.ts` (Postgres, the real app): a stranger who signed up with someone
  else's address gets 404 for every spelling of `verify-email` and no cookie, is refused at sign-in and gets 401 from
  `/data`; `/confirm` answers 401 for another password and 200 with the cookie for the right one,
  after which `/data` answers; 403 from another origin or `Sec-Fetch-Site: cross-site`, 422 for bad input,
  404 while accounts are off; 10 a minute per address, the refusal audited; 10 guesses per link a quarter hour from
  any number of addresses; and the whole flow from the email as SHADE writes it (`sendAccountMail`, caught by the
  email driver in the context's `mail`): sign-up, the one link in the email (the site's `/account`, the token in its
  fragment), `/confirm` refusing a wrong password and confirming and signing in with the right one, audited.
- `apps/api/test/flows/account-reset.test.ts` (Postgres, the real app, emails as SHADE writes them): the reset
  email's one link is the site's `/account` with the token only in its fragment; Better Auth's reset redirect
  answers 404 in any spelling, without a `Location`; the token posted in the body resets once, and only the new
  password signs in. `POST /api/accounts/:id/password-link` with an admin's session asks Better Auth for the site's
  own `/account` (`redirectTo`), sends the fragment link, and the reset works (audited `accounts.password-link`);
  403 for an editor without `settings.update`, 404 for an unknown account, 401 without a session, sending nothing.
  Checked to fail without `resetLink` and, for the 404, without both the hook and the route's check.
- `apps/api/test/http/middleware/protection.auth-limits.test.ts` (Postgres and Valkey): per account, 20 sign-ins from 21 different /64s (the
  21st refused, also in another spelling of the address), 3 sign-up and confirmation emails an hour together, 3 reset
  links an hour of their own (still sent once the sign-up and confirmation budget is spent; checked to fail with the
  shared budget), 422 without an address, other accounts unaffected (see [Request
  protection](../../../kernel/protection/README.md)).
- `e2e/tests/visitor-accounts.spec.ts` (Playwright, admin): switches accounts on, an account signs up through the API, the
  admin finds them ("Not confirmed", "Not signed in"), sends the confirmation again, sends a link to choose a
  password (there is no "Confirm address by hand"; the address stays unconfirmed, and `PATCH` with `emailVerified`
  answers 422), changes the name and deletes the account. `e2e/tests/visitor-account-routes.spec.ts` confirms its account in
  the database, as the confirmation would.
- `accounts.test.ts` also: an admin resends the confirmation (refused once confirmed), can't confirm by hand
  (VALIDATION, checked to fail while `emailVerified` was accepted), sends a link to choose a password (audited
  `accounts.password-link`; NOT_FOUND for an unknown account), corrects the name and signs the account out
  everywhere; audited without the address; editors are refused. The link an admin sends is a reset email: once used,
  the address is confirmed and the stranger's password no longer works.
- `site/e2e/site.spec.ts` (Playwright, site, on the account pages the website module's site seed builds from its
  starters; it does not open a confirmation link yet, its account is confirmed by `e2e/site-server.ts`): sign-up on
  `/sign-up` asks to confirm, a wrong password is refused on `/account` (and its field emptied), sign-in opens the
  account and survives a reload, their data can be downloaded, and sign-out shows signing in again;
  `/reset-password#reset=…` shows the reset form, takes the fragment off the address bar, keeps the token out of the
  page and posts it in the body (an unknown token: "no longer works"), and `/account?token=…` loses its query at
  once. `e2e/site-server.ts` seeds accounts on and one confirmed account.
- shade-frontend's `packages/render/test/account.test.ts`: the account action's client (only SHADE's routes, the cookie, each answer
  as a status, the link's token off the address bar and only for its step, name and email only).
- `site/e2e/a11y.spec.ts`: `/account`, `/sign-up` and `/reset-password` meet WCAG 2.1 AA.
- `apps/api/test/bootstrap/app.test.ts`: the admin role does not serve the account API; CORS preflight for account
  routes only from the site origin.
- `accounts.test.ts` also: an account deletes their own account (with the password once the sign-in is older than an
  hour), audited without the address.
- `apps/api/test/bootstrap/app.test.ts`: the start-up warning when accounts' links would not go to the site.
- `apps/api/test/http/controllers/auth.sign-in-errors.test.ts` (Postgres, the real app): an account's sign-in whose password
  hash fails answers 500 and is in the error log, a wrong password stays Better Auth's 401; with the accounts' line
  full, 503 `UNAVAILABLE` in the error log while a team member still signs in.
- `apps/api/test/http/controllers/modules.account-routes.test.ts` (Postgres, the real app with core's `account-probe` fixture):
  the handler gets `request.account` and no actor; 401 without a session, with a forged cookie, with an unconfirmed
  address and while accounts are off; 403 for a change from another origin, `null` or none, before anything is
  written; each account only their own notes (another's is not found), audited without an actor; an account route
  is 404 on the admin mount and a session route 404 on the account mount; 60 a minute per account by default and
  the route's own limit, another account unaffected; idempotency keys per account; credentialed CORS for the site's
  origin only, not for other frontends; the routes in the OpenAPI document; the notes in the account's own data and
  erased with the account.
- `shade/test/kernel/modules/loader.test.ts`: public routes need a rate limit, `key: 'account'` only on account routes,
  unknown auth modes and account webhooks refused, an account column without an erasing personal data source refused
  (a `keepReason` source is not enough), untrusted modules' account routes refused.
- shade-frontend's `packages/client/test/account.test.ts`: `callAccountRoute` sends credentials, JSON and an idempotency key, throws
  `ShadeApiError` for a refusal, and refuses a path that would leave the module's routes (`..`, `%2e%2e`).
- `e2e/tests/visitor-account-routes.spec.ts` (Playwright, the built API with `account-probe` installed as a signed package by
  `e2e/server.ts`): an account signs up, is confirmed, signs in and keeps notes; another origin is refused; the notes
  are in their own data; a team member's session gets 401, the admin mount 404; the route is in the OpenAPI document.

**Planned** ([roadmap](https://docs.shadehq.dev/project/roadmap), a first instance on Coolify): the Coolify routing for `/api/v1/account/*`. The
full path (link → site's Caddy → API → cookie on the site) has been rehearsed locally in Docker, not yet on a real
Coolify server.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- A part per visitor is a server island: `ShadeTree` renders it through `ShadeServerIsland.astro`
  (`@shadestack/astro/tree`) with Astro's `server:defer`; the static page holds an empty placeholder and the browser
  asks `/_server-islands/*`, which the site's Node server renders for this visitor. It detects an account by a
  `shade_account.` cookie in the request; with one it calls `/api/v1/account/session` on the API's public role
  (`SHADE_ACCOUNT_URL`, else `SHADE_API_URL`: in a split deployment the admin role doesn't serve the account API;
  `accountSessionUrl`) and its formulas read `visitor.signedIn` and the allowed `name` and `email` (`visitorProjection`);
  otherwise `visitor.signedIn` is no; an unreachable API renders as signed out. The island's response is
  `cache-control: private, no-store`; Caddy sets the same on `/_server-islands/*`.
- The accounts' Better Auth instance has its own tables (`accounts`, `account_sessions`, `account_credentials`, `account_verifications`),
  cookie prefix `shade_account` (`Secure` when `SHADE_ACCOUNT_URL`, else `SHADE_API_URL`, is https) and its own signing key
  derived from `APP_SECRET` (`sha256("shade:account-auth:" + APP_SECRET)`); an account's session never verifies as a team
  member's, also with the cookie renamed. The endpoints are mounted only on the `public` (or `all`) role; the admin
  role answers 404. CORS allows only the site's origin (Site URL), with credentials, `GET`/`POST`, on these endpoints
  and on modules' account routes only; other account API routes never get credentials. Better Auth also trusts only that
  origin. Rate limits are SHADE's own limiter in Redis before Better Auth sees the request (Better Auth's is off).
- Accounts' passwords are hashed with the team's function (`shade/modules/team/team/server/crypto.ts`) in their own waiting
  line behind the team's (at most 50 waiting, 10 s each; past that 503 "Too many passwords are being checked at once.
  Try again in a moment."); a sign-in that fails on the server's side answers 500 or 503 and is recorded in the error
  log.
- Account sessions last 30 days (`ACCOUNT_SESSION_TTL_SECONDS`), extended once a day of use. Deleting an account removes the
  `accounts` row; sessions and sign-in records go with it (`on delete cascade`); the admin's delete is audited
  `accounts.delete` on target type `account` with only the id. An account's own delete needs a sign-in younger than an hour or
  the password (`freshAge`).
- Reserved page slugs `account`, `preview`, `pagefind`, `_astro`, `_server-islands` are `RESERVED_SLUGS` in the website
  module's `server/pages.ts`.
- Admin's account roles routes: `GET /api/accounts/roles` (the modules' roles with their places), `GET /api/accounts/:id/roles`,
  `POST /api/accounts/:id/roles` (`{ role, scope }`) and `DELETE /api/accounts/:id/roles/:membership`. A role given per place
  lists the module's table rows by name. A route's role is checked before the module's code runs (403 otherwise).
- Modules' account routes live at `/api/v1/account/<plugin>/…`; they answer 401 without a signed-in account with a confirmed
  address or while accounts are off, 403 for a change not from the site's own address; an account's rows are kept in a
  column that refers to the account, and SHADE loads such a module only when its personal data covers that table.
- The account page calls the account auth endpoints at `SHADE_ACCOUNT_URL` (else `SHADE_API_URL`), and the sign-in cookie is
  set on `SHADE_ACCOUNT_URL`, so it must be on the site's host; SHADE warns at start when it is not. With
  `SHADE_ACCOUNT_COOKIE_DOMAIN` (off unless set) the cookie is set for that domain instead (Better Auth's
  `crossSubDomainCookies`): the account address's own host, so the site's island route at a subdomain of it gets it (a
  site on a static host, plan FK1: `islands.api.example.com`), never the static host. The domain must be the account
  address's or a parent of it (refused at start otherwise); SHADE warns when it takes in the site's own host, which
  would then get every signed-in visitor's cookie.
- Behind a static host (decision 0009 point 7; shade-docs `content/2.run/3.static-hosts.md`): the forwarding code is one
  for both hosts, shade-frontend's `@shadestack/client/forward`. The Cloudflare Worker (`@shadestack/cloudflare`,
  forwarding only when `ACCOUNT_API_URL` switches it on) writes the visitor's address from `CF-Connecting-IP`; for
  Netlify the site's build writes an Edge Function to `.netlify/v1/edge-functions/` in the site's root, outside the
  published folder, taking Netlify's `context.ip` and replacing the proxy rules in `_redirects`. Each reads
  `SHADE_PROXY_SECRET` from the host's environment at runtime (the Worker's, `Netlify.env`), never from a file, sends
  it to the account API only as `X-Shade-Proxy-Secret` with `X-Shade-Client-Ip`, and drops both headers when a visitor
  sends them (the API's side is in `../../../kernel/protection/README.md`).
- The client: `callAccountRoute(plugin, path, options)` is `@shadestack/client/account`; a frontend's server finds the
  account API at `SHADE_ACCOUNT_URL`. In the OpenAPI document the modules' account routes are under the `Account` tag's
  routes with the `accountSession` scheme, one tag per module, each with its own `doc` when it gives one. The admin's *Send
  confirmation email again* on a confirmed address answers CONFLICT.
