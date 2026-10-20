# 0011 — Visitors: plugin routes for signed-in visitors, and groups

**Status: Proposed** (20 October 2026). Consolidates the old records 0053 and old 0070, with the visitor parts of
old 0014, old 0016, old 0055 and old 0069.

## Context
Visitors are the people who use a client's system on its frontend: a customer who books, the staff of one location, a
manager. They are never editors. Editors and admins run SHADE in the admin, with roles and permissions
([0006](0006-accounts-roles-and-permissions.md)); visitors sign in on the client's frontend, with a separate auth
instance, cookie and tables, and must never reach the admin. A client's own office staff can be editors with a custom
role when the admin is where they work; visitor groups are for people who work in the client's system on its frontend.

Before old 0053, a plugin's routes for visitors were public only, so a plugin could not tell who was signed in. The
official plugins worked around it (commerce with unguessable order ids, appointments with an HMAC cancel token in a
link), and a frontend wanting "my orders" would have needed its own sign-in, the part of custom software hardest to get
right. Before old 0070, a visitor was signed in or not; every plugin that needed "staff" or "manager" would have built
its own role column and membership query, each a new place to get access control wrong, which core could not see or
audit.

This is a system inside a system, so its limits are part of the decision: it is for internal tools of small and medium
companies ([0001](0001-what-shade-is.md)), not multi-tenant software sold to many organisations.

What changed with this rewrite:
- "Uploaded plugins" are untrusted plugins ([0007](0007-trusted-and-untrusted-plugins.md)); the signed abilities kinds
  (`visitorRoutes`, `publicRoutes`, `visitorTables`, `visitorGroups`, `sharedVisitorGroups`) are entries of the one
  capabilities declaration ([0008](0008-one-capabilities-declaration.md)). The code still calls the list `abilities`.
- Path routing for `/api/v1/visitor/*` on a frontend's own domain was "planned for Coolify"; it is any reverse proxy's
  job, host-neutral ([0002](0002-an-instance-anywhere-docker-runs.md)).
- Rate-limit counters move behind an interface to Redis
  ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)); memberships stay in Postgres.

## Decision
### Visitor accounts
1. **SHADE's own visitor accounts**: Better Auth's second instance, separate from the editors' in every way (tables
   `visitors`, `visitor_sessions`, `visitor_accounts`, `visitor_verifications`; cookie `shade_visitor.*`; its own
   signing key derived from APP_SECRET; mounted only by the public role at `/api/v1/visitor/auth/*`). A visitor's
   session never verifies as an editor's. How Better Auth is kept within bounds is
   [0006](0006-accounts-roles-and-permissions.md).
2. **Off until an admin switches them on** on the Visitors screen; switching on needs email. While off the endpoints
   answer 404. Visitors confirm their address with the link's token and their password before they can sign in
   ([0006](0006-accounts-roles-and-permissions.md)); password reset by email; a visitor can export
   (`/api/v1/visitor/account/data`, confirmed address only) and delete their own account. Admins list visitors and
   delete an account on request; the audit entry keeps no name or address.
3. **Emails** go out in the site's default language (reset links in the language of the page the visitor came from,
   `linkLanguage`), through the email service ([0010](0010-services-shade-gives-plugins.md)); a failed send is logged,
   never shown to the visitor.

### Plugin routes for signed-in visitors
4. **The auth kind `'visitor'`** is served only on `/api/v1/visitor/<plugin>/…`; that dispatcher accepts `public` and
   `visitor`, and the admin mount (`/api/plugins`) answers 404 for it, so a visitor's session never reaches the admin.
   The dispatcher reads the session (`resolveVisitorSession`); visitor accounts must be on and the address confirmed,
   otherwise 401. The visitor reaches the handler as `request.visitor` (`{ id, email, groups }`). A visitor is not an
   actor and holds no permissions: `ctx.actor` is the plugin's own actor, with what its `uses` lists
   ([0008](0008-one-capabilities-declaration.md)). Answers are `no-store`. Visitor GET routes must not change anything.
5. **Data that belongs to a visitor.** The SDK has `visitorReference(name)` (a column referring to a visitor account, on
   delete cascade) and `ownedBy(column, visitor)`: the where-clause for "only this visitor's rows". With
   `request.visitor` it matches the account's id; with `{ email }` (a personal data source's `find` and `erase`) the
   account with that address. Without a visitor it throws UNAUTHORIZED instead of matching every row. A plugin table
   with a foreign key to visitor accounts must be listed in an erasing `personalData` source, or the plugin does not
   load (privacy's `registerAccountTable`). A visitor's id kept in a plain column, without the foreign key, cannot be
   told apart from any other value: that is the plugin's own fault, and the plugins guide says so.
6. **Rate limits.** What a route may count by is fixed per auth kind: a public route per `ip` only; a visitor route per
   `ip` or `visitor`; session and token routes per `ip` or `token`. `limit` is a whole number of at least 1, `windowMs`
   at least 1000; the loader refuses anything else.
   - Visitor routes get 60 a minute per visitor (`DEFAULT_VISITOR_RATE_LIMIT`) unless they declare one, counted after
     the session is read.
   - Every visitor route is also limited to 300 a minute per IP (`VISITOR_ROUTE_IP_LIMIT`, counted under
     `<plugin>:<METHOD> <path>:ip`) before the session is read, so requests without a session, or with a new forged
     cookie each time, cannot make the API read sessions endlessly. Any other limit is counted before the session is
     read.
   - Public routes of trusted plugins must declare a limit, as untrusted plugins' already must.
7. **Cookies and CSRF.**
   - The Site URL's origin ([0017](0017-frontends-and-the-rendering-core.md)) is the only one trusted with a visitor's
     session: credentialed CORS on visitor accounts' endpoints and the plugins' visitor routes, for that origin only.
     Other frontends may call public routes, never with the cookie. Preflights are matched against the route the browser
     asks to call.
   - Any method but GET and HEAD needs an `Origin` header that is the site's (403 otherwise, also without one).
   - `Sec-Fetch-Site: cross-site` is refused on every method (403): the cookie is SameSite=Lax and rides along on
     another site's link or redirect. Same-site requests and callers that send no such header (servers) pass.
   - Both checks run before the session is read.
   - An `idempotent` visitor route keeps its keys per visitor.
   - Frontends reach the visitor API on their own domain through path routing for `/api/v1/visitor/*` (any reverse
     proxy), which keeps the session cookie first-party. A frontend on a domain that is neither the site's nor a
     subdomain of it goes through that routing.
8. **The client and the OpenAPI document.** `callVisitorRoute(plugin, path, options)` in `@shadestack/client` sends
   credentials and throws `ShadeApiError` for a refusal; it refuses a path that could leave the plugin's routes once a
   browser resolves it (`..`, `%2e%2e`, a backslash or `%5c` in any case, `?` or `#`). The public and visitor routes of
   enabled trusted plugins loaded at start are in the OpenAPI document (untrusted plugins' routes stay out), one tag per
   plugin, visitor routes under the `visitorSession` scheme, each with its own `doc` when it gives one. The document is
   kept until a plugin switches; when plugins cannot be loaded it describes core's routes rather than failing.
9. **Personal content renders on the server**: a frontend shows a visitor's own data through visitor routes and server
   islands ([0017](0017-frontends-and-the-rendering-core.md)), never built into a static page. Visitor sessions live on
   the frontend's server and the visitor routes, never on the editors' side (old 0014).

### Visitor groups
10. **A plugin declares its groups** in its manifest (`visitorGroups`, the visitors feature's slot):

    ```ts
    visitorGroups: {
      customer: { abilities: ['bookings.own'] },
      staff: { includes: ['customer'], abilities: ['bookings.read', 'bookings.manage'], scope: 'locations' },
      manager: { includes: ['staff'], abilities: ['staff.assign'], assigns: ['staff'], scope: 'locations' }
    }
    ```

    - Core stores a group as `<plugin>:<group>` and shows abilities as `<plugin>.<ability>`. A group name is a short key
      (lowercase letters, digits and dashes, at most 60 characters), an ability short keys joined by dots; neither is a
      prototype member (`constructor`), and the loader reads only a group's own entries. A group has only `abilities`,
      `includes`, `scope` and `assigns`. At most 50 groups, 100 abilities per group and 50 names in `includes` or
      `assigns`.
    - `includes` makes the layers; it names only the plugin's own groups and forms no cycle.
    - `assigns` names groups a group's members may give and take: only groups below it (included directly or through
      others), never itself, one beside it or above it. A scoped group assigns only groups with the same scope, in its
      own scope; a group without one may assign any group below it, in any scope.
    - One ability, one scope table: groups per different tables never include each other, and no ability is given by
      groups per two tables (a group without a scope may give it too).
    - The groups, their scopes, abilities (with those of included groups) and what they assign are capabilities on the
      consent, a line each (`staff per locations`, `staff: bookings.read`, `manager assigns staff`,
      `customer everywhere`). An update that adds a group or ability, changes or removes a scope, or widens `assigns`
      asks again; taking something away asks nothing. A package whose manifest declares more than its signed or approved
      list is left out at start. Visitor routes are listed with the ability they need (`GET /bookings (bookings.read)`).
11. **Core keeps the memberships** in `visitor_memberships`: the visitor (on delete cascade), the group, an optional
    scope with its table (`scope_table`, both or neither), who gave it (`given_by_user` or `given_by_visitor`, set null
    when that account goes) and when; one row per visitor, group and scope. The visitors part registers it with privacy
    (`visitor-groups`): found, exported to the visitor, erased. Memberships are records and live in Postgres
    ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)); the table came with migration
    `0007_visitors_memberships`. Uninstalling a plugin backs its memberships up with its data and removes them, so a
    reinstalled plugin's groups start empty.
12. **One optional scope.** `scope: 'locations'` means a row of the plugin's own table `<plugin>_locations`, which must
    be in its `db.tables` and have an `id` column; the scope is checked to exist when a group is given. No other
    nesting: no groups across plugins, no per-row permission lists, no policy language. A membership counts only while
    it fits its group as declared now; one given before an update added, changed or removed a scope gives nothing
    (routes, `inScope`, `assigns`), so an update never widens what members may do. The admin sees it marked and takes it
    or gives the group again. A membership whose scope row is deleted stays and matches no row.
13. **Core checks before the plugin's code runs.** A route declares `auth: { visitor: 'bookings.manage' }`. The
    dispatcher reads the session (401 without one), then the visitor's memberships (`visitorGroupsFor`), and answers 403
    unless one gives the ability; a route whose ability it cannot read answers 403 too (the loader refuses it first).
    Memberships are read on every request (one indexed query, only for plugins with groups or requiring one that shares
    them), never kept in the session cookie, so taking a group away counts at once. `request.visitor.groups` holds each
    group the plugin can see, with its scope and abilities.
14. **`inScope(column, visitor, ability)`** is the where-clause for "rows in a scope where this visitor has this
    ability". Only memberships with a scope count; it throws UNAUTHORIZED without a visitor, matches nothing without
    such a membership, and on a uuid column a scope that is no uuid matches nothing instead of failing. It reads a
    membership's scope as an id of the column it is given.
15. **Who gives groups.**
    - Admins give and take every loaded plugin's groups on the visitor's screen (Visitors, *Groups*), with
      `visitors.groups`: in the admin role, never in a custom role, never in a plugin's `uses`, never over MCP. A group
      whose members give groups says so before it is given. Groups go only to accounts with a confirmed address. API:
      `GET /api/visitors/groups`, `GET|POST /api/visitors/:id/groups`, `DELETE /api/visitors/:id/groups/:membership`.
    - Visitors give groups only through `assigns`, with `assignVisitorGroup(ctx, by, change)`; `change` names the
      visitor (`{ id }` or `{ email }`), the group, the scope and whether to give or take. Core reads the giver's
      memberships now, never what the plugin hands over, and refuses (FORBIDDEN) another plugin's group, one none of the
      giver's groups assigns, a scope where the giver is not in that group, and the giver's own groups; an unknown or
      unconfirmed account is NOT_FOUND, a scope that is no row VALIDATION. It works only with the context SHADE made for
      a visitor route's request, as the visitor who called it (`bindRequestVisitor`, read back by `requestVisitorOf`
      only for that plugin's context): a job, a public or session route, another plugin's hook, or a `by` from a request
      body never gives a group. The giver's memberships are read `FOR SHARE` until the change is written.
    - A manager learns whether an address has a confirmed account (NOT_FOUND otherwise). Accepted: managers are the
      client's own trusted staff.
    - Every change is audited as `visitors.groups` (the visitor, group, scope, give or take, and who; when a visitor
      gives it, the plugin is the actor and the giving visitor is in the entry). Giving a group that assigns others
      raises the `visitor-groups` security alert ([0019](0019-errors-alerts-and-security-testing.md)).
16. **Plugins stay apart.** A plugin reads and gives only its own groups. A plugin that requires another may check the
    abilities of groups that plugin shares (`shares: { visitorGroups: ['staff'] }`,
    [0009](0009-the-sdk-contract-and-where-plugins-appear.md)), named `<plugin>:<ability>`
    (`auth: { visitor: 'appointments:bookings.read' }`); it never gives them. An ability of a plugin it does not
    require, or one no shared group gives, is refused at load and left out at start. On the consent the provider lists
    the groups it shares (`sharedVisitorGroups`) and the consumer lists the other plugin's abilities it checks, both in
    English and Dutch like every line of the consent.
17. **Abilities are not permissions.** They live in their own namespace, are checked only on visitor routes and by
    `inScope`, and never reach `can()`, the admin, the admin API or an API token. A plugin's writes still run as the
    plugin with its grants.
18. **Untrusted plugins** keep `public` and `session` routes only: no visitor routes, no groups, no ability routes.
19. **Tests can't give groups in shipped code.** `shade-plugin build` refuses a plugin whose shipped code imports
    `@shadestack/plugin-sdk/testing` or `/test-database` (where `visitorRouteContext` lives); the API's module hooks
    (`apps/api/src/plugin-hooks.mjs`) refuse an installed package's `import()` of either entry by name or by path. A
    `require` made with `createRequire` gets past both; that is left to the review before signing or approving.

## Rejected alternatives
- **Plugins building their own sign-in or role columns**: each is a new place to get access control wrong, unseen by
  core.
- **Editors for frontend staff**: the admin is where SHADE is run, not where a client's system is used; a visitor must
  never reach it.
- **A visitor's session reaching the admin**: refused by separate instances, cookies and mounts.
- **Groups kept in the session cookie**: taking a group away would not count until the session ended.
- **`scoped: true` with the table named elsewhere**: `scope: '<table>'` says both in one key.
- **Moving a membership over when an update changes its scope**: the old scope may mean nothing in the new table.
- **`inScope` taking a table**: groups per different tables simply may not share an ability.
- **`inScope` counting groups without a scope** (an "every location" group): deny by default; such a group is one
  without a scope that the plugin checks itself.
- **An SDK call to list who is in a group**: plugins don't read the table; none was needed.
- **Unguessable ids and HMAC links as the way to reach a visitor's data**: they were workarounds; moving commerce and
  appointments off them is those plugins' own work.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Calling a visitor route without a session, with a forged cookie, or an unconfirmed address | 401 | `plugin-visitor-routes.test.ts`: "answers 401 …" |
| Signing up with someone else's address to read their rows | Only a confirmed address counts; confirming needs the token and the password ([0006](0006-accounts-roles-and-permissions.md)) | `plugin-visitor-routes.test.ts`: "answers 401 …"; `visitor-confirm.test.ts`: "gives a stranger who signed up with someone else's address nothing, even when the link is opened" |
| Another site posting with the visitor's cookie (CSRF) | `Origin` must be the site's on every change, before the session is read | `plugin-visitor-routes.test.ts`: "refuses a change from another site …"; e2e `visitor-routes.spec.ts` |
| Another site linking to a visitor GET route that changes something | `Sec-Fetch-Site: cross-site` refused on every method | `plugin-visitor-routes.test.ts`: "refuses a request another site made, whatever its method …" |
| Another site reading a visitor's answers | Credentialed CORS for the Site URL's origin only | `plugin-visitor-routes.test.ts`: "sends the session cookie cross-origin …" |
| A visitor reading or deleting another visitor's rows | `ownedBy(column, request.visitor)` | `plugin-visitor-routes.test.ts`: "keeps each visitor to their own rows …" |
| A visitor's session reaching the admin, or an editor route on the visitor mount | Each mount serves only its own auth kinds (404) | `plugin-visitor-routes.test.ts`: "never answers a visitor route on the admin mount …"; e2e `visitor-routes.spec.ts` |
| Replaying another visitor's idempotent answer | Keys kept per visitor | `plugin-visitor-routes.test.ts`: "keeps idempotency keys apart per visitor …" |
| Flooding a visitor route as a signed-in visitor | 60 a minute per visitor by default | `plugin-visitor-routes.test.ts`: "limits visitor routes per visitor …" |
| Flooding a visitor route without a session, or a new forged cookie each time | 300 a minute per IP before the session is read | `plugin-visitor-routes.test.ts`: "limits visitor routes per IP before the session is read …" |
| Escaping a public route's limit with a new token each time, or a limit of 0, `Infinity` or 1 ms | Public routes per IP only; limits at least 1 per second | `loader.test.ts`: "requires a rate limit on public routes …" |
| A plugin keeping visitors' data privacy tools can't find or erase | A visitor column must be covered by an erasing personal data source | `loader.test.ts`: "refuses a table referring to visitor accounts …" |
| A package gaining visitor identity or data without the admin knowing | On the consent; installing needs consent to what is new | `packages.test.ts`: "installs only with consent …", "takes effect after a restart …"; e2e `plugins-packages.spec.ts` |
| A package whose list hides what its code does | The signature covers the list; a manifest that does more is left out | `package.test.ts`: "writes what the plugin can do …"; `apps/api/src/plugin-packages.test.ts`; `packages.test.ts`: "finds what the manifest can do that the signed list leaves out, …" |
| A package listing a kind this SHADE can't show | Strict schema | `packages.test.ts`: "installs only what a trusted key signed …" |
| An untrusted plugin asking for visitor identity | Only public and session routes | `loader.test.ts`: "refuses visitor routes in an uploaded plugin …" |
| A frontend's call leaving the plugin's routes (`/../auth/…`, `%5c`) | `callVisitorRoute` refuses such paths; `matchPluginRoute` refuses `..` | `packages/client/src/visitor.test.ts` |
| Making the OpenAPI document fail or rebuild on every request | Kept until a plugin switches; falls back to core's routes | `apps/api/src/http/openapi.test.ts`, `apps/api/src/routes/openapi.test.ts` |
| A visitor calling a staff route without the group | 403 before the handler; 401 first without a session | `plugin-visitor-groups.test.ts`: "answers 403 before the handler to a visitor without the group, and lets a member in"; e2e `visitor-groups.spec.ts`; appointments `e2e/site/staff.spec.ts`: "without signing in, or without a group, …" |
| Staff of location A reading location B | `inScope` with the memberships' scopes | `plugin-visitor-groups.test.ts`: "keeps a helper of one place to that place's rows (inScope) …"; `groups.test.ts`: "narrows rows to the scopes …"; appointments `service.test.ts`: "shows staff the appointments of their own location only, …", `staff.spec.ts`: "a staff member sees and cancels the appointments of their own location only" |
| A manager making themselves or others a manager, giving staff elsewhere, or another plugin's group | `assignVisitorGroup`'s checks; `assigns` kept below by the loader | `plugin-visitor-groups.test.ts`: "lets a keeper give the helper group in their own place only, never their own level, another plugin's group or to themselves"; `groups.test.ts`: "lets a keeper give and take …"; `plugin-slot.test.ts`: "refuses assigns of a group at the same level or above, …"; appointments `service.test.ts`: "lets a manager give and take the staff group in their own location only, …" |
| A plugin without `assigns` giving groups, or another way | The SDK's only write path; the table is outside the SDK | `plugin-visitor-groups.test.ts`: "refuses a plugin without assigns giving groups, its own or another plugin's"; `groups.test.ts`: "refuses giving groups through the SDK for a plugin without assigns, …" |
| A plugin giving groups in a job, on a public or session route, or with a `by` from the body | Only as the request's own visitor | `groups.test.ts`: "gives groups only as the signed-in visitor of the request: …"; `plugin-visitor-groups.test.ts`: "gives groups only as the visitor who called the route: …" |
| Another plugin's hook giving groups as the request's visitor | `requestVisitorOf` answers only for the route's plugin | `groups.test.ts`: "never lets another plugin's hook, run inside a plugin's visitor request, give groups as that request's visitor" |
| Shipped code making a visitor route's context with `visitorRouteContext` | The build refuses the import; the API's module hooks refuse loading it | `plugin-sdk/tools/package.test.ts`: "refuses a plugin whose shipped code imports the SDK's testing entry; …"; `plugin-modules.test.ts`: "never loads the SDK's testing entries for a package, however it names them …" |
| A manager giving staff while an admin takes their manager group | The giver's memberships read `FOR SHARE` | `groups.test.ts`: "makes a giver's group taken away while they give count: …" |
| An update changing a scope so members count everywhere or in the wrong rows | A membership counts only while it fits the group as declared now | `groups.test.ts`: "counts a membership only while it fits its group's scope as declared now: …", "matches no row for a scope that is no id of a uuid column, …"; `plugin-slot.test.ts`: "refuses groups per different tables that include each other or give one ability, …" |
| A route with an unreadable ability letting every visitor in | 403; the loader refuses it first | `plugin-visitor-groups.test.ts`: "closes a route whose ability SHADE cannot read, …" |
| A plugin reading another plugin's groups | Only its own, or shared groups of a required plugin | `groups.test.ts`: "shows each plugin its own groups and the shared groups of the plugins it requires, never any other"; `plugin-visitor-groups.test.ts`: "shows a plugin another plugin's groups only when …"; `plugin-slot.test.ts`: "refuses a route needing an ability no group gives, and another plugin's ability unless …" |
| A removed member keeping access with an old session | Memberships read on every request | `plugin-visitor-groups.test.ts`: "refuses a removed member at once, with the session they still have"; e2e `visitor-groups.spec.ts` |
| An update quietly adding a powerful group or ability | A line each on the consent; a new line asks again | `packages.test.ts`: "asks again when an update adds a visitor group, an ability of one, or widens what a group assigns …"; `plugin-slot.test.ts`: "lists the groups on the consent, …" |
| A manifest with prototype names, unknown keys or oversized lists | Short names, own entries, unknown keys refused, limits | `plugin-slot.test.ts`: "refuses prototype names, unknown keys, malformed parts and oversized lists", "refuses includes of an unknown group, of itself, and includes in a cycle" |
| Giving a group that gives groups without the admins knowing | Audited; an alert | `groups.test.ts`: "raises a security alert when a group that assigns others is given, …"; `alerts.test.ts`: "raises the visitor-groups rule …" |
| An editor, custom role or plugin giving groups in the admin | `visitors.groups` is the admin's alone | `groups.test.ts`: "lets admins only give and take groups: a permission no custom role and no plugin can hold" |
| Squatting an address to inherit a group given to it | Groups go to confirmed accounts | `groups.test.ts`: "gives a scoped group only for a row of its scope table, …, to a confirmed account, once" |
| A visitor's groups kept after they asked to be forgotten | Registered personal data | `groups.test.ts`: "is personal data: found, exported to the visitor, erased, and gone with the account" |
| An untrusted plugin asking for groups | Not one of its parts | `plugin-slot.test.ts`: "is no part of an uploaded plugin, …" |
| A burst of requests passing a visitor limit after Redis restarts, once counters live there | Per-visitor and per-IP limits stay; what a restart resets is in [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) | to be built |

## Consequences
- Plugins build "my orders", "my bookings" and staff screens on SHADE's own sign-in, and layered access by declaring it;
  core's tests cover the checks once for every plugin. The appointments plugin is the first user of groups (locations,
  `staff`, `manager`, a staff block on the site).
- Each visitor route of a plugin with groups costs one indexed query.
- An installed plugin whose public route has no rate limit, or one counted per token, does not load.
- The plugins guide, "Build a client plugin", the frameworks guides (sign-in through visitor accounts) and the admin
  guide's Visitors page describe this.
- The architecture map lets the plugin manager use the visitors part. The SDK's contract names `PluginVisitorGroup`,
  `PluginVisitorGroupDefinition` and `PluginVisitorGroups` ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).

## What this is not
- Not multi-tenant: one instance serves one client's system; scopes are places inside it, not separate customers.
- Not a replacement for editor roles: people who work in the admin are editors with a role or custom role
  ([0006](0006-accounts-roles-and-permissions.md)).
- Not single sign-on: visitors sign in with email and password. SSO for a client's staff is a later decision, through
  Better Auth's reviewed plugins ([0006](0006-accounts-roles-and-permissions.md)).
- Not a sandbox: a trusted plugin that queries without `ownedBy` or `inScope`, or writes `visitor_memberships` with its
  own SQL, can do what it likes. Core makes the safe path the easy one and checks the route; the plugin's own queries
  are its author's responsibility. The consent lists what the manifest declares, not everything code with full access
  could do.

## Revisit when
- A client needs SSO for its staff, or separate organisations with their own data in one install.
- A system needs more than one scope dimension, or groups across plugins that `shares` doesn't cover.
- Membership queries show up in response times or the error log.
