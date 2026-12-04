# Team

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

## Team members and roles

What [Team and roles](https://docs.shadehq.dev/guide/people-and-security/team) in the docs is made of in the code, and its tests.

### Code

- **Code**: `shade/features/team/` — `shared/auth.ts` (Role, TeamMember, Actor, CreateTeamMemberInput, UpdateTeamMemberInput,
  TeamListQuery, ChangePasswordInput, Password), `server/team.ts` (services), `server/team.sql.ts` (sign-in and token tables; `team_members` and `team_roles` are in `kernel/identity/identity.sql.ts`),
  `server/auth.ts` ([Better Auth](https://www.better-auth.com) setup),
  `admin/pages/team.vue` (the Team screen, route `/team`), `admin/pages/account.vue`,
  `admin/components/TeamMemberFormModal.vue`, `TeamMemberPasswordModal.vue`, `AccountSecurity.vue`, `admin/composables/useSession.ts`.
- **Services**: `listTeamMembers`, `createTeamMember`, `updateTeamMember`, `changePassword`, `resetTwoFactor`, `getCurrentTeamMember` (plus
  sign-in, two-factor and token services documented in [Sign-in](https://docs.shadehq.dev/guide/people-and-security/sign-in)
  and [API tokens](https://docs.shadehq.dev/guide/people-and-security/api-tokens)).
- **API routes** (`apps/api/src/http/controllers/team.ts`, `auth.ts`):
  - `GET /api/team` (`search`, `role`, `page`, `perPage`), `POST /api/team`, `PATCH /api/team/:id`,
    `POST /api/team/:id/reset-two-factor`
  - `GET /api/auth/me` (`CurrentTeamMember`: the team member with `siteTimeZone`, the site's time zone, which the admin
    shows every date in), `PUT /api/me/locale`, `POST /api/me/password` (own password, or another team member's with
    `userId`)
- **Asked by other parts** (`server/directory.ts`, decision 0003 point 20.2; the team owns `team_members` and `team_roles`, declared in the kernel): `teamMembersOf`, `teamMemberNames`, `activeAdmins`, `apiTokenPrefixes`.
- **Tables**: `team_members` (`teamMembers`; email, name, role, active, last_login_at, locale…), `team_links` (SHADE's
  own password, email-change and passkey-leave links), plus Better Auth's `team_logins` (its copy of a member with a
  password: address, name, `email_verified`, `image`, `two_factor_enabled`), `team_sessions`, `team_credentials`,
  `team_verifications`, `team_two_factors`, `team_passkeys`, and `api_tokens`.
  Postgres enum `role` = admin, editor, ai (`TeamRole`). An actor's `Role` adds `plugin`, a module acting as itself
  (decision 0011), which no account can have: the team schemas take `TeamRole`.
- **Permissions**: the team's own actions (`team.*`, `tokens.*`) and steps (`team.sign-in`,
  `team.sign-in.without-provider`) are declared in `shared/permissions.ts` (`defineModulePermissions`, decision 0019
  point 1.3); `shade/kernel/actions.ts` (the classes, the `ActionRegistry` interface that modules extend by declaration
  merging), `shade/kernel/permissions.ts` (`registerModulePermissions`, `can`, `assertCan`,
  `registerActions`, `listActions`; for module actors `setModuleGrants`,
  `CEILINGS`, `mayHold`, `decide`, decisions 0011 and 0010). `assertCan` throws UNAUTHORIZED without an actor and FORBIDDEN when the
  role lacks the action; a module actor holds only its module's `uses`. `can` also returns false for actions of modules that are off
  (`isAvailable` in `shade/kernel/modules/switch.ts`).
- **Module permissions**: a module's manifest has `permissions: { actions, grants }`; the module loader calls
  `registerActions(name, actions, grants)` at startup. Every action must start with `<plugin>.` and be new
  (otherwise it throws); admin gets every registered action; `grants.admin` is ignored; granting to `ai` is the
  module author's explicit choice. The admin repeats the same registration in the browser
  (`apps/admin/app/plugins/module-permissions.ts`, from `apps/admin/modules/shade-installed-modules.ts`). See
  [Writing a module](https://docs.shadehq.dev/developers/plugins).
- **Custom roles** (decision 0010):
  - shared: `shared/roles.ts` (`isAssignable`: every action but the kernel's `admin` class; `CustomRole`, the inputs); `RoleKey` and the `customRole` fields of
    `TeamMember`, `Actor`, `CreateTeamMemberInput` and `UpdateTeamMemberInput` in `shared/auth.ts`;
  - table: `team_roles` and the column `team_members.custom_role` (FK, restrict) in `kernel/identity/identity.sql.ts`;
  - service: `server/roles.ts`, which lists, creates, changes and deletes roles (audit `roles.create`, `roles.update`,
    `roles.delete`; a member's role or custom role changed is `team.manage`); creating or changing a role, and
    changing a member's role, raise the `admins` security alert (`server/alerts.ts`);
    `loadCustomRoles` hands them to the permission check;
  - permission check: `setCustomRoles` and `customRoleOf` in `shade/kernel/permissions.ts` (`shared/roles.ts` has a
    `setCustomRoles` that also takes a role as the Roles screen sets it, for tests and the SDK's testing entry). `can` checks an
    editor with a custom role against that role's actions only, never one that stays with admins (`CEILINGS.member`,
    whatever the stored row lists);
  - session and tokens: Better Auth's `additionalFields.customRole`, and `actorOf` / `resolveApiToken` carry it in
    the actor;
  - loading: the API loads the roles at start (`runtime.plugins()` in `apps/api/src/bootstrap/runtime.ts`) and right
    after each change in that process, which announces it on the `roles` channel; every other process re-reads them
    at once, and every 60 seconds in case the message was lost (`Runtime.follow()`;
    [Redis and the ports](https://docs.shadehq.dev/developers/redis#messages-replacing-polling));
  - API: `GET /api/roles`, `GET /api/roles/actions`, `GET /api/roles/built-in` (`listBuiltInRoles`: the admin,
    editor and AI roles with what they hold now, `builtInGrantsOf`), `GET /api/roles/why?member=&action=`
    (`explainPermission`: `decide`'s answer for a member as they sign in, decision 0010 point 7; the caller is checked
    before the question is read), `POST /api/roles`, `PUT` and `DELETE /api/roles/:key` (`controllers/roles.ts`);
  - admin: `admin/pages/roles.vue` (every role: the built-in ones read only, custom and module roles, and the
    "Why can't they?" card), the custom role in `TeamMemberFormModal.vue` and in the Team list. `useCan` registers the
    signed-in team member's own role from `/api/auth/me`.
  - A custom role is stored as one `team_roles.grants` list (decision 0010 points 2 and 3): an action with optional conditions, `fields` on a
    collection's grants, `entries` on its update, delete and publish grants, `roles` on `team.roles.give`. The API
    takes and gives a role's `grants` (`GrantInput`; a role's `origin` is `admin` or `package:<name>`); `checkGrants`
    refuses conditions that are not a collection's (the same `fields` on each of its grants, `entries` only on update,
    delete and publish: `team.errors.grantConditions`). The Roles screen edits them as actions, field rules and entry
    limits per collection: `roleView(grants)` and `roleGrants(view)` (`shared/roles.ts`) convert. The member
    payload's `customRole` carries `grants`. The audit log's meta says `grants` (on an update `added`, `removed`, and
    the grants with conditions when those changed), and `gives` for the roles a module role gives.
  - field rules (decision 0010 point 18): the `fields` of a collection's grants, per collection the top-level
    fields that are `read` or `hidden`, checked by `checkFieldRules` (content's `fieldRuleProblem`: a registered collection and one of its
    top-level fields, never Hidden for its title field, `titleFieldOf`; none on a module's role); `setCustomRoles`
    keeps them and `fieldRulesOf(actor, collection)` answers them for an editor with the role and their tokens. The Roles screen sets them in
    `admin/components/FieldRulesPicker.vue` for each collection the role may read; `/api/auth/me` sends them with the
    role (as `grants`). The entries apply them (`../entries/README.md`, "Field rules").
  - entry limits (decision 0010 point 19): the `entries` of a collection's grants, per collection `group` or `own`, checked by
    `checkEntryLimits` (content's `entryLimitProblem`: a registered collection that is no singleton; none on a
    module's role); `setCustomRoles` keeps them, `entryLimitOf(actor, collection)` answers them for an editor with the
    role and their tokens, and `canOnEntry` is `can` with the condition. The Roles screen sets them in
    `admin/components/EntryLimitsPicker.vue` for each collection the role may edit, delete or publish. The entries
    apply them (`../entries/README.md`, "Entry groups and entry limits").
- **Team groups** (decision 0010 point 19): `server/groups.sql.ts` (`team_groups`, unique name;
  `team_group_members`, cascading with the group and the member), `server/groups.ts` (`listTeamGroups`,
  `createTeamGroup`, `updateTeamGroup` with `baseUpdatedAt`, `deleteTeamGroup`, all `team.manage` and audited
  `groups.*`; `groupIdsOf` and `existingGroupIds` for the entries, through the front door; `memberGroupsOf`, a member's groups read once a request or job step for `conditionsOf`, forgotten by the group writes), `shared/groups.ts`, the
  routes `/api/team/groups` (`controllers/groups.ts`, session only) and the Team screen's Groups tab
  (`admin/components/TeamGroups.vue`).
- **Module roles** (decision 0010): a module's `permissions.roles` (`kernel/modules/team-roles.ts`: `ModuleTeamRole`,
  `teamRoleProblems`, checked by the loader; `teamRoleLines`, the `teamRoles` consent entry) are custom roles of the
  module, under `<plugin>.<role>` (`CustomRoleKey` in `kernel/actor.ts`), with `team_roles.plugin`, `required`,
  and `declared`; a role gives the module's roles with the grant
  `{ action: 'team.roles.give', roles }` in its `required` list (only
  roles of the same module, never core roles; the action is `in-person` and `never-ai`, and admins' own custom roles
  can't hold it):
  - `server/roles.ts`: `syncModuleRoles` (at start, by the admin container role: adds new roles, takes `required`
    (with its grants) as declared, adds newly declared defaults and keeps the admin's choices, drops roles no longer declared),
    `removeModuleRoles` (a package removed, `removeModulePackage`: the roles go, their members are deactivated and
    marked `team_members.needs_role`, which `updateTeamMember` clears only with a role chosen in the request that
    reactivates them; the Team list shows *Needs a role* and *Give a role and reactivate*),
    `updateCustomRole` (only the module's actions, never without a required one), `deleteCustomRole` (CONFLICT while
    the module is installed), `listGivableRoles` (`GET /api/team/roles`);
  - `server/scope.ts`: `teamScopeOf`, `assertManages`, `assertGives`. An admin manages everyone; an editor whose
    module role has the `team.roles.give` grant (`givableRolesOf`) lists, creates (invited, no password), changes (role within the list, active) and
    deletes only members whose role is in it, and invites them (`sendInvitation`). Audited with `plugin` in the meta;
  - admin: `useRoleName` ("Shop: Shop manager"), the locked required actions in `ActionPicker.vue`, the Team screen
    for a managing editor (`useManagesTeam`, the nav entry's and page's `orManagesTeam`).
- **The owner's account on the first visit** (decision 0009 point 2): `server/owner-setup.ts`. While no team member
  exists, every admin container prints a one-time code in its own log at start (`issueOwnerSetupCode`, called by
  `printOwnerSetupCode` in `apps/api/src/bootstrap/start.ts`; written with the kernel's `logHereOnly`, never exported over
  OTLP), as a block of its own that `printOwnerSetupCode` prints again every five minutes (`OWNER_LINK_REPEAT_MS`)
  until a team member exists or the container stops: the same code while it works, a new one when under ten minutes of
  `OWNER_CODE_MS` remain, each block naming its expiry time. Redis keeps its SHA-256 for `OWNER_CODE_MS` (an hour); `createOwner` looks at it before hashing the password,
  then takes the advisory lock `TEAM_CREATION_LOCK` (which `createTeamMember` takes too), checks no team member exists, takes the code (GETDEL) and makes the
  admin with the password, audited as `team.manage` with `ownerSetup: true`. A wrong, used or expired code is audited as
  `team.login-failed` (method `owner-code`). The routes `GET` and `POST /api/auth/owner-setup` (`createOwnerAccount` in
  `apps/api/src/http/controllers/auth.ts`) answer only to requests addressed to the admin's own host (the client's `Host`: a filter, the code is the guard) and
  only while `ownerSetupOpen`, else 404; without the cache `createOwner` refuses with UNAVAILABLE;
  the POST is limited per IP as signing in is (`auth.owner-setup`) and signs the owner in. The admin's page is
  `admin/pages/create-owner.vue`: the sign-in page leads there while the route is open, and it leads to My profile with
  a note to set up two-factor or a passkey (`?secure=owner`).
- **First admin from the console**: `apps/api/src/console/create-admin.ts`, for scripts, Desk, and an instance whose
  proxy hides the admin's address. Run `pnpm create-admin` in the repository root or `apps/api`
  (loads `../../.env`), or `node console/create-admin.mjs` in the production container. It first names the database
  it writes to (host, port and name, no credentials), then asks on the terminal for whatever `--email` and `--name`
  leave out, checking each answer with the API's rules (`CreateTeamMemberInput`, `Password`) and asking again until it
  passes. The password is asked twice without echo, again when the two differ, or piped in with `--password-stdin`
  (then `--email` and `--name` are required, as without a terminal); there is deliberately no `--password` flag. It
  calls `createTeamMember` as the system actor via `cli`, so validation and the audit entry are the same as in the admin. It
  can also add further admins. See [Setting up an instance (Coolify)](https://docs.shadehq.dev/getting-started/deployment).
- **Members and tokens from a script**: `apps/api/src/console/create-member.ts` and `create-token.ts` (`pnpm create-member`,
  `pnpm create-token`; `node console/create-member.mjs` and `create-token.mjs` in the production container), for setting an
  instance up without the admin. `create-member --role admin|editor|ai` takes the same password rules as `create-admin`
  (stdin or the terminal; an AI account has none). `create-token --kind build|read|mcp|data|automation` calls `createApiToken`
  as the console for the member named by `--email`, or, for an automation token, as that member (decision 0010 point 14),
  so core's rules hold: an MCP token for an AI account only, an automation token with the member's own actions. The token
  is shown once, so it goes only where it is sent: a new file readable by its owner (`--out`, never over a file), stdout
  (`--stdout`), or one JSON object on stdout with its id, prefix and member (`--json`); the log goes to stderr, so stdout
  holds the token only. `create-member --json` and `create-admin --json` print the member made as `{ id, email, role }`.
  Both commands act through `consoleContext` (`apps/api/src/console/context.ts`), audited via `cli`.
- **Secret columns**: the team's tables mark what signs someone in (`markSecret`, `shade/kernel/db/columns.ts`): sessions'
  tokens, credentials' passwords and OAuth tokens, Better Auth's one-time values, two-factor secrets and backup codes,
  links' keys and API tokens' hashes. The console's `schema --secrets` lists them with every other part's.
- **Rotating `APP_SECRET`** (decision 0007 point 12): the team's Better Auth gets versioned secrets
  (`teamAuthSecrets` in `server/auth-common.ts`: `APP_SECRET` and `APP_SECRET_PREVIOUS`, each under its key id as a
  number), so two-factor secrets and backup codes encrypted with a previous secret still open; sessions are signed with
  `APP_SECRET` alone, so a new one signs everyone out. `server/secrets-rotation.ts`: `countOldTwoFactorSecrets` and
  `resealTwoFactorSecrets` (batches, a row written only if unchanged), the encryption itself `reencryptTwoFactorValue`
  in `auth.ts` (loaded on first use). Tested in `shade/test/features/team/server/secrets-rotation.test.ts` (Postgres).
- **Taking a copy of the instance's data** (decision 0007 point 10): `server/take-data.ts`, the one way a copy leaves the
  instance, for every kind. A kind is a `DataProducer` (`kind`, its admin-only `action`, `source`, an `options` schema,
  `assertAvailable`, `check`, `prepare`), passed in by the API (`apps/api/src/http/controllers/take-data.ts`, which lists
  them: `backup` from `features/backups`, `instance` from `features/instance-export` and `audit` from
  `server/audit-export.ts`); `dataProducerOf` finds one (NOT_FOUND `team.takeData.errors.noKind`). A kind may set
  `perDay` (the audit export's ten), add to the factors (`details`: the audit log's `earliest`) and to the result
  (`PreparedData.result`: the audit export's `entries` and `sha256`).
  `takeDataFactors` (with `perDay`) and `takeDataPasskeyOptions` for the dialog; `confirmTakeData` (signing in again with the password
  and a second factor, 5 tries in 15 minutes per admin; a five-minute ticket bound to the admin, the session, the kind
  and the options, used once); `startTakeData` (the ticket taken, a lease per kind for one at a time, five a day per kind,
  then the producer's `prepare`, the audit entry `data.taken` with `kind`, `bytes`, `ipHash` and the producer's own
  fields, and the email to every active admin in the producer's template, in their own language with the site's name, all before the first byte; the lease and what the
  producer holds are given back when the body ends, fails or is dropped; what it holds is kept for five minutes);
  `takeDataResult` (what the copy holds, for the admin and session that started it). Confirming and starting refuse with CONFLICT
  (`team.takeData.errors.emailNotSetUp`) until email is set up. Shared inputs `shared/take-data.ts`
  (`ConfirmTakeDataInput`, `TakeDataInput`, `TakeDataFactors`, `TakeDataResult`). Routes `/api/instance/data/:kind/factors`, `…/options`,
  `…/confirm`, `…/result` and `POST /api/instance/data/:kind` (a form post; the result's fields also as `x-shade-<field>`
  headers), session only. Admin: the admin app's `TakeDataModal` (`apps/admin/app/components/TakeDataModal.vue`: audit,
  backups and the instance export open it too, so it sits below them all), one dialog for every kind, with the kind's
  title, button and wording in its props and default slot; `blocked` holds the button while the kind's own fields are
  not ready, `show-result` asks for the result and shows it in the `done` slot, and `factors` hands the kind its details. Tested in
  `shade/test/features/team/server/take-data.test.ts` (two made-up kinds) and per kind beside the kind.
- **Member runs** (decision 0010 point 11; batch E5): `server/member-runs.ts`, table `team_member_runs`
  (`server/member-runs.sql.ts`). `startMemberRun` starts one in a trusted module's session route for the member the
  dispatcher recorded there (`bindRequestMember` and `requestMemberOf` in `kernel/context.ts`; a cookie, never a token),
  `actAsTeamMember` gives a job the member's actor as they are now (refused for another module's run, an ended one, a
  member no longer active, an untrusted module), `endMemberRun` ends it; a module's runs go with its uninstall
  (`registerModuleOwnedData`). In the SDK, experimental; the import module is the first to use it. Tested in
  `shade/test/features/team/server/member-runs.test.ts`.
- **An instance's export** (decision 0007 point 11): `server/export.ts`, `exportedTeamMembers(db)` (an allow-list: never a password, session, passkey, two-factor secret or token). No actor: `instance-export` checks first. Tested in `shade/test/features/instance-export/server/export.test.ts`.

### Tests

- `shade/test/features/team/server/roles.test.ts` (Postgres): what a role may hold; an editor with a role has exactly
  its actions (a plain editor keeps the defaults); the role reaches the session from a real sign-in; changes apply at
  once and the role is cleared for non-editors; admins' and unknown actions, taken keys, roles for AI team members and
  deleting a role in use are refused; field rules kept, audited, reaching the check and the session, refused for a
  field or collection that does not exist and on a module's role; entry limits kept, audited, reaching the check,
  refused for a collection that does not exist or a singleton.
- `shade/test/features/team/server/groups.test.ts` (Postgres): groups made, renamed, filled and deleted, audited, a
  member in several; unique names and real members; admins only; a deleted member leaves their groups.
- `e2e/tests/roles.spec.ts`: the Roles screen makes "Blog editor" with the posts' actions; an editor with it signs
  in, sees Posts but not Pages, and the API refuses pages (403) and accepts a post (201).
- `shade/test/features/team/server/roles.test.ts`, "module roles" (Postgres): the roles kept from the manifest, an
  admin's edits within the module (required kept, foreign actions refused), no delete while installed, an update
  adding without undoing the admin's choices, removal deactivating members, turning off changing nothing.
- `shade/test/features/team/server/team.module-roles.test.ts` (Postgres): a managing role lists, invites, moves and
  removes only its members; core roles, admins' roles, other modules' roles, passwords and other members are refused.
- `shade/test/kernel/modules/loader.test.ts` and `capabilities.test.ts`: the manifest's checks and consent lines.
- `e2e/tests/module-roles.spec.ts`: the slot-probe fixture's roles on the Roles screen (required locked, only its
  actions) and a lead who sees and invites only the members it manages.
- `shade/test/features/team/server/team.test.ts` (Postgres): sign-in and sessions; deactivation ends sessions; the
  last active admin and self-lockout rules; two simultaneous demotions leave one admin; createTeamMember rules
  (duplicate email, ai with password, short password, empty name, FORBIDDEN for editors, UNAUTHORIZED anonymous,
  no password in the audit log); becoming ai removes sessions and password, leaving ai revokes MCP tokens; own
  and admin password changes; listing with filters, pagination and permissions.
- `shade/test/features/team/server/team.two-factor.test.ts` (Postgres): turning two-factor on and off, and an admin reset.
- `shade/test/kernel/permissions.test.ts`: what ai, editor and admin may do; a stored custom role never granting what
  stays with admins; `assertCan` errors; `registerActions`
  grants admin automatically, others only when listed, denies unregistered actions and refuses names outside the
  module's namespace or duplicates.
- Module switch: each module's `test/server/turn-off.test.ts` (in its own repository) and `shade/test/features/packages/server/modules.test.ts`.
- `shade/test/features/team/server/owner-setup.test.ts` (Postgres): the owner made with a good code, refused once a team
  member exists, a wrong or expired code refused and audited, two submits at once making one owner, and the code kept in
  no table. `apps/api/test/http/controllers/auth.owner-setup.test.ts`: the routes on the admin's address only, never at the
  API's or on the public role, the rate limit, and the code printed once, in the startup log only.
- `apps/api/test/console/create-admin.test.ts`: argument parsing (what may be asked for), the answers' rules, the
  database's description and reading the piped password.
- `apps/api/test/console/create-member.test.ts` and `create-token.test.ts`: argument parsing, and against a test database
  the member or token made and audited via `cli`, core's rules kept (an MCP token for an AI account only, an automation
  token's actions), the token written to a new file or printed only when asked, never over a file.
- `shade/test/features/team/server/password-links.test.ts` also: inviting on create (refused without email, with a
  password or for AI team members); own name, and own email confirmed from the new address; no resetting your own
  two-factor.
- `e2e/tests/team.spec.ts`: the three tabs filter by role (and set `?role=`); creating an editor from the Editors
  tab; the invitation ticked by default (and gone once a password is typed); your own role locked; *Set password*,
  then that editor refused the Team and API tokens screens; deactivation ends their session.
  `e2e/tests/team-profile.spec.ts`: changing your own name (the team member menu follows at once); an email change refused with a wrong password, then sent;
  an invalid confirmation link. `e2e/tests/security.spec.ts`: two-factor and passkeys on the Account page; an admin
  resetting someone's two-factor on the Team screen, after which the password is enough.
  `shade/test/features/team/server/team.test.ts`: the account steps' password checks (`countPasswordCheck`,
  `server/passwords.ts`: allowing a passkey, two-factor on and off, changing the password or the email) counted per
  member, five in 15 minutes, every try; a wrong one audited as `team.login-failed` (method `password-check`).
  `shade/test/features/team/admin/composables/usePasskeys.test.ts`: a failed passkey ceremony is a failure whose
  Better Auth text is only its details; the screens show their own translated text (and a failed list as an error with
  a retry).

## Signing in

What [Signing in (team)](https://docs.shadehq.dev/guide/people-and-security/sign-in) in the docs is made of in the code, and its tests.

### Code

- Better Auth setup: `shade/features/team/server/auth.ts` (`teamBetterAuth`). It holds the AI/inactive refusal
  (session `create.before` hook), the `team.login` audit and `last_login_at` update (`create.after`), and the passkey
  audit entries. Better Auth and its passkey module take about a second to import, so nothing imports `auth.ts`
  directly: `auth-loader.ts` does on the first `createTeamAuth(options)` (async), which returns an opaque `TeamAuth`
  handle (`{ address }`), and is what core's barrel exports: the calls on it (`readTeamSession`, `signInTeamMember`,
  `checkTeamCode`, `checkTeamPassword`, `startTeamTwoFactor`, `stopTeamTwoFactor`, `signOutTeamSession`,
  `changeOwnTeamPassword`, `teamPasskeyOptions`, `confirmTeamPasskey`, `handleTeamAuth` for the passkey endpoints)
  and, from `auth-common.ts`, SHADE's `AuthRefusal` (a refusal with Better Auth's code, `isAuthRefusal`) and the
  settings both read (`TeamAuthOptions`, `SESSION_TTL_SECONDS`, `SESSION_UPDATE_AGE_SECONDS`, `PUBLIC_AUTH_PATHS`…).
  No Better Auth type leaves `auth.ts`. A module's manifest, the admin's build and the worker never load Better Auth.
- Better Auth's tables: only `auth.ts` (Better Auth itself) and `auth-store.ts` use them (batch AU1; core's
  `auth.test.ts` holds it). `auth-store.ts` keeps Better Auth's copy of a member in step (`storePasswordHash`,
  `setPasswordOf`, `followTeamMember` after an address or name change, `keepTeamLogin` for a member made without a
  password, so a provider's sign-in finds them), removes a provider's links (`removeProviderLinks`), ends sessions (`endTeamSessions`), removes a
  password or two-factor, reads two-factor's state (`withTwoFactor`, `secondFactorsOf`) and a password hash
  (`passwordHashOf`), purges expired sessions and codes, and reseals two-factor values when APP_SECRET rotates.
  Created lazily in `apps/api/src/bootstrap/runtime.ts` (`runtime.auth` is a promise, awaited where it is used; the
  `admin` and `all` roles start loading it once they listen) from `APP_SECRET` and `SHADE_ADMIN_URL` (else `SHADE_API_URL`): Better Auth answers, and binds passkeys, on the admin's address. With an address of its own, `apps/api/src/http/controllers/admin.ts` leads admin screens opened elsewhere there (308), and `apps/api/test/config.addresses.test.ts` and e2e `admin-address.spec.ts` test it.
- Identity providers (decision 0009 point 10): Microsoft Entra ID, Google Workspace and Keycloak through Better Auth's
  `generic-oauth` module, set only in the environment (`SHADE_OIDC_*` in `apps/api/src/config.ts`, `config.oidc`,
  passed to `createTeamAuth` as `oidc`). `auth.ts` (`oidcProviderConfig`) holds every provider to the reviewed
  options: discovery, PKCE, state and nonce, a verified ID token, only `openid email profile`, no sign-up and no
  provider tokens kept (`withoutProviderTokens`). Who may sign in is `validateOidc` (Better Auth's
  `validateUserInfo` hook): the provider's address, read by `oidcAddressProblem` (`server/oidc.ts`: Microsoft's
  tenant, Google's hosted domain, `email_verified`, `SHADE_OIDC_DOMAINS`), must be an active, non-AI team member's
  own. The first sign-in accepts their invitation (`acceptInvitationBySignIn`, `auth-store.ts`); an address
  change or becoming AI removes the links. `SHADE_OIDC_REQUIRED` (`ctx.teamOidcRequired`) refuses editors' passwords
  in `session.create.before` and sends them no reset link or invitation; admins keep theirs. `/sign-in/social` is
  never served and refuses an ID token. `startOidcSignIn` (`team.ts`) starts a sign-in; the callback's refusals are
  audited by the API (`oidcSignInFailed`) with the request's IP; `describeTeamOidc` gives the Team screen the
  settings, read-only. The provider's discovery, token and key calls are Better Auth's own, not `kernel/outbound.ts`.
  The variables: `SHADE_OIDC_MICROSOFT_*` (with the tenant's GUID), `SHADE_OIDC_GOOGLE_*` and `SHADE_OIDC_KEYCLOAK_*`
  (with the realm's issuer, https), at most one of each, and `SHADE_OIDC_DOMAINS`, required with any; a setting given
  in part refuses to start. Every provider has `requireIdTokenVerification`; Microsoft is pinned by its issuer and the
  ID token's `tid`. The first sign-in links the provider's account by `oid` (Microsoft) or `sub` (the others); the
  provider's answer comes to `/callback/<provider>`, and the audit entries carry `method: oidc` and the provider.
- Hashing: `shade/features/team/server/crypto.ts` (`hashPassword`, `verifyPassword`; also API token helpers).
  Every scrypt call waits its turn: at most `DEFAULT_PASSWORD_HASH_CONCURRENCY` (2) at once per process, set at start
  by `createRuntime` with `limitPasswordHashing(config.PASSWORD_HASH_CONCURRENCY)` (`apps/api/src/config.ts`,
  `.env.example`). The places are shared, the waiting is in two lines (`PasswordHashLine`: `team`, the default, and
  `accounts`, which the accounts' Better Auth instance passes as `{ line: 'accounts' }` to `hashPassword` and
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
  `changePassword`. They call `auth-loader.ts`'s functions and map refusals to `ShadeError`, telling them from
  failures with `isAuthRefusal`: the service imports nothing of Better Auth itself.
- Adding a passkey (decision 0009 point 2): `POST /api/me/passkeys/allow` (`allowPasskeyAddition`, `team.ts`) checks
  the password and gives the session five minutes (`PASSKEY_ADDITION_MS`, a `passkey` row in `team_links` keyed by the
  session's id, `server/passkey-addition.ts`); the API's passkey handler refuses
  `/api/auth/passkey/generate-register-options` with FORBIDDEN without it (`assertPasskeyAdditionAllowed`, in
  `apps/api/src/http/controllers/auth.ts`, before Better Auth), and `auth.ts` ends the leave once the passkey is added
  (`endPasskeyAddition`). Ids are uuids, Better Auth's telemetry is off, and the team signs in with `rememberMe: true`.
- Signing in again for one step (decision 0009 point 2): `confirmIdentity` in
  `shade/features/team/server/confirm-identity.ts`, for the signed-in team member in person (`assertInPerson`, never a
  token): the password with Better Auth's `auth.api.verifyPassword`, a code with Better Auth's `verifyTOTP` or `verifyBackupCode` on the
  current session (a backup code is used up), a passkey with Better Auth's own verification, stopped before it makes a
  session by the passkey module's `authentication.afterVerification` hook, which does so only for a confirmation of that
  member's own passkey (`confirmWithPasskey`, `auth.ts`) and moves its counter on. The step's own service limits and
  audits the attempts.
- **Better Auth within bounds** (decision 0010): only `team/server/auth.ts`, `accounts/server/auth.ts` and the
  admin's `team/admin/composables/usePasskeys.ts` import Better Auth. The team's instance loads `two-factor`,
  `passkey`, `generic-oauth` (with no provider unless one is set) and SHADE's `shade-sign-in`; the accounts' none. `better-auth` and `@better-auth/passkey` are pinned to
  exactly 1.7.26 (`shade/package.json`). `pnpm advisories:better-auth` (`scripts/better-auth-advisories.mjs`) reads
  Better Auth's advisories on GitHub (the repository's and the Advisory Database's) for every Better Auth package in
  the lockfile and fails on one that covers an installed version and is not named in 0010 (`GITHUB_TOKEN` optional,
  for GitHub's rate limit). An advisory that names no package (no `vulnerabilities`, or a package without a name)
  counts as covering `better-auth`, so it shows as UNREVIEWED instead of being dropped. CI runs it weekly and by hand
  (`.github/workflows/ci.yml`, the `advisories` job, with `GITHUB_TOKEN`; not running while GitHub Actions is blocked
  by billing). The imports allowed, by module and name (`ALLOWED_IMPORTS` in core's `auth.test.ts`): the team's
  `auth.ts` takes `betterAuth` and the types `Auth`, `BetterAuthOptions` and `BetterAuthPlugin` from `better-auth`
  (they name the instance inside that file only), `drizzleAdapter`, `APIError` and `createAuthMiddleware` (from
  `better-auth/api`), `twoFactor`, `genericOAuth` with `GenericOAuthConfig`, `keycloak` and `microsoftEntraId`,
  `symmetricDecrypt`, `symmetricEncrypt` and `SecretConfig` from `better-auth/crypto`, and `passkey`; the accounts'
  `auth.ts` `betterAuth`, `drizzleAdapter`, `APIError`, `createAuthMiddleware` and `isAPIError`, and `verifyJWT`;
  `usePasskeys.ts` `createAuthClient` and `passkeyClient`; and `shade/test/features/team/server/secrets-rotation.test.ts`
  `symmetricDecrypt` and `symmetricEncrypt`. The test checks `REVIEWED_VERSION` against the latest *The advisory check*
  below. A version younger than pnpm's `minimumReleaseAge` (a week) is let in for that version only by
  `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`, with Dimitri's approval, and the exclusion goes once the week is
  over.
- Schemas: `shade/features/team/shared/auth.ts` (`LoginInput`, `LoginResponse`, `TwoFactorCodeInput`,
  `PasswordConfirmInput`, `TwoFactorSetup`, `ChangePasswordInput`, `Password`).
- HTTP: `apps/api/src/http/controllers/auth.ts` and `apps/api/src/http/middleware/auth.ts`
  (`contextFromSession`, `forwardAuthHeaders`, `withSession`). Routes (admin role only):
  - `POST /api/auth/login`, `POST /api/auth/two-factor` (rate limited), `POST /api/auth/logout`, `GET /api/auth/me`
  - `GET /api/auth/providers` (the providers set and `required`, for the sign-in page), `POST /api/auth/oidc/:provider`
    (rate limited, `auth.oidc`), and Better Auth's `GET /api/auth/callback/:provider` (`auth.oidc-callback`)
  - `GET /api/team/sign-in` (admins: the providers, domains, `required` and each redirect address, read-only)
  - `GET|POST /api/auth/passkey/*` (Better Auth's handler; `generate-authenticate-options` and
    `verify-authentication` rate limited first, the path read by `teamAuthPath`: repeated slashes as one, lower case)
  - `POST /api/me/password`, `POST /api/me/two-factor/start|confirm|disable`
  - `POST /api/team/:id/reset-two-factor` (`apps/api/src/http/controllers/team.ts`)
- Tables: `team_members` (`last_login_at`) in `shade/kernel/identity/identity.sql.ts`; in
  `shade/features/team/server/team.sql.ts` `team_links`, `team_logins` (`two_factor_enabled`), `team_sessions`,
  `team_credentials`, `team_verifications`, `team_two_factors`, `team_passkeys`.
- Admin: `shade/features/team/admin/pages/login.vue` (with a button per identity provider), `components/TeamSignInProviders.vue`
  (on the Team screen), `pages/account.vue`, `components/AccountSecurity.vue`
  (QR code rendered with `uqr`), `composables/useSession.ts`, `composables/usePasskeys.ts` (Better Auth's browser
  client with the passkey module); route guard `apps/admin/app/middleware/auth.global.ts`; *Log out* in
  `apps/admin/app/components/TeamMemberMenu.vue`.
- Rate limiting: `apps/api/src/http/middleware/protection.ts` (`applyRateLimit`).

### Tests

- `shade/test/features/team/server/team.test.ts` (Postgres): case-insensitive sign-in with session and `team.login`
  audit; identical failures for wrong password, unknown, inactive, AI and password-less accounts, with a timing
  check; sliding expiry and renewal; bad cookies; idempotent sign-out audited once; deactivation and becoming an
  AI team member end sessions; own password change ends other sessions; admins setting passwords.
- `shade/test/features/team/server/team.two-factor.test.ts` (Postgres): setup with password and first code, the code step
  at sign-in with no session before it, single-use backup codes, turning off with the password, admin reset and
  its permission check; exactly one `team.login` per sign-in (turning two-factor on is none; a password plus code
  is one, method `two-factor`).
- `apps/api/test/http/controllers/auth.test.ts`: ten password attempts per IP in fifteen minutes, then 429
  without trying the password; the code step's own budget, backup codes included; passkey sign-in's budget.
- `shade/test/features/team/server/auth.test.ts` (unit, decision 0010): the modules each Better Auth instance loads,
  exactly (`EDITOR_PLUGINS`, `VISITOR_PLUGINS`); the OIDC provider, MCP and device authorisation modules neither
  loaded nor imported anywhere; every Better Auth import in `shade/`, `apps/`, `packages/`, `e2e/` and `scripts/`
  (imports, re-exports, `import()`, `require()`, type imports; `.ts`, `.js`, `.vue`, `.svelte`, `.astro`) by file,
  module and name against `ALLOWED_IMPORTS`; every `package.json` pinning Better Auth to exactly `REVIEWED_VERSION`
  and the lockfile resolving every Better Auth package to it; the security-relevant core options of both instances
  (no `socialProviders`, `session.cookieCache`, `secondaryStorage` or database rate-limit storage; the accounts' no
  `account.accountLinking` and the team's only for its own providers, by the same address; the team's `disableSignUp`;
  every identity provider's options, point 18; the accounts' limiter off, `requireEmailVerification`, `/verify-email` disabled,
  `beforeEmailVerification`, `autoSignInAfterVerification: false`, `onPasswordReset`,
  `revokeSessionsOnPasswordReset`); decision 0010 naming every module id, importing file and module in backticks, and
  its latest advisory check being for `REVIEWED_VERSION` (the section *The advisory check of …*, or a later dated
  *Since then* note under the Status line once 0010 is accepted, since an accepted record's body is not rewritten).
  Checked to fail with `deviceAuthorization()` loaded for visitors,
  with an `APIError` import in the accounts service, with `^1.7.6`, with the cookie cache on and with `REVIEWED_VERSION`
  changed without 0010.
- `apps/api/test/flows/team-oidc.test.ts` (Postgres, the real app against a stand-in Keycloak realm,
  `apps/api/test/testing/oidc-provider.ts`): PKCE, state, nonce and scopes; an invited member signed in by their
  verified address, the invitation accepted, no provider tokens kept, `team.login` with `method: oidc`; an unknown
  address, another domain, an unverified address, an inactive or AI member refused and audited, nothing created or
  linked; a token signed with another key and a forged state refused; the link removed on an address change;
  `/sign-in/social` not served; with `SHADE_OIDC_REQUIRED`, editors' passwords, reset links and invitations refused,
  admins' kept, and the Team screen's read-only settings for admins only. `shade/test/features/team/server/oidc.test.ts`
  (unit): each provider's address rule. `apps/api/test/config.oidc.test.ts` (unit): the `SHADE_OIDC_*` variables.
- `test/scripts/better-auth-advisories.test.ts` (unit): the advisory check's version order (prereleases included),
  GitHub's vulnerable ranges, the installed packages read from the lockfile, the advisories that cover them from both
  lists once each (withdrawn ones left out), an advisory from Better Auth's repository that names no package counted
  as covering `better-auth` (checked to fail when it was dropped), and the GHSA ids 0010 names.
- `apps/api/test/http/middleware/protection.auth-limits.test.ts` (Postgres and Valkey, the real app, Better Auth replaced by a stand-in that lets
  every attempt through): the team's password sign-in and accounts' sign-in and sign-up are refused by SHADE's limiter
  after ten attempts from one IPv4 address, from ten addresses of one IPv6 /64, and from an address and its
  IPv4-mapped form (dotted and hex), without reaching Better Auth, while another network still gets in; 25 attempts at
  once let exactly 10 through; other spellings of the passkey and account paths (`//`, upper case, a trailing slash)
  never reach Better Auth past the budget; sign-in and sign-up have a budget each; per account, 20 sign-ins
  from as many /64s, 3 sign-up and confirmation emails an hour together and 3 reset links an hour of their own (a
  spent sign-up budget never blocks a reset), then 429, other accounts unaffected.
- `shade/test/features/team/server/crypto.test.ts`: hash round trip, fresh salts, parameters read from the stored
  hash and refusal of malformed or oversized ones (also parameters scrypt itself refuses).
- `shade/test/features/team/server/crypto.limit.test.ts` (scrypt stubbed through `vi.mock('node:crypto')`): two hashes
  at once by default and the rest in turn; `limitPasswordHashing` raises the limit for those already waiting and
  refuses 0; an allocation failure ("Deriving bits failed") is thrown by `verifyPassword` and `hashPassword` instead
  of reported as a wrong password, frees its place, and a wrong password is still `false`. The lines: 50 accounts
  waiting, the 51st refused as UNAVAILABLE (`verifyPassword` throws, never `false`), team members still let in and
  started before the accounts who came first, a full team line refusing the same way; with fake timers, a hash that waited
  10 s refused and taken out of the line (the running one never timed out, its place freed after), and one that
  started in time not refused later, nor anyone behind it.
- `apps/api/test/http/controllers/auth.sign-in-errors.test.ts` (Postgres, the real app and Better Auth): when the
  password hash fails, `POST /api/auth/login` answers 500, the error log records it and no `team.login-failed` is
  written; once hashing works the right password signs in and a wrong one is a 401 with one failed sign-in. The same
  for a visitor's `POST /api/v1/account/sign-in` (500 in the error log; then 200, and a wrong password a 401, not
  logged). With one place and the visitors' line full, a visitor's sign-in answers 503
  `UNAVAILABLE`, recorded in the error log, while an editor's sign-in waits in their own line and gets in.
- `apps/api/test/bootstrap/app.test.ts`: malformed JSON (422) and oversized bodies (413) on `/api/auth/login`.
- `e2e/tests/login.spec.ts`: redirect to the login page when signed out; wrong password message.
  `e2e/tests/team.spec.ts`: an admin sets an editor's password and the editor signs in with it.
- `e2e/tests/security.spec.ts`: turning on two-factor with the QR code and signing in with a code (wrong code
  refused); adding a passkey and signing in with it (Chromium virtual authenticator).

## API tokens

What [API tokens](https://docs.shadehq.dev/guide/people-and-security/api-tokens) in the docs is made of in the code, and its tests.

### Code

- **Service**: `shade/features/team/server/team.ts`
  - `listApiTokens(ctx)` — `tokens.read`; every token, newest first, without hashes.
  - `createApiToken(ctx, input)` — `tokens.manage`; validates `CreateApiTokenInput`, checks owner and kind, stores
    hash and prefix, audits, returns `{ token, raw }`.
  - `revokeApiToken(ctx, id)` — `tokens.manage`; deletes the row (NOT_FOUND for unknown or malformed ids), audits.
  - `resolveApiToken(ctx, raw, surface)` — turns a bearer token into an actor or `null`, when the token's kind is
    accepted on that surface (`content`, `data`, `mcp` or `admin`); writes `last_used_at` only when the one it read
    is older than a minute (`TOKEN_TOUCH_INTERVAL_MS`; read and publish speed RP4), so most requests send no write.
  - `listAutomationActions(ctx)` — `tokens.manage`; what the caller may give an automation token (their own actions,
    without the `in-person` class).
  - `updateTeamMember` deletes a team member's `mcp` tokens when they stop being `ai`.
- **Hashing**: `generateToken`, `hashToken` in `shade/features/team/server/crypto.ts`.
- **Schemas**: `ApiTokenKind` (was `ApiTokenScope`), `ApiToken`, `CreateApiTokenInput`, `CreatedApiToken` in
  `shade/features/team/shared/auth.ts`.
- **Table**: `api_tokens` in `shade/features/team/server/team.sql.ts` — `id`, `team_member_id` (cascade), `name`,
  `token_hash` (unique), `prefix`, `kind` (enum `api_token_kind`: `read`/`mcp`/`data`/`build`/`program`/`automation`, `last_used_at`, `expires_at`, `created_at`; index on
  `team_member_id`. The admin API's `ApiToken.teamMemberId` and `CreateApiTokenInput.teamMemberId` name the team member.
- **Admin screen**: `shade/features/team/admin/pages/tokens.vue`; texts under `team.tokens.*` in
  `shade/features/team/admin/locales/{en,nl}.json`; sidebar entry in `shade/features/team/admin/nav.ts`.
- **API routes** (`apps/api/src/http/controllers/team.ts`, session cookie):
  - `GET /api/tokens` — the list.
  - `POST /api/tokens` — create; 201 with `{ token, raw }`.
  - `GET /api/tokens/actions` — the actions the caller may give an automation token.
  - `GET /api/tokens/:id/requests` — a token's recent calls (below).
  - `DELETE /api/tokens/:id` — revoke; 204.
- **Token authentication** (`apps/api/src/http/middleware/auth.ts`): `contextFromToken(c, surface)` and the middleware
  `withToken(surface)`. Each route group in `apps/api/src/routes/` brings its own authentication (decision 0003):
  `api.ts` the session cookie, and:
  - `/api/v1/content/*` → `withToken('content')` (`routes/content.ts`, actions in `controllers/content.ts`); a build
    token and a program's token pass too, because their presets list `content`. On the `public` container role
    `readTokenOnly` follows (`http/middleware/auth.ts`): `token.kind === 'read'` only, never a build or program token
    (decision 0004 point 3).
  - `/api/mcp` → `withToken('mcp')` and the rate limit (`routes/mcp.ts`); `controllers/ai.ts` (`mcp`) also refuses any
    actor that is not `ai`, then hands over to `handleMcpHttpRequest` in `shade/features/ai/server/mcp/http.ts`
    (stateless Streamable HTTP).
  - `/api/packages/<plugin>/*` routes with `auth: 'token'` → `contextFromToken(c, 'content')`
    (`apps/api/src/http/controllers/modules.ts`). See [Writing a module](https://docs.shadehq.dev/developers/plugins).
- **Token presets** (decision 0010 point 5): a member acting through an API token carries one field on the actor,
  `token: { kind, actions }` (`kind`: `read`, `build`, `data`, `automation`, `mcp`; `actions`: the actions chosen for it, a
  data token's collection actions, an automation token's actions, empty for the others). Each kind is a preset in
  `TOKEN_PRESETS` (`shade/kernel/permissions.ts`): the surfaces it is accepted on and its own set of actions:
  - `read`: surface `content`; every `….read` action;
  - `build`: surface `content`; the `….read` actions and `build.report`;
  - `data`: surface `data`; its collections' actions (content's `dataTokenActions(grants)`: `read`, or every verb for
    `write`);
  - `automation`: surface `admin` (the admin API by bearer); the actions chosen for it;
  - `mcp`: surface `mcp`; whatever its `ai` member may;
  - `program`: surfaces `content` and `data`; acts as the program (`programActor`), never as a member.
  At each request a token holds what both its member's role (as it is now) and its own set allow (`decide`), so a
  demoted member's tokens lose the right at once (`test/features/team/server/team.tokens.test.ts`: "shrinks every
  kind of a demoted member's tokens at once", "accepts each kind on its own surfaces only"). The old actor flags `readOnly` (for tokens), `build`, `grants` and
  `automation` are gone; `readOnly: true` remains only for a module's read models (`moduleReader`). Nothing new is
  stored: `api_tokens.kind`, `grants` and `actions` keep their names, and a token's surface follows from its kind.
  Readers of the actor check `actor.token`: a dashboard layout and a preview link are a person's (no token of any kind),
  `automationActionsOf` offers nothing to a token, a read or build token asks for no rebuild, and an event's principal
  is `token` for every kind of token (an MCP token's events too).
- **Build tokens**: kind `build`. Its preset holds the `….read` actions and `build.report` (nothing else ever holds
  `build.report`), within the
  owner's role (admin, editor). `reportBuild`
  (the website module's `server/builds.ts`) asserts `build.report`. Admin: the kind *Build* on the tokens
  screen.
- **Automation tokens** (decision 0010 point 14):
  - kind `automation`, its actions in `api_tokens.actions` (as a program token's), `actions` on `ApiToken` and
    `CreateApiTokenInput`. `createApiToken` makes one only for the caller, with an expiry and at least one action of
    `automationActionsOf` (the caller's actions that `can` allows now, without the `in-person` class);
  - `resolveApiToken` accepts it only on the `admin` surface, never for an ai team member, and gives the owner's
    actor with `token: { kind: 'automation', actions }`; `can` (`shade/kernel/permissions.ts`) refuses anything not in that list or
    in `CEILINGS.token` (classes `in-person` and `reauth`: `team.`, `tokens.`, `programs.` reads, `accounts.roles`,
    `errors.manage`), then checks the owner's role as usual;
  - `assertInPerson` (`permissions.ts`) refuses it on a person's own account: two-factor, password, email, name,
    language (`team.ts`, `password-links.ts`) and signing in again (`currentSessionId`, `confirm-identity.ts`);
  - the admin API (`apps/api/src/routes/api.ts`) has two groups: `api` with `withSession({ tokens: true })`, which
    takes an automation token instead of the session, and `personal` with `withSession()`, which refuses any
    `Authorization` header: auth and account, team, tokens, roles, services, accounts, module packages and approvals.
    `contextFromSession` (`http/middleware/auth.ts`) reads no cookie when an `Authorization` header is there and
    refuses a request with both; the modules' session routes take it too (`controllers/modules.ts`);
  - admin: the kind *Automation*, the `ActionPicker` component (shared with the Roles screen; it names actions with
    the shell's `useActionLabel`, never by their ids) and the action count in the list, each action's name on hover.
- **Recent calls** (decision 0010 point 14; KA9): `server/token-requests.ts` and the table `api_token_requests`
  (`team.sql.ts`: `token_id` on delete cascade, `at`, `method`, `route`, `status`, `duration_ms`,
  `client_key`; indexes on (`token_id`, `at`) and `at`).
  - `resolveApiTokenUse(ctx, raw, surface)` (`team.ts`) is `resolveApiToken` with the token's id; `contextFromToken` sets
    it as `apiTokenId` on the request, and `recordTokenRequests` (`apps/api/src/http/middleware/token-requests.ts`,
    after the runtime in `bootstrap/app.ts`) hands each answered call to the runtime's `tokenRequests`: the route's
    pattern (`routeOf`, shared with the request log), never the path or the query; the client as `clientKey` (keyed
    HMAC), never the IP. A failure there is logged, never answered. Calls a token was refused on (401) are no
    token's and are not recorded; nor are those a rate limit refused before the token was read.
  - `createTokenRequestLog({ db })` (the runtime's `tokenRequests`, one per process): an in-memory buffer written in one
    insert every 5 seconds or at 200 calls, and at shutdown (`runtime.close`); one batch at a time; at most 2,000 wait,
    more are dropped with a warning; a failed batch is logged and dropped. Not the queue: a job per call would cost
    more than the insert it saves, and a lost batch of a log is acceptable.
  - `writeTokenRequests(db, calls, kept)` leaves out calls of a token revoked meanwhile and keeps each token's newest
    `TOKEN_REQUESTS_KEPT` (10,000), so a busy token can't fill the database within its retention period.
  - `listTokenRequests(ctx, id, query)` — `tokens.read`; newest first, paged (`TokenRequestsQuery`: `page`, `perPage`
    up to 100, `status` `2xx`/`4xx`/`5xx`), never the client key; NOT_FOUND for an unknown token.
    `GET /api/tokens/:id/requests` (session only).
  - Retention: the kind `token-requests` (`kept-data.ts`), 30 days by default, at least 7 (`purgeTokenRequests`). Not in
    the instance export (API tokens are left out, decision 0007 point 11.3) nor in a person's own export: tokens are the
    team's.
  - Admin: **Recent calls** on each row of the tokens screen opens `admin/components/TokenRecentCalls.vue` in a
    slideover (texts under `team.tokens.calls.*`).
- **Site**: `SHADE_API_TOKEN` (a build token) in `.env.example`, `site/astro.config.mjs`, `site/src/lib/shade.ts`.
- **Data tokens** (decision 0016):
  - a data token's collections are those with collection actions (`collections.<slug>.read` in the permission
    registry: the team part asks the registry, not entries), never one whose entries have an address of their own
    (`linkable`, decision 0008 point 9);
  - kind `data` and `TokenGrants` (collection slug → `read` | `write`) in `shared/auth.ts`; `api_tokens.grants`. `createApiToken` requires grants for data tokens (existing collections, not
    `pages`) and refuses them for the other kinds;
  - `resolveApiToken` gives the actor `token: { kind: 'data', actions }` with `dataTokenActions(grants)`: only
    `collections.<slug>.read` for `read`, and also create, update, delete and publish for `write`, still within the
    owner's role (`can` in `shade/kernel/permissions.ts`);
  - routes: `apps/api/src/routes/data.ts`, `/api/v1/data/collections/:slug[/:id[/publish|/unpublish]]` with
    `withToken('data')`, reusing `controllers/collections.ts`; described in the OpenAPI document (tag *Data*,
    security `dataToken`);
  - admin: the kind *Data* and a list of collections with *No access*, *Read* or *Read and write* on the tokens
    screen.

### Tests

- `shade/test/features/team/server/team.test.ts` (Postgres integration):
  - "creates, limits by kind, expires and revokes API tokens": prefix equals the first 10 characters; the owner defaults to
    the creator; a read token does not resolve as `mcp`; an `mcp` token for a non-ai team member is refused; an `mcp`
    token for an ai team member resolves to the ai actor; a past expiry is refused and an expired token no longer
    resolves; a read token cannot report; a build token resolves on `content`, with `token.kind` `build`, reads and
    reports but nothing else, and not on `mcp` or `data`; the list is newest first, records last use and never contains the hash; revoked tokens stop working;
    revoking twice or with a malformed id is NOT_FOUND.
  - "ends sessions and removes the password when becoming ai, revokes mcp tokens when leaving it": an `mcp` token
    stops resolving after its owner becomes an editor.
- `shade/test/features/team/server/team.test.ts`: "makes automation tokens that act as their owner, within the actions
  chosen and never past them": what is offered (never `team.*`, `tokens.*`, `programs.*`, `accounts.roles`,
  `errors.manage`, `build.report`); expiry, actions and owner required; it resolves only as `automation`, within its
  actions and its owner's role as it changes, never on the owner's account or signing in again, and stops with a
  deactivated or deleted owner. "expires and revokes automation tokens like the others".
- `apps/api/test/sweep/access-table.ts` (the access sweep): the column `automation`, an admin's automation token on
  every route; and "takes an automation token or a session on the admin API, never both, and never mixes them up"
  (`apps/api/test/sweep/access-sweep.ts`): both at once, a stray `Authorization` beside a session, other kinds, session-only
  routes, the same-origin check and the audit entry's `via: api`.
- `shade/test/kernel/permissions.test.ts`: `build.report` only for a build token (not a read token, not a session,
  never beyond the owner's role); a data token's grants (read, write, other collections, other actions, within
  the owner's role).
- `shade/test/features/team/server/token-requests.test.ts` (Postgres): the fields written and a revoked token's calls
  skipped; the cap per token; batching by time and by count; the shutdown flush; a failed write logged with the next
  batch still written; the bounded buffer; the list (newest first, status classes, pages, admins only, unknown token).
  `apps/api/test/http/middleware/token-requests.test.ts`: a call handed over with the route's pattern and the hashed
  client, never the IP, path or query; a failed call's status and an automation token's call; nothing without a
  token; a request that never fails when recording does. `shade/test/features/retention/server/retention.test.ts`:
  the `token-requests` kind. `e2e/tests/token-calls.spec.ts`: the Recent calls slideover, its filter and axe.
- `apps/api/test/routes/data.test.ts` (Postgres): creating, publishing and reading posts with data tokens; another
  collection, writing with a read grant, no token and the admin API refused; grants required and checked on
  creation; the routes in the OpenAPI document.
- `e2e/tests/tokens.spec.ts` (Playwright): a data token for the posts created on the screen writes a post through
  `/api/v1/data` and is refused for any collection it was not granted. Also: creates a read token on the screen, checks the value is shown once and
  works on `/api/v1/content/site`, that the row does not contain the value, and that after **Revoke** the content API
  answers 401.
- `e2e/tests/ai-changes.spec.ts` (Playwright): creates an AI team member and an `mcp` token through the API and makes an
  MCP tool call with it.
- `e2e/tests/tokens.spec.ts` also: a build token created on the screen reads `/api/v1/content/site` and reports a
  build; a read token's report is 403.
- `e2e/site-server.ts` creates a build token for the e2e site build.
- `e2e/tests/tokens.spec.ts` also: an automation token made on the screen (no *Never*, always the admin) reads media
  through the admin API with no cookie, is refused the settings it was not given, the tokens, `/api/auth/me` and the
  content API, shows its action count, and stops once revoked.
- `retention.test.ts`: tokens go 90 days after they expired, never tokens without an expiry.
- `e2e/tests/tokens.spec.ts` also: a deactivated team member's token is marked, and that team member is not offered.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- The ai role's limit on `media.update` (alt text only) is enforced inside the media service through the step
  `media.edit`, not by the role's default grants (the media's `shared/permissions.ts`).
- Admin pages can declare the action they need with `definePageMeta({ can: 'team.read' })` (used by **Team** and **API
  tokens**); without it the admin's route middleware shows "You do not have access to this page." instead of loading
  the page. The sidebar entries each declare a `requires` action, checked with `useCan()`
  (`apps/admin/app/composables/useCan.ts`), which runs the same `can()` as the server.
- The Team screen keeps its tab in the URL (`/team?role=admin|editor|ai`, default `admin`); the Account page is
  `/account`; the email-change confirmation page is `/confirm-email` (works without a session).
- Concurrent demotions of admins are serialised with row locks, so two admins demoting each other at the same moment
  still leave one active admin.
- Saves against what was read (concurrency pass CP1): `PUT /api/roles/:key` and `PATCH /api/team/:id` take an optional
  `baseUpdatedAt`, the `updatedAt` the form read; when the row changed since, the house CONFLICT
  `common.errors.changedMeanwhile` (`assertUnchangedSince`), which the Roles dialog and the team member form show with
  the shared `ChangedMeanwhileAlert` and its Reload. The member form
  sends only the fields it changed. Each save sets `updatedAt` past the version it read, even within its millisecond;
  a sign-in (`last_login_at`) leaves `updatedAt` as it is. Tests: `roles.test.ts`, `team.test.ts`, and
  `e2e/tests/roles.spec.ts` and `team.spec.ts`.
- Rows held while they are relied on (CP1): a password link is stored only with the member's row held (FOR SHARE) and
  still at the address it goes to, active and not AI; otherwise a reset sends nothing and an invitation answers
  CONFLICT `invitationNotSent`. `confirmEmailChange` locks the member before it forgets their links, so a link being
  issued to the old address is waited for and then forgotten. Setting a password (by link, or an admin's) checks the
  member again with their row held; a new token holds its owner; a custom role given to a member is held until the save
  commits (a delete at the same moment then finds it in use, or the save answers `roleMissing`); two creates of one
  role key answer `roleTaken`. Tests in `password-links.test.ts`, `team.test.ts` and `roles.test.ts`, with
  `test/testing/meanwhile.ts` (another request's change, run just before a service's first write).
- Inviting: row menu *Send invitation* → `POST /api/team/:id/invite` (`sendInvitation`, in `password-links.ts`);
  without email configured CONFLICT. `POST /api/team` with `invite: true` invites right after creating; with a password
  or for an AI account VALIDATION; without email CONFLICT before anything is created. Audited `team.manage` "Invited
  …".
- Own profile: `PUT /api/me/profile` (`updateOwnProfile`) changes your name; `POST /api/me/email`
  (`requestEmailChange`) checks the current password, refuses an address in use (CONFLICT) or your own (VALIDATION) and
  emails the confirmation link; `POST /api/auth/confirm-email` (`confirmEmailChange`, public, rate limited like signing
  in) makes the change. All audited as `team.update`.
- Resetting your own two-factor through `POST /api/team/:id/reset-two-factor` is refused with CONFLICT.
- Deleting a team member: `DELETE /api/team/:id` (`deleteTeamMember`); yourself or the last active admin is CONFLICT.
- Login page `/login`: a page opened without a session redirects there with `?redirect=<path>` (only a plain path on
  the same site is accepted, never `//other-site`); a signed-in team member opening `/login` goes to the dashboard.
  Account page route `/account`.
- One `team.login` per sign-in: a password sign-in is recorded once two-factor has decided (SHADE's small Better Auth
  module `shade-sign-in`, after the two-factor one); when a code is still needed, the code step records it. Sessions
  re-issued for someone already signed in (changing the password, confirming two-factor) are not sign-ins. Before this,
  every two-factor sign-in was recorded twice.
- Two-factor: the code must follow the password within 10 minutes (the pending cookie; after the password step there is
  no session, only a short-lived cookie that remembers it). TOTP codes, issuer *SHADE*, shown as an `otpauth://` QR
  code generated in the browser; the secret is stored encrypted with `APP_SECRET`. Repeated wrong codes lock the code
  step for a while (Better Auth; the table has `failed_verification_count` and `locked_until`).
- Better Auth within bounds (decision 0010): SHADE never uses Better Auth's OIDC provider, MCP or device authorisation
  modules (where most of Better Auth's 2026 security advisories were), nor social sign-in, its session cookie cache,
  secondary storage, account linking, changing an address, or rate-limit records in the database; a test fails when one
  of these is switched on without a review. The version is pinned exactly (1.7.26). Sign-in attempts are limited by
  SHADE itself before Better Auth sees them.
- Password hashes: scrypt, the format SHADE used before Better Auth, so older hashes still verify:
  `scrypt$N=131072,r=8,p=1$<salt base64>$<hash base64>` (16-byte random salt, 32-byte key, constant-time comparison).
  The parameters are read from the stored string, so they can be raised later; values above safe bounds (for example N
  > 2^20) are refused rather than computed. The hash lives in `team_credentials` (the `credential` account), never in
  `team_members`, and is never returned by the API. Unknown emails still cost a full password check, so response time does not
  reveal which emails have accounts.
- Each password check takes about 128 MiB, so the API hashes only two passwords at once; `PASSWORD_HASH_CONCURRENCY` in
  the API's environment changes the number (1 to 16; more needs more memory). Past the waiting line's limits signing in
  fails with 503 and `Retry-After: 5`, recorded in the error log at most once every five seconds so a flood of them
  doesn't add load. A password that cannot be checked at all answers "Internal server error" (500).
- Team sessions: cookie `shade.session_token` (Better Auth prefixes it with `__Secure-` over https), httpOnly,
  SameSite=Lax, Secure when `SHADE_ADMIN_URL` (else `SHADE_API_URL`) is https, set on the admin's address only; the
  token is signed with `APP_SECRET`. Lifetime 14 days, sliding expiry: a session used more than a day after its last
  renewal is extended to 14 days and the browser gets a renewed cookie. The session stores the IP address and the
  user agent; every check re-reads the team member, so an inactive or AI account's session never counts (the refusal runs
  when any session is created). Signing out is idempotent; only a real sign-out is audited.
- Passkeys are bound to the host name of `SHADE_ADMIN_URL`, else `SHADE_API_URL` (the WebAuthn "relying party"). Better
  Auth's own endpoints are reachable only for passkeys (`/api/auth/passkey/*`), because the passkey exchange runs in
  the browser; on those, Better Auth refuses POST requests that carry cookies from an origin other than the admin's.
- Team forgot password: `/forgot-password` page; the email links to `/reset-password?token=…`, valid once for an hour.
  The token is random; only its SHA-256 is stored, in `team_links` (kind `password`). Saving a new
  password ends every session and removes all the account's links. Routes `POST /api/auth/forgot-password` and `POST
  /api/auth/reset-password` have the sign-in rate limit; forgot-password answers at once and sends the email
  afterwards, so its timing does not tell whether an account exists.
- Team sign-in rate limits: over the limit the API answers 429 *Too many requests. Try again later.* with
  `Retry-After`; malformed requests are refused before they count. Password sign-in: 10 per address per 15 minutes
  and 20 per account (`signInLimit`, `accountLimit` in `apps/api/src/http/controllers/auth.ts`; `LIMITS.teamSignIn`,
  `teamSignInAccount` in `apps/api/src/http/limits.ts`); the code step, each passkey sign-in endpoint, reset and
  confirmation links 10 per address per 15 minutes, reset emails also 3 per account an hour
  (`LIMITS.teamResetAccount`); a provider's sign-in 10 per address per 15 minutes for the start and for the answer
  each (`auth.oidc`, `auth.oidc-callback`). Better Auth's own limiter stays behind these, in each process's memory,
  and only sees the passkey endpoints. While Redis does not answer, every limited step is refused with 503
  (`UNAVAILABLE`) before Better Auth sees it. An IPv6 address counts by its /64 network. A passkey
  sign-in counts once for its options step and once for its check. Audit `team.login` meta: a hash of the IP (`ipHash`)
  and `method`; `team.login-failed` meta: the address tried, `ipHash`, `method`, no actor.
- API token format: `shd_` followed by 32 random bytes in base64url (`generateToken`); the `shd_` prefix lets secret
  scanners recognise leaked tokens. Only a SHA-256 hash is stored (`token_hash`, unique); a fast hash is enough because
  the tokens are long and random. The first 10 characters (`shd_` plus 6) are stored as `prefix` for display; the list
  API never returns the hash; the raw value is returned once in the create response (`{ token, raw }`). The tokens
  screen is route `/tokens`; its automation actions come from `GET /api/tokens/actions`; the "Acts as team member" list is
  loaded page by page; the expiry date is computed in the browser from today.
- Creating a token: an unknown owner is NOT_FOUND, an inactive one "Team member is inactive"; expiry `null` means never. Using
  one: requests send `Authorization: Bearer <token>`; a token is accepted only when it starts with `shd_`, its hash is
  known, it has not expired, its owner is active, and its kind is accepted on the route's surface (build passes on
  `content` like read); an `mcp` token is also refused when its owner is no longer `ai`; anything else is 401 "A valid API
  token is required". Read/build tokens do not work on `/api/mcp` or `/api/v1/data/*`; MCP tokens not on
  `/api/v1/content/*`. Service tokens work on `/api/v1/content/*` and `/api/v1/data/*`, never `/api/mcp`.
- Automation tokens work only on the admin API (`/api` and the modules' session routes under
  `/api/packages/<plugin>/*`), never on `/api/v1/*` or `/api/mcp`. A request with an `Authorization` header is a
  token's: its cookie is never read, a request with both a token and a session cookie is refused (401), and
  session-only routes refuse any `Authorization` header (401 "This route takes a signed-in session, never a token").
  The same-origin check runs first. What it does is recorded `via: 'api'` under its owner. The workspace's `pnpm
  site:content` uses one.
- Read tokens: the content API's services still check `content.read`, `media.read` and `collections.<slug>.read`
  (public collections), so an owner without read access gets FORBIDDEN; a read token gets only the `….read` actions of
  its owner's role (its `token` preset, checked in `can`), so an admin's read token is not an admin on module
  routes with `auth: 'token'`. The website module's `POST /api/packages/website/builds/report` takes a build token only;
  a read token or a signed-in team member gets 403. Requests with a read token are `via: 'api'`, with an MCP token `via:
  'mcp'`. The site reads `SHADE_API_URL` and `SHADE_API_TOKEN` (declared as a server secret in `site/astro.config.mjs`)
  and sends the token as `Authorization: Bearer …` to `/api/v1/content/*`; the server-rendered `/preview` uses the same
  token.
- Token rate limits and storage: `/api/mcp` is 120 calls a minute per token, keyed by an HMAC of the token (so the
  token itself is not stored); over the limit 429 `RATE_LIMITED` with `Retry-After`. `/api/v1/content/*` has no rate
  limit of its own; module token routes only if the route declares one. **Last used** is updated at most once a minute
  per token, to avoid a database write on every request. A team member's `mcp` tokens are deleted in the same
  transaction as the role change away from `ai`; tokens are deleted with their owner (`on delete cascade`). Audit
  target type `api_token`, details with owner id, kind, prefix and expiry.

## Appearance

What [Appearance](https://docs.shadehq.dev/guide/people-and-security/appearance) in the docs is made of in the code.

- **Code**: `shared/appearance.ts` (the theme schema with the 4.5:1 contrast check, the six presets as data, `resolveTheme`
  with the order own, team, preset, and `themeProperties`, which turns a theme into `--ui-*` / `--shade-*` variables and
  data attributes), `server/appearance.ts` (own theme in `team_members.appearance`), `admin/pages/appearance.vue` (the
  screen, route `/appearance`, opened from the account menu), and the shell's `useAppearance`
  (`apps/admin/app/composables/useAppearance.ts`: `use`, `preview` and `revert`).
- **Routes**: `GET /api/me/appearance` (own, team, the one in use and where it came from), `PUT /api/me/appearance` (own,
  `null` resets), `PUT /api/settings/appearance` (the team's default, `settings.update`).
- **The preview**: the screen calls `preview(theme)` as fields change, which shows the draft over the saved theme
  without saving; leaving the page (route guard and unmount) calls `revert()`, and a save or reset calls `use(answer)`.
  Light or dark chosen in the account menu still beats the theme's `mode`.
- **The data attributes** (`data-density`, `data-labels`, `data-cards`, `data-active-section`, `data-sidebar`) are styled
  in `apps/admin/app/assets/css/main.css`, as CSS on the shell with no rebuild per theme. Density scales the space
  between things (`--shade-space`), never the size of a button or field. Cards carry the class `shade-card` (card app
  config). The sidebar's start state in `layouts/default.vue` is the member's own choice (localStorage `shade:sidebar-chosen:<id>`, set only by collapsing or expanding it)
  else the theme's (Rail collapses it); the dashboard group's own cookie is set to that state before the sidebar reads it.
- **Labels**: `data-labels` styles form field labels (the class `shade-field-label`, set on UFormField in the app config) and figures only; table headers are mono under every theme (app config).
- **Errors**: a contrast failure comes back as an issue on `theme.accent` (ground failures too, as the screen has no
  ground field); the screen shows it on the accent field, and the same check runs in the browser as the colour is typed.
- **Tests**: `test/features/team/shared/appearance.test.ts` (contrast, presets, precedence); `e2e/tests/appearance.spec.ts`
  (pick a preset and see it at once, save it, leave without saving, a refused colour, the team default hidden without
  `settings.update`) and the screen in `zz-a11y.spec.ts`.

## Usage limits

- Usage limits (decision 0004 point 15, `../limits/README.md`): `server/limit-counts.ts` counts active team members; creating one, or making one active again, past the limit is refused (live, under a lock), and at the database limit for the team.

## The advisory check (19 October, 5, 12 and 26 November 2026)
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
| GHSA-gv75-j3v8-3crm (low) | Passkeys checked against the request's origin, and `userVerification: "required"` not enforced | 1.7.16 | **Covers it**, but not SHADE's case: the team's passkeys set `origin` to the admin's own (`SHADE_ADMIN_URL`), which 1.7.14 uses before the request's, and keep the default `preferred`. Held by the core options test |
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
