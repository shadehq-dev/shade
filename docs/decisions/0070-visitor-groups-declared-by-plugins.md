# 0070 — Visitor groups, declared by plugins and enforced by core

**Status: Accepted** (20 October 2026, by Dimitri on the Open Calls page, after it was built and merged). Step 9 of the platform plan (`docs/platform-plan-2026-10-18.md`), built while
step 7 is (Dimitri, 20 October 2026). It amends 0053, 0036 and 0055. Becomes Accepted when the step lands.

## Context
SHADE is a base for client systems: a client gets a plugin for what their business does and a frontend of their own,
and SHADE brings sign-in, sessions, rate limits, the audit log, the error log and the admin, so the client's
developers build only what the system is for. Most such systems have people with different jobs on the frontend: a
customer books, the staff of one location see that location's bookings, a manager adds staff. Visitor accounts (0016)
and plugin routes for signed-in visitors (0053) covered only the first: a visitor was signed in or not, and saw their
own rows (`ownedBy`). 0053 said so on purpose: "a visitor holds no permissions".

Without groups in core, every plugin that needs "staff" or "manager" builds its own check: a role column, a
membership table, a query that filters by it. Each is a new place to get access control wrong, the part of custom
software hardest to get right, and nothing in core can see or audit it.

Editors are not the answer for these people. Editors and admins run SHADE: they sign in to the admin, with roles and
permissions (0016, 0036). The people using a client's system sign in on the client's frontend, with a separate auth
instance, cookie and tables (0016, 0053), and must never reach the admin. A client's own office staff can be editors
with a custom role when the admin is where they work; visitor groups are for people who work in the client's system
on its frontend.

This is a system inside a system, so its limits are part of the decision: it is for internal tools of small and medium
companies, the market SHADE is for (0043; Dimitri, 19 October 2026), not for multi-tenant software sold to many
organisations.

## Decision
1. **A plugin declares its visitor groups** in its manifest (`visitorGroups`, a part of the visitors feature's slot),
   with the abilities each one gives:

   ```ts
   visitorGroups: {
     customer: { abilities: ['bookings.own'] },
     staff: { includes: ['customer'], abilities: ['bookings.read', 'bookings.manage'], scope: 'locations' },
     manager: { includes: ['staff'], abilities: ['staff.assign'], assigns: ['staff'], scope: 'locations' }
   }
   ```

   - Names are the plugin's own: core stores a group as `<plugin>:<group>` and shows abilities as
     `<plugin>.<ability>`, so two plugins never share a name. A group's name is a short key (lowercase letters,
     digits and dashes, at most 60 characters), an ability's short keys joined by dots (`bookings.read`); neither is
     ever a prototype member (`constructor`), and the loader finds only a group's own entries. A group has only
     `abilities`, `includes`, `scope` and `assigns`; anything else is refused, never ignored. At most 50 groups, 100
     abilities per group and 50 names in `includes` or `assigns`, so a manifest cannot make the loader, the consent
     or a request do endless work.
   - `includes` makes the layers: a manager has everything a staff member has. Includes name only the plugin's own
     groups and form no cycle; the loader refuses a manifest that breaks either rule, naming the groups.
   - `assigns` names the groups a group's members may give and take. Only groups below it: groups it includes,
     directly or through others, never itself, a group beside it or one above it. A group with a scope assigns only
     groups with the same scope (its members give them in their own scope); a group without one may assign any of
     the groups below it, in any scope.
   - One ability, one scope table: groups given per different tables never include each other, and no ability is
     given by groups per two tables (a group without a scope may give it too). `inScope` reads a membership's scope
     as an id of the column it is given, so a team's id is never read as a location's.
   - The groups, their scopes, their abilities (with those of the groups they include) and what they assign are in the
     package's signed abilities list (`visitorGroups`, one line each: `staff`, `staff per locations`,
     `staff: bookings.read`, `manager assigns staff`; a group without a scope is `customer everywhere`), and listed on
     the install consent, in English and Dutch. An update that adds a group, an ability (its own or through
     `includes`), changes or removes a scope (a group without one applies everywhere), or widens `assigns` has a new
     line, so it asks again (security rule 2); taking an ability, a group or an assign away asks nothing. At the API's start a package whose
     manifest declares a line its signed list does not is left out (`unlistedAbilities`, 0053). Visitor routes are
     listed with the ability they need (`GET /bookings (bookings.read)`).
   - Uploaded plugins (0034) have no groups and no ability routes (platform plan rule 3).
2. **Core keeps the memberships.** A core table, `visitor_memberships` (migration `0007_visitors_memberships`): the
   visitor (`on delete cascade`), the group (`<plugin>:<group>`), an optional scope with the name of the table it is a
   row of (`scope_table`, both or neither), who gave it (an admin, `given_by_user`, or a visitor, `given_by_visitor`;
   set null when that account goes) and when; one row per visitor, group and scope. The visitors part owns it and registers it with privacy (`visitor-groups`): found, exported to the
   visitor, erased. Uninstalling a plugin backs its memberships up with its data and removes them, so a reinstalled
   plugin's groups start empty.
3. **One optional scope.** A group with `scope: 'locations'` is given for one row of the plugin's own table
   `<plugin>_locations` (a location, a team), which must be in its `db.tables` and have an `id` column; the scope is
   that row's id, checked to exist when a group is given. There is no other nesting: no groups of groups across
   plugins, no per-row permission lists, no policy language. A membership counts only while it fits its group as
   the plugin declares it now: a scope of the same table for a scoped group, none for a group without one. One given
   before an update added a scope, changed its table or removed it gives nothing (routes, `inScope`, `assigns`), so
   an update never widens what existing members may do; the admin sees it marked as changed by the plugin, and takes
   it or gives the group again.
4. **Core checks before the plugin's code runs.** A visitor route declares what it needs:
   `auth: { visitor: 'bookings.manage' }` (only that key). The dispatcher reads the session (0053, 401 without one),
   then the visitor's memberships (`visitorGroupsFor`), and answers 403 unless one of them gives the ability; a route
   whose ability it cannot read (`{ visitor: 123 }`, which the loader refuses) answers 403 too, never as a plain
   visitor route. The
   handler gets `request.visitor.groups`: each group the plugin can see, with its scope and every ability it gives.
   Memberships are read on every request of a visitor route (one indexed query, only for plugins that have groups or
   require one that shares them), never kept in the session cookie, so taking a group away counts at once. For rows,
   the SDK gains `inScope(column, visitor, ability)`, beside `ownedBy`: the where-clause for "rows in a scope where
   this visitor has this ability". Only memberships with a scope count: a group without one gives its abilities on
   routes, never rows through `inScope`. It throws UNAUTHORIZED without a visitor instead of matching every row, and
   matches nothing when the visitor has no such membership; on a uuid column a scope that is no uuid matches nothing
   instead of failing the query.
5. **Who gives groups.**
   - Admins give and take every loaded plugin's groups, on the visitor's screen in the admin (Visitors, *Groups*),
     with the new permission `visitors.groups`: in the admin role, never part of a custom role (like `private.read`),
     never grantable to a plugin's `uses`, never reachable over MCP. A group whose members give groups says so before
     it is given. Groups go only to accounts with a confirmed address. API: `GET /api/visitors/groups`,
     `GET|POST /api/visitors/:id/groups`, `DELETE /api/visitors/:id/groups/:membership`.
   - A plugin lets visitors give groups only through `assigns`, in one SDK call, `assignVisitorGroup(ctx, by, change)`:
     `by` is the route's `request.visitor`, `change` names the account (`{ id }` or `{ email }`), the group, its
     scope and whether to take it. Core reads the giver's memberships now, never what the plugin hands over, and
     refuses (FORBIDDEN) a group of another plugin (shared or not), one none of the giver's groups of this plugin
     assigns (so also every group of a plugin without `assigns`), a scope where the giver is not in that group (unless
     their group has no scope), and the giver's own groups; an unknown or unconfirmed account is NOT_FOUND, a scope
     that is no row of the scope table VALIDATION. It works only with the context SHADE made for a visitor route's
     request (as `actAsPlugin`), as the visitor who called it: the dispatcher records that visitor on the context
     (`bindRequestVisitor`), and a `by` naming anyone else is FORBIDDEN. So a plugin's job, a public or session
     route, or an id taken from a request body never gives a group. The giver's memberships are read locked
     (`FOR SHARE`) until the change is written, so an admin taking the giver's group meanwhile either waits for it or
     wins.
   - A manager learns whether an address has a confirmed account (NOT_FOUND otherwise). Accepted: managers are the
     client's own trusted staff, and in an internal tool who works there is no secret among them.
   - Every change is audited as `visitors.groups`: the visitor (target), the group, the scope, give or take, and who
     (the admin as actor, or the plugin as actor with the giving visitor in the entry). Giving a group that assigns
     others raises a security alert (0054), a rule of its own (`visitor-groups`, switched like the others), as an
     admin role change does.
6. **Plugins stay apart.** A plugin reads and gives only its own groups. A plugin that requires another (step 5's
   `requires`) may check the abilities of the other plugin's groups that plugin marks `shared`
   (`shares: { visitorGroups: ['staff'] }`, 0057 point 8), named `<plugin>:<ability>` on its routes and in `inScope`
   (`auth: { visitor: 'appointments:bookings.read' }`); `request.visitor.groups` holds those groups as
   `<plugin>:<group>`. It never gives them. The loader refuses an ability of a plugin it does not require, or one no
   shared group gives; at the API's start such a plugin is left out (`withRequirementsMet`), so an update of the
   other plugin that shares less never stops the instance. The provider's consent lists what it shares
   (`sharedVisitorGroups`); the consumer's lists its routes with the other plugin's ability, and the plugins it
   builds on.
7. **Visitor abilities are not permissions.** They live in their own namespace, are checked only on visitor routes and
   by `inScope`, and never reach `can()`, the admin, the admin API or an API token. A visitor stays no actor:
   `ctx.actor` is the plugin's own (0055), and a plugin's writes still run as the plugin with its grants.

## What this is not
- Not multi-tenant: one SHADE install serves one client's system. Scopes are places inside that system, not
  separate customers with their own data walls.
- Not single sign-on: visitors sign in with SHADE's visitor accounts (email and password, 0016, 0069). SSO for a
  client's staff is a later decision, through Better Auth's reviewed plugins (0069).
- Not a replacement for editor roles: what happens in the admin stays with roles and permissions (0036).
- Not a sandbox: a trusted plugin that queries without `inScope` or `ownedBy` can read what it likes, as 0053 already
  says; core makes the safe path the easy one and checks the route, and the plugin's own queries are its author's
  responsibility (plan rule 4). A trusted plugin could also write `visitor_memberships` with raw SQL; the SDK offers
  no way to, and the plugins guide says so.

## Earlier decisions and what changes
- **0053**, point 1: "a visitor holds no permissions" stays true for SHADE's permissions; a visitor may now hold
  abilities a plugin declares, checked by core on visitor routes. `PluginRoute.auth` gains `{ visitor: <ability> }`
  beside `'visitor'`, and `request.visitor` gains `groups`. Point 2's SDK gains `inScope`; point 5's signed abilities
  gain `visitorGroups` and `sharedVisitorGroups`. 0053 itself gets only its Status line and note.
- **0055**: unchanged in substance; the consent lists the groups and abilities beside the grants, and the rule that
  only admins act on plugins covers giving groups in the admin.
- **0036**: one new permission, `visitors.groups`, in the admin role and never in a custom role.
- **0057**, point 8: `shares.visitorGroups` is built as it describes. The SDK's contract gains `inScope`,
  `assignVisitorGroup`, `PluginVisitorGroup`, `PluginVisitorGroupDefinition`, `PluginVisitorGroups` and the manifest
  part `visitorGroups`.
- **0054**: one more alert rule, `visitor-groups`.
- **0016**, **0069**: unchanged. Better Auth still only signs visitors in; groups are SHADE's, as 0069 says
  permissions are.
- **0026**, **0019**: memberships are personal data, kept while the account exists and erased with it.

## Consequences
- A client plugin gets layered access on the frontend by declaring it, and core's tests cover the checks once for
  every plugin.
- Each visitor route of a plugin with groups costs one extra query (the memberships, by visitor id, indexed).
- The appointments plugin is the first user: the business's locations (an admin tab), `staff` (see and cancel the
  appointments of their location) and `manager` (also give and take `staff` there), and a staff block on the site.
- The architecture map lets plugin-manager use visitors (backing up and removing a plugin's memberships).
- A membership whose scope row is deleted stays, and matches no row; the admin sees it and can take it.
- The plugins guide and "Build a client plugin" gain a section on groups; the admin guide's Visitors page shows
  giving them.

## Decided while building (for Dimitri)
Choices made the safer way, open to change:
- `scope: '<table>'` instead of the earlier `scoped: true` with the table named elsewhere: one key says both.
- `assigns` may name only groups the group includes, so "below" is what `includes` says; a group beside it can't be
  assigned.
- Groups are given only to accounts with a confirmed address, by admins too, and a visitor never changes their own.
- `inScope` ignores memberships without a scope (deny by default); an "every location" group would be a group without
  a scope that the plugin checks itself.
- A membership that no longer fits its group's scope (an update added, changed or removed it) gives nothing until an
  admin gives the group again, rather than being moved over: the old scope may mean nothing in the new table.
- Groups per different tables may not include each other or share an ability, rather than `inScope` taking a table.
- `assignVisitorGroup` keeps its `by` argument (the SDK's contract) but accepts only the request's own visitor.
- There is no SDK call to list who is in a group (a manager's list of their staff): plugins don't read the table.

## Threat model
| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| A visitor calling a staff route without the group | Core answers 403 before the handler runs; 401 still comes first without a session | `apps/api/src/routes/plugin-visitor-groups.test.ts`: "answers 403 before the handler to a visitor without the group, and lets a member in"; e2e `visitor-groups.spec.ts`; appointments `e2e/site/staff.spec.ts`: "without signing in, or without a group, …" |
| A staff member of location A reading location B | `inScope` with the scopes of the memberships that give the ability; the route's ability alone is not enough | `plugin-visitor-groups.test.ts`: "keeps a helper of one place to that place’s rows (inScope) …"; `features/visitors/server/groups.test.ts`: "narrows rows to the scopes …"; appointments `service.test.ts`: "shows staff the appointments of their own location only, …", `staff.spec.ts`: "a staff member sees and cancels the appointments of their own location only" |
| A manager making themselves or others a manager, giving staff elsewhere, or giving another plugin's group | `assignVisitorGroup` refuses a group not in a giver's group's `assigns` (never at their level or above: the loader keeps `assigns` below), outside their scope, of another plugin, or their own groups | `plugin-visitor-groups.test.ts`: "lets a keeper give the helper group in their own place only, never their own level, another plugin’s group or to themselves"; `groups.test.ts`: "lets a keeper give and take …"; `plugin-slot.test.ts`: "refuses assigns of a group at the same level or above, …"; appointments `service.test.ts`: "lets a manager give and take the staff group in their own location only, …", `staff.spec.ts`: "a manager …" |
| A plugin without `assigns` giving groups, or giving them some other way | `assignVisitorGroup` is the SDK's only write path and refuses a group no giver's group assigns, without a visitor, or with a context SHADE did not make; the table is core's, outside the SDK | `plugin-visitor-groups.test.ts`: "refuses a plugin without assigns giving groups, its own or another plugin’s"; `groups.test.ts`: "refuses giving groups through the SDK for a plugin without assigns, …"; `plugin-sdk/sdk.test.ts` (the SDK's names) |
| A plugin giving groups as a manager it did not get the request from: in a job, on a public or session route, or with a `by` from the request body | The dispatcher records the visitor on the request's context; `assignVisitorGroup` gives only as that visitor | `groups.test.ts`: "gives groups only as the signed-in visitor of the request: …"; `plugin-visitor-groups.test.ts`: "gives groups only as the visitor who called the route: …" |
| Another plugin's hook, run inside a plugin's visitor request, giving its own groups as that request's visitor | The dispatcher binds the visitor together with the plugin whose route it is; `requestVisitorOf` answers only for that plugin's context (`pluginOfContext`), so a hook called through `asPlugin` for another plugin gets no visitor | `groups.test.ts`: "never lets another plugin's hook, run inside a plugin's visitor request, give groups as that request's visitor" |
| A plugin's shipped code making a visitor route's context itself with the testing entry's `visitorRouteContext` (to give groups as any visitor) | A lint first: `shade-plugin build` refuses a plugin whose shipped code imports `@shadestack/plugin-sdk/testing` (or `test-database`) as written (quotes or a template literal): the server bundle's own files, and the site, shared and admin sources it ships; tests (`*.test.ts`), `e2e/` and helpers only tests import are never shipped. The backstop is the API's module hooks (`apps/api/src/plugin-hooks.mjs`): an installed package's `import()` of either entry fails whether it names the entry (however the name is put together) or reaches its file by a path (one built from a shared module's address, for example). A `require` made with `createRequire` gets past both (Node's async module hooks don't see it); that is left to the signed plugin's review (0040), as is anything else full-access code does | `plugin-sdk/tools/package.test.ts`: "refuses a plugin whose shipped code imports the SDK’s testing entry; its tests and e2e/ may (decision 0070)"; `plugin-modules.test.ts`: "never loads the SDK's testing entries for a package, however it names them (decision 0070)", including the path case |
| A manager giving staff while an admin takes their manager group | The giver's memberships are read `FOR SHARE` in the change's transaction | `groups.test.ts`: "makes a giver's group taken away while they give count: …" |
| An update giving a group a scope (or another table, or none), so existing members count everywhere or in the wrong rows | A membership keeps its scope table and counts only while it fits the group as declared now; a scope removed is a new consent line (`… everywhere`); groups per different tables never share an ability | `groups.test.ts`: "counts a membership only while it fits its group's scope as declared now: …", "matches no row for a scope that is no id of a uuid column, …"; `plugin-slot.test.ts`: "refuses groups per different tables that include each other or give one ability, …", "lists the groups on the consent, …" |
| A route whose ability core cannot read letting every signed-in visitor in | The dispatcher answers 403 for an ability route whose ability is not a name; the loader refuses such a route first | `plugin-visitor-groups.test.ts`: "closes a route whose ability SHADE cannot read, …" |
| A plugin reading another plugin's groups | Only its own, or the shared groups of a plugin it requires; refused at load otherwise, left out at start | `groups.test.ts`: "shows each plugin its own groups and the shared groups of the plugins it requires, never any other"; `plugin-visitor-groups.test.ts`: "shows a plugin another plugin’s groups only when …"; `plugin-slot.test.ts`: "refuses a route needing an ability no group gives, and another plugin's ability unless …" |
| A removed member keeping access with an old session | Memberships are read on every request, never kept in the session | `plugin-visitor-groups.test.ts`: "refuses a removed member at once, with the session they still have"; e2e `visitor-groups.spec.ts`; `staff.spec.ts`: "a manager … takes it back" |
| An update quietly adding a powerful group or ability | Groups, scopes, abilities and `assigns` are signed and on the consent, a line each; a new line asks again; a manifest that declares more than its signed list is left out at start | `plugin-manager/server/packages.test.ts`: "asks again when an update adds a visitor group, an ability of one, or widens what a group assigns (decision 0070)", "finds what the manifest can do that the signed list leaves out, …"; `plugin-slot.test.ts`: "lists the groups on the consent, …" |
| A manifest with prototype names, unknown keys or oversized lists (to confuse lookups or exhaust the loader) | Short names that are never prototype members, own entries only, unknown keys refused, limits on every list | `plugin-slot.test.ts`: "refuses prototype names, unknown keys, malformed parts and oversized lists", "refuses includes of an unknown group, of itself, and includes in a cycle" |
| Giving someone a group that gives groups without the admins knowing | Every change audited; giving a group with `assigns` raises a security alert | `groups.test.ts`: "lets admins only give and take groups …", "raises a security alert when a group that assigns others is given, …"; `features/errors/server/alerts.test.ts`: "raises the visitor-groups rule …" |
| An editor, a custom role or a plugin giving groups in the admin | `visitors.groups` is the admin's: never in a custom role, never in `uses`, never over MCP | `groups.test.ts`: "lets admins only give and take groups: a permission no custom role and no plugin can hold" |
| A visitor's abilities reaching the admin | Separate namespace, never in `can()`; visitor sessions never reach the admin (0053) | `plugin-visitor-routes.test.ts`: "never answers a visitor route on the admin mount …" |
| Squatting an address to inherit a group given to it | Groups are given to accounts with a confirmed address; confirming needs the account's password (0069) | `groups.test.ts`: "gives a scoped group only for a row of its scope table, …, to a confirmed account, once"; "lets a keeper give and take …" (an unconfirmed account) |
| A visitor's groups kept after they asked to be forgotten | Registered personal data, erased, and gone with the account | `groups.test.ts`: "is personal data: found, exported to the visitor, erased, and gone with the account" |
| An uploaded plugin asking for groups | Not a part an uploaded plugin may have; its routes stay public or session | `plugin-slot.test.ts`: "is no part of an uploaded plugin, …" |

## Revisit when
- A client needs SSO for its staff, or separate organisations with their own data in one install.
- A system needs more than one scope dimension, or groups across plugins that aren't covered by `shared`.
- Visitor counts or memberships grow large enough that one membership query per request shows up in the error log or
  response times.
