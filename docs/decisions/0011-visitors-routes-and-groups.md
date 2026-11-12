# 0011 — Users: accounts on the frontends, their roles, and plugin routes

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates the old records 0053 and old 0070,
with the visitor parts of old 0014, old 0016, old 0055 and old 0069.

*Amended* on 21 October 2026: paths and names updated for naming pull requests 2 and 3 ([0004](0004-the-code-and-the-api.md) point 18).

*Amended* on 21 October 2026: the capabilities declaration is built ([0008](0008-one-capabilities-declaration.md)); "What changed with this rewrite" says so.

*Amended* on 22 October 2026 (the users pull request, naming pull request 7, [0004](0004-the-code-and-the-api.md)
point 18; settled with Dimitri): the code has the names below. The manifest part is `users` (`{ roles, profile }`, was
`visitorGroups`), a role's keys `can`, `includes`, `scope`, `canGive` and `default` (were `abilities` and `assigns`); a
role's `default` and the part's `profile` are declared but refused at load ("not built yet") until they are built, so a
plugin never believes it has them. Shared roles are `shares.userRoles` (was `shares.visitorGroups`). The tables are
`users`, `user_sessions`, `user_accounts`, `user_verifications` and `user_memberships`, whose columns are `user_id`,
`role`, `given_by_team_member` and `given_by_user` (were `visitor_id`, `group_name`, `given_by_user` and
`given_by_visitor`), renamed by migration `0011_users_team_and_users_renamed` after the team's `users` became
`team_members`. The admin API is `/api/users/…` (`GET /api/users/roles`, `GET|POST /api/users/:id/roles`,
`DELETE /api/users/:id/roles/:membership`; was `/api/visitors/…/groups`); the privacy kinds `user-account` and
`user-roles`, the alert rule `user-roles` and the capability setting `user-accounts` were `visitor-*`. The consent's line
for what a role can give is `manager can give staff`; a package built before, which signed `manager assigns staff` in
its `visitorGroups`, is read as that line (`capabilitiesFromAbilities`). The OpenAPI document's scheme for user routes is
`userSession` (was `visitorSession`). What stays, because it names the visitor API rather than users: its paths
`/api/v1/visitor/*`, `callVisitorRoute`, `SHADE_VISITOR_URL`, the cookie `shade_visitor.*`, the rate limits'
names, and the signed abilities kinds (`visitorRoutes`, `visitorTables`, `visitorGroups`, `sharedVisitorGroups`).

*Amended* on 11 November 2026 ([0031](0031-two-way-connections-with-visitors.md)): the user API also has sockets, a plugin's WebSocket routes under `/api/v1/user/<plugin>/…` with the same auth choices (`'public'`, `'user'`, `{ user: '<ability>' }`), checked as a call before the upgrade is accepted.

*Amended* on 22 October 2026 (the user API pull request): the visitor API is now the user API (Dimitri, 22 October 2026, after the team and users rename): its paths are `/api/v1/user/*` (were `/api/v1/visitor/*`), `callVisitorRoute` is `callUserRoute` (`@shadestack/client/user`), `SHADE_VISITOR_URL` is `SHADE_USER_URL`, the users' cookie is `shade_user.*` (was `shade_visitor.*`, its signing key's label `shade:user-auth:`), the rate limits are `user.auth.*` and `user.account.*`, and the OpenAPI document's tag for these routes is `User` (was `Visitor`). The test title "never answers a user route on the admin mount, nor an editor route on the visitor mount" says "the user mount". The note of the users pull request above, which kept these names, is as it was. "Visitor" still means anyone on the site, signed in or not: the render context's `visitor`, the tree's `visitor` bindings and the content API's `visitorAccounts` keep the word, and so do the signed `abilities` kinds (`visitorRoutes`…).

*Amended* on 30 October 2026 (the plugins' starter components P2): the plugins' public routes also take credentialed calls from the site's origin, since a page's route call sends the cookie whatever the route ([0014](0014-pages-are-a-typed-node-tree.md)); point 8 says so. Other frontends still call them without.

*Amended* on 27 October 2026 (roadmap platform step 9 closed): the profile table and default roles wait for their first user, refused at load until then; the threat row on a burst after a Redis restart names its tests, the counters being in Redis since roadmap platform step 10's thirteenth pull request.

*Amended* on 5 November 2026: packages built before the declaration are no longer read; the refinement review of the plugin system (4 November 2026) removed the signed `abilities` and `capabilitiesFromAbilities`, and a package without its signed `capabilities`, `uses` and `adminPlaces` is refused.

## Context
A **visitor** is anyone on a client's frontend. A **user** is a visitor who signed in: a customer who books, the staff
of one location, a manager. Users are never team members. The team runs SHADE in the admin, with roles and permissions
([0006](0006-accounts-roles-and-permissions.md)); users sign in on the client's frontend, with a separate auth instance,
cookie and tables, and must never reach the admin. A client's own office staff can be team members with a custom role
when the admin is where they work; user roles are for people who work in the client's system on its frontend.

Before old 0053, a plugin's routes for visitors were public only, so a plugin could not tell who was signed in. The
official plugins worked around it (commerce with unguessable order ids, appointments with an HMAC cancel token in a
link), and a frontend wanting "my orders" would have needed its own sign-in, the part of custom software hardest to get
right. Before old 0070, a user was signed in or not; every plugin that needed "staff" or "manager" would have built its
own role column and membership query, each a new place to get access control wrong, which core could not see or audit.

This is a system inside a system, so its limits are part of the decision: it is for internal tools of small and medium
companies ([0001](0001-what-shade-is.md)), not multi-tenant software sold to many organisations.

What changed with this rewrite:
- "Uploaded plugins" are untrusted plugins ([0007](0007-trusted-and-untrusted-plugins.md)); the signed abilities kinds
  (`visitorRoutes`, `publicRoutes`, `visitorTables`, `visitorGroups`, `sharedVisitorGroups`) are entries of the one
  capabilities declaration ([0008](0008-one-capabilities-declaration.md)): the capability `users` (and `http` for the
  routes), as built; a package built before the declaration is refused.
- Path routing for `/api/v1/user/*` on a frontend's own domain was "planned for Coolify"; it is any reverse proxy's
  job, host-neutral ([0002](0002-an-instance-anywhere-docker-runs.md)).
- Rate-limit counters move behind an interface to Redis
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)); memberships stay in Postgres.
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`): **users** (was
  signed-in visitors and visitor accounts; a visitor is now anyone on a frontend), **user roles** in the manifest part
  `users` (was visitor groups, `visitorGroups`), `can` (was `abilities`), `canGive` (was `assigns`), the route auth
  `'user' | { user: '<ability>' }` (was `'visitor' | { visitor: … }`), `request.user` (was `request.visitor`), **user
  routes** (was a plugin's visitor routes for signed-in visitors), the action `users.roles` (was `visitors.groups`), the
  team (was editors), the capability `users`. `default` and `profile` are new. The code took these names with the users
  PR ([0004](0004-the-code-and-the-api.md) point 18; was `assignVisitorGroup`, `visitorGroupsFor`,
  `visitor_memberships`, `visitorReference` and the `visitors` tables). The routes under `/api/v1/visitor/*` kept their
  paths in that PR; the user API PR moved them to `/api/v1/user/*` (Dimitri, 22 October 2026).

## Decision
### User accounts
1. **One account per instance, kept by core**: Better Auth's second instance, separate from the team's in every way
   (tables `users`, `user_sessions`, `user_accounts` and `user_verifications`; cookie `shade_user.*`; its own signing key derived from APP_SECRET; mounted only by the public role
   at `/api/v1/user/auth/*`). A user's session never verifies as a team member's. Sign-in, its security, and
   privacy's find, export and erase are core's for every plugin; no plugin keeps accounts of its own. How Better Auth is
   kept within bounds is [0006](0006-accounts-roles-and-permissions.md).
2. **Off until an admin switches them on** on the Users screen; switching on needs email. While off the
   endpoints answer 404. Users confirm their address with the link's token and their password before they can sign in
   ([0006](0006-accounts-roles-and-permissions.md)); password reset by email; a user can export
   (`/api/v1/user/account/data`, confirmed address only) and delete their own account. Admins list users and delete
   an account on request; the audit entry keeps no name or address.
3. **Emails** go out in the site's default language (reset links in the language of the page the user came from,
   `linkLanguage`), through the email service ([0010](0010-services-shade-gives-plugins.md)); a failed send is logged,
   never shown to the user.

### User routes
4. **The auth kind `'user'`** (was `'visitor'`) is served only on `/api/v1/user/<plugin>/…`; that dispatcher accepts
   `public` and `user`, and the admin mount (`/api/plugins`) answers 404 for it, so a user's session never reaches the
   admin. The dispatcher reads the session (`resolveUserSession`); user accounts must be on and the address
   confirmed, otherwise 401. The user reaches the handler as `request.user` (`{ id, email, roles }`). A user is not an actor and holds no permissions: `ctx.actor` is the plugin's own
   actor, with what its `uses` lists ([0008](0008-one-capabilities-declaration.md)). Answers are `no-store`. User GET
   routes must not change anything.
5. **Data that belongs to a user.** The SDK has `userReference(name)` (a column referring to a user account, on
   delete cascade; was `visitorReference`, while `userReference` named a team member's column, now
   `teamMemberReference`) and `ownedBy(column, user)`: the where-clause for "only this
   user's rows". With `request.user` it matches the account's id; with `{ email }` (a personal data source's `find` and
   `erase`) the account with that address. Without a user it throws UNAUTHORIZED instead of matching every row. A
   plugin table with a foreign key to user accounts must be listed in an erasing `personalData` source, or the plugin
   does not load (privacy's `registerAccountTable`). A user's id kept in a plain column, without the foreign key, cannot
   be told apart from any other value: that is the plugin's own fault, and the plugins guide says so.
6. **A profile table, keyed to the account** (`users.profile: { table, column }`; to be built: until then the loader
   refuses a plugin that declares one). A plugin may keep one
   table of what it knows about a user (a delivery address, a member number), one row per account, its `column` a
   foreign key to the account. Core erases the row with the account and finds and exports it with the account's data;
   the table must be in the plugin's `db.tables`. It holds the plugin's own fields only, never sign-in data.
7. **Rate limits.** What a route may count by is fixed per auth kind: a public route per `ip` only; a user route per
   `ip` or `user`; session and token routes per `ip` or `token`. `limit` is a whole number of at least
   1, `windowMs` at least 1000; the loader refuses anything else.
   - User routes get 60 a minute per user (`DEFAULT_USER_RATE_LIMIT`) unless they declare one, counted after the
     session is read.
   - Every user route is also limited to 300 a minute per IP (`USER_ROUTE_IP_LIMIT`, counted under
     `<plugin>:<METHOD> <path>:ip`) before the session is read, so requests without a session, or with a new forged
     cookie each time, cannot make the API read sessions endlessly. Any other limit is counted before the session is
     read.
   - Public routes of trusted plugins must declare a limit, as untrusted plugins' already must.
8. **Cookies and CSRF.**
   - The Site URL's origin ([0017](0017-frontends-and-the-rendering-core.md)) is the only one trusted with a user's
     session: credentialed CORS on the user accounts' endpoints and the plugins' user routes, for that origin only.
     Other frontends may call public routes, never with the cookie. The plugins' public routes also take credentialed
     calls from that origin (the plugins' starter components, 29 October 2026): a page's route call sends the cookie
     whatever the route ([0014](0014-pages-are-a-typed-node-tree.md)), and a public route never reads it. Preflights are
     matched against the route the browser asks to call.
   - Any method but GET and HEAD needs an `Origin` header that is the site's (403 otherwise, also without one).
   - `Sec-Fetch-Site: cross-site` is refused on every method (403): the cookie is SameSite=Lax and rides along on
     another site's link or redirect. Same-site requests and callers that send no such header (servers) pass.
   - Both checks run before the session is read.
   - An `idempotent` user route keeps its keys per user.
   - Frontends reach the user API on their own domain through path routing for `/api/v1/user/*` (any reverse
     proxy), which keeps the session cookie first-party. A frontend on a domain that is neither the site's nor a
     subdomain of it goes through that routing.
9. **The client and the OpenAPI document.** `callUserRoute(plugin, path, options)` in `@shadestack/client` sends
   credentials and throws `ShadeApiError` for a refusal; it refuses a path that could leave the plugin's routes once a
   browser resolves it (`..`, `%2e%2e`, a backslash or `%5c` in any case, `?` or `#`). The public and user routes of
   enabled trusted plugins loaded at start are in the OpenAPI document (untrusted plugins' routes stay out), one tag per
   plugin, user routes under the `userSession` scheme, each with its own `doc` when it gives one. The document is
   kept until a plugin switches; when plugins cannot be loaded it describes core's routes rather than failing.
10. **Personal content renders on the server**: a frontend shows a user's own data through user routes and server
    islands ([0017](0017-frontends-and-the-rendering-core.md)), never built into a static page. User sessions live on
    the frontend's server and the user routes, never on the team's side (old 0014).

### User roles
11. **A plugin declares its user roles** in its manifest part `users` (was `visitorGroups`), a feature part of the
    users feature (`shade/features/users/server/manifest.ts`):

    ```ts
    users: {
      roles: {
        customer: { default: true, can: ['bookings.own'] },
        staff: { includes: ['customer'], can: ['bookings.read', 'bookings.manage'], scope: 'locations' },
        manager: { includes: ['staff'], can: ['staff.assign'], canGive: ['staff'], scope: 'locations' }
      },
      profile: { table: 'appointments_profiles', column: 'user_id' }
    }
    ```

    - Core stores a role as `<plugin>:<role>` and shows abilities as `<plugin>.<ability>`. A role name is a short key
      (lowercase letters, digits and dashes, at most 60 characters), an ability short keys joined by dots; neither is a
      prototype member (`constructor`), and the loader reads only a role's own entries. A role has only `can`,
      `includes`, `scope`, `canGive` and `default`; `users` has only `roles` and `profile`. At most 50 roles, 100
      abilities per role and 50 names in `includes` or `canGive`.
    - `default: true` (to be built; until then the loader refuses it): every account with a confirmed address has that
      role in the plugin, without anyone giving it; its exact rules are settled when it is built.
    - `includes` makes the layers; it names only the plugin's own roles and forms no cycle.
    - `canGive` names roles a role's members may give and take: only roles below it (included directly or through
      others), never itself, one beside it or above it. A scoped role gives only roles with the same scope, in its own
      scope; a role without one may give any role below it, in any scope.
    - One ability, one scope table: roles per different tables never include each other, and no ability is given by
      roles per two tables (a role without a scope may give it too).
    - The roles, their scopes, abilities (with those of included roles) and what they can give are capabilities on the
      consent, a line each (`staff per locations`, `staff: bookings.read`, `manager can give staff`,
      `customer everywhere`). An update that adds a role or ability, changes or removes a scope, makes a role the
      default, or widens `canGive` asks again; taking something away asks nothing. A package whose manifest declares
      more than its signed or approved list is left out at start. User routes are listed with the ability they need
      (`GET /bookings (bookings.read)`).
12. **Core keeps the memberships** in `user_memberships` (was `visitor_memberships`): the user (`user_id`, on delete
    cascade), the role (`role`), an optional scope with its table (`scope_table`, both or neither), who gave it
    (`given_by_team_member` for a team member or `given_by_user` for a user, set null when that account goes) and when;
    one row per user, role and scope. The users part registers it with privacy (`user-roles`): found, exported to the
    user, erased.
    Memberships are records and live in Postgres ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md));
    the table came with migration `0007_visitors_memberships` and took its name with
    `0011_users_team_and_users_renamed`. Uninstalling a plugin backs its memberships up with its
    data and removes them, so a reinstalled plugin's roles start empty.
13. **One optional scope.** `scope: 'locations'` means a row of the plugin's own table `<plugin>_locations`, which must
    be in its `db.tables` and have an `id` column; the scope is checked to exist when a role is given. No other
    nesting: no roles across plugins, no per-row permission lists, no policy language. A membership counts only while
    it fits its role as declared now; one given before an update added, changed or removed a scope gives nothing
    (routes, `inScope`, `canGive`), so an update never widens what members may do. The admin sees it marked and takes it
    or gives the role again. A membership whose scope row is deleted stays and matches no row.
14. **Core checks before the plugin's code runs.** A route declares `auth: { user: 'bookings.manage' }`. The dispatcher reads the session (401 without one), then the user's memberships
    (`userRolesFor`), and answers 403 unless one gives the ability; a route whose ability it cannot read answers 403
    too (the loader refuses it first). Memberships are read on every request (one indexed query, only for plugins with
    roles or requiring one that shares them), never kept in the session cookie, so taking a role away counts at once.
    `request.user.roles` holds each role the plugin can see, with its scope and abilities.
15. **`inScope(column, user, ability)`** is the where-clause for "rows in a scope where this user has this ability".
    Only memberships with a scope count; it throws UNAUTHORIZED without a user, matches nothing without such a
    membership, and on a uuid column a scope that is no uuid matches nothing instead of failing. It reads a membership's
    scope as an id of the column it is given.
16. **Who gives roles.**
    - Admins give and take every loaded plugin's roles on the user's screen (Users, *Roles*), with `users.roles`: in
      the admin role, never in a custom role, never in a plugin's `uses`, never over MCP. A role whose members give
      roles says so before it is given. Roles go only to accounts with a confirmed address. API: `GET /api/users/roles`,
      `GET|POST /api/users/:id/roles`, `DELETE /api/users/:id/roles/:membership`.
    - Users give roles only through `canGive`, with `assignUserRole(ctx, by, change)`;
      `change` names the user (`{ id }` or `{ email }`), the role, the scope and whether to give or take. Core reads the
      giver's memberships now, never what the plugin hands over, and refuses (FORBIDDEN) another plugin's role, one none
      of the giver's roles can give, a scope where the giver is not in that role, and the giver's own roles; an unknown
      or unconfirmed account is NOT_FOUND, a scope that is no row VALIDATION. It works only with the context SHADE made
      for a user route's request, as the user who called it (`bindRequestUser`, read back by `requestUserOf` only
      for that plugin's context): a schedule, a public or session route, another plugin's hook, or a `by` from a request
      body never gives a role. The giver's memberships are read `FOR SHARE` until the change is written.
    - A manager learns whether an address has a confirmed account (NOT_FOUND otherwise). Accepted: managers are the
      client's own trusted staff.
    - Every change is audited as `users.roles` (the user, role, scope, give or take, and who; when a user gives it, the
      plugin is the actor and the giving user is in the entry). Giving a role that can give others raises the
      `user-roles` security alert
      ([0019](0019-errors-alerts-and-security-testing.md)).
17. **Plugins stay apart.** A plugin reads and gives only its own roles. A plugin that requires another may check the
    abilities of roles that plugin shares (shared roles, `shares: { userRoles: ['staff'] }`,
    [0009](0009-the-sdk-contract-and-where-plugins-appear.md)), named `<plugin>:<ability>`
    (`auth: { user: 'appointments:bookings.read' }`); it never gives them. An ability of a plugin it does not require,
    or one no shared role gives, is refused at load and left out at start. On the consent the provider lists the roles
    it shares (`shared role staff`; `sharedVisitorGroups` in a package's signed abilities) and the consumer lists the other plugin's abilities it checks, both in
    English and Dutch like every line of the consent.
18. **Abilities are not actions, and the two never cross.** Team members' **actions** are checked by `can()`: in the
    admin, the admin API, API tokens and core's services. Users' **abilities** live in their own namespace and are
    checked only on user routes and by `inScope`. An ability never reaches `can()`, the admin, the admin API or a token;
    an action never opens a user route or a scope. A plugin's writes still run as the plugin with its grants.
19. **Untrusted plugins** keep `public` and `session` routes only: no user routes, no user roles, no ability routes, no
    profile table.
20. **Tests can't give roles in shipped code.** `shade-plugin build` refuses a plugin whose shipped code imports
    `@shadestack/plugin-sdk/testing` or `/test-database` (where `userRouteContext` lives); the API's module hook
    (`apps/api/src/plugins/plugin-modules.ts`, on `module.registerHooks`) refuses a server package's `import()` or
    `require` of either entry by name or by path.

## Rejected alternatives
- **Plugins building their own sign-in or role columns**: each is a new place to get access control wrong, unseen by
  core.
- **Per-plugin account tables** (each plugin keeping its own accounts): one person would have two sign-ins, and privacy
  and sign-in security would be built again, per plugin. One account per instance; a plugin keeps roles and at most a
  profile table keyed to the account.
- **Team members for frontend staff**: the admin is where SHADE is run, not where a client's system is used; a user must
  never reach it.
- **A user's session reaching the admin**: refused by separate instances, cookies and mounts.
- **Roles kept in the session cookie**: taking a role away would not count until the session ended.
- **`scoped: true` with the table named elsewhere**: `scope: '<table>'` says both in one key.
- **Moving a membership over when an update changes its scope**: the old scope may mean nothing in the new table.
- **`inScope` taking a table**: roles per different tables simply may not share an ability.
- **`inScope` counting roles without a scope** (an "every location" role): deny by default; such a role is one without
  a scope that the plugin checks itself.
- **An SDK call to list who has a role**: plugins don't read the table; none was needed.
- **Unguessable ids and HMAC links as the way to reach a user's data**: they were workarounds; moving commerce and
  appointments off them is those plugins' own work.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Calling a user route without a session, with a forged cookie, or an unconfirmed address | 401 | `plugin-user-routes.test.ts`: "answers 401 …" |
| Signing up with someone else's address to read their rows | Only a confirmed address counts; confirming needs the token and the password ([0006](0006-accounts-roles-and-permissions.md)) | `plugin-user-routes.test.ts`: "answers 401 …"; `user-confirm.test.ts`: "gives a stranger who signed up with someone else's address nothing, even when the link is opened" |
| Another site posting with the user's cookie (CSRF) | `Origin` must be the site's on every change, before the session is read | `plugin-user-routes.test.ts`: "refuses a change from another site …"; e2e `user-routes.spec.ts` |
| Another site linking to a user GET route that changes something | `Sec-Fetch-Site: cross-site` refused on every method | `plugin-user-routes.test.ts`: "refuses a request another site made, whatever its method …" |
| Another site reading a user's answers | Credentialed CORS for the Site URL's origin only | `plugin-user-routes.test.ts`: "sends the session cookie cross-origin …" |
| A user reading or deleting another user's rows | `ownedBy(column, request.user)` | `plugin-user-routes.test.ts`: "keeps each user to their own rows, …" |
| A user's session reaching the admin, or a team route on the user mount | Each mount serves only its own auth kinds (404) | `plugin-user-routes.test.ts`: "never answers a user route on the admin mount, …"; e2e `user-routes.spec.ts` |
| Replaying another user's idempotent answer | Keys kept per user | `plugin-user-routes.test.ts`: "keeps idempotency keys apart per user, …" |
| Flooding a user route as a user | 60 a minute per user by default | `plugin-user-routes.test.ts`: "limits user routes per user: …" |
| Flooding a user route without a session, or a new forged cookie each time | 300 a minute per IP before the session is read | `plugin-user-routes.test.ts`: "limits user routes per IP before the session is read, …" |
| Escaping a public route's limit with a new token each time, or a limit of 0, `Infinity` or 1 ms | Public routes per IP only; limits at least 1 per second | `loader.test.ts`: "requires a rate limit on public routes …" |
| A plugin keeping users' data privacy tools can't find or erase | A user column must be covered by an erasing personal data source | `loader.test.ts`: "refuses a table referring to user accounts …" |
| A package gaining user identity or data without the admin knowing | On the consent; installing needs consent to what is new | `packages.test.ts`: "installs only with consent …", "takes effect after a restart …"; e2e `plugins-packages.spec.ts` |
| A package whose list hides what its code does | The signature covers the list; a manifest that does more is left out | `package.test.ts`: "writes what the plugin can do …"; `apps/api/src/plugin-packages.test.ts`; `packages.test.ts`: "finds what the manifest can do that the signed list leaves out, …" |
| A package listing a kind this SHADE can't show | Strict schema | `packages.test.ts`: "installs only what a trusted key signed …" |
| An untrusted plugin asking for user identity | Only public and session routes | `loader.test.ts`: "refuses user routes in an uploaded plugin: …" |
| A frontend's call leaving the plugin's routes (`/../auth/…`, `%5c`) | `callUserRoute` refuses such paths; `matchPluginRoute` refuses `..` | `packages/client/test/user.test.ts` |
| Making the OpenAPI document fail or rebuild on every request | Kept until a plugin switches; falls back to core's routes | `apps/api/test/http/openapi.test.ts`, `apps/api/src/routes/openapi.test.ts` |
| A user calling a staff route without the role | 403 before the handler; 401 first without a session | `plugin-user-roles.test.ts`: "answers 403 before the handler to a user without the role, and lets a member in"; e2e `user-roles.spec.ts`; appointments `e2e/site/staff.spec.ts`: "without signing in, or without a role, …" |
| Staff of location A reading location B | `inScope` with the memberships' scopes | `plugin-user-roles.test.ts`: "keeps a helper of one place to that place's rows (inScope) …"; `roles.test.ts`: "narrows rows to the scopes …"; appointments `service.test.ts`: "shows staff the appointments of their own location only, …", `staff.spec.ts`: "a staff member sees and cancels the appointments of their own location only" |
| A manager making themselves or others a manager, giving staff elsewhere, or another plugin's role | `assignUserRole`'s checks; `canGive` kept below by the loader | `plugin-user-roles.test.ts`: "lets a keeper give the helper role in their own place only, never their own level, another plugin’s role or to themselves"; `roles.test.ts`: "lets a keeper give and take …"; `manifest.test.ts`: "refuses canGive of a role at the same level or above, …"; appointments `service.test.ts`: "lets a manager give and take the staff role in their own location only, …" |
| A plugin without `canGive` giving roles, or another way | The SDK's only write path; the table is outside the SDK | `plugin-user-roles.test.ts`: "refuses a plugin without canGive giving roles, its own or another plugin’s"; `roles.test.ts`: "refuses giving roles through the SDK for a plugin without canGive, …" |
| A plugin giving roles in a schedule, on a public or session route, or with a `by` from the body | Only as the request's own user | `roles.test.ts`: "gives roles only as the user of the request: never …"; `plugin-user-roles.test.ts`: "gives roles only as the user who called the route: …" |
| Another plugin's hook giving roles as the request's user | `requestUserOf` answers only for the route's plugin | `roles.test.ts`: "never lets another plugin's hook, run inside a plugin's user request, give roles as that request's user" |
| Shipped code making a user route's context with `userRouteContext` | The build refuses the import; the API's module hooks refuse loading it | `plugin-sdk/tools/package.test.ts`: "refuses a plugin whose shipped code imports the SDK's testing entry; …"; `plugin-modules.test.ts`: "never loads the SDK's testing entries for a package, however it names them …" |
| A manager giving staff while an admin takes their manager role | The giver's memberships read `FOR SHARE` | `roles.test.ts`: "makes a giver's role taken away while they give count: …" |
| An update changing a scope so members count everywhere or in the wrong rows | A membership counts only while it fits the role as declared now | `roles.test.ts`: "counts a membership only while it fits its role's scope as declared now: …", "matches no row for a scope that is no id of a uuid column, …"; `manifest.test.ts`: "refuses roles per different tables that include each other or give one ability, …" |
| A route with an unreadable ability letting every user in | 403; the loader refuses it first | `plugin-user-roles.test.ts`: "closes a route whose ability SHADE cannot read, …" |
| A plugin reading another plugin's roles | Only its own, or shared roles of a required plugin | `roles.test.ts`: "shows each plugin its own roles and the shared roles of the plugins it requires, never any other"; `plugin-user-roles.test.ts`: "shows a plugin another plugin’s roles only when …"; `manifest.test.ts`: "refuses a route needing an ability no role gives, and another plugin's ability unless …" |
| A removed member keeping access with an old session | Memberships read on every request | `plugin-user-roles.test.ts`: "refuses a removed member at once, with the session they still have"; e2e `user-roles.spec.ts` |
| An update quietly adding a powerful role or ability | A line each on the consent; a new line asks again | `packages.test.ts`: "asks again when an update adds a user role, an ability of one, or widens what a role can …"; `manifest.test.ts`: "lists the roles on the consent, …" |
| A manifest with prototype names, unknown keys or oversized lists | Short names, own entries, unknown keys refused, limits | `manifest.test.ts`: "refuses prototype names, unknown keys, malformed parts and oversized lists", "refuses includes of an unknown role, of itself, and includes in a cycle" |
| Giving a role that gives roles without the admins knowing | Audited; an alert | `roles.test.ts`: "raises a security alert when a role that can give others is …"; `alerts.test.ts`: "raises the user-roles rule …" |
| A team member with the `editor` role, a custom role or a plugin giving roles in the admin | `users.roles` is the admin's alone | `roles.test.ts`: "lets admins only give and take roles: a permission no custom role and no plugin can hold" |
| Squatting an address to inherit a role given to it | Roles go to confirmed accounts | `roles.test.ts`: "gives a scoped role only for a row of its scope table, …, to a confirmed account, once" |
| A user's roles kept after they asked to be forgotten | Registered personal data | `roles.test.ts`: "is personal data: found, exported to the user, erased, and gone with the account" |
| An untrusted plugin asking for user roles | Not one of its parts | `manifest.test.ts`: "is no part of an uploaded plugin, …" |
| An ability passing for a team action, or a team action for an ability | Abilities are checked only on user routes and by `inScope`; `can()` knows only registered actions; a route needing an ability no role gives is refused at load | `roles.test.ts`: "keeps abilities and team actions apart, both ways: no ability passes can(), and no action is an ability (decision 0011)"; the access table (`apps/api/src/routes/access.test.ts`: "answers every route as the table says, for every actor": a user's cookie opens no admin route, a team member's session no user route) |
| A plugin counting on a default role or a profile table this SHADE does not have | Refused at load until they are built | `manifest.test.ts`: "refuses what is not built yet: a role's default and a profile table (decision 0011)" |
| A burst of requests passing a user route's limit after Redis restarts | Per-user and per-IP limits stay; a restart resets only the counters, and while Redis is down every limited request gets 503, never let through uncounted ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)) | `apps/api/src/routes/rate-limits.test.ts`: "refuses every other limited route with 503 too, quickly once the connection is known to be down"; `shade/test/kernel/protection/protection.test.ts`: "refuses as UNAVAILABLE, counting nothing, without the counters or while they fail (fails closed)" |

## Consequences
- Plugins build "my orders", "my bookings" and staff screens on SHADE's own sign-in, and layered access by declaring it;
  core's tests cover the checks once for every plugin. The appointments plugin is the first user of roles (locations,
  `staff`, `manager`, a staff block on the site).
- Each user route of a plugin with roles costs one indexed query.
- An installed plugin whose public route has no rate limit, or one counted per token, does not load.
- The plugins guide, "Build a client plugin", the frameworks guides (sign-in through user accounts) and the admin
  guide's Users page describe this.
- The architecture map lets the plugin manager use the users part (`users`, was `visitors`). The SDK's contract names
  `PluginUserRole`, `PluginUserRoleDefinition` and `PluginUserRoles`
  ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)); the users PR renames them in `contract.json` directly,
  with a release note (0.1.0 is not released).
- The profile table and default roles are built with their first user; until then the loader refuses them.

## What this is not
- Not multi-tenant: one instance serves one client's system; scopes are places inside it, not separate customers.
- Not a replacement for team roles: people who work in the admin are team members with a role or custom role
  ([0006](0006-accounts-roles-and-permissions.md)).
- Not single sign-on: users sign in with email and password. SSO for a client's staff is a later decision, through
  Better Auth's reviewed plugins ([0006](0006-accounts-roles-and-permissions.md)).
- Not a sandbox: a trusted plugin that queries without `ownedBy` or `inScope`, or writes `user_memberships` with its
  own SQL, can do what it likes. Core makes the safe path the easy one and checks the route; the plugin's own queries
  are its author's responsibility. The consent lists what the manifest declares, not everything trusted code could do.

## Revisit when
- A client needs SSO for its staff, or separate organisations with their own data in one install.
- A system needs more than one scope dimension, or roles across plugins that `shares` doesn't cover.
- Membership queries show up in response times or the error log.
