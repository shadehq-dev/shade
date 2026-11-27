# 0010 — Permissions: principals, roles of grants, ceilings and account roles

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built; the one permission model (points 1 to 11) in batch P1b, 16 and 17 November 2026. Changes: [history](history/0010.md).

## Context
The team had a hand-written sign-in (sessions, passwords, API tokens, the last-admin guard). User accounts were needed
for bookings, orders and memberships, with confirmation, password reset and more. Better Auth provides these, runs in
the API's process on SHADE's own database (no identity server per client), has a Drizzle adapter for Postgres and
configurable table names, and its plugins cover where SHADE may go (organisations, an OAuth 2.1 provider, SSO).

Reviewed on 18 October 2026, it still fits. But it moves fast, and had a steady stream of security advisories in 2026,
mostly in plugins SHADE doesn't use: device authorisation, the OIDC provider and MCP plugins (refresh-token replay, weak
crypto defaults), an IPv6 rate-limit bypass, and pre-account hijacking when email and password sign-up is open. So SHADE
keeps Better Auth to the parts it reviewed, and keeps everything that decides what someone may do out of it.

Work that nobody signed in started (the worker's schedules, core's background work, notify's notification methods) used to run
with a context built by hand, each a little differently: a made-up admin (`{ id: SYSTEM_ACTOR_ID, role: 'admin' }`)
that could do anything and showed in the audit log as an admin, or no actor at all (`actor: null`), which passed only
because the email service checked no permission. Plugins have their own actor, `pluginActor`, holding only their `uses`
([0011](0011-trusted-and-untrusted-plugins.md)); core's own work had none (point 16).

What changed against the old records:
- Redis is required on every instance ([0007](0007-postgres-and-redis.md)). SHADE's
  rate-limit counters count in Redis behind the counters port (`apps/api/src/redis/counters.ts`). Custom roles and the
  plugin switch are announced between containers instead of re-read by polling; the roles themselves stay in Postgres.
  Better Auth's own `secondaryStorage` and database rate limits stay off: Redis being there changes nothing for them.
- The theme and redirect actions went to the website plugin as its own actions
  ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)); the header and footer are its collections, which the AI may
  read and not draft.
- Releases go through GitHub ([0005](0005-releases-docs-and-the-native-flake.md)), not RG Digital's own server; the advisory
  check is one of its gates.
- User roles (was visitor groups) are in [0009](0009-signing-in.md); what a plugin acting as itself may
  do is in [0011](0011-trusted-and-untrusted-plugins.md). This record keeps the role and the permission they rest on.
- **Names** (the glossary is shade-docs `content/1.start/3.glossary.md`): the **team** and **team members** (was
  editors, as people; `editor` stays a role), **users** (was visitor accounts: a visitor who signed in; a visitor is
  anyone on a frontend). The team's table is `team_members` (was `users`; the `auth_*` tables keep their `user_id`
  columns, Better Auth's `userId`), its part `features/team`, its actions `team.*` (was `users.*`), its admin API
  `/api/team`. Users' tables are `users`, `user_sessions`, `user_accounts` and `user_verifications` (were `visitors` and
  `visitor_*`), their part `features/users`, their actions `users.*` (was `visitors.*`; giving roles is `users.roles`,
  was `visitors.groups`), their admin API `/api/users`. The user API is `/api/v1/user/*` (was `/api/v1/visitor/*`), the
  users' cookie `shade_user.*`, their rate limits `user.auth.*` and `user.account.*`. A token's **kind** is
  `api_tokens.kind` (type `api_token_kind`, `ApiTokenKind`; was `scope`). `build.report` and `rebuild.*` were
  `deploy.report` and `deploy.*`; `SHADE_ADMIN_URL` was `PUBLIC_URL`. "Visitor" still means anyone on the site, signed
  in or not: the render context's `visitor`, the tree's `visitor` bindings, the content API's `visitorAccounts` and the
  signed `abilities` kinds (`visitorRoutes`…) keep the word.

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
- **Outside actions:** user roles and abilities (`user_memberships`, `inScope`, `canGive`; 0009); the website
  plugin's editor roles and node locks (website:0003); capabilities with consent, optional switches and trust
  (`plugin_capabilities`, each capability's `untrusted`); hard-coded role checks (`assertSignedIn`, `assertInPerson`,
  AI special cases such as alt text only); the plugin and feature switches; the maintenance gate; origin and the
  session/token split.
- **Found later** (the mess review of 16 November 2026, section 3a): signing in again for one step (`confirmIdentity`:
  a backup's download, the instance and audit exports, approving a plugin package or a program); which collections a
  data token may never have (`pageCollections`, the site's pages); `ownedBy` for a user's own rows (0009); the
  published-only reader of a plugin's read models (`PUBLISHED_ONLY`); and `rebuild.request` with a branch of its own in
  `requestRebuild`. The first is the `reauth` class (point 4) on the actions every use of which signs in again, the step
  itself staying in `confirmIdentity`; the page collections are the data surface's rule (point 5); `ownedBy` stays with
  the users' abilities (point 9); the published-only reader is a plugin read model's scope, not a permission; and a
  team member's change asks for a rebuild without a grant (it rides on the change it made), while a plugin or program
  needs `rebuild.request` through `decide()`.

`can()` (`kernel/permissions.ts`) walks nine branches in order, one per kind of actor or token. Each new feature has
had to pick which lists its actions go on, and the four new official plugins of 0002 would add more.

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

   A **step** is part of what someone does that only a ceiling limits (`CORE_STEPS`, `kernel/actions.ts`): every
   principal holds it but core's own work, no grant gives or takes it, and it is checked with `can()` beside the action
   of what it is part of. Core's are signing in at all (`team.sign-in`: never the AI) and without the identity provider
   where it is required (`team.sign-in.without-provider`: admins), making a preview link (`content.preview.make`: a
   person signed in, never the AI or a token), undoing an AI change (`ai.changes.revert`) and changing a media item
   beyond the alt texts of one that is not live (`media.edit`), both never the AI. They replaced the role checks written
   by hand in those services.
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
   for client programs (0006 point 2); its token only carries the principal.
7. **One decision function.** `decide(principal, action, target?)` replaces the branches of `can()` and returns
   `allowed`, or `refused` with a reason: `switched-off` (plugin, feature), `ceiling` (the class), `not-granted` (an
   unknown action too), or `condition` (field or entry). It checks in that order. Maintenance stays a request's check,
   before any service (`allowTeamMember`). `can()` and `assertCan` become thin
   wrappers; `canOnEntry` passes the entry as target. The reason feeds the refusal messages, the refusal's audit entry
   ([0018](0018-errors-alerts-and-security-testing.md) point 6) and a "why can't they" line on the Roles screen (`GET /api/roles/why`, for a member as they sign in).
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
   - **Users' abilities** keep their own namespace (0009: abilities and actions never cross), but take the same shape:
     a user role is a named set of ability grants with one condition, `scope`: a plugin's table (point 22), or
     core's `organisation`, where a membership of the role names an organisation the account belongs to and leaving the
     organisation ends it ([0009](0009-signing-in.md) points 21 to 31); `canGive` is the grant
     `users.roles.give` with `roles: [...]`, as `manages` is for the team.
   - **Capabilities** (0011) decide what a plugin's code may reach (network, files, queue…), not which data
     operations it may perform. They stay a separate layer; batch B4 makes trust one property of a capability.
   - **The website plugin's editor roles** (website:0003) stay: designer and builder are its actions
     (`website.pages.design`, `website.pages.build`); node locks are data inside the tree, not permissions.
   - Origin checks, rate limits and the session/token split stay request protection, not permissions.
10. **Stored names.** `custom_roles.actions`, `field_rules` and `entry_limits` merge into one `grants` column;
    `api_tokens.kind`, `grants` and `actions` keep their names, with `actions` holding the token's own set; built-in
    roles stay code. Audit action names do not change. Until 0.1.0 these are plain generated migrations, with no
    conversion of rows and no test on data ([0004](0004-an-instance.md) point 6, amended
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
    - Experimental until a second plugin uses it; trusted plugins only (0011).
12. **Roles of the team.** `TeamRole` is what a team account can have: `admin` (everything), `editor` (content,
    publishing, media and rebuilds; no team, tokens, settings or audit log) and `ai` (reads and drafts; never
    publishes, deletes, uploads or touches the site's configuration; `media.update` limited to alt text). `Role`
    (`shade/kernel/actor.ts`) is `TeamRole` plus three roles no account can have (the team's schemas and the database
    enum refuse them): `plugin`, a plugin acting as itself, whose rights come only from what its plugin declares
    ([0011](0011-trusted-and-untrusted-plugins.md)); `system`, core's own work that no person started, holding only
    `SYSTEM_ACTIONS` (point 16); and `program`, one of the client's programs calling the API with its own token,
    holding exactly the actions its approved declaration uses ([0004](0004-an-instance.md) point
    14). A person's name may not start with `plugin:` or `program:`. None of them gets a custom role. These roles, and
    custom roles, are the team's only; users have the roles plugins declare ([0009](0009-signing-in.md)).
13. **Custom roles**: a named set of grants (point 2: actions with their
    conditions), stored in `custom_roles` (a key such as `blog-editor`, a name, a description, its grants), made on the
    Roles screen by admins, where the built-in roles show beside them, read only.
    - It replaces an editor's defaults: a team member with the `editor` role and a custom role has exactly its actions.
      Admins, AI accounts, plugins, the system and services cannot get one.
    - It may hold every registered action (core's, each collection's, the plugins'), except what stays with admins:
      `team.*`, `roles.*`, `tokens.*`, `audit.*`, `errors.*`, `plugins.*`, `features.*`, `maintenance.*`, `services.*`,
      `settings.update`, `private.read`, `users.roles` (giving users' roles), `backups.download`, `instance.export` and
      `email.send` (core's own email, point 16.3). `settings.read` may be held (for the settings screens), never the
      records behind `private.read`. These are the actions of class `admin` ([0010](0010-permissions.md)
      point 4: `CORE_ACTION_CLASSES` in `kernel/actions.ts`, `CEILINGS.member` in `kernel/permissions.ts`): the Roles
      service refuses them when a role is written, and `decide()` refuses them to a custom role whatever its stored row
      lists (a role saved before an action became admin-only).
    - Deny by default stays: an action a role does not list is refused, actions of plugins that are off are refused, and
      an action that no longer exists (a removed plugin) is ignored.
    - It takes effect at once: the API reads the roles at start and after each change, and announces the change; the
      other containers re-read them when told, and every 60 seconds in case a message was lost
      ([0007](0007-postgres-and-redis.md) point 3). A team member's permissions follow
      their role on their next request; the admin's `useCan` gets them from `/api/auth/me`.
    - A role in use cannot be deleted: its team members are listed first, to move them.
    - Every change is audited (`roles.create`, `roles.update`, `roles.delete`, and `team.update` when a team member's
      role changes), and raises the `admins` security alert.
14. **API tokens are SHADE's own**, for systems, not people: hashed, shown once, with expiry, revocation and last use
    tracked (to the minute: written only when the one stored is older, so a request sends no write for it most of the
    time); managed on the API tokens screen with `tokens.manage`, where a token's **kind** and, for a data token, its
    collections and their access, or for an automation token its actions, are chosen.
    - **read**: only reads, whatever its owner may do. **build**: reads like a read token and may report builds
      (`build.report`); no other token does. **mcp**: for AI accounts' MCP clients; an account leaving the `ai` role
      loses them.
    - **data**: grants per collection, `read` or `write`, for other systems to manage content at
      `/api/v1/data/collections/<slug>/…` (list, read, create, update, delete, publish, unpublish), in the OpenAPI
      document. It acts as its owner, with the owner's permissions **and** only what its grants allow: `read` allows
      `collections.<slug>.read`; `write` also create, update, delete and publish. Nothing else (no media, team, users or
      settings), never a collection whose entries have an address
      ([0008](0008-content.md)). The same services, checks and audit as the team, with
      `via: api`.
    - **automation**: for an admin's own trusted scripts that write content, such as the workspace's
      `pnpm site:content`, which would otherwise sign in with a password and meet the sign-in limit on repeated runs. An
      admin makes one for themselves, never for another team member, always with an expiry date and with an explicit
      list of actions chosen from their own. It is accepted only on the admin API, with `Authorization: Bearer`, and
      acts as its owner: what the owner's role allows now **and** what its list allows, so a right the owner loses, or
      an owner deactivated or removed, ends it too. What stays with people is enforced twice: actions no automation
      token can hold (the class `in-person`, under `CEILINGS.token`, point 4:
      `team.*`, `tokens.*`, `programs.*`, `maintenance.*`, `users.roles`, `errors.manage`, `backups.download`,
      `audit.export`, `instance.export`, `instance.import`; since 16 November 2026 no token of any kind holds them, so a
      read or build token no longer reads the team, tokens or programs), and route
      groups that take a session only and refuse any `Authorization` header (`apps/api/src/routes/api.ts`: signing in
      and a person's own account, the team, roles and tokens, users' accounts, privacy's find and erase, the client's
      services, plugin packages and approvals). A person's own-account services and signing in again refuse a token as
      well (`assertInPerson`). A request is a token's or a session's, never both: one with an `Authorization` header
      never has its cookie read, and one sending a token and a cookie is refused. Shown on the tokens screen with its
      actions, expiry and last use; made and revoked under `tokens.manage`, audited like the others.
    - **program**: made only when an admin approves one of the client's programs
      ([0006](0006-programs-and-shade-desk.md) point 2), never on the API tokens screen. It is accepted where
      a read or data token is (never on MCP) and acts as the program (`Role` `program`, `programActor`,
      `program:<name>` in the audit log) with exactly the actions its declaration uses, never one a plugin may not hold.
      It belongs to the admin who approved it, so it ends with that admin's account like their other tokens; it is
      revoked with its program on the Programs screen, not on the tokens screen. `programs.*` stays with admins
      (point 13).
    - **Recent calls** (as built, 14 November 2026): every call a token authenticated is kept with when, the method,
      the route's pattern (never the path with its ids or its query string), the status, how long it took and the
      client as a keyed hash (`clientKey`), never the IP (`api_token_requests`). The API buffers them per container
      and writes them in batches every few seconds and at shutdown, so a request never waits and a failed write is
      only logged; at most 10,000 per token are kept, the newest, and retention purges them (`token-requests`, 30
      days, at least 7; [0017](0017-privacy-and-the-european-market.md) point 4). Admins see them on the tokens screen
      (`tokens.read`), newest first, by status class. They are left out of the instance export, as tokens are
      ([0007](0007-postgres-and-redis.md) point 11.3), and of a person's own export:
      tokens are the team's.
    - Better Auth's API keys plugin is not used: it would add a plugin without adding anything needed.
15. **The AI drafts, a person decides.** MCP is a route group of the API with its own token, actor and rate limit
    ([0003](0003-the-code-and-the-api.md)). Its safety comes from these permission checks, not from a process: deny by
    default, drafts only, and the ceiling of the AI (point 4: the classes `admin`
    and `never-ai`, `CEILINGS.ai`), which no tool may use and no grant gives the `ai` role: plugins, releases, uploading
    and deleting media, settings, `private.read`, `users.roles` (user roles), the team, tokens, the audit and error
    logs, rebuilds; and publishing or deleting any collection's entries, a plugin's included (`isMcpForbidden` reads
    it). A collection whose `access` gives the `ai` role publishing or deleting is refused when it is registered. The AI cannot draft the site's header and footer: the
    website plugin's navigation and footer give it `read` only.
16. **A system actor for core's own work.** Work that no person started acts as the system, never as a made-up admin
    or as nobody, so the audit log tells it from a person and a bug in it cannot do what an admin can.
    - 16.1. **A `system` role**, beside the team's roles and `plugin` (point 12). It holds the actions core's background
      work needs, listed in one place (`SYSTEM_ACTIONS` in `kernel/permissions.ts`: reading content, media, settings,
      the error log and plugins; updating settings; managing plugins; `email.send`) and reads every collection, never
      writing, publishing or deleting one, and never holding a plugin's actions. A background job that tries anything
      else is refused like any actor. `assertSignedIn` refuses it: core's own work is never a signed-in person.
    - 16.2. **`systemContext(ctx, name, via)`** (`kernel/context.ts`) builds it, once, from the context it is given (as
      `asPlugin` does): the schedules' and the queue's contexts on the worker, sending core's email for a person,
      reading the site's public addresses. No context is built by hand any more. The audit log shows `system: <name>`
      (`system: content-delivery.build-hooks.sweep`, `system: retention`). Made over a plugin's context it is no plugin's
      (`pluginOfContext` answers null): the system's actions never mix with the plugin's checks (its email, its
      capabilities).
    - 16.3. **The email service checks a permission** like every service ([0003](0003-the-code-and-the-api.md)):
      `email.send` for core's own mail, held by `system` (and admins, who hold every action). A service that sends mail
      on a person's behalf (an invitation, a password link, a form's notification) checks its own action first, then
      sends as the system. A plugin's mail keeps its `email` capability; `email.send` is never a plugin's, MCP's or a
      custom role's.
    - 16.4. A plugin's own work keeps `pluginActor` ([0011](0011-trusted-and-untrusted-plugins.md)); nothing here widens
      a plugin.
17. **Plugin roles** (13 November 2026). A plugin may declare team roles of its own, as many as it needs, in its
    manifest's `permissions.roles` ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md): a part of the manifest and
    the SDK's `PluginTeamRole`). They are custom roles of that plugin (point 13), kept in `custom_roles` with the
    plugin's name, under `<plugin>.<role>`, and given to an editor like any custom role. So "not too many admins" is
    solved without widening any role.
    - 17.1. **Only the plugin's own.** Each role has a label and description, `required` (the plugin's actions it
      always holds), `actions` (the plugin's actions it holds by default) and, optionally, in `required`, the grant
      `{ action: 'team.roles.give', roles: [...] }` (the plugin's roles whose members a holder may manage; `manages`
      until 16 November 2026, read until batch K2 removed it, point 3). A core action, another
      plugin's action or another plugin's role is refused when the plugin loads. Untrusted plugins have no `permissions`, so no roles.
    - 17.2. **On the Roles screen**, as "<Plugin>: <Role>". An admin may rename a role and add or remove the plugin's
      other actions; the required ones are locked, nothing outside the plugin is offered, and the role service refuses
      both, a forged request included. The roles it gives are shown and fixed by the plugin. A plugin's role can't be deleted
      while the plugin is installed.
    - 17.3. **Managing the plugin's members.** A holder of a role with `team.roles.give` may, on the Team screen, list, invite
      and create (with an invitation, never a password), move between the listed roles, deactivate and delete the team
      members whose role is listed, and nobody else; never give another role or make an admin, never change the roles,
      never reach another core screen. Core's team services check it (`teamScopeOf`, `features/team/server/scope.ts`):
      a non-admin manages a member only when the member's current role and the role given are both among the roles
      the `team.roles.give` grant of the role the caller holds names (`givableRolesOf`: a person signed in, never a
      token or the AI, as the action is `in-person` and `never-ai`). The same invitation, expiry and rate limits as an admin's; each change audited as
      `team.manage` with the plugin's name. It is no grant the plugin's code can use: there is no SDK service for it
      yet (an `inviteTeamMember`, limited to the roles the caller's role manages, may come later).
    - 17.4. **Updates, turning off and removal.** The roles are a consent entry (`teamRoles`,
      [0011](0011-trusted-and-untrusted-plugins.md)): an update that adds a role, a required or default action or a
      managed role asks again. At start, an update's newly declared actions are added; what an admin chose is never
      undone, and `required` and the roles it gives follow the manifest. Turned off, nothing changes. Removed, the plugin's roles
      go and their members are deactivated: kept, with their audit history, unable to sign in until an admin gives them
      another role. They are marked (`team_members.needs_role`), and reactivating one needs a role in the same request
      (the editor defaults count when chosen on purpose), never the fallback.
18. **Field rules of custom roles** (14 November 2026). On the Roles screen, each collection a custom role may read
    expands to its fields, each **Edit**, **Read only** or **Hidden** (Dimitri, 14 November 2026). Edit is the
    collection's own permission and is never stored, so a role changes nothing until someone sets a field.
    - 18.1. **Stored with the role**, as the `fields` condition of its grants of that collection (`custom_roles.grants`
      since migration `0071_team_role_grants`, point 2; `custom_roles.field_rules`
      before): per collection slug, the top-level fields that are read
      only or hidden. Rules are per top-level field: the fields inside a group, repeater or blocks field follow theirs,
      as the permission model never went below a collection. The Roles service refuses a collection or field that does
      not exist, Hidden for a collection's title field (it shows in briefs, pickers, the trash and the audit log, so it
      may only be read only; Dimitri, 14 November 2026), and any rule on a plugin's role (point 17), which holds no
      collection's actions. A change is audited (`roles.update` with the new rules) and reaches every container as
      custom roles do (point 13).
    - 18.2. **Who it applies to.** An editor with the custom role, and every token of theirs (read, data, automation),
      since a token acts within its owner's role: a data token keeps its grants and its owner's field rules on top.
      Admins, editors with the defaults, AI accounts (MCP), plugins, services and core's own work have none
      (`fieldRulesOf`, `kernel/permissions.ts`).
    - 18.3. **Enforced in the entry services**, not only the admin (`features/entries/server/field-rules.ts`). A hidden
      field is left out of every admin read: lists, entries, singletons, related entries read with `depth`, versions
      with their translations, and what changed between versions (the version history, reviews and AI changes). A list
      refuses a `where` or `sort` on it, and searches with its own text filter over the visible fields instead of the
      index (which holds every field), so a search never finds an entry by it. The content API (published content) is
      unaffected: field rules are about team members.
    - 18.4. **Writes keep what is stored.** A read-only or hidden field left out of a save keeps its value; a create
      gives it its default. A read-only field sent with another value, and a hidden field sent at all (whatever its
      value, since an answer that depended on it would tell what it holds), refuse the save with VALIDATION naming it
      (`entries.errors.fieldReadOnly`, `entries.errors.fieldHidden`): more honest than ignoring it, and the admin's form
      sends neither. A language's text is guarded the same way. Restoring a version restores the other fields and keeps
      the locked ones as they are now, in every language. Publishing and unpublishing change no field. There are no
      bulk edits or duplicates of entries; exports of entries (the instance export) stay with admins. Known limit
      (Dimitri, 14 November 2026): a hidden required field without a default refuses a create, or a publish, naming a
      field the member doesn't see; the docs advise against it.
    - 18.5. **The admin.** The entry editor leaves hidden fields out and shows read-only ones disabled, with a note
      read with the field; the list has no column for a hidden field.
19. **Team groups and entry limits of custom roles** (14 November 2026). Beside field rules (point 18), which limit
    fields, a custom role may limit which entries its members change (Dimitri, 14 November 2026).
    - 19.1. **Team groups.** Admins (`team.manage`) make groups on the Team screen's Groups tab and put team members in
      them; a member may be in several. Tables `team_groups` (a unique name) and `team_group_members`, the team's
      (`features/team/server/groups.ts`). Creating, renaming, changing members and deleting are audited (`groups.create`,
      `groups.update` with the members added and removed, `groups.delete`). Deleting a group takes it off its members and
      off every entry (the foreign keys cascade); a member who is deleted leaves their groups.
    - 19.2. **An entry belongs to its creator's groups** as they are when it is made, copied in the create's
      transaction; nothing is picked when creating. Entries live in a table per collection, a plugin's too, so their
      groups are kept in one table of core's, `entry_groups (collection, entry_id, group_id)`, like the trash
      (`entry_trash`), without a foreign key to the entry; deleting an entry forever forgets its groups, and a plugin's
      are backed up and forgotten with its collections. The creator is the team member behind the actor: a person, or
      the owner of the token that made it (an automation or a data token acts as its owner, so `createdBy` is theirs
      too). Core's own work, a plugin acting as itself and a service have no team member, so their entries start in no
      group. Singletons have no groups: nobody owns their one entry. Admins change an entry's groups in the entry editor
      (`GET`/`PUT /api/collections/:slug/:id/groups`, session only), audited as `collections.<slug>.groups`.
    - 19.3. **The limit.** Per collection the role may edit, delete or publish (not singletons), one setting for all
      three: **All entries** (the default, never stored, so nothing changes until it is set), **Their group's entries**
      (`group`: an entry sharing at least one group with the member, and the entries they created) or **Only their own**
      (`own`: `createdBy` is the member). One setting rather than one per action: an editor who may publish only some
      entries but edit all of them is what reviews already give (a role without publish). Stored with the role,
      as the `entries` condition of its update, delete and publish grants of that collection (`custom_roles.grants`
      since migration `0071_team_role_grants`; `custom_roles.entry_limits` from migration
      `0057_team_groups_and_entry_limits`), checked like field rules (a collection
      that does not exist, a singleton, or any limit on a plugin's role is refused) and announced to every container as
      custom roles are (point 13). `canOnEntry` (`kernel/permissions.ts`) is `can` with the condition.
    - 19.4. **Enforced in core's services.** Saving (every language), restoring a version (and so reverting an AI
      change), publishing and its prechecks, unpublishing, deleting (to the trash), restoring from the trash and deleting
      forever each check the limit after their own permission check, on the entry's row as they lock it
      (`assertWithinLimit`, `features/entries/server/entry-groups.ts`); so do scheduling and canceling a schedule (a
      schedule's publish runs as its maker, checked again), submitting for review (`update`), approving, sending back
      and a reviewer's withdrawing (`publish`), and a release's publish of each item. Refused with FORBIDDEN
      `entries.errors.onlyOwn` or `entries.errors.onlyGroup`, naming the collection's entries. Emptying the trash keeps
      what the member may not delete. Viewing stays as the collection allows: lists, entries, versions and the trash
      show these entries, marked (`meta.limited`, a trash item's `limited`). Creating is unaffected.
    - 19.5. **Who it applies to.** An editor with the custom role and every token of theirs (automation and data
      tokens follow their limits, as with field rules). Admins, editors with the defaults and AI accounts are unaffected;
      plugin roles hold no collection actions, so they have none; plugins acting as themselves, services and core's own
      work have no custom role.
    - 19.6. **The admin.** The role dialog's "Which entries" section, per collection; the entry list shows a lock on an
      entry the member may only view, and the entry editor says so and offers nothing that changes it; the Trash screen
      marks such entries with their actions off. Bulk publish, unpublish and delete send each item on its own, so each is
      checked, and those refused are counted in one message with the first reason.
20. **A plugin declares its account roles** in its manifest part `accounts`, a feature part of the accounts feature
    (`shade/features/accounts/server/manifest.ts`):

    ```ts
    accounts: {
      roles: {
        customer: { default: true, can: ['bookings.own'] },
        host: { includes: ['customer'], can: ['bookings.read', 'bookings.manage'], scope: 'locations' },
        manager: { includes: ['host'], can: ['host.assign', { ability: 'accounts.roles.give', roles: ['host'] }], scope: 'locations' }
      },
      profile: { table: 'appointments_profiles', column: 'account_id' }
    }
    ```

    - Core stores a role as `<plugin>:<role>` and shows abilities as `<plugin>.<ability>`. A role name is a short key
      (lowercase letters, digits and dashes, at most 60 characters), an ability short keys joined by dots; neither is a
      prototype member (`constructor`), and the loader reads only a role's own entries. A role has only `can`,
      `includes`, `scope` and `default`; `accounts` has only `roles` and `profile`. At most
      50 roles, 100 abilities per role and 50 names in `includes` or in the roles a role gives.
    - `default: true` (built 18 November 2026, batch C12; appointments' `customer` is its first account): every account
      with a confirmed address has that role in the plugin while the plugin is loaded, without anyone giving it.
      Core stores no membership for it: `accountRolesFor` adds it from the account, read now, so an unconfirmed account
      never has it, and a membership of the same role given before is not counted twice. A default role has no scope,
      no `accounts.roles.give` and includes no role with a scope or one whose members give roles, so it never lets every
      account give roles or widens a scoped role to everywhere; no role gives it, the admin's Roles offer leaves it
      out and giving it is VALIDATION (`accounts.errors.defaultRole`). Other roles may include it. Whether a role may be
      the default per organisation is settled with the `organisation` scope kind
      ([0009](0009-signing-in.md) point 25).
    - `includes` makes the layers; it names only the plugin's own roles and forms no cycle.
    - The grant `{ ability: 'accounts.roles.give', roles: [...] }` in `can` (point 9;
      `canGive` until 16 November 2026, read until batch K2 removed it) names roles a role's members may give and
      take: only roles below it (included directly or through
      others), never itself, one beside it or above it. A scoped role gives only roles with the same scope, in its own
      scope; a role without one may give any role below it, in any scope.
    - One ability, one scope table: roles per different tables never include each other, and no ability is given by
      roles per two tables (a role without a scope may give it too).
    - The roles, their scopes, abilities (with those of included roles) and what they can give are capabilities on the
      consent, a line each (`host per locations`, `host: bookings.read`, `manager can give host`,
      `customer everywhere`). An update that adds a role or ability, changes or removes a scope, makes a role the
      default, or widens `accounts.roles.give` asks again; taking something away asks nothing. A package whose manifest declares
      more than its signed `capabilities` is left out at start, and a package without them is refused. Account routes are
      listed with the ability they need (`GET /bookings (bookings.read)`).
21. **Core keeps the memberships** in `account_roles`: the account (`account_id`, on delete cascade), the role (`role`),
    an optional scope with its table (`scope_table`, both or neither), who gave it (`given_by_team_member` for a team
    member or `given_by_user` for an account, set null when that account goes) and when; one row per account, role and scope.
    The accounts part registers it with privacy (`account-roles`): found, exported to the account, erased. Memberships are
    records and live in Postgres ([0007](0007-postgres-and-redis.md)); the table came
    with migration `0007_visitors_memberships` and took its name with `0011_users_team_and_users_renamed`.
    Uninstalling a plugin backs its memberships up with its data and removes them, so a reinstalled plugin's roles
    start empty.
22. **One optional scope.** `scope: 'locations'` means a row of the plugin's own table `<plugin>_locations`, which must
    be in its `db.tables` and have an `id` column; the scope is checked to exist when a role is given. Beside plugins'
    tables, core will have one scope kind of its own, `organisation` ([0009](0009-signing-in.md)
    point 25, to be built); the loader already refuses `scope: 'organisation'` (`CORE_SCOPE_NAMES`), so no plugin's
    table takes the name. No other
    nesting: no roles across plugins, no per-row permission lists, no policy language. A membership counts only while
    it fits its role as declared now; one given before an update added, changed or removed a scope gives nothing
    (routes, `inScope`, `accounts.roles.give`), so an update never widens what members may do. The admin sees it marked and takes
    it or gives the role again. A membership whose scope row is deleted stays and matches no row.
23. **Core checks before the plugin's code runs.** A route declares `auth: { account: 'bookings.manage' }`. The
    dispatcher reads the session (401 without one), then the account's memberships (`accountRolesFor`), and answers 403
    unless one gives the ability; a route whose ability it cannot read answers 403 too (the loader refuses it first).
    Memberships are read on every request (one indexed query, only for plugins with roles or requiring one that
    shares them), never kept in the session cookie, so taking a role away counts at once. `request.account.roles` holds
    each role the plugin can see, with its scope and abilities.
24. **`inScope(column, account, ability)`** is the where-clause for "rows in a scope where this account has this ability".
    Only memberships with a scope count; it throws UNAUTHORIZED without an account, matches nothing without such a
    membership, and on a uuid column a scope that is no uuid matches nothing instead of failing. It reads a
    membership's scope as an id of the column it is given.
25. **Who gives roles.**
    - Admins give and take every loaded plugin's roles on the account's screen (Accounts, *Roles*), with `accounts.roles`: in
      the admin role, never in a custom role, never in a plugin's `uses`, never over MCP. A role whose members give
      roles says so before it is given. Roles go only to accounts with a confirmed address. API:
      `GET /api/accounts/roles`, `GET|POST /api/accounts/:id/roles`, `DELETE /api/accounts/:id/roles/:membership`.
    - Accounts give roles only through `accounts.roles.give`, with `assignAccountRole(ctx, by, change)`; `change` names the account
      (`{ id }` or `{ email }`), the role, the scope and whether to give or take. Core reads the giver's memberships
      now, never what the plugin hands over, and refuses (FORBIDDEN) another plugin's role, one none of the giver's
      roles can give, a scope where the giver is not in that role, and the giver's own roles; an unknown or unconfirmed
      account is NOT_FOUND, a scope that is no row VALIDATION. It works only with the context SHADE made for an account
      route's request, as the account who called it (`bindRequestAccount`, read back by `requestAccountOf` only for that
      plugin's context): a schedule, a public or session route, another plugin's hook, or a `by` from a request body
      never gives a role. The giver's memberships are read `FOR SHARE` until the change is written.
    - A manager learns whether an address has a confirmed account (NOT_FOUND otherwise). Accepted: managers are the
      client's own trusted host.
    - Every change is audited as `accounts.roles` (the account, role, scope, give or take, and who; when an account gives it,
      the plugin is the actor and the giving account is in the entry). Giving a role that can give others raises the
      `account-roles` security alert ([0018](0018-errors-alerts-and-security-testing.md)).
26. **Plugins stay apart.** A plugin reads and gives only its own roles. A plugin that requires another may check the
    abilities of roles that plugin shares (shared roles, `shares: { accountRoles: ['host'] }`,
    [0012](0012-the-plugin-sdk-and-how-plugins-connect.md)), named `<plugin>:<ability>`
    (`auth: { account: 'appointments:bookings.read' }`); it never gives them. An ability of a plugin it does not require,
    or one no shared role gives, is refused at load and left out at start. On the consent the provider lists the roles
    it shares (`shared role host`) and the consumer lists the other plugin's abilities it checks, both in English and
    Dutch like every line of the consent.
27. **Abilities are not actions, and the two never cross.** Team members' **actions** are checked by `can()`: in the
    admin, the admin API, API tokens and core's services. Accounts' **abilities** live in their own namespace and are
    checked only on account routes, sockets and by `inScope`. An ability never reaches `can()`, the admin, the admin API
    or a token; an action never opens an account route or a scope. A plugin's writes still run as the plugin with its
    grants.
28. **Untrusted plugins** keep `public` and `session` routes only: no account routes, no account roles, no ability routes,
    no profile table, no sockets.
29. **Tests can't give roles in shipped code.** `shade-plugin build` refuses a plugin whose shipped code imports
    `@shadestack/plugin-sdk/testing` or `/test-database` (where `accountRouteContext` lives); the API's module hook
    (`apps/api/src/plugins/plugin-modules.ts`, on `module.registerHooks`) refuses a server package's `import()` or
    `require` of either entry by name or by path.

## Rejected alternatives
- **Keeping the hand-written sign-in.** Users need confirmation, reset and later more; Better Auth gives them
  reviewed and maintained. Its rules were carried over as requirements and tests.
- **Better Auth deciding permissions** (its admin, organisation, API key or access-control plugins). They would sit
  beside `can()` and the audit log, so a check could pass one and not the other.
- **Better Auth's API keys for SHADE's tokens.** A plugin more, nothing gained: tokens are for systems and AI clients.
- **Better Auth's plugins beyond the reviewed ones**, the OIDC provider, MCP and device authorisation above all: most of
  2026's advisories were there. Each new plugin needs its own decision and review.
- **`@better-auth/sso` for the team's identity providers** (0009 point 10): SAML, providers stored per organisation and
  routing by domain, none of which one client per instance needs; one more package to review.
- **Identity providers set by an admin in the settings** (0009 point 10.1): an admin could add their own tenant beside a
  member's address and keep a way in after their removal; and the team's sign-in would be rebuilt on every save.
- **Trusting a provider by name to link accounts, or matching on the UPN** (0009 point 10.3): Microsoft doesn't verify every
  address it puts in a token, and the UPN can change; SHADE's own rule decides, on the address only.
- **Asking for SHADE's code after a provider's sign-in** (0009 point 10.5): a second MFA nobody wants, and Better Auth's
  callback can't take a step after it.
- **Better Auth's `secondaryStorage` in Redis**, now that every instance has Redis. It would move sessions out of the
  database of record and bring GHSA-2vg6-77g8-24mp's case back; sessions stay in Postgres.
- **Confirming an address by opening a link (a GET).** Mail scanners open links; a stranger who signed up first would
  get the account confirmed with their password.
- **Admins confirming an address by hand.** It confirms whatever password the account has, whoever chose it.
- **One budget for every user email.** Anyone could keep an owner from the reset that gives the address back.
- **Leaving the per-address limits shared behind a static host's proxy.** One visitor could use up every visitor's
  budget. Netlify's own means were not enough: its proxy rules' custom headers are fixed text in `netlify.toml` (a
  secret only by rewriting the file during the build), its signed proxy redirects (`X-Nf-Sign`) prove a request came
  from Netlify but carry no visitor address, and it documents no header with the visitor's address that a visitor
  could not also send. Hence the Edge Function (0009 point 7).
- **Roles per team member as their own lists of actions.** Named sets are seen, reused and audited as one thing; a team
  member keeps one fixed role plus at most one custom role.
- **Custom roles for admins, AI accounts or plugins.** Admin stays everything, `ai` keeps its hard limits, and a
  plugin's rights come from its declaration only.
- **Per-plugin account tables** (each plugin signing its own users in): one person would have two sign-ins, and
  privacy and sign-in security would be built again in every plugin, unseen by core. One account per instance, kept by
  core; a plugin keeps roles and at most a profile table ([0009](0009-signing-in.md)).
- **Keeping the made-up admin for background work** (point 16): background work could do whatever an admin can, and a
  mistake in it would be a mistake with every right.
- **No actor for background work** (point 16): every service would need a second way to say "core may do this", which
  is what a role already is.

- **A policy engine** (OPA, Cedar, Casbin): a dependency and a policy language between a developer and the rules,
  for a model this small.
- **Relationship-based access** (Zanzibar style): entries already belong to a creator and groups; a tuple store would
  be a second source of truth beside Postgres rows.
- **Several roles per member:** simpler to explain with one; a custom role can include what another holds.
- **Users' abilities in the same namespace as actions:** 0009 keeps them apart so a visitor can never hold an admin
  action by mistake.
- **Keeping the lists and documenting them:** each new plugin would still choose lists by hand, and the overlaps
  (an admin's automation token reaching `settings.update`) stay accidents.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A Better Auth plugin with a flaw | Only reviewed plugins load; the OIDC provider, MCP and device authorisation plugins never | `shade/test/features/team/server/auth.test.ts`: "loads exactly the reviewed plugins for editors and for visitors", "never loads the OIDC provider, MCP or device authorisation plugins", "never imports the OIDC provider, MCP or device authorisation plugins anywhere" |
| A core option switched on (social sign-in, cookie cache, secondary storage, database rate limits, account linking, changing the address), making a harmless advisory apply | The core options test | `auth.test.ts`: "keeps the core options the advisory check relied on" |
| A forged or replayed ID token, one for another client or tenant, or a provider answer meant for another browser (0009 point 10) | Better Auth verifies the token against the provider's keys (issuer, audience, expiry, nonce) with PKCE and state; providers can't skip it; Microsoft is pinned to the tenant | `apps/api/test/flows/team-oidc.test.ts`: "refuses a token signed with another key, and an answer whose state is not this browser's"; `auth.test.ts`: "holds every identity provider to the reviewed options (decision 0009 point 10)"; `shade/test/features/team/server/oidc.test.ts` |
| Someone without a team member's place signing in through the provider: an unknown address, another domain, an unverified address, a personal Google account, an inactive or AI member (0009 point 10) | Nobody is created; SHADE's rule and the member's state are checked before anything is linked | `team-oidc.test.ts`: "refuses an unknown address, another domain, an unverified address, an inactive or AI team member: nothing is created or linked"; `oidc.test.ts` |
| The provider's account still opening the member after their address changed hands (0009 point 10) | The links go with the address; the address must still be the member's on every sign-in | `team-oidc.test.ts`: "ends the link when the team member's address changes, and refuses the provider's account for the new one until it matches" |
| An ID token sent by the browser, or a stored provider token, used to sign in (0009 point 10) | `/sign-in/social` is not served and refuses an ID token; provider tokens are not kept | `team-oidc.test.ts`: "never serves Better Auth's own social sign-in, so an ID token from the browser signs no one in", "signs an invited team member in by their verified address, accepts the invitation and keeps no provider tokens" |
| An editor keeping a password way in where the team must use the provider (0009 point 10.7) | Password, code and passkey sessions refused for non-admins; no reset links or invitations | `team-oidc.test.ts`: "refuses an editor's password, sends them no reset link or invitation, and lets admins keep theirs" |
| Permissions slipping into Better Auth | Only the three files above import it, with the names listed | `auth.test.ts`: "keeps Better Auth’s imports to the team and users parts’ auth files, and to what they import today", "has decision 0010 name every plugin, every file that imports Better Auth, and the reviewed version" |
| An unreviewed version | The exact pin, the lockfile, `REVIEWED_VERSION` matching this record; the advisory check before each release | `auth.test.ts`: "pins Better Auth to one exact version everywhere, the one its advisories were checked against"; `test/scripts/better-auth-advisories.test.ts`: "keeps the advisories that cover a pinned package, from both lists, once each", "counts an advisory from Better Auth’s repository that names no package as covering better-auth, so it is never skipped" |
| Guessing passwords around a limit: rotating IPv6 addresses in a /64 or /64s in a /48, mixing IPv4 and mapped spellings, a burst at once, another spelling of the path | SHADE's limiter in front, by `rateLimitSubject`, counted in one step, by the normalised path, and per account | `apps/api/test/http/middleware/protection.auth-limits.test.ts`: "is limited per IPv6 /64: a fresh address in the same network gets no new budget", "counts an IPv4-mapped IPv6 address as its IPv4 address", "holds under a burst of attempts at once: each one is counted in one statement (unlike GHSA-44jh-23m7-hpcf)", "is counted however the path is spelled", "gets no budget of its own from another spelling of the path", "limits signing in to 20 a quarter hour for one address, from 21 networks; other accounts still get in"; `apps/api/test/http/client-ip.test.ts`: "counts every address of one /64 as one, and the next /64 apart (decision 0010)" |
| Sharing one budget for every visitor behind a static host, or a visitor posing as that host's proxy to pick their own address | `X-Shade-Client-Ip` counts only with `SHADE_PROXY_SECRET`'s value in `X-Shade-Proxy-Secret`, compared in constant time; the worker and the Edge Function drop both headers when a visitor sends them and send the secret to the user API only; plugins never get the secret header | `apps/api/test/http/client-ip.test.ts`: "takes the visitor the proxy names only with the right secret, and only one valid address", "counts the visitor the proxy names, and ignores the header without the secret"; `packages/client/test/forward.test.ts`: "sends SHADE_PROXY_SECRET and the visitor's address to the user API only, never what the visitor wrote"; `packages/cloudflare/test/worker.test.ts`: "forwards the user API to USER_API_URL when switched on, with the proxy secret and Cloudflare's visitor address"; `packages/astro/test/static-host/files.test.ts`: "reads SHADE_PROXY_SECRET from Netlify.env and the visitor's address from context.ip, never from the file or a header"; `apps/api/test/http/controllers/plugins.user-routes.test.ts`: "never hands a plugin the static host’s proxy secret, and takes the visitor it names only with that secret" |
| Signing in again with a stolen session: the password alone, a passkey or code of another account, or a confirmation that opens a session | The password and a second factor the team member set up; no session made; the step limits and audits attempts | `shade/test/features/plugin-manager/server/approvals.test.ts`: "approves only after signing in again within five minutes: the password with two-factor or a passkey, never the password alone", "refuses an admin with neither two-factor nor a passkey, and tells them to set one up", "uses a ticket once, for one session and one package hash"; `e2e/tests/plugins-approvals.spec.ts`: "approves a server package nobody signed after signing in again with a passkey, and revokes it (decision 0011)" |
| A stolen session adding a passkey, which then signs in without the password | Adding one needs the password first, for that session and five minutes | `shade/test/features/team/server/team.passkeys.test.ts`: "needs the password first, for this session only and for five minutes", "is for a person who is signed in, never without a session" |
| An old invitation or password link used after the address changed hands | Links go when the address is no longer the member's, or an admin sets the password | `shade/test/features/team/server/password-links.test.ts`: "forgets every password link once the address it went to no longer belongs to the member, or an admin sets the password" |
| A rate-limit counter reset by a Redis restart letting a burst through, or sign-in let through while Redis is down | Per-account limits and audited refusals still hold; counting stays atomic per attempt; while Redis is down sign-in is refused with 503, never uncounted | `protection.auth-limits.test.ts`, on Valkey; `apps/api/test/http/middleware/protection.rate-limits.test.ts`: "refuses signing in with 503 before Better Auth sees it, for the team and for users, recorded in the error log"; `approvals.test.ts`: "refuses signing in again as UNAVAILABLE while its attempts cannot be counted, before the password is checked" |
| Keeping the owner from a reset by spending the inbox's budget | Reset links have a budget of their own | `protection.auth-limits.test.ts`: "gives reset emails a budget of their own, so sign-up and resend requests never keep the owner from a reset", "sends one inbox 3 sign-up and confirmation emails an hour together; other inboxes still get theirs" |
| Pre-account hijacking with open user sign-up | Confirming takes the token and the password; Better Auth's link is off; a reset confirms and ends every session; a second sign-up sends the owner a link | `shade/test/features/accounts/server/users.test.ts`: "never confirms through Better Auth’s own link, however it is reached (decision 0010)", "gives the address to its owner when someone signed up with it first (pre-account hijacking, decision 0010)", "ends every session when the password is reset, so nobody keeps a way in (decision 0010)", "sends the password link as a reset email that confirms the address once used"; `apps/api/test/flows/user-confirm.test.ts`: "gives a stranger who signed up with someone else’s address nothing, even when the link is opened", "runs the whole flow from the email as sent: sign-up, the link in it, the account page with a wrong and the right password", "refuses another site’s page, malformed input, and works only while accounts are on", "limits guessing the password with one link to ten a quarter hour, however many addresses ask" |
| A reset token in a log, analytics or browser history | The token travels in the fragment; Better Auth's redirect answers 404; a reset with the token in the query string is refused (400) | `users.test.ts`: "leads to the account page the user came from, on the site only, with the token in the fragment (decision 0010)"; `apps/api/test/flows/user-reset.test.ts`: "runs the whole reset from the email as sent: the token only in the fragment, Better Auth’s redirect refused" (which also posts the token in the query string and expects 400), "sends the user the site’s account page with the token in the fragment, and the reset works", "refuses an editor without the permission (403), an unknown user (404), and no session (401)" |
| A user's session reaching the admin, or a team member's the user routes | Two instances with their own cookies and keys | `users.test.ts`: "keeps users out of the admin: an editor session is not a user session, and the other way round" |
| Telling accounts apart by timing or by the answer | Every bad sign-in fails the same way; reset links never say whether an account exists | `shade/test/features/team/server/team.test.ts`: "fails every bad sign-in identically, without revealing accounts by timing"; `password-links.test.ts`: "never tells whether an account exists, and sends nothing to unknown, inactive or AI accounts" |
| Locking every admin out | The last active admin is never removed, under row locks | `team.test.ts`: "never removes the last active admin and blocks self-lockout", "keeps one admin when two are demoted at the same moment", "never deletes the last active admin" |
| A flood of user sign-ins keeping the team out, or exhausting memory | Two lines, the team first, at most 50 waiting and 10 seconds each, then 503 | `shade/test/features/team/server/crypto.limit.test.ts`: "keeps at most 50 waiting in each line, refuses the next as UNAVAILABLE, and lets editors go first", "refuses a hash that waited 10 seconds as UNAVAILABLE and takes it out of the line" |
| A custom role reaching what stays with admins, an admin or AI account given one, or a role in use deleted | The Roles service refuses them; `can()` refuses admins' actions to a custom role whatever its stored row lists | `shade/test/kernel/permissions.test.ts`: "never grant an action that stays with admins, whatever the stored role lists", "cannot be given email.send, which only the system and admins hold"; `shade/test/features/team/server/roles.test.ts`: "keeps users, tokens, the audit log, settings and plugins with admins", "lets a role read the settings, but not the records with personal data behind them", "refuses admins' actions, unknown actions and keys, roles for non-editors, and deleting a role in use" |
| A plugin's role holding a core action, another plugin's action or another plugin's role (point 17) | The loader refuses the manifest; the Roles service refuses the action, a forged request too, and never takes a required one off | `shade/test/kernel/plugins/loader.test.ts`: "rejects a team role naming a core action, another plugin's action or another plugin's role (plugin roles)"; `roles.test.ts`: "lets an admin rename a plugin role and change its other actions, never its required ones or anything outside the plugin"; `e2e/tests/plugin-roles.spec.ts`: "the Roles screen shows a plugin's role with its required actions locked and only the plugin's actions" |
| A plugin role's holder managing anyone outside its `team.roles.give`, giving a core role, an admin's role or another plugin's, or making an admin (point 17) | Core's team services check the member's role and the role given against the caller's role's `manages` | `shade/test/features/team/server/team.plugin-roles.test.ts`: "refuses giving a role outside the list: core's roles, an admin's role, another plugin's, none", "refuses touching a member outside the list, whatever the request", "lists only the members of the roles it manages"; `e2e/tests/plugin-roles.spec.ts`: "a lead sees only the members of the roles it manages on the Team screen, and invites one" |
| An update undoing an admin's choices, or a removed plugin's members keeping access (point 17) | Updates only add; removal deactivates the members | `roles.test.ts`: "on an update adds what the plugin newly declares, and never puts back what an admin took off", "removing the plugin takes its roles away and deactivates their members, who keep their history" |
| A team member reading, searching or changing a field their custom role hides or makes read only, through the admin, the API, a token, a related entry, a version, a comparison or a restore (point 18) | The entry services apply the role's field rules on every read and write; the Roles service keeps rules to real fields and away from plugin roles | `shade/test/features/entries/server/field-rules.test.ts`: "leaves hidden fields out of what the admin reads: lists, entries, versions and what changed", "refuses filtering, sorting and searching on a hidden field", "leaves hidden fields out of related entries read with depth", "keeps read-only and hidden fields as stored on a save, and refuses one sent changed, naming it", "gives read-only and hidden fields their defaults on a create", "guards another language's text the same way", "restores a version without touching the fields the member may not change", "holds for a token of the member: a data token keeps its grants, within its owner's field rules"; `shade/test/features/search/server/search.test.ts`: "never finds an entry by a field the team member's role hides (point 18)"; `shade/test/kernel/permissions.test.ts`: "apply to an editor with the role and to every token of theirs, and to nobody else"; `permissions.test.ts`: "never hide a collection's title field: it shows in pickers, the trash and the audit log, so it may only be read only"; `roles.test.ts`: "keeps field rules per collection, which reach the permission check, the session and the audit (point 18)"; `e2e/tests/field-rules.spec.ts`: "a custom role hides one field and makes another read only" |
| A team member editing, deleting, publishing or restoring an entry outside their custom role's entry limit, through the admin, the API, a token, a version restore, the trash, a schedule, a review or a bulk action (point 19) | The entry services check the limit on the entry's locked row after their own permission check; publishing's schedules and reviews check it before they act; each item of a bulk action is a request of its own | `shade/test/features/entries/server/entry-limits.test.ts`: "limited to their own entries, lets a member change those, and view but not change the others", "limited to their group's entries, lets a member change those and their own, never another group's", "holds for restoring a version and deleting forever", "checks each item of a bulk action, so a mix of entries is partly done and the refused ones are reported", "holds for a member's tokens: automation and data tokens follow their limits", "holds for schedules and reviews: scheduling, approving and sending back count as publishing"; `shade/test/kernel/permissions.test.ts`: "limit editing, deleting and publishing to their own entries, or their groups' (and their own), never viewing or creating", "apply to an editor with the role and every token of theirs, and to nobody else"; `e2e/tests/entry-limits.spec.ts`: "a custom role limited to the group's entries: another group views, the same group edits" |
| A member putting an entry in their group to reach it, or joining a group (point 19) | Only admins (`team.manage`) change groups and an entry's groups, on session-only routes; an entry takes its creator's groups once, when it is made | `shade/test/features/team/server/groups.test.ts`: "is for admins only: editors, custom roles and nobody signed in are refused"; `entry-limits.test.ts`: "lets admins change an entry's groups, audited, which moves it in or out of a member's reach", "copies the creator's groups onto a new entry, for a person and their tokens, never for core, plugins or services"; `apps/api/test/sweep/access-table.ts`: the `/api/team/groups` and `/api/collections/:slug/:id/groups` lines |
| A deleted group still opening entries to its former members (point 19) | Deleting a group cascades to `entry_groups` and `team_group_members` | `entry-limits.test.ts`: "takes a deleted group off every entry, and a member then reaches only their own" |
| A role taken away still working | Roles take effect on the next request | `roles.test.ts`: "changes take effect at once, and the role can be taken away"; `e2e/tests/roles.spec.ts`: "a custom role gives an editor exactly the chosen actions" |
| An account given the `plugin` role to escape custom roles, or a person passing as a plugin | `TeamRole` refuses `plugin`; `TeamMemberName` refuses `plugin:` names | `permissions.test.ts`: "cannot be given to an account, so it never gets a custom role either (0010)"; `team.test.ts`: "never lets a person pass as a plugin: no "plugin:" names, and the audit log marks a plugin by its role (decision 0011)" |
| A token doing more than its kind | Read tokens only read; only build tokens report builds; data tokens reach their collections within their owner's role | `permissions.test.ts`: "only read, whatever the owner may do", "never report builds; only a build token does", "reach only their collections, read or write, within the role of their owner"; `apps/api/test/routes/data.test.ts`: "refuses everything else: other collections, writing with a read grant, no token"; `team.test.ts`: "creates, limits by kind, expires and revokes API tokens" |
| An automation token doing what stays with people, outliving its owner's rights, or mixed with a session | The actions no automation token holds; its owner's role **and** its list; session-only route groups; never a token and a cookie together | `team.test.ts`: "makes automation tokens that act as their owner, within the actions chosen and never past them (point 14)", "expires and revokes automation tokens like the others"; `apps/api/test/sweep/access-sweep.ts` (run by `access.test.ts`): "takes an automation token or a session on the admin API, never both, and never mixes them up (point 14)"; `e2e/tests/tokens.spec.ts`: "creates an automation token that may use the admin API with only the actions chosen" |
| The AI publishing, deleting or touching configuration | The AI's ceiling (`CEILINGS.ai`, classes `admin` and `never-ai`), read by `decide()` and `isMcpForbidden`; the `ai` role drafts only | `shade/test/features/ai/server/mcp/tools.test.ts`: "never uses a forbidden action", "classifies every action as allowed or forbidden (new actions must be decided explicitly)", "never lets MCP publish or delete entries of any collection, a plugin's too", "drafts entries, never publishing them" |
| A role checked by hand beside `decide()`, which the one model no longer sees | A rule of who may do something is an action or a step with classes (point 4), asked with `can()`; what a service refuses beyond `decide()` is named in one table, by rule | `shade/test/kernel/permissions.test.ts`: "decides %s as the check it replaced did, for every principal and token"; `shade/test/contract/service-access.test.ts`: "%s lets in exactly whom decide() and its own rules let in" (`service-principals.ts`) |
| An account step called on a visitor's behalf by a page: signing out, deleting, or reading who is signed in for another site | The account action reaches only SHADE's own routes, by fixed steps; only reading who is signed in runs on load; the user API answers the site's origin only ([0009](0009-signing-in.md)) | `packages/render/test/account.test.ts`: "reaches only SHADE's own account routes"; `packages/tree/test/events.test.ts`: "account reads who is signed in on load, and changes the account only from a form a visitor sends with its fields" |
| An email link's token reaching the page, a binding, the state, analytics or the history | Read once by the island runtime, taken off the address bar at once (also an older `?token=`), kept in memory, given only to its step | `account.test.ts`: "takes an email link's token off the address bar at once, and gives it only to its own step"; the site's `e2e/site.spec.ts`: "the account pages keep the token of a link off the address bar, and out of the page" |
| More of the visitor than their name and email in the page | The account state holds `name` and `email` only, whatever the session answers | `account.test.ts`: "reads who is signed in, their name and email only, with the visitor's cookie" |
| Learning who has an account from the reset form | A reset request says the same either way | `account.test.ts`: "links emails back to this page, and says a reset link was sent whether the address has an account or not" |
| A bug in background work doing what an admin can (point 16) | The `system` role holds only `SYSTEM_ACTIONS` and reads collections | `permissions.test.ts`: "holds exactly SYSTEM_ACTIONS of core's actions", "reads every collection but never writes, publishes or deletes, and gets no plugin's actions" |
| Background work passing as a signed-in person (point 16) | `assertSignedIn` refuses the system actor | `permissions.test.ts`: "is nobody signed in" |
| Core's own work started in a plugin's context passing as that plugin, or the plugin as the system (point 16) | `systemContext` records its context as no plugin's | `shade/test/kernel/context.test.ts`: "is no plugin’s: core’s own work never carries the plugin it was called in" |
| Core's email sent by any caller (point 16) | `sendEmail` checks `email.send` for core's own mail | `shade/test/features/email/server/email.test.ts`: "sends core's own email only as the system or an admin, never as an editor or nobody" |

What is left: the owner's own mailbox. Whoever reads it can confirm or reset any account for that address, as with every
email-based sign-in. A confirmed account whose password the stranger chose can still come about, but only with the
owner's help (entering a password the stranger gave them, or passing the link on); the confirmation email says to ignore
it when one didn't make an account, and a reset ends it. Better Auth's limiter for the team keeps its counts per
process: a second line only, SHADE's is the one that holds. The advisory check reads GitHub; reviewing what it finds
stays a person's work. Trusted plugins and `shade-site` could import Better Auth or reach the users' auth through the
API's process: a trusted plugin can do anything that process can
([0011](0011-trusted-and-untrusted-plugins.md)); the official plugins and the site can run the same import scan
(`modulesIn` in `shade/test/features/team/server/auth.test.ts`) in their own tests, and until they do their reviews
check it.

| Threat | Defence | Proven by |
| --- | --- | --- |
| An action registered without a ceiling class reaches plugins, tokens or AI | The type refuses a core action without classes; registration refuses a plugin's | `shade/test/kernel/permissions.test.ts`: "decides the classes of every registered action: core's, collections' and plugins'", "refuses an action without decided classes, or with unknown ones (point 4)" |
| A custom role widened by the change to grants | Before 0.1.0 there are no stored roles to convert (0004 point 6); the role service builds grants from what an admin chooses, and the access sweep runs on every change | `shade/test/features/team/server/roles.test.ts`; the access sweep (`apps/api/test/sweep`) |
| A token outlives its member's demotion | Token grants are intersected with the member's at every request | `shade/test/features/team/server/team.tokens.test.ts`: "shrinks every kind of a demoted member's tokens at once" |
| A token is used on an API it was not made for | Each kind's surfaces are its preset's; a route asks for a surface | `shade/test/features/team/server/team.tokens.test.ts`: "accepts each kind on its own surfaces only"; the access sweep (`apps/api/test/sweep`) |
| A plugin role grants a core action | Plugin roles may only hold the plugin's own actions | `teamRoleProblems` today; (to be built) the same rule on the unified roles |
| `manages` lets a member hand out a role above their own | `team.roles.give` only names roles of the same plugin and never `admin`; only a plugin role holds it, in person | `shade/test/kernel/plugins/loader.test.ts`: "rejects a team role naming a core action, another plugin's action or another plugin's role (plugin roles)"; `shade/test/kernel/permissions.test.ts`: "gives the roles of a plugin role's team.roles.give to its holder in person, never to a token of theirs or the AI"; `shade/test/features/team/server/team.plugin-roles.test.ts` |
| AI publishes | `never-ai` on publish and delete of every collection, in the ceiling, not in a tool list | `shade/test/kernel/permissions.test.ts`: "refuses to the AI exactly what MCP never reached, with publishing and deleting every collection", "refuses a collection that grants the AI publishing or deleting, or names unknown classes" |
| A plugin acts as a member who never started its work, or keeps acting after they lost their rights (point 11) | A run starts only on the member's own session request of that plugin, recorded by the dispatcher; each step reads the member as they are now and refuses an inactive one; untrusted plugins never get one | `shade/test/features/team/server/member-runs.test.ts`: "starts nothing for an id not from a session request: a job, a made-up context, another plugin's request", "reads the member's role as it is at each step: a role changed mid-run counts at once", "refuses a member no longer active", "refuses an untrusted plugin, and a context SHADE did not make for a plugin" |
| The classes widen what a list refused | Each list is checked against the classes it became | `shade/test/kernel/permissions.test.ts`: "refuses to custom roles exactly what stayed with admins", "refuses to plugins and programs exactly what was forbidden to plugins", "refuses to tokens exactly what was forbidden to automation tokens"; the access sweep (`apps/api/test/sweep`) before and after |

## Consequences
- A new Better Auth plugin, a new import of it, a changed security option or another version is a reviewed change: the
  test fails until its list, `REVIEWED_VERSION` and this record say so. The test and `better-auth-advisories.mjs` read
  this record: its file name, the backticked names above, the section *The advisory check* (its last
  "Against `<version>`" line is the version checked) and every GHSA id it names.
- The way out stays open. SHADE owns its team, roles, custom roles, API tokens, user tables, links and user API, and
  its own password hashes (scrypt). Replacing Better Auth means swapping each part's `auth.ts` and `auth-store.ts` and
  Better Auth's tables (`auth_users`, `auth_sessions`, `team_credentials`, `auth_verifications`, `auth_two_factors`,
  `auth_passkeys`, `user_logins` and the users' session, account and verification tables) in one migration, not the
  accounts, the frontends or the API.
- Every frontend with user accounts needs the confirm and reset steps, with the token read from the fragment
  (`location.hash`) and cleared with `history.replaceState`: `@shadestack/render`'s account action does this, and the
  website plugin's account starters use it (shade-docs: `content/3.guide/4.users-and-security/2.user-accounts.md`). A
  user who resets is signed out on every device.
- Tables `custom_roles` and `team_members.custom_role`; the actor carries the custom role's key. Review workflows build
  on custom roles that may update but not publish ([0008](0008-content.md)).
- `api_tokens` has a `grants` column, the automation token's actions and the kinds `read`, `build`, `mcp`, `data`,
  `automation` and `service`.
- A site behind a static host's proxy sets `SHADE_PROXY_SECRET` on both sides, or its visitors share one budget.
- The audit log tells core's background work from a person (`system: <name>`), and a bug in a schedule cannot do what an
  admin can. `SYSTEM_ACTIONS` is one more list to keep: a new background job adds what it needs there, in the same
  change.

- `can()` becomes one function with one order; the seven lists become one table and a class per action.
- Every token kind narrows with its member, not only automation tokens.
- Custom roles, plugin roles and built-in roles show on one Roles screen with the same editor.
- The four new plugins declare actions, classes, default grants and roles, and use `assertCan` and `conditionsOf`;
  nothing in them depends on a token kind or a list.
- A small change for admins: field rules and entry limits are shown as conditions on the collection's grants.

## Revisit when
- A client needs another Better Auth plugin: organisations, an identity provider (the OAuth 2.1 provider plugin) or SSO.
  Each gets its own decision and review first.
- A release's advisory check finds an advisory that touches SHADE's parts.
- A client's identity provider speaks only SAML (an old ADFS, some government providers), or a client wants people
  turned off at the provider to lose SHADE at once (SCIM) (0009 point 10).
- CI runs again on GitHub's runners ([0005](0005-releases-docs-and-the-native-flake.md)): the weekly `advisories` job then runs
  too; see that a failure reaches someone.
- The owner being kept from a reset link shows in the audit log for real: a reset only an admin can send, or a budget a
  used link restores, would be next.
- A client's frontend can't ask for the password on confirming: only with a confirmation that proves more than a GET,
  never by switching `/verify-email` back on.
- Redis outages make the 503 on sign-in a real cost.

- A client needs a member with two roles at once.
- A plugin needs a condition other than fields, entries or scope.
- Users need an ability that also needs an admin action (it would cross 0009's line).
