# 0070 — Visitor groups, declared by plugins and enforced by core

**Status: Proposed** (October 2026). Step 9 of the platform plan (`docs/platform-plan-2026-10-18.md`), recorded
before it is built. It amends 0053.

## Context
SHADE is a base for client systems: a client gets a plugin for what their business does and a frontend of their own,
and SHADE brings sign-in, sessions, rate limits, the audit log, the error log and the admin, so the client's
developers build only what the system is for. Most such systems have people with different jobs on the frontend: a
customer books, the staff of one location see that location's bookings, a manager adds staff. Visitor accounts (0016)
and plugin routes for signed-in visitors (0053) cover only the first: a visitor is signed in or not, and sees their own
rows (`ownedBy`). 0053 says so on purpose: "a visitor holds no permissions".

Without groups in core, every plugin that needs "staff" or "manager" builds its own check: a role column, a
membership table, a query that filters by it. Each is a new place to get access control wrong, the part of custom
software hardest to get right, and nothing in core can see or audit it.

Editors are not the answer for these people. Editors and admins run SHADE: they sign in to the admin, with roles and
permissions (0016, 0036). The people using a client's system sign in on the client's frontend, with a separate auth
instance, cookie and tables (0016, 0053), and must never reach the admin. A client's own office staff can be editors
with a custom role when the admin is where they work; visitor groups are for people who work in the client's system
on its frontend.

This is a system inside a system, so its limits are part of the decision: it is for internal and small to medium
systems, the market SHADE is for (0043), not for multi-tenant software sold to many organisations.

## Decision
1. **A plugin declares its visitor groups** in its manifest, with the abilities each one gives:

   ```ts
   visitorGroups: {
     customer: { abilities: ['bookings.own'] },
     staff: { includes: ['customer'], abilities: ['bookings.read', 'bookings.manage'], scoped: true },
     manager: { includes: ['staff'], abilities: ['staff.assign'], assigns: ['staff', 'customer'], scoped: true }
   }
   ```

   - Names are the plugin's own: core stores them as `<plugin>:<group>` and abilities as `<plugin>.<ability>`, so
     two plugins never share a name. A group or ability name is checked like other manifest names (lowercase,
     letters, digits and dashes, never a prototype member).
   - `includes` makes the layers: a manager has everything a staff member has. Includes form no cycle and stay
     inside the plugin; the loader refuses a manifest that breaks either rule.
   - The groups, their abilities and who may assign them are part of the signed manifest and listed on the install
     consent. An update that adds a group or an ability, or widens `assigns`, asks again (security rule 2).
2. **Core keeps the memberships.** A core table, `visitor_memberships`: visitor (`on delete cascade`), group, an
   optional scope, who gave it and when. The visitors part owns it; privacy's export and erase include it.
3. **One optional scope.** A group with `scoped: true` is given for one scope value, the id of a row in one of the
   plugin's own tables (a location, a team), named in the manifest (`scope: 'locations'`). There is no other
   nesting: no groups of groups across plugins, no per-row permission lists, no policy language.
4. **Core checks before the plugin's code runs.** A visitor route declares what it needs:
   `auth: { visitor: 'bookings.manage' }`. The dispatcher reads the session (0053), then the visitor's memberships,
   and answers 403 unless one of them gives the ability. The handler gets `request.visitor` with its groups and
   scopes. For rows, the SDK gains `inScope(column, visitor, ability)`, like `ownedBy`: the where-clause for "rows in
   a scope where this visitor has this ability", which throws without a visitor instead of matching every row.
   Memberships are read on every request, never kept in the session cookie, so taking a group away takes effect at
   once.
5. **Who gives groups.**
   - Admins can give and take every plugin's groups, on the visitor's screen in the admin, in line with 0055's
     "only admins do anything plugin-related". This needs a new permission, `visitors.groups`.
   - A plugin may let visitors give groups through `assigns`: a manager may give or take `staff` and `customer`, only
     in the scopes where they are a manager themselves, never a group that includes their own, never another
     plugin's. Core enforces these rules in one SDK call (`assignVisitorGroup`); a plugin cannot give a group any
     other way.
   - Every change is audited (who, which visitor, which group and scope). Giving a group that `assigns` others
     raises a security alert (0054), as an admin role change does.
6. **Plugins stay apart.** A plugin reads and gives only its own groups. A plugin that requires another (step 5's
   `requires`) may check the other plugin's groups only when that plugin marks them `shared`, as with shared
   collections (0055, step 5); the consent names both plugins.
7. **Visitor abilities are not permissions.** They live in their own namespace, are checked only on visitor routes,
   and never reach `can()`, the admin, the admin API or an API token. A visitor stays no actor (`ctx.actor` is null);
   a plugin's own writes still run as the plugin with its grants (0055).

## What this is not
- Not multi-tenant: one SHADE install serves one client's system. Scopes are places inside that system, not
  separate customers with their own data walls.
- Not single sign-on: visitors sign in with SHADE's visitor accounts (email and password, 0016, 0069). SSO for a
  client's staff is a later decision, through Better Auth's reviewed plugins (0069).
- Not a replacement for editor roles: what happens in the admin stays with roles and permissions (0036).
- Not a sandbox: a trusted plugin that queries without `inScope` or `ownedBy` can read what it likes, as 0053 already
  says; core makes the safe path the easy one and checks the route, and the plugin's own queries are its author's
  responsibility (plan rule 4).

## Earlier decisions and what changes
- **0053**, point 1: "a visitor holds no permissions" stays true for SHADE's permissions; a visitor may now hold
  abilities a plugin declares, checked by core on visitor routes. `PluginRoute.auth` gains `{ visitor: <ability> }`
  beside `'visitor'`. Point 2's SDK gains `inScope`. 0053 itself gets only its Status line and note.
- **0055**: unchanged in substance; the consent lists the groups and abilities beside the grants, and the rule that
  only admins act on plugins covers giving groups in the admin.
- **0036**: one new permission, `visitors.groups`, in the default admin role.
- **0016**, **0069**: unchanged. Better Auth still only signs visitors in; groups are SHADE's, as 0069 says
  permissions are.
- **0026**, **0019**: memberships are personal data, kept while the account exists and erased with it.

## Consequences
- A client plugin gets layered access on the frontend by declaring it, and core's tests cover the checks once for
  every plugin.
- Each visitor route with an ability costs one extra query (the memberships, by visitor id, indexed).
- The appointments plugin is the first user: staff manage bookings at their location, customers see their own.
- The plugins guide and "Build a client plugin" (step 5) gain a section on groups.

## Threat model (to prove when built)
| An attacker tries | What stops it |
| --- | --- |
| A visitor calling a staff route without the group | Core answers 403 before the handler runs |
| A staff member of location A reading location B | `inScope` with the scope of the membership; the route's ability alone is not enough |
| A manager making themselves or others a manager, or giving another plugin's group | `assignVisitorGroup` refuses a group that includes the giver's own, outside `assigns`, outside their scope, or of another plugin |
| A plugin giving groups some other way (writing the table) | The table is core's; the SDK has no write path but `assignVisitorGroup`; the architecture test keeps the table to the visitors part |
| A plugin reading another plugin's groups | Only its own, or another's marked `shared` through `requires` |
| A removed member keeping access with an old session | Memberships are read on every request |
| An update quietly adding a powerful group | Groups, abilities and `assigns` are signed and on the consent; widening asks again |
| A visitor's abilities reaching the admin | Separate namespace, never in `can()`; visitor sessions never reach the admin (0053) |
| Squatting an address to inherit a group given to it | Groups are given to accounts, not addresses; confirmation needs the account's password (0069) |

## Revisit when
- A client needs SSO for its staff, or separate organisations with their own data in one install.
- A system needs more than one scope dimension, or groups across plugins that aren't covered by `shared`.
- Visitor counts or memberships grow large enough that one membership query per request shows up in the error log or
  response times.
