# 0050 — One permission model: principals, roles of grants, ceilings by action class

**Status: Accepted** (15 November 2026). Not built yet: points 1 to 10 are to be built. Batch P1 of the 0049 plan (shade-workspace:
plans/core-boundary-batches-2026-11-15.md); built before phase E, so the payments, forms, editorial and import plugins
are written against it. It would amend [0006](0006-accounts-roles-and-permissions.md),
[0008](0008-one-capabilities-declaration.md) point 2 (`uses`), [0011](0011-visitors-routes-and-groups.md) (user roles,
in shape only) and [0022](0022-what-each-editor-role-may-change.md) (how its roles are named).

## Context
Who may do what is decided in 19 places today (read in the code on 15 November 2026):
- **Grants:** built-in role grants (`ROLE_PERMISSIONS`, extended by `registerActions` and a collection's `access`, kept in
  memory); custom roles (`custom_roles.actions`); plugin team roles with `required`, `declared` and `manages`
  (`custom_roles` rows, `features/team/server/scope.ts`); a plugin's `uses` (`pluginGrants`, in memory); a program's
  `uses` (`api_tokens.actions` of its token, independent of its owner's role); the system actor (`SYSTEM_ACTIONS`).
- **Narrowing a role:** field rules (`custom_roles.field_rules`) and entry limits with team groups
  (`custom_roles.entry_limits`, `team_groups`, `team_group_members`, `entry_groups`), both only for editors with a
  custom role, resolved in `kernel/permissions.ts` and enforced in the entry services.
- **Tokens:** six kinds, each with its own flag or column: `read` (`readOnly`), `build` (`readOnly` + `build`), `data`
  (`grants` per collection), `automation` (`actions`, intersected with the owner's role at run time), `mcp` (an `ai`
  owner, the MCP gate), `program` (see grants).
- **Hard ceilings, as seven separate lists:** admin-only actions and prefixes (`isAdminOnly`), plugin-forbidden ones
  (`isForbiddenToPlugins`, a superset of the first), an exception list for MCP-forbidden actions a plugin may hold
  (`PLUGIN_GRANTABLE_MCP_FORBIDDEN`, read by no check), MCP-forbidden actions (30 plus a pattern), automation-forbidden
  ones (mostly a subset of the admin list, but not of what an admin token can reach), `SYSTEM_ACTIONS` and the system
  collection verbs. They overlap without one source.
- **Outside actions:** user roles and abilities (`user_memberships`, `inScope`, `canGive`; 0011); the website
  plugin's editor roles and node locks (0022); capabilities with consent, optional switches and trust
  (`plugin_capabilities`, `allowedFor`, `trustProblems`); hard-coded role checks (`assertSignedIn`, `assertInPerson`,
  AI special cases such as alt text only); the plugin and feature switches; the maintenance gate; origin and the
  session/token split.

`can()` (`kernel/permissions.ts`) walks nine branches in order, one per kind of actor or token. Each new feature has
had to pick which lists its actions go on, and the four new official plugins of 0049 would add more.

## Decision
1. **Principals.** Everything that acts is one of six principal kinds: **member** (a team member, person or `ai`
   account), **token** (always of a member), **plugin** (a plugin acting as itself), **program** (an approved client
   program), **system** (core's unattended work) and **user** (a visitor with an account). Each request or job has
   exactly one principal; `forPlugin` keeps the caller's, `asPlugin` uses the plugin's, as today.
2. **A grant** is an action, optionally with **conditions**. Two conditions exist, for collection actions only:
   - `fields`: per top-level field, `read` or `hidden` (today's field rules);
   - `entries`: `own` or `group`, for update, delete and publish (today's entry limits; groups stay team groups).

   A condition only narrows. Plugins' own actions may carry the `entries` condition on their own tables through the
   SDK (point 8).
3. **A role is a named set of grants.** Built-in roles (`admin`, `editor`, `ai`), custom roles and plugin team roles
   become one thing with an origin (`core`, `admin`, `plugin:<name>`). A plugin role may only hold that plugin's
   actions; `required` and `declared` stay as attributes. `manages` becomes a grant: `team.roles.give` with the
   condition `roles: [...]`, so "who may hand out which role" is one grant like any other. A member holds one role,
   as today.
4. **Ceilings come from the action, not from lists.** Every action is registered with **classes**, declared where the
   action is declared (core features, collections, plugins through `permissions.actions`):
   - `admin`: only roles of origin `core` may hold it (today's admin-only list);
   - `in-person`: needs a signed-in person, never a token (today's automation list plus `assertInPerson`);
   - `reauth`: also needs a fresh second factor (backup download, exports, approvals; `confirmIdentity`);
   - `never-plugin`: never in a plugin's or program's grants (today's plugin-forbidden list);
   - `never-ai`: never for an `ai` member or MCP (today's MCP-forbidden list; publish and delete of every collection).

   One table, `CEILINGS`, says which classes each principal kind may hold. The seven lists become this table and the
   classes on each action; a test fails when an action has no classes decided.
5. **Tokens are their member's grants intersected with the token's own.** A token stores its own grant set (a list of
   actions, with collection grants as actions) and its **surface** (which API accepts it: content, data, admin, MCP).
   The six kinds stay as stored names and become presets: `read` = every `*.read` on the content surface; `build` =
   `read` plus `build.report`; `data` = chosen collection grants on the data surface; `automation` = chosen actions on
   the admin surface, never `in-person`; `mcp` = the `ai` member's grants on the MCP surface. At run time a token holds
   what both its member and its own set allow, so a demoted member's tokens shrink at once (as automation tokens do
   today, now for all kinds).
6. **Plugins, programs and the system hold grants directly.** A plugin's `uses` and a program's declared uses are their
   grant sets, under the `plugin` and `program` ceilings. The system principal's grant set is `SYSTEM_ACTIONS` with
   read on every collection, as today. A program stays its own principal, not its approving admin's token, as decided
   for client programs (0002 point 14); its token only carries the principal.
7. **One decision function.** `decide(principal, action, target?)` replaces the branches of `can()` and returns
   `allowed`, or `refused` with a reason: `switched-off` (plugin, feature, maintenance), `ceiling` (the class),
   `not-granted`, or `condition` (field or entry). It checks in that order. `can()` and `assertCan` become thin
   wrappers; `canOnEntry` passes the entry as target. The reason feeds the refusal messages, the refusal counters and
   a "why can't I" line on the Roles screen.
8. **What new plugins build on.** A plugin declares its actions with classes (`permissions.actions`), default grants
   for `editor` and `ai` (`permissions.grants`), its team roles (`permissions.roles`), and calls `assertCan(ctx,
   action, { entry })`. Entries of collections get field and entry conditions applied by the entry services, so a
   plugin that saves through the SDK needs nothing more. For its own tables, `conditionsOf(ctx, action)` returns the
   `entries` condition as a filter (own, group) for its queries. In particular:
   - **payments:** `payments.refund` and `payments.read` with classes; commerce's refund keeps calling it as the
     member who pressed Refund;
   - **forms:** submissions as the plugin's own table; `forms.submissions.read` can carry the `entries` condition
     (submissions of forms the member's group owns);
   - **editorial:** "submit for review" stays implicit (update without publish); approving is the publish grant with
     its `entries` condition; schedules re-check the scheduling member's grants when they run, as today;
   - **import:** runs as the member who started it, each row through `decide` like a save.
9. **What stays apart.**
   - **Users' abilities** keep their own namespace (0011: abilities and actions never cross), but take the same shape:
     a user role is a named set of ability grants with one condition, `scope`; `canGive` is the grant
     `users.roles.give` with `roles: [...]`, as `manages` is for the team.
   - **Capabilities** (0008) decide what a plugin's code may reach (network, files, queue…), not which data
     operations it may perform. They stay a separate layer; batch B4 makes trust one property of a capability.
   - **The website plugin's editor roles** (0022) stay: designer and builder are its actions
     (`website.pages.design`, `website.pages.build`); node locks are data inside the tree, not permissions.
   - Origin checks, rate limits and the session/token split stay request protection, not permissions.
10. **Stored names.** `custom_roles.actions`, `field_rules` and `entry_limits` merge into one `grants` column (a
    hand-written migration, tested on data); `api_tokens.kind`, `grants` and `actions` keep their names, with
    `actions` holding the token's own set; built-in roles stay code. Audit action names do not change.

## Rejected alternatives
- **A policy engine** (OPA, Cedar, Casbin): a dependency and a policy language between a developer and the rules,
  for a model this small.
- **Relationship-based access** (Zanzibar style): entries already belong to a creator and groups; a tuple store would
  be a second source of truth beside Postgres rows.
- **Several roles per member:** simpler to explain with one; a custom role can include what another holds.
- **Users' abilities in the same namespace as actions:** 0011 keeps them apart so a visitor can never hold an admin
  action by mistake.
- **Keeping the lists and documenting them:** each new plugin would still choose lists by hand, and the overlaps
  (an admin's automation token reaching `settings.update`) stay accidents.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| An action registered without a ceiling class reaches plugins, tokens or AI | Registration refuses an action without decided classes | (to be built) a test over every registered action |
| The migration widens a custom role | Rows are converted one to one; the access sweep runs before and after | (to be built) a migration test on data, and the existing access sweep (`apps/api/test/sweep`) |
| A token outlives its member's demotion | Token grants are intersected with the member's at every request | (to be built) a test: demote the member, the token loses the action |
| A plugin role grants a core action | Plugin roles may only hold the plugin's own actions | `teamRoleProblems` today; (to be built) the same rule on the unified roles |
| `manages` lets a member hand out a role above their own | `team.roles.give` only names roles of the same plugin and never `admin` | (to be built) a scope test |
| AI publishes | `never-ai` on publish and delete of every collection, in the ceiling, not in a tool list | (to be built) a publishing test (also 0049's threat model) |

## Consequences
- `can()` becomes one function with one order; the seven lists become one table and a class per action.
- Every token kind narrows with its member, not only automation tokens.
- Custom roles, plugin roles and built-in roles show on one Roles screen with the same editor.
- The four new plugins declare actions, classes, default grants and roles, and use `assertCan` and `conditionsOf`;
  nothing in them depends on a token kind or a list.
- A small change for admins: field rules and entry limits are shown as conditions on the collection's grants.

## Revisit when
- A client needs a member with two roles at once.
- A plugin needs a condition other than fields, entries or scope.
- Users need an ability that also needs an admin action (it would cross 0011's line).

## History
- 15 November 2026: proposed (batch P1 of the 0049 plan), from a reading of the code at workspace `e8dffef`.
- 15 November 2026: accepted by Dimitri.
