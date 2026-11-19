# 0050 — One permission model: principals, roles of grants, ceilings by action class

**Status: Accepted** (15 November 2026). Built (batch P1b, 16 and 17 November 2026): the classes, `CEILINGS` and
`decide()` (part 1), roles as grants (part 2), tokens (part 3), and the Roles screen with "why can't they", the SDK's
`conditionsOf` and `assertCan` with an entry, and the internal-tool starter (part 4). Batch P1 of the 0049
plan (shade-workspace: plans/core-boundary-batches-2026-11-15.md); built before phase C (Dimitri, 17 November 2026), so
the primitives and the payments, forms, editorial and import plugins are written against it. It would amend [0006](0006-accounts-roles-and-permissions.md),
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
  (`plugin_capabilities`, each capability's `untrusted`); hard-coded role checks (`assertSignedIn`, `assertInPerson`,
  AI special cases such as alt text only); the plugin and feature switches; the maintenance gate; origin and the
  session/token split.
- **Found later** (the mess review of 16 November 2026, section 3a): signing in again for one step (`confirmIdentity`:
  a backup's download, the instance and audit exports, approving a plugin package or a program); which collections a
  data token may never have (`pageCollections`, the site's pages); `ownedBy` for a user's own rows (0011); the
  published-only reader of a plugin's read models (`PUBLISHED_ONLY`); and `rebuild.request` with a branch of its own in
  `requestRebuild`. The first is the `reauth` class (point 4) on the actions every use of which signs in again, the step
  itself staying in `confirmIdentity`; the page collections are the data surface's rule (point 5); `ownedBy` stays with
  the users' abilities (point 9); the published-only reader is a plugin read model's scope, not a permission; and a
  team member's change asks for a rebuild without a grant (it rides on the change it made), while a plugin or program
  needs `rebuild.request` through `decide()`.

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
   - `admin`: only the `admin` role may hold it (today's admin-only list), and core's own work within its fixed set;
     never another team role (the built-in `editor` and `ai` included), a plugin or a program;
   - `in-person`: needs a signed-in person, never a token (today's automation list plus `assertInPerson`);
   - `reauth`: every use signs in again first (`confirmIdentity`: the backup download, the instance and audit exports),
     so no token, plugin or program holds it; approving a plugin package or a program is one step of `plugins.manage`
     and `programs.manage`, which keep `confirmIdentity` for that step;
   - `never-plugin`: never in a plugin's or program's grants (today's plugin-forbidden list);
   - `never-ai`: never for an `ai` member or MCP (today's MCP-forbidden list; publish and delete of every collection).

   One table, `CEILINGS`, says which classes each holder may never hold: the `admin` role none, any other team role
   `admin`, an `ai` member `admin` and `never-ai`, a token `in-person` and `reauth` (and its member's row too), a plugin
   and a program `admin`, `never-plugin`, `in-person` and `reauth`, core's own work none. The seven lists become this
   table and the classes on each action: core's in `CORE_ACTION_CLASSES` (`kernel/actions.ts`), a collection's from its
   verb (publish and delete are `never-ai`) and its definition's `classes` (the forms collection's `never-plugin` went with core's forms, batch E3a), a plugin's in
   `permissions.actions` (`{ '<action>': [<classes>] }`). The type refuses a core action without classes, the loader a
   plugin's, and a test checks that the classes give exactly what the lists gave.
5. **Tokens are their member's grants intersected with the token's own.** A token has its own grant set (a list of
   actions, with collection grants as actions) and a **surface** (which API accepts it: content, data, admin, MCP).
   The six kinds stay as stored names and become presets (`TOKEN_PRESETS`), so the surface follows from the kind and is
   not stored: `read` = every `*.read` on the content surface; `build` = `read` plus `build.report`; `data` = chosen
   collection grants on the data surface; `automation` = chosen actions on the admin surface, never `in-person`; `mcp`
   = the `ai` member's grants on the MCP surface; a program's token serves the content and data surfaces as its
   program (point 6). A member acting through a token carries `token: { kind, actions }` (the chosen actions of a data
   or automation token); at run time it holds what both its member's role and its own set allow, so a demoted member's
   tokens shrink at once. A route asks for a surface (`withToken('content')`), not for a kind.
6. **Plugins, programs and the system hold grants directly.** A plugin's `uses` and a program's declared uses are their
   grant sets, under the `plugin` and `program` ceilings. The system principal's grant set is `SYSTEM_ACTIONS` with
   read on every collection, as today. A program stays its own principal, not its approving admin's token, as decided
   for client programs (0002 point 14); its token only carries the principal.
7. **One decision function.** `decide(principal, action, target?)` replaces the branches of `can()` and returns
   `allowed`, or `refused` with a reason: `switched-off` (plugin, feature), `ceiling` (the class), `not-granted` (an
   unknown action too), or `condition` (field or entry). It checks in that order. Maintenance stays a request's check,
   before any service (`allowTeamMember`). `can()` and `assertCan` become thin
   wrappers; `canOnEntry` passes the entry as target. The reason feeds the refusal messages, the refusal's audit entry
   ([0019](0019-errors-alerts-and-security-testing.md) point 6) and a "why can't they" line on the Roles screen (`GET /api/roles/why`, for a member as they sign in).
8. **What new plugins build on.** A plugin declares its actions with classes (`permissions.actions`), default grants
   for `editor` and `ai` (`permissions.grants`), its team roles (`permissions.roles`), and calls `assertCan(actor,
   action, { entry, groups })` (the row's creator and groups, and the member's). Entries of collections get field and
   entry conditions applied by the entry services, so a plugin that saves through the SDK needs nothing more. For its
   own tables, `conditionsOf(ctx, action)` returns the `entries` condition as a filter (own, group, with the member's
   groups) for its queries; both experimental in 0.1. The Roles screen offers the `entries` condition on collections;
   on a plugin's own actions it comes with the first plugin that filters by it (forms, E3; the forms plugin of E3a does
   not yet), so an admin never sets a condition no plugin reads. In particular:
   - **payments:** `payments.refund` and `payments.read` with classes; commerce's refund keeps calling it as the
     member who pressed Refund;
   - **forms:** submissions as the plugin's own table (built 18 November 2026, batch E3a: the actions
     `forms.submissions.read` and `forms.submissions.delete`, editors have both, the AI neither). The AI's tools have
     actions of their own (batch E3b, Dimitri): `forms.ai.read` and `forms.ai.triage`, granted to `ai`, which show no
     answer unless an admin switches on the plugin's setting `aiAnswers`; each read with answers is audited; (to be built)
     `forms.submissions.read` can carry the `entries` condition (submissions of forms the member's group owns), not
     built in E3a;
   - **editorial:** "submit for review" stays implicit (update without publish); approving is the publish grant with
     its `entries` condition; schedules re-check the scheduling member's grants when they run, as today;
   - **import:** runs as the member who started it, each row through `decide` like a save (point 11).
9. **What stays apart.**
   - **Users' abilities** keep their own namespace (0011: abilities and actions never cross), but take the same shape:
     a user role is a named set of ability grants with one condition, `scope` (a plugin's table, or core's
     `organisation`, to be built, [0054](0054-organisations-group-accounts.md)); `canGive` is the grant
     `users.roles.give` with `roles: [...]`, as `manages` is for the team.
   - **Capabilities** (0008) decide what a plugin's code may reach (network, files, queue…), not which data
     operations it may perform. They stay a separate layer; batch B4 makes trust one property of a capability.
   - **The website plugin's editor roles** (0022) stay: designer and builder are its actions
     (`website.pages.design`, `website.pages.build`); node locks are data inside the tree, not permissions.
   - Origin checks, rate limits and the session/token split stay request protection, not permissions.
10. **Stored names.** `custom_roles.actions`, `field_rules` and `entry_limits` merge into one `grants` column;
    `api_tokens.kind`, `grants` and `actions` keep their names, with `actions` holding the token's own set; built-in
    roles stay code. Audit action names do not change. Until 0.1.0 these are plain generated migrations, with no
    conversion of rows and no test on data ([0002](0002-an-instance-anywhere-docker-runs.md) point 6, amended
    17 November 2026); an audit entry's meta takes the current words (`gives` for the roles a plugin role gives, was
    `manages`; `givesRoles` on a user role given, was `canGive`; a role's `grants`, with `added` and `removed` on an
    update, was `actions`, `fieldRules` and `entryLimits`).
11. **Work a member starts and a plugin finishes as them** (Dimitri, 18 November 2026; batch E5). A plugin's job runs
    as the plugin (point 6), so work a member starts and a job does later, such as an import's rows, would hold the
    plugin's grants instead of the member's. A trusted plugin may instead finish it as the member, narrowly:
    - `startMemberRun(ctx)` starts a run only in the plugin's own session route, for the team member signed in there
      with the cookie: the plugin dispatcher records that member on the request's context, where a plugin can't set
      it (`requestMemberOf`). A token's call, a job, a schedule, another plugin's request or an id the plugin merely
      knows starts nothing (FORBIDDEN). The run is a row of `team_member_runs` holding the plugin and the member.
    - `actAsTeamMember(ctx, runId)` gives the plugin's context the member's actor as the member is at that moment: their
      role now (a role changed mid-run counts at the next step), through the admin. It refuses a run the plugin did not
      start or that ended, a member no longer active, and an untrusted plugin. A plugin calls it for each step (each
      row), so every step is decided as the member's own save would be.
    - `endMemberRun(ctx, runId)` ends it. A plugin's runs go when it is uninstalled, a member's when they are deleted.
    - Experimental until a second plugin uses it; trusted plugins only (0007).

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
| An action registered without a ceiling class reaches plugins, tokens or AI | The type refuses a core action without classes; registration refuses a plugin's | `shade/test/kernel/permissions.test.ts`: "decides the classes of every registered action: core's, collections' and plugins'", "refuses an action without decided classes, or with unknown ones (decision 0050 point 4)" |
| A custom role widened by the change to grants | Before 0.1.0 there are no stored roles to convert (0002 point 6); the role service builds grants from what an admin chooses, and the access sweep runs on every change | `shade/test/features/team/server/roles.test.ts`; the access sweep (`apps/api/test/sweep`) |
| A token outlives its member's demotion | Token grants are intersected with the member's at every request | `shade/test/features/team/server/team.tokens.test.ts`: "shrinks every kind of a demoted member's tokens at once" |
| A token is used on an API it was not made for | Each kind's surfaces are its preset's; a route asks for a surface | `shade/test/features/team/server/team.tokens.test.ts`: "accepts each kind on its own surfaces only"; the access sweep (`apps/api/test/sweep`) |
| A plugin role grants a core action | Plugin roles may only hold the plugin's own actions | `teamRoleProblems` today; (to be built) the same rule on the unified roles |
| `manages` lets a member hand out a role above their own | `team.roles.give` only names roles of the same plugin and never `admin`; only a plugin role holds it, in person | `shade/test/kernel/plugins/loader.test.ts`: "rejects a team role naming a core action, another plugin's action or another plugin's role (plugin roles)"; `shade/test/kernel/permissions.test.ts`: "gives the roles of a plugin role's team.roles.give to its holder in person, never to a token of theirs or the AI"; `shade/test/features/team/server/team.plugin-roles.test.ts` |
| AI publishes | `never-ai` on publish and delete of every collection, in the ceiling, not in a tool list | `shade/test/kernel/permissions.test.ts`: "refuses to the AI exactly what MCP never reached, with publishing and deleting every collection", "refuses a collection that grants the AI publishing or deleting, or names unknown classes" |
| A plugin acts as a member who never started its work, or keeps acting after they lost their rights (point 11) | A run starts only on the member's own session request of that plugin, recorded by the dispatcher; each step reads the member as they are now and refuses an inactive one; untrusted plugins never get one | `shade/test/features/team/server/member-runs.test.ts`: "starts nothing for an id not from a session request: a job, a made-up context, another plugin's request", "reads the member's role as it is at each step: a role changed mid-run counts at once", "refuses a member no longer active", "refuses an untrusted plugin, and a context SHADE did not make for a plugin" |
| The classes widen what a list refused | Each list is checked against the classes it became | `shade/test/kernel/permissions.test.ts`: "refuses to custom roles exactly what stayed with admins", "refuses to plugins and programs exactly what was forbidden to plugins", "refuses to tokens exactly what was forbidden to automation tokens"; the access sweep (`apps/api/test/sweep`) before and after |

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
- 16 November 2026: built in part (batch P1b part 1): the classes on every action, `CEILINGS` and `decide()`. Amended
  from the code: the `admin` class is the admin role's alone (point 4), tokens already read their member's role
  (point 5), maintenance stays a request's check (point 7), and the five places the mess review found are in the
  Context. Decided with it: a read or build token never holds the `in-person` reads (`team.read`, `tokens.read`,
  `programs.read`), and no collection may give the `ai` role publishing or deleting (Dimitri, 16 November 2026).
- 16 November 2026: built in part (batch P1b part 2): roles are grants (`custom_roles.grants`, migration
  `0071_team_role_grants`), `team.roles.give` (classes `in-person` and `never-ai`) replaces `manages`, and
  `users.roles.give` replaces `canGive`; both earlier names are read until 0.1.0 (Dimitri, 16 November 2026). The
  Roles screen still edits actions, field rules and entry limits until part 4.
- 17 November 2026: point 10 amended (batch K0): until 0.1.0, part 3 and C12 use plain generated migrations, no
  conversion tested on data; the audit meta's `manages` and `canGive` became `gives` and `givesRoles`, and the
  conversion's test went with the squashed history ([0002](0002-an-instance-anywhere-docker-runs.md) point 6).
- 17 November 2026: built in part (batch P1b part 3): tokens are presets of a surface and an own set
  (`TOKEN_PRESETS`); the actor's `readOnly`, `build`, `grants` and `automation` became `token: { kind, actions }`
  (point 5). The surface follows from the kind, so nothing new is stored. An MCP token's events now have the
  principal `token`, as every other kind's.
- 17 November 2026: built (batch P1b part 4): the Roles screen shows every role, the built-in ones read only, and
  answers "why can't they" from `decide()`'s reason; the role API takes and gives grants, and its audit meta says
  `grants`; the SDK has `conditionsOf` and `assertCan` with an entry (experimental); T5, the internal-tool starter, is
  the first user. `assertCan` takes the actor, as everywhere, and the member's groups with the entry (point 8).
- 17 November 2026: a team role's `manages` and a user role's `canGive`, read until 0.1.0, removed: roles are given only
  with the grants `team.roles.give` and `users.roles.give` (points 3 and 9), batch K2 (mess review rank 2).
- 17 November 2026: a user role's scope may be core's `organisation`, and a plugin's own tables get rows owned by an
  organisation as the user side of the `entries` condition (point 9; [0054](0054-organisations-group-accounts.md), to
  be built).
- 18 November 2026: point 11 added (batch E5, Dimitri): a trusted plugin finishes work a member started in its
  session route as that member, with their role as it is at each step (`startMemberRun`, `actAsTeamMember`,
  `endMemberRun`, table `team_member_runs`); the import plugin is its first user.
- 18 November 2026: batch E3a built the forms plugin's own actions `forms.submissions.read` and `forms.submissions.delete` (editors both, the AI neither); the `entries` condition per group on them is not built yet (point 5).
- 19 November 2026: batch E3b gave the forms plugin's AI tools their own actions, `forms.ai.read` and `forms.ai.triage`, granted to `ai` (Dimitri): they show which form, when, read or not and which fields were filled in, the answers only while an admin has switched on the setting `aiAnswers`, each such read audited as `forms.ai.answers`.
- 19 November 2026: point 7, the reason is kept with the refusal in its audit entry, not in the counters (batch F2b).
