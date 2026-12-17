# 0010 — Permissions: principals, roles of grants, ceilings and account roles

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except the `entries`
condition on a plugin's own actions, which comes with the first plugin that filters by it (point 8). How it is built:
`shade/kernel/README.md` (permissions and `can()`), `shade/modules/team/team/README.md` (roles, plugin roles, groups,
member runs and API tokens), `shade/modules/content/entries/README.md` (field rules and entry limits) and
`shade/modules/accounts/accounts/README.md` (account roles). Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026, to be built): points 1, 6 and 7; the body changes with the batch that builds each (point 1 is built). Changes: [history](history/0010.md).

## Context
Better Auth signs people in ([0009](0009-signing-in.md)); everything that decides what someone may do stays out of it.
On 15 November 2026 who may do what was decided in 19 places: built-in, custom and plugin team roles, a plugin's and a
program's `uses`, the system actor, field rules and entry limits, six token kinds with a flag or column each, seven
overlapping lists of hard ceilings, and the checks outside actions (account roles, the website plugin's editor roles,
capabilities, hand-written role checks, switches, maintenance, origin). `can()` walked nine branches, one per kind of
actor or token, and every new feature had to pick which lists its actions went on.

Work nobody signed in started (schedules, core's background work, notification methods) ran with a context built by
hand: a made-up admin that could do anything and showed as an admin in the audit log, or no actor at all, which passed
only because the email service checked no permission. Plugins had their own actor; core's own work had none.

## What it decides
1. **Principals.** Everything that acts is one of six kinds: **member** (a team member, person or AI account),
   **token** (always of a member), **package** (an installed module acting as itself), **program** (an approved client program),
   **system** (core's unattended work) and **account** (a visitor signed in with an account). Each request or job has exactly one;
   running module code for the caller keeps the caller's, acting as the module uses the module's. The principal is the
   kernel's: recorded when it makes the context with the tenant it acts in, it travels with every context made from it,
   and code that makes a context over it can't change it.
2. **A grant** is an action, optionally with **conditions**, which only narrow. Two exist, for collection actions only:
   - `fields`: per top-level field, `read` or `hidden` (point 18);
   - `entries`: `own` or `group`, for update, delete and publish (point 19); groups stay team groups.

   Plugins' own actions may carry the `entries` condition on their own tables through the SDK (point 8).
3. **A role is a named set of grants.** Built-in roles (`admin`, `editor`, `ai`), custom roles and plugin team roles
   are one thing with an origin (core, an admin, a plugin), shown on one Roles screen with the same editor. A plugin
   role holds only that plugin's actions; `required` and `declared` stay attributes. Who may hand out which role is
   one grant, `team.roles.give` with the condition `roles: [...]`. A member holds one role.
4. **Ceilings come from the action, not from lists.** Every action is registered with **classes** where it is declared
   (core features, collections, plugins), and one table says which classes each holder may never hold. The type
   refuses a core action without classes, the loader a plugin's, and a test checks the classes give exactly what the
   seven lists gave.
   - `admin`: only the `admin` role (and core's own work within its fixed set); never another team role, a plugin
     or a program;
   - `in-person`: a signed-in person, never a token;
   - `reauth`: every use signs in again first (the backup download, the instance and audit exports), so no token,
     plugin or program holds it; approving a plugin package or a program is one step of managing them, which signs in
     again for that step;
   - `never-package`: never in a plugin's or program's grants;
   - `never-ai`: never for an AI member or MCP; publish and delete of every collection carry it, except the delete of a
     collection whose definition says `aiDeletes` (Dimitri, 27 November 2026: "Let it delete", confirmed "Correct"). A
     plugin opts its own collection in and grants `delete` in its `access.ai`. The AI's delete is then allowed only when
     both hold: the AI member calls with its MCP token (`decide`, through the delete's lift of `never-ai` over MCP,
     which content declares as it registers the collection and no plugin may declare), and the call runs in a context core made for the
     plugin that owns the collection while the AI's MCP actor is in place (entries' `can()`, which asks
     `pluginOfContext`: a mark a plugin's code can't claim by setting a field). That is the plugin's MCP tool, which the
     MCP server runs in such a context, or the plugin's own offered calls, checks and data sources running in that
     request. An AI member's data token, any other route, core's tools and another plugin's code are refused, so the
     owning plugin's checks can't be gone around. It deletes to the trash, where a person restores or removes it for
     good (the AI is refused restoring and purging, whatever its grants). Publishing carries it always.

   The ceilings: the `admin` role none; any other team role `admin`; an AI member `admin` and `never-ai`; a token
   `in-person` and `reauth`, and its member's row too; a plugin and a program `admin`, `never-package`, `in-person` and
   `reauth`; core's own work none. A **step** is part of what someone does that only a ceiling limits: everyone but
   core's own work holds it, no grant gives or takes it, and it is checked beside the action it is part of. Core's
   steps replaced the role checks written by hand in those services: signing in at all (never the AI), signing in
   without the identity provider where it is required (admins only), making a preview link (a person signed in, never
   the AI or a token), and undoing an AI change or changing a media item beyond its alt texts (never the AI).
5. **Tokens are their member's grants intersected with the token's own.** A token has its own grant set and a
   **surface** (content, data, admin or MCP). The six kinds stay as stored names and become presets, so the surface
   follows from the kind and is not stored: read (every read action, on the content surface), build (read plus
   reporting builds), data (chosen collections, on the data surface), automation (chosen actions on the admin API,
   never `in-person`), MCP (the AI member's grants, on MCP) and a program's token (point 6). At run time a token holds what both its member's role and its own set allow, so every kind of a demoted
   member's tokens shrinks at once. A route asks for a surface, not for a kind.
6. **Plugins, programs and the system hold grants directly.** A plugin's `uses` and a program's declared uses are their
   grant sets, under their ceilings. The system holds the set the modules declare as their `system` grants and reads
   every collection (point 16). A program stays its own principal, not its approving admin's token
   ([0006](0006-programs-and-shade-desk.md) point 2); its token only carries the principal.
7. **One decision function**, `decide(principal, action, target?)`, replaced the branches of `can()`. It answers
   `allowed`, or `refused` with a reason, checked in this order: `switched-off` (plugin, module: the action's owner
   is off, or a module paused), `ceiling` (the class), `not-granted` (an unknown action too) or `condition` (field or
   entry). Every action has one owner, recorded as it registers: the kernel, the module that declares it, or the plugin
   that declares it, a plugin's collections included; the kernel's are never switched off. Maintenance stays a request's check,
   before any service. `can()` and `assertCan` are thin wrappers. The reason feeds the refusal messages, the
   refusal's audit entry ([0018](0018-errors-alerts-and-security-testing.md) point 6) and a "why can't they" line on the
   Roles screen.
8. **What new plugins build on.** A plugin declares its actions with classes, default grants for `editor` and `ai`, and
   its team roles, and calls `assertCan` with the entry. Collections' entries get field and entry conditions from the
   entry services, so a plugin saving through the SDK needs nothing more; for its own tables the SDK returns the
   `entries` condition as a filter (experimental in 0.1). The Roles screen offers `entries` on a plugin's own actions
   only with the first plugin that filters by it, so an admin never sets a condition no plugin reads. Nothing in the
   new plugins depends on a token kind or a list. In particular:
   - **payments:** refunds and reading payments are actions with classes; commerce's refund runs as the member who
     pressed Refund;
   - **forms:** submissions are the plugin's own table (built 18 November 2026): editors read and delete them, the AI
     neither. The AI's tools have actions of their own, granted to `ai`, which show no answer unless an admin switches
     it on; each read with answers is audited. (to be built) Reading submissions can carry the `entries` condition
     (submissions of forms the member's group owns);
   - **editorial:** submitting for review stays an update without publish; approving is the publish grant with its
     `entries` condition; schedules re-check the scheduling member's grants when they run;
   - **import:** runs as the member who started it, each row decided like a save (point 11).
9. **What stays apart.**
   - **Users' abilities** keep their own namespace (point 27), in the same shape: an account role is a named set of
     ability grants with one condition, `scope`: a plugin's table (point 22), or core's `organisation`, where a
     membership names an organisation the account belongs to and leaving it ends the membership
     ([0009](0009-signing-in.md) points 21 to 31). Who gives roles is the grant `accounts.roles.give` with
     `roles: [...]`, as `team.roles.give` is for the team.
   - **Capabilities** ([0011](0011-trusted-and-untrusted-modules.md)) decide what a plugin's code may reach, not which
     data operations it performs: a separate layer, where trust is one property of a capability.
   - **The website plugin's editor roles** (website:0003) stay: designer and builder are its actions; node locks are
     data inside the tree, not permissions.
   - Origin checks, rate limits and the session/token split stay request protection, not permissions.
10. **Stored names.** A custom role's actions, field rules and entry limits are one grants column; tokens keep their
    kind, grants and actions columns, the actions holding the token's own set; built-in roles stay code. Audit action
    names do not change, and an audit entry's meta takes the current words. Until 0.1.0 these are plain generated
    migrations, with no conversion of rows ([0004](0004-an-instance.md) point 6).
11. **Work a member starts and a plugin finishes as them** (Dimitri, 18 November 2026). A plugin's job runs as the
    plugin, so an import's rows would hold the plugin's grants, not the member's. A trusted plugin may instead finish it
    as the member, narrowly:
    - a run starts only in the plugin's own session route, for the team member signed in there with the cookie, as
      recorded by the dispatcher where the plugin can't set it; a token, a job, a schedule, another plugin's request or
      an id the plugin merely knows starts nothing (FORBIDDEN);
    - each step (each row) acts as the member is at that moment: their role now, refused for a run the plugin did not
      start or that ended, a member no longer active and an untrusted plugin;
    - a run ends when the plugin ends it, the plugin is uninstalled or the member deleted;
    - experimental until a second plugin uses it; trusted plugins only (0011).
12. **Roles of the team.** `admin` (everything), `editor` (content, publishing, media and rebuilds; no team, tokens,
    settings or audit log) and `ai` (reads and drafts; never publishes, deletes, uploads or touches the site's
    configuration; media changes limited to alt text). An actor's role adds three no account can have: `package` (rights
    only from its declaration, 0011), `system` (point 16) and `program` (exactly the actions its approved declaration
    uses, [0006](0006-programs-and-shade-desk.md) point 2). A person's name may not start with `package:` or `program:`. None of them
    gets a custom role. These roles are the team's only; accounts have the roles plugins declare (point 20).
13. **Custom roles**: a named set of grants made on the Roles screen by admins, beside the built-in roles, read only.
    - It replaces an editor's defaults: an editor with a custom role has exactly its actions. Admins, AI accounts,
      plugins, the system and services cannot get one.
    - It may hold every registered action except those of class `admin` (the team, roles, tokens, audit, errors,
      plugins, features, maintenance, services, changing settings, private records, giving account roles, backups'
      download, the instance export and core's own email). It may read settings, never the records behind private
      reads. The Roles service refuses admin actions when a role is written, and `decide()` refuses them whatever the
      stored row lists.
    - Deny by default: an action a role does not list is refused, a switched-off plugin's actions too, and an action
      that no longer exists is ignored.
    - It takes effect at once: the change is announced and every container re-reads it, and every 60 seconds in case a
      message was lost ([0007](0007-postgres-and-redis.md) point 3); a member's permissions follow on their next request.
    - A role in use cannot be deleted: its team members are listed first, to move them.
    - Every change is audited and raises the `admins` security alert.
14. **API tokens are SHADE's own**, for systems, not people: hashed, shown once, with expiry, revocation and last use
    (to the minute, so most requests write nothing), made and revoked on the tokens screen under `tokens.manage`, where
    a token's kind and, for a data token, its collections, or for an automation token, its actions, are chosen; every
    change is audited. Better Auth's API keys are not used.
    - **read** only reads, whatever its owner may do. **build** reads and reports builds; no other token does.
      **mcp** is for AI accounts' MCP clients; leaving the `ai` role loses them.
    - **data** gives per collection `read` or `write` on the data API (in the OpenAPI document), as its owner **and**
      within its grants: nothing else, and never a collection whose entries have an address
      ([0008](0008-content.md)). The same services, checks and audit as the team, marked as via the API.
    - **automation** is for an admin's own trusted scripts that write content and would otherwise meet the sign-in
      limit. An admin makes one only for themselves, always with an expiry and an explicit list of their own actions.
      It works only on the admin API and holds what its owner's role allows now **and** its list, so a right lost or
      an owner gone ends it too. What stays with people is enforced twice: no token of any kind holds an `in-person`
      action (since 16 November 2026), and route groups that take a session only refuse any `Authorization` header. A
      person's own account and signing in again refuse a token too. A request is a token's or a session's, never both.
    - **program** is made only when an admin approves a client's program, never on the tokens screen ([0006](0006-programs-and-shade-desk.md) point
      2), accepted where a read or data token is (never on MCP), and acts as the program with exactly its declared
      actions, never one a plugin may not hold. It belongs to the approving admin, so it ends with their account, and is
      revoked with its program. Managing programs stays with admins.
    - **Recent calls** (14 November 2026): each call a token made is kept with when, the method, the route's pattern
      (never the path or query), the status, the time taken and the client as a keyed hash, never the IP. Written in
      batches, so a request never waits and a failed write is only logged; at most 10,000 per token, purged after 30
      days, at least 7 ([0017](0017-privacy-and-the-european-market.md) point 4). Admins see them; they are left out of
      the instance export ([0007](0007-postgres-and-redis.md) point 11.3) and of a person's own export.
15. **The AI drafts, a person decides.** MCP is a route group of the API with its own token, actor and rate limit
    ([0003](0003-the-code-and-the-api.md)). Its safety comes from these checks, not from a process: deny by default,
    drafts only, and the AI's ceiling (classes `admin` and `never-ai`), which no tool may use and no grant gives the
    `ai` role: plugins, releases, uploading and deleting media, settings, private records, `accounts.roles` (account
    roles), the team, tokens, the audit and error logs, rebuilds, and publishing or deleting any collection's entries, a
    plugin's included, except moving to the trash the entries of a collection that says `aiDeletes`, over its MCP token
    and in a context core made for the owning plugin (point 4). A collection whose `access` gives the AI publishing, or
    deleting without `aiDeletes`, is refused when registered. What the AI may do with the site's header and footer is
    the website plugin's to say (website:0001); its headers and footers say `aiDeletes`, and its own tool refuses one
    the site shows. Each tool call is checked again in core, whoever calls the server: an AI member with its MCP token,
    or nothing; an AI context without a token gets no tool.
16. **A system actor for core's own work.** Work no person started acts as the system, never as a made-up admin or as
    nobody, so the audit log tells it from a person and a bug in it cannot do what an admin can.
    - 16.1. A `system` role holds the actions core's background work needs, each declared by the module that owns it
      as a `system` grant ([0019](0019-kernel-modules-and-flavours.md) point 1.3; reading content,
      media, settings, the error log and plugins; updating settings; managing plugins; sending core's email), and
      reads every collection, never writing, publishing or deleting one or holding a plugin's actions. A new
      background job adds what it needs to its module's declaration in the same change. Anything else is refused like any actor, and
      nothing that needs a signed-in person accepts it.
    - 16.2. One function builds the system's context from the one it is given, so no context is built by hand. The
      audit log shows `system: <name>`. Made over a plugin's context it is no plugin's: the system's actions never mix
      with the plugin's checks. Where there is no context to start from (a process's thread, a trigger with no
      request behind it), `rootContext` builds it from the database alone (2 December 2026). An architecture test
      holds this: outside the kernel, no context or object is given an actor from the kernel's actor makers (system,
      plugin, plugin reader, program), nor an `actor` through a context descriptor (`Object.create`,
      `Object.defineProperties`, `Object.defineProperty`). The exceptions are counted places in the architecture
      map, which may only shrink; an actor object written by hand is out of scope.
    - 16.3. The email service checks a permission like every service: sending core's own mail, held by the system and
      admins. A service sending mail on a person's behalf checks its own action first, then sends as the system. A
      plugin's mail keeps its `email` capability; core's sending is never a plugin's, MCP's or a custom role's.
    - 16.4. A plugin's own work keeps its plugin actor ([0011](0011-trusted-and-untrusted-modules.md)); nothing here
      widens a plugin.
17. **Plugin roles** (13 November 2026). A plugin may declare team roles of its own in its manifest
    ([0012](0012-the-module-sdk-and-how-modules-connect.md)). They are custom roles of that plugin (point 13), under
    `<plugin>.<role>`, given to an editor like any custom role, so "not too many admins" is solved without widening a
    role.
    - 17.1. **Only the plugin's own.** Each role has a label and description, `required` actions it always holds,
      default actions and, optionally, a `team.roles.give` grant naming the plugin's roles whose members a holder may
      manage. A core action, another plugin's action or role is refused at load. Untrusted plugins have no roles.
    - 17.2. **On the Roles screen**, as "<Plugin>: <Role>": an admin may rename it and add or remove the plugin's other
      actions; required ones are locked, nothing outside the plugin is offered, and the role service refuses both,
      forged requests included. The roles it gives are fixed by the plugin. It can't be deleted while the plugin is
      installed.
    - 17.3. **Managing the plugin's members.** A holder of `team.roles.give` may, on the Team screen, list, invite and
      create (by invitation, never a password), move between the listed roles, deactivate and delete members whose
      role is listed, and nobody else: never give another role, make an admin, change roles or reach another core
      screen. Core's team services check that the member's current role and the role given are both named by the
      caller's grant, for a person signed in only, never a token or the AI. The same invitation, expiry and limits as an
      admin's; each change audited with the plugin's name. The plugin's code has no SDK service for it yet.
    - 17.4. **Updates, turning off and removal.** The roles are a consent entry (0011): an update adding a role, a
      required or default action or a managed role asks again. At start an update's new actions are added; an admin's
      choices are never undone, and `required` and the roles given follow the manifest. Turned off, nothing changes.
      Removed, its roles go and their members are deactivated and marked, keeping their history but unable to sign in
      until an admin gives them another role; reactivating one needs a role in the same request (the editor defaults count when chosen on purpose), never a fallback.
18. **Field rules of custom roles** (Dimitri, 14 November 2026). On the Roles screen each collection a custom role may
    read expands to its fields, each **Edit**, **Read only** or **Hidden**. Edit is the collection's own permission and
    is never stored, so a role changes nothing until someone sets a field.
    - 18.1. **Stored with the role**, as the `fields` condition of its grants of that collection, per top-level field
      (fields inside a group, repeater or blocks field follow theirs). The Roles service refuses an unknown collection
      or field, Hidden for a collection's title field (it shows in briefs, pickers, the trash and the audit log), and
      any rule on a plugin's role. A change is audited and reaches every container as custom roles do.
    - 18.2. **Who it applies to.** An editor with the custom role and every token of theirs; a data token keeps its
      grants with its owner's field rules on top. Admins, editors with the defaults, AI accounts, plugins, services and
      core's own work have none.
    - 18.3. **Enforced in the entry services**, not only the admin: a hidden field is left out of every admin read
      (lists, entries, singletons, related entries, versions, what changed), and a list refuses filtering or sorting on
      it and searches without it, so a search never finds an entry by it. Published content is unaffected.
    - 18.4. **Writes keep what is stored.** A locked field left out keeps its value; a create gives it its default. A
      read-only field sent changed, or a hidden field sent at all, refuses the save with VALIDATION naming it: more
      honest than ignoring it. Each language is guarded alike; restoring a version keeps the locked fields as they are.
      Publishing and unpublishing change no field; there are no bulk edits or duplicates of entries, and exports of
      entries stay with admins. Known limit: a hidden required field without a default refuses a create or a publish; the docs advise against it.
    - 18.5. **The admin** leaves hidden fields out of the editor and the list, and shows read-only ones disabled, with
      a note.
19. **Team groups and entry limits of custom roles** (Dimitri, 14 November 2026). Beside field rules, a custom role
    may limit which entries its members change.
    - 19.1. **Team groups.** Admins (`team.manage`) make groups on the Team screen and put team members in them, one in several if
      need be. Every change is audited. Deleting a group takes it off its members and every entry; a deleted member
      leaves their groups.
    - 19.2. **An entry belongs to its creator's groups** as they are when it is made; nothing is picked. The creator is
      the team member behind the actor, a token's owner included; core's own work, a plugin and a service start entries
      in no group, and singletons have none. Deleting an entry forever forgets its groups; a plugin's are backed up and
      forgotten with its collections. Only admins change an entry's groups, in the entry editor, audited.
    - 19.3. **The limit**, per collection, one setting for editing, deleting and publishing (not singletons): **All
      entries** (the default, never stored), **Their group's entries** (sharing a group, and their own) or **Only their
      own**. One setting, because publishing only some entries is what reviews already give. Stored as the `entries`
      condition of those grants, and announced as custom roles are; a collection that does not exist, a singleton, or
      any limit on a plugin's role is refused.
    - 19.4. **Enforced in core's services**, on the entry's locked row after their own permission check: saving,
      restoring a version (and so reverting an AI change), publishing, unpublishing, deleting, restoring from the
      trash, deleting forever, scheduling (a schedule's publish is checked again as its maker), reviews and releases.
      Refused with FORBIDDEN naming the collection's entries; emptying the trash keeps what the member may not delete.
      Viewing stays as the collection allows, marked; creating is unaffected.
    - 19.5. **Who it applies to.** An editor with the custom role and every token of theirs. Admins, editors with the
      defaults and AI accounts are unaffected; plugin roles, plugins, services and core's own work have none.
    - 19.6. **The admin** sets it per collection in the role dialog; the list and editor mark an entry the member may
      only view and offer nothing that changes it, and the Trash screen likewise. Bulk actions send each item on its
      own, so each is checked, and the refused ones are counted in one message.
20. **A plugin declares its account roles** in its manifest part `accounts`: each role's abilities (`can`), the roles
    it includes, an optional scope, whether it is the default, and at most one profile table. Core stores a role as
    `<plugin>:<role>` and shows abilities as `<plugin>.<ability>`; a role name is a short key (lowercase letters,
    digits and dashes, at most 60 characters), an ability short keys joined by dots, neither a prototype member. The
    loader reads only a role's own entries; a role has only `can`, `includes`, `scope` and `default`, and the part only
    roles and a profile; at most 50 roles, 100 abilities per role and 50 names in `includes` or in what a role gives.
    - A **default** role (built 18 November 2026) is every account's with a confirmed address while the plugin is
      loaded, with no stored membership; it has no scope, gives no roles and includes no role with a scope or that
      gives roles. No role gives it and giving it is refused, an unconfirmed account never has it, a membership of it
      given before is not counted twice, and other roles may include it. Whether a role may be the default per organisation is settled with the
      `organisation` scope ([0009](0009-signing-in.md) point 25).
    - `includes` makes the layers: only the plugin's own roles, no cycle.
    - `accounts.roles.give` (point 9) names roles a role's members may give and take: only roles below it, never itself,
      beside or above. A scoped role gives only roles with the same scope, in its own scope; one without a scope may
      give any role below it, anywhere.
    - One ability, one scope table: roles per different tables never include each other, and no ability is given by
      roles per two tables.
    - The roles, scopes, abilities and what they give are consent lines. An update that adds a role or ability,
      changes or removes a scope, makes a role the default or widens what is given asks again; taking away asks
      nothing. A package declaring more than its signed capabilities is left out at start, and one without them is
      refused. Account routes are listed with the ability they need.
21. **Core keeps the memberships**: the account, the role, an optional scope with its table, who gave it (a team member
    or an account) and when; one per account, role and scope. They are records in Postgres
    ([0007](0007-postgres-and-redis.md)), registered with privacy: found, exported to the account, erased. Uninstalling
    a plugin backs its memberships up with its data and removes them, so a reinstalled plugin's roles start empty.
22. **One optional scope**: a row of the plugin's own table, which must be one of its tables with an `id`; the scope is
    checked to exist when a role is given. Beside plugins' tables, core has one scope kind of its own, `organisation`
    ([0009](0009-signing-in.md) point 25), a name no plugin's table may take. No other nesting: no roles
    across plugins, no per-row permission lists, no policy language. A membership counts only while it fits its role as
    declared now, so an update never widens what members may do; the admin sees it marked. A membership whose scope
    row is deleted stays and matches nothing.
23. **Core checks before the plugin's code runs.** A route declares the ability it needs. The dispatcher reads the
    session (401 without one), then the account's memberships, and answers 403 unless one gives the ability, or when it
    cannot read it. Memberships are read on every request, never kept in the cookie, so taking a role away counts at
    once. The plugin sees each role it can see, with its scope and abilities.
24. **`inScope`** is the where-clause for "rows in a scope where this account has this ability". Only scoped memberships
    count; without an account it throws UNAUTHORIZED, without such a membership it matches nothing, and a scope that
    is no uuid on a uuid column matches nothing instead of failing.
25. **Who gives roles.**
    - Admins give and take every loaded plugin's roles on the account's screen, with `accounts.roles`: the admin role
      only, never a custom role, a plugin's `uses` or MCP. A role whose members give roles says so first. Roles go only
      to confirmed accounts.
    - Accounts give roles only through `accounts.roles.give`. Core reads the giver's memberships now, never what the
      plugin hands over, and refuses (FORBIDDEN) another plugin's role, one none of the giver's roles can give, a scope
      where the giver lacks the role, and the giver's own roles; an unknown or unconfirmed account is NOT_FOUND, a scope
      that is no row VALIDATION. It works only within the account route's own request, as the account who called it:
      a schedule, a public or session route, another plugin's hook or a giver named in a body gives nothing. The giver's
      memberships are held until the change is written.
    - A manager learns whether an address has a confirmed account. Accepted: managers are the client's trusted host.
    - Every change is audited with who gave it (an account giving it through the plugin is in the entry). Giving a role
      that gives others raises the `account-roles` alert ([0018](0018-errors-alerts-and-security-testing.md)).
26. **Modules stay apart.** A module reads and gives only its own roles. One that requires another may check the
    abilities of roles that module shares ([0012](0012-the-module-sdk-and-how-modules-connect.md)), named
    `<module>:<ability>`, and never gives them. An ability of a module it does not require, or one no shared role gives,
    is refused at load and left out at start. The consent lists the shared roles on the provider and the abilities
    checked on the consumer, in English and Dutch like every consent line.
27. **Abilities are not actions, and the two never cross.** Team members' actions are checked by `can()` (the admin,
    its API, tokens, core's services); accounts' abilities only on account routes, sockets and by `inScope`. An ability
    never reaches `can()`, the admin or a token; an action never opens an account route or a scope. A plugin's writes
    still run as the plugin with its grants.
28. **Untrusted plugins** keep public and session routes only: no account routes, roles, ability routes, profile table
    or sockets.
29. **Tests can't give roles in shipped code.** The plugin build refuses shipped code that imports the SDK's testing
    entries, and the API refuses a server package's import of either, by name or by path.

## Rejected alternatives
- **Keeping the hand-written sign-in.** Users need confirmation, reset and more; Better Auth gives them reviewed and
  maintained. Its rules were carried over as requirements and tests.
- **Better Auth deciding permissions** (its admin, organisation, API key or access-control plugins): they would sit
  beside `can()` and the audit log, so a check could pass one and not the other.
- **Better Auth's API keys for SHADE's tokens.** A plugin more, nothing gained: tokens are for systems and AI clients.
- **Better Auth's plugins beyond the reviewed ones**, the OIDC provider, MCP and device authorisation above all: most of
  2026's advisories were there. Each new plugin needs its own decision and review.
- **`@better-auth/sso` for the team's identity providers** (0009 point 10): SAML, providers per organisation and routing
  by domain, none of which one client per instance needs; one more package to review.
- **Identity providers set by an admin in the settings** (0009 point 10.1): an admin could add their own tenant and keep
  a way in after their removal, and the team's sign-in would be rebuilt on every save.
- **Trusting a provider by name to link accounts, or matching on the UPN** (0009 point 10.3): Microsoft doesn't verify
  every address it puts in a token, and the UPN can change; SHADE's own rule decides, on the address only.
- **Asking for SHADE's code after a provider's sign-in** (0009 point 10.5): a second MFA nobody wants, and Better Auth's
  callback can't take a step after it.
- **Better Auth's `secondaryStorage` in Redis**: it would move sessions out of the database of record and bring
  GHSA-2vg6-77g8-24mp's case back; sessions stay in Postgres.
- **Confirming an address by opening a link (a GET).** Mail scanners open links; a stranger who signed up first would
  get the account confirmed with their password.
- **Admins confirming an address by hand.** It confirms whatever password the account has, whoever chose it.
- **One budget for every account email.** Anyone could keep an owner from the reset that gives the address back.
- **Leaving the per-address limits shared behind a static host's proxy.** One visitor could use up every visitor's
  budget. Netlify's own means could not carry a secret or a visitor address a visitor could not also send; hence the
  Edge Function (0009 point 7).
- **Roles per team member as their own lists of actions.** Named sets are seen, reused and audited as one thing.
- **Custom roles for admins, AI accounts or plugins.** Admin stays everything, `ai` keeps its hard limits, and a
  plugin's rights come from its declaration only.
- **Per-plugin account tables**: one person would have two sign-ins, and privacy and sign-in security would be built
  again in every plugin, unseen by core ([0009](0009-signing-in.md)).
- **Keeping the made-up admin for background work** (point 16): a mistake in it would be a mistake with every right.
- **No actor for background work** (point 16): every service would need a second way to say "core may do this", which
  is what a role already is.
- **A policy engine** (OPA, Cedar, Casbin): a dependency and a policy language between a developer and the rules, for a
  model this small.
- **Relationship-based access** (Zanzibar style): entries already belong to a creator and groups; a tuple store would be
  a second source of truth beside Postgres rows.
- **Several roles per member:** simpler to explain with one; a custom role can include what another holds.
- **Users' abilities in the same namespace as actions:** 0009 keeps them apart so a visitor can never hold an admin
  action by mistake.
- **Keeping the lists and documenting them:** each new plugin would still choose lists by hand, and the overlaps (an
  admin's automation token reaching settings) stay accidents.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A Better Auth plugin with a flaw | Only reviewed plugins load; the OIDC provider, MCP and device authorisation plugins never | `shade/test/modules/team/team/server/auth.test.ts`: "loads exactly the reviewed plugins for editors and for visitors", "never loads the OIDC provider, MCP or device authorisation plugins", "never imports the OIDC provider, MCP or device authorisation plugins anywhere" |
| A core option switched on (social sign-in, cookie cache, secondary storage, database rate limits, account linking, changing the address), making a harmless advisory apply | The core options test | `auth.test.ts`: "keeps the core options the advisory check relied on" |
| A forged or replayed ID token, one for another client or tenant, or a provider answer meant for another browser (0009 point 10) | Better Auth verifies the token against the provider's keys (issuer, audience, expiry, nonce) with PKCE and state; providers can't skip it; Microsoft is pinned to the tenant | `apps/api/test/flows/team-oidc.test.ts`: "refuses a token signed with another key, and an answer whose state is not this browser's"; `auth.test.ts`: "holds every identity provider to the reviewed options (decision 0009 point 10)"; `shade/test/modules/team/team/server/oidc.test.ts` |
| Someone without a team member's place signing in through the provider: an unknown address, another domain, an unverified address, a personal Google account, an inactive or AI member (0009 point 10) | Nobody is created; SHADE's rule and the member's state are checked before anything is linked | `team-oidc.test.ts`: "refuses an unknown address, another domain, an unverified address, an inactive or AI team member: nothing is created or linked"; `oidc.test.ts` |
| The provider's account still opening the member after their address changed hands (0009 point 10) | The links go with the address; the address must still be the member's on every sign-in | `team-oidc.test.ts`: "ends the link when the team member's address changes, and refuses the provider's account for the new one until it matches" |
| An ID token sent by the browser, or a stored provider token, used to sign in (0009 point 10) | `/sign-in/social` is not served and refuses an ID token; provider tokens are not kept | `team-oidc.test.ts`: "never serves Better Auth's own social sign-in, so an ID token from the browser signs no one in", "signs an invited team member in by their verified address, accepts the invitation and keeps no provider tokens" |
| An editor keeping a password way in where the team must use the provider (0009 point 10.7) | Password, code and passkey sessions refused for non-admins; no reset links or invitations | `team-oidc.test.ts`: "refuses an editor's password, sends them no reset link or invitation, and lets admins keep theirs" |
| Permissions slipping into Better Auth | Only the three files above import it, with the names listed | `auth.test.ts`: "keeps Better Auth’s imports to the team and teamMembers parts’ auth files, and to what they import today", "has decision 0010 name every plugin, every file that imports Better Auth, and the reviewed version" |
| An unreviewed version | The exact pin, the lockfile, `REVIEWED_VERSION` matching this record; the advisory check before each release | `auth.test.ts`: "pins Better Auth to one exact version everywhere, the one its advisories were checked against"; `test/scripts/better-auth-advisories.test.ts`: "keeps the advisories that cover a pinned package, from both lists, once each", "counts an advisory from Better Auth’s repository that names no package as covering better-auth, so it is never skipped" |
| Guessing passwords around a limit: rotating IPv6 addresses in a /64 or /64s in a /48, mixing IPv4 and mapped spellings, a burst at once, another spelling of the path | SHADE's limiter in front, by `rateLimitSubject`, counted in one step, by the normalised path, and per account | `apps/api/test/http/middleware/protection.auth-limits.test.ts`: "is limited per IPv6 /64: a fresh address in the same network gets no new budget", "counts an IPv4-mapped IPv6 address as its IPv4 address", "holds under a burst of attempts at once: each one is counted in one statement (unlike GHSA-44jh-23m7-hpcf)", "is counted however the path is spelled", "gets no budget of its own from another spelling of the path", "limits signing in to 20 a quarter hour for one address, from 21 networks; other accounts still get in"; `apps/api/test/http/client-ip.test.ts`: "counts every address of one /64 as one, and the next /64 apart (decision 0010)" |
| Sharing one budget for every visitor behind a static host, or a visitor posing as that host's proxy to pick their own address | `X-Shade-Client-Ip` counts only with `SHADE_PROXY_SECRET`'s value in `X-Shade-Proxy-Secret`, compared in constant time; the worker and the Edge Function drop both headers when a visitor sends them and send the secret to the user API only; plugins never get the secret header | `apps/api/test/http/client-ip.test.ts`: "takes the visitor the proxy names only with the right secret, and only one valid address", "counts the visitor the proxy names, and ignores the header without the secret"; `packages/client/test/forward.test.ts`: "sends SHADE_PROXY_SECRET and the visitor's address to the account API only, never what the visitor wrote"; `packages/cloudflare/test/worker.test.ts`: "forwards the account API to ACCOUNT_API_URL when switched on, with the proxy secret and Cloudflare's visitor address"; `packages/astro/test/static-host/files.test.ts`: "reads SHADE_PROXY_SECRET from Netlify.env and the visitor's address from context.ip, never from the file or a header"; `apps/api/test/http/controllers/modules.account-routes.test.ts`: "never hands a plugin the static host’s proxy secret, and takes the visitor it names only with that secret" |
| Signing in again with a stolen session: the password alone, a passkey or code of another account, or a confirmation that opens a session | The password and a second factor the team member set up; no session made; the step limits and audits attempts | `shade/test/modules/packages/packages/server/approvals.test.ts`: "approves only after signing in again within five minutes: the password with two-factor or a passkey, never the password alone", "refuses an admin with neither two-factor nor a passkey, and tells them to set one up", "uses a ticket once, for one session and one package hash"; `e2e/tests/modules-approvals.spec.ts`: "approves a server package nobody signed after signing in again with a passkey, and revokes it (decision 0011)" |
| A stolen session adding a passkey, which then signs in without the password | Adding one needs the password first, for that session and five minutes | `shade/test/modules/team/team/server/team.passkeys.test.ts`: "needs the password first, for this session only and for five minutes", "is for a person who is signed in, never without a session" |
| An old invitation or password link used after the address changed hands | Links go when the address is no longer the member's, or an admin sets the password | `shade/test/modules/team/team/server/password-links.test.ts`: "forgets every password link once the address it went to no longer belongs to the member, or an admin sets the password" |
| A rate-limit counter reset by a Redis restart letting a burst through, or sign-in let through while Redis is down | Per-account limits and audited refusals still hold; counting stays atomic per attempt; while Redis is down sign-in is refused with 503, never uncounted | `protection.auth-limits.test.ts`, on Valkey; `apps/api/test/http/middleware/protection.rate-limits.test.ts`: "refuses signing in with 503 before Better Auth sees it, for the team and for accounts, recorded in the error log"; `approvals.test.ts`: "refuses signing in again as UNAVAILABLE while its attempts cannot be counted, before the password is checked" |
| Keeping the owner from a reset by spending the inbox's budget | Reset links have a budget of their own | `protection.auth-limits.test.ts`: "gives reset emails a budget of their own, so sign-up and resend requests never keep the owner from a reset", "sends one inbox 3 sign-up and confirmation emails an hour together; other inboxes still get theirs" |
| Pre-account hijacking with open account sign-up | Confirming takes the token and the password; Better Auth's link is off; a reset confirms and ends every session; a second sign-up sends the owner a link | `shade/test/modules/accounts/accounts/server/accounts.test.ts`: "never confirms through Better Auth’s own link, however it is reached (decision 0010)", "gives the address to its owner when someone signed up with it first (pre-account hijacking, decision 0010)", "ends every session when the password is reset, so nobody keeps a way in (decision 0010)", "sends the password link as a reset email that confirms the address once used"; `apps/api/test/flows/account-confirm.test.ts`: "gives a stranger who signed up with someone else’s address nothing, even when the link is opened", "runs the whole flow from the email as sent: sign-up, the link in it, the account page with a wrong and the right password", "refuses another site’s page, malformed input, and works only while accounts are on", "limits guessing the password with one link to ten a quarter hour, however many addresses ask" |
| A reset token in a log, analytics or browser history | The token travels in the fragment; Better Auth's redirect answers 404; a reset with the token in the query string is refused (400) | `accounts.test.ts`: "leads to the account page the account came from, on the site only, with the token in the fragment (decision 0010)"; `apps/api/test/flows/account-reset.test.ts`: "runs the whole reset from the email as sent: the token only in the fragment, Better Auth’s redirect refused" (which also posts the token in the query string and expects 400), "sends the account the site’s account page with the token in the fragment, and the reset works", "refuses an editor without the permission (403), an unknown account (404), and no session (401)" |
| An account's session reaching the admin, or a team member's the account routes | Two instances with their own cookies and keys | `accounts.test.ts`: "keeps accounts out of the admin: an editor session is not an account session, and the other way round" |
| Telling accounts apart by timing or by the answer | Every bad sign-in fails the same way; reset links never say whether an account exists | `shade/test/modules/team/team/server/team.test.ts`: "fails every bad sign-in identically, without revealing accounts by timing"; `password-links.test.ts`: "never tells whether an account exists, and sends nothing to unknown, inactive or AI accounts" |
| Locking every admin out | The last active admin is never removed, under row locks | `team.test.ts`: "never removes the last active admin and blocks self-lockout", "keeps one admin when two are demoted at the same moment", "never deletes the last active admin" |
| A flood of account sign-ins keeping the team out, or exhausting memory | Two lines, the team first, at most 50 waiting and 10 seconds each, then 503 | `shade/test/kernel/passwords.limit.test.ts`: "keeps at most 50 waiting in each line, refuses the next as UNAVAILABLE, and lets editors go first", "refuses a hash that waited 10 seconds as UNAVAILABLE and takes it out of the line" |
| A custom role reaching what stays with admins, an admin or AI account given one, or a role in use deleted | The Roles service refuses them; `can()` refuses admins' actions to a custom role whatever its stored row lists | `shade/test/kernel/permissions.test.ts`: "never grant an action that stays with admins, whatever the stored role lists", "cannot be given email.send, which only the system and admins hold"; `shade/test/modules/team/team/server/roles.test.ts`: "keeps teamMembers, tokens, the audit log, settings and plugins with admins", "lets a role read the settings, but not the records with personal data behind them", "refuses admins' actions, unknown actions and keys, roles for non-editors, and deleting a role in use" |
| A plugin's role holding a core action, another plugin's action or another plugin's role (point 17) | The loader refuses the manifest; the Roles service refuses the action, a forged request too, and never takes a required one off | `shade/test/kernel/modules/loader.test.ts`: "rejects a team role naming a core action, another plugin's action or another plugin's role (plugin roles)"; `roles.test.ts`: "lets an admin rename a plugin role and change its other actions, never its required ones or anything outside the plugin"; `e2e/tests/module-roles.spec.ts`: "the Roles screen shows a plugin's role with its required actions locked and only the plugin's actions" |
| A plugin role's holder managing anyone outside its `team.roles.give`, giving a core role, an admin's role or another plugin's, or making an admin (point 17) | Core's team services check the member's role and the role given against the caller's role's `team.roles.give` grant | `shade/test/modules/team/team/server/team.module-roles.test.ts`: "refuses giving a role outside the list: core's roles, an admin's role, another plugin's, none", "refuses touching a member outside the list, whatever the request", "lists only the members of the roles it manages"; `e2e/tests/module-roles.spec.ts`: "a lead sees only the members of the roles it manages on the Team screen, and invites one" |
| An update undoing an admin's choices, or a removed plugin's members keeping access (point 17) | Updates only add; removal deactivates the members | `roles.test.ts`: "on an update adds what the plugin newly declares, and never puts back what an admin took off", "removing the plugin takes its roles away and deactivates their members, who keep their history" |
| A team member reading, searching or changing a field their custom role hides or makes read only, through the admin, the API, a token, a related entry, a version, a comparison or a restore (point 18) | The entry services apply the role's field rules on every read and write; the Roles service keeps rules to real fields and away from plugin roles | `shade/test/modules/content/entries/server/field-rules.test.ts`: "leaves hidden fields out of what the admin reads: lists, entries, versions and what changed", "refuses filtering, sorting and searching on a hidden field", "leaves hidden fields out of related entries read with depth", "keeps read-only and hidden fields as stored on a save, and refuses one sent changed, naming it", "gives read-only and hidden fields their defaults on a create", "guards another language's text the same way", "restores a version without touching the fields the member may not change", "holds for a token of the member: a data token keeps its grants, within its owner's field rules"; `shade/test/modules/search/search/server/search.test.ts`: "never finds an entry by a field the team member's role hides (point 18)"; `shade/test/kernel/permissions.test.ts`: "apply to an editor with the role and to every token of theirs, and to nobody else"; `permissions.test.ts`: "never hide a collection's title field: it shows in pickers, the trash and the audit log, so it may only be read only"; `roles.test.ts`: "keeps field rules per collection, which reach the permission check, the session and the audit (point 18)"; `e2e/tests/field-rules.spec.ts`: "a custom role hides one field and makes another read only" |
| A team member editing, deleting, publishing or restoring an entry outside their custom role's entry limit, through the admin, the API, a token, a version restore, the trash, a schedule, a review or a bulk action (point 19) | The entry services check the limit on the entry's locked row after their own permission check; publishing's schedules and reviews check it before they act; each item of a bulk action is a request of its own | `shade/test/modules/content/entries/server/entry-limits.test.ts`: "limited to their own entries, lets a member change those, and view but not change the others", "limited to their group's entries, lets a member change those and their own, never another group's", "holds for restoring a version and deleting forever", "checks each item of a bulk action, so a mix of entries is partly done and the refused ones are reported", "holds for a member's tokens: automation and data tokens follow their limits", "holds for schedules and reviews: scheduling, approving and sending back count as publishing"; `shade/test/kernel/permissions.test.ts`: "limit editing, deleting and publishing to their own entries, or their groups' (and their own), never viewing or creating", "apply to an editor with the role and every token of theirs, and to nobody else"; `e2e/tests/entry-limits.spec.ts`: "a custom role limited to the group's entries: another group views, the same group edits" |
| A member putting an entry in their group to reach it, or joining a group (point 19) | Only admins (`team.manage`) change groups and an entry's groups, on session-only routes; an entry takes its creator's groups once, when it is made | `shade/test/modules/team/team/server/groups.test.ts`: "is for admins only: editors, custom roles and nobody signed in are refused"; `entry-limits.test.ts`: "lets admins change an entry's groups, audited, which moves it in or out of a member's reach", "copies the creator's groups onto a new entry, for a person and their tokens, never for core, plugins or services"; `apps/api/test/sweep/access-table.ts`: the `/api/team/groups` and `/api/collections/:slug/:id/groups` lines |
| A deleted group still opening entries to its former members (point 19) | Deleting a group cascades to `entry_groups` and `team_group_members` | `entry-limits.test.ts`: "takes a deleted group off every entry, and a member then reaches only their own" |
| A role taken away still working | Roles take effect on the next request | `roles.test.ts`: "changes take effect at once, and the role can be taken away"; `e2e/tests/roles.spec.ts`: "a custom role gives an editor exactly the chosen actions" |
| An account given the `package` role to escape custom roles, or a person passing as a plugin | `TeamRole` refuses `package`; `TeamMemberName` refuses `package:` names | `permissions.test.ts`: "cannot be given to an account, so it never gets a custom role either (0010)"; `team.test.ts`: "never lets a person pass as a plugin: no "package:" names, and the audit log marks a plugin by its role (decision 0011)" |
| A token doing more than its kind | Read tokens only read; only build tokens report builds; data tokens reach their collections within their owner's role | `permissions.test.ts`: "only read, whatever the owner may do", "never report builds; only a build token does", "reach only their collections, read or write, within the role of their owner"; `apps/api/test/routes/data.test.ts`: "refuses everything else: other collections, writing with a read grant, no token"; `team.test.ts`: "creates, limits by kind, expires and revokes API tokens" |
| An automation token doing what stays with people, outliving its owner's rights, or mixed with a session | The actions no automation token holds; its owner's role **and** its list; session-only route groups; never a token and a cookie together | `team.test.ts`: "makes automation tokens that act as their owner, within the actions chosen and never past them (point 14)", "expires and revokes automation tokens like the others"; `apps/api/test/sweep/access-sweep.ts` (run by `access.test.ts`): "takes an automation token or a session on the admin API, never both, and never mixes them up (point 14)"; `e2e/tests/tokens.spec.ts`: "creates an automation token that may use the admin API with only the actions chosen" |
| The AI publishing, deleting (but for moving an `aiDeletes` collection's entry to the trash), restoring or purging, or touching configuration | The AI's ceiling (`CEILINGS.ai`, classes `admin` and `never-ai`), read by `decide()` and `isMcpForbidden`; the `ai` role drafts only. An `aiDeletes` collection's delete is lifted only for the AI member's MCP token (`decide`) in a context core made for the owning plugin while the AI's MCP actor is in place: its MCP tool, or its own offered calls, checks and data sources running in that request (entries' `can()`, `pluginOfContext`); the trash refuses the AI restoring and purging | `shade/test/modules/ai/ai/server/mcp/tools.test.ts`: "never uses a forbidden action", "classifies every action as allowed or forbidden (new actions must be decided explicitly)", "never lets MCP publish or delete entries of any collection, a plugin's too", "drafts entries, never publishing them"; `shade/test/kernel/permissions.test.ts`: "deletes only from a collection whose definition lets it (aiDeletes), only over its MCP token, and never publishes (Dimitri, 27 November 2026)", "never lets a plugin declare a lift (canary)"; `shade/test/kernel/modules/loader.test.ts`: "lets a safe-for-ai MCP tool delete from the plugin's own collection that says aiDeletes, and never publish"; `shade/test/modules/content/entries/server/trash.test.ts`: "lets the AI move an entry of a collection that says aiDeletes to the trash, never restore or purge it (decision 0010 point 4)"; `shade/test/modules/ai/ai/server/mcp/tools.test.ts`: "refuses every tool to anyone but an AI team member with its MCP token: an AI context without one gets nothing" (a plugin tool runs in its plugin's context, and another plugin's collection is not its to delete) |
| A role checked by hand beside `decide()`, which the one model no longer sees | A rule of who may do something is an action or a step with classes (point 4), asked with `can()`; what a service refuses beyond `decide()` is named in one table, by rule | `shade/test/kernel/permissions.test.ts`: "decides %s as the check it replaced did, for every principal and token"; `shade/test/contract/service-access.test.ts`: "%s lets in exactly whom decide() and its own rules let in" (`service-principals.ts`) |
| An account step called on a visitor's behalf by a page: signing out, deleting, or reading who is signed in for another site | The account action reaches only SHADE's own routes, by fixed steps; only reading who is signed in runs on load; the user API answers the site's origin only ([0009](0009-signing-in.md)) | `packages/render/test/account.test.ts`: "reaches only SHADE's own account routes"; `packages/tree/test/events.test.ts`: "account reads who is signed in on load, and changes the account only from a form a visitor sends with its fields" |
| An email link's token reaching the page, a binding, the state, analytics or the history | Read once by the island runtime, taken off the address bar at once (also an older `?token=`), kept in memory, given only to its step | `account.test.ts`: "takes an email link's token off the address bar at once, and gives it only to its own step"; the site's `e2e/site.spec.ts`: "the account pages keep the token of a link off the address bar, and out of the page" |
| More of the visitor than their name and email in the page | The account state holds `name` and `email` only, whatever the session answers | `account.test.ts`: "reads who is signed in, their name and email only, with the visitor's cookie" |
| Learning who has an account from the reset form | A reset request says the same either way | `account.test.ts`: "links emails back to this page, and says a reset link was sent whether the address has an account or not" |
| A bug in background work doing what an admin can (point 16) | The `system` role holds only the modules' `system` grants and reads collections | `permissions.test.ts`: "holds exactly the modules' system grants of core's actions", "reads every collection but never writes, publishes or deletes, and gets no plugin's actions" |
| Background work passing as a signed-in person (point 16) | `assertSignedIn` refuses the system actor | `permissions.test.ts`: "is nobody signed in" |
| Core's own work started in a plugin's context passing as that plugin, or the plugin as the system (point 16) | `systemContext` records its context as no plugin's | `shade/test/kernel/context.test.ts`: "is no plugin’s: core’s own work never carries the plugin it was called in" |
| Core's email sent by any caller (point 16) | `sendEmail` checks `email.send` for core's own mail | `shade/test/modules/email/email/server/email.test.ts`: "sends core's own email only as the system or an admin, never as an editor or nobody" |
| An action registered without a ceiling class reaches plugins, tokens or AI | The type refuses a core action without classes; registration refuses a plugin's | `shade/test/kernel/permissions.test.ts`: "decides the classes of every registered action: core's, collections' and plugins'", "refuses an action without decided classes, or with unknown ones (point 4)" |
| A custom role widened by the change to grants | Before 0.1.0 there are no stored roles to convert (0004 point 6); the role service builds grants from what an admin chooses, and the access sweep runs on every change | `shade/test/modules/team/team/server/roles.test.ts`; the access sweep (`apps/api/test/sweep`) |
| A token outlives its member's demotion | Token grants are intersected with the member's at every request | `shade/test/modules/team/team/server/team.tokens.test.ts`: "shrinks every kind of a demoted member's tokens at once" |
| An AI context without its MCP token calls a tool | Each tool call is checked again in core (`runMcpTool`): an AI member with its MCP token, or nothing | `shade/test/modules/ai/ai/server/mcp/tools.test.ts`: "refuses every tool to anyone but an AI team member with its MCP token: an AI context without one gets nothing"; the service sweep's rule `mcp-token` (`shade/test/contract/service-principals.ts`) |
| A token is used on an API it was not made for | Each kind's surfaces are its preset's; a route asks for a surface | `shade/test/modules/team/team/server/team.tokens.test.ts`: "accepts each kind on its own surfaces only"; the access sweep (`apps/api/test/sweep`) |
| A plugin role grants a core action | Plugin roles may only hold the plugin's own actions | `teamRoleProblems` today; (to be built) the same rule on the unified roles |
| A plugin takes a core namespace, and with it a module's actions or its reserved name | Each namespace has one declarer, refused at registration; a plugin's name may not be a module, a part or a namespace core declares (`reservedNames()`), and no plugin registers before the modules have | `shade/test/kernel/permissions.test.ts`: "refuses a second declaration of a module, an action outside its namespaces, and a namespace someone else declared"; `shade/test/contract/reserved-names.test.ts`: "reserves every module's name and part and every declared namespace, as the modules registered them" |
| `team.roles.give` lets a member hand out a role above their own | `team.roles.give` only names roles of the same plugin and never `admin`; only a plugin role holds it, in person | `shade/test/kernel/modules/loader.test.ts`: "rejects a team role naming a core action, another plugin's action or another plugin's role (plugin roles)"; `shade/test/kernel/permissions.test.ts`: "gives the roles of a plugin role's team.roles.give to its holder in person, never to a token of theirs or the AI"; `shade/test/modules/team/team/server/team.module-roles.test.ts` |
| AI publishes | `never-ai` on publish and delete of every collection, in the ceiling, not in a tool list | `shade/test/kernel/permissions.test.ts`: "refuses to the AI exactly what MCP never reached, with publishing and deleting every collection", "refuses a collection that grants the AI publishing or deleting, or names unknown classes" |
| A plugin acts as a member who never started its work, or keeps acting after they lost their rights (point 11) | A run starts only on the member's own session request of that plugin, recorded by the dispatcher; each step reads the member as they are now and refuses an inactive one; untrusted plugins never get one | `shade/test/modules/team/team/server/member-runs.test.ts`: "starts nothing for an id not from a session request: a job, a made-up context, another plugin's request", "reads the member's role as it is at each step: a role changed mid-run counts at once", "refuses a member no longer active", "refuses an untrusted plugin, and a context SHADE did not make for a plugin" |
| The classes widen what a list refused | Each list is checked against the classes it became | `shade/test/kernel/permissions.test.ts`: "refuses to custom roles exactly what stayed with admins", "refuses to plugins and programs exactly what was forbidden to plugins", "refuses to tokens exactly what was forbidden to automation tokens"; the access sweep (`apps/api/test/sweep`) before and after |

What is left: the owner's own mailbox. Whoever reads it can confirm or reset any account for that address, as with every
email-based sign-in; a confirmed account whose password a stranger chose needs the owner's help, and a reset ends it.
Better Auth's limiter for the team counts per process: a second line only, SHADE's is the one that holds. The advisory
check reads GitHub; reviewing what it finds stays a person's work. Trusted plugins and `shade-site` could import Better
Auth or reach the accounts' auth through the API's process ([0011](0011-trusted-and-untrusted-modules.md)); they can run
the same import scan (`modulesIn` in `shade/test/modules/team/team/server/auth.test.ts`) in their own tests, and until they
do their reviews check it.

## Revisit when
- A client needs another Better Auth plugin: organisations, an identity provider (the OAuth 2.1 provider plugin) or SSO.
  Each gets its own decision and review first.
- A release's advisory check finds an advisory that touches SHADE's parts.
- A client's identity provider speaks only SAML, or a client wants people turned off at the provider to lose SHADE at
  once (SCIM) (0009 point 10).
- CI runs again on GitHub's runners ([0005](0005-releases-docs-and-the-native-flake.md)): the weekly `advisories` job then
  runs too; see that a failure reaches someone.
- The owner being kept from a reset link shows in the audit log for real: a reset only an admin can send, or a budget a
  used link restores, would be next.
- A client's frontend can't ask for the password on confirming: only with a confirmation that proves more than a GET,
  never by switching `/verify-email` back on.
- Redis outages make the 503 on sign-in a real cost.
- A client needs a member with two roles at once.
- After 0.1.0, a client needs a custom role that reads some modules' settings and not others: `settings.read` is one
  shared gate, so a custom role holding it reads every module's configuration.
- A plugin needs a condition other than fields, entries or scope.
- Users need an ability that also needs an admin action (it would cross 0009's line).
