# 0011 — Accounts: accounts on the frontends, their roles, plugin routes and sockets

**Status: Accepted** (21 October 2026). Built, except the islands' action and state for a socket (point 21.6). Consolidates the old records 0053 and old 0070, with the
visitor parts of old 0014, old 0016, old 0055 and old 0069. On 13 November 2026 it took in 0031 (point 21), which was
a record of its own.

## Context
A **visitor** is anyone on a client's frontend. A **account** is a visitor who signed in: a customer who books, the host
of one location, a manager. Accounts are never team members. The team runs SHADE in the admin, with roles and permissions
([0006](0006-accounts-roles-and-permissions.md)); accounts sign in on the client's frontend, with a separate auth instance,
cookie and tables, and must never reach the admin. A client's own office host can be team members with a custom role
when the admin is where they work; account roles are for people who work in the client's system on its frontend.

Before old 0053, a plugin's routes for visitors were public only, so a plugin could not tell who was signed in. The
official plugins worked around it (commerce with unguessable order ids, appointments with an HMAC cancel token in a
link), and a frontend wanting "my orders" would have needed its own sign-in, the part of custom software hardest to get
right. Before old 0070, an account was signed in or not; every plugin that needed "host" or "manager" would have built its
own role column and membership query, each a new place to get access control wrong, which core could not see or audit.

Realtime updates reach visitors as Server-Sent Events ([0010](0010-services-shade-gives-plugins.md) point 24,
`apps/api/src/http/realtime.ts`): SHADE only says "changed, ask again", and the page asks through the route itself, with
its auth and rate limits. Untrusted plugins have them too
([0008](0008-one-capabilities-declaration.md) point 12.1), because an update carries no data. That does not cover
two-way traffic with little delay: a chat between a visitor and a team member, several people editing one thing, a
live game or a shared whiteboard. A route call per message works but is slow and heavy (point 21).

This is a system inside a system, so its limits are part of the decision: it is for internal tools of small and medium
companies ([0001](0001-what-shade-is.md)), not multi-tenant software sold to many organisations.

**Names** (the glossary, shade-docs `content/1.start/3.glossary.md`): **accounts**, **account roles** in the manifest part
`accounts`, `can`, `accounts.roles.give`, the route auth `'account' | { account: '<ability>' }`, `request.account`, **account routes**, the action
`accounts.roles`, the capability `accounts`, and the **account API** under `/api/v1/account/*`. "Visitor" still means anyone on
the site, signed in or not: the render context's `visitor`, the tree's `visitor` bindings and the content API's
`visitorAccounts` keep the word. What untrusted plugins are is [0007](0007-trusted-and-untrusted-plugins.md); what a
plugin may use is the one capabilities declaration ([0008](0008-one-capabilities-declaration.md)): the capability
`accounts` (and `http` for the routes). Path routing for `/api/v1/account/*` on a frontend's own domain is any reverse
proxy's job, host-neutral ([0002](0002-an-instance-anywhere-docker-runs.md)). Rate-limit counters live in Redis;
memberships stay in Postgres ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).

## Decision
### Accounts
1. **One account per instance, kept by core**: Better Auth's second instance, separate from the team's in every way
   (tables `accounts`, Better Auth's own `account_logins`, `account_sessions`, `account_credentials` and `account_verifications`; cookie
   `shade_account.*`; its own signing key derived from APP_SECRET, label `shade:account-auth:`; reached only through SHADE's
   own sign-in routes on the public role, `/api/v1/account/session`, `sign-in` …, [0006](0006-accounts-roles-and-permissions.md)
   point 3). A
   account's session never verifies as a team member's. Sign-in, its security, and privacy's find, export and erase are
   core's for every plugin; no plugin keeps accounts of its own. How Better Auth is kept within bounds is
   [0006](0006-accounts-roles-and-permissions.md).
2. **Off until an admin switches them on** on the Accounts screen; switching on needs email. While off the endpoints
   answer 404. Accounts confirm their address with the link's token and their password before they can sign in
   ([0006](0006-accounts-roles-and-permissions.md)); password reset by email; an account can export
   (`/api/v1/account/account/data`, confirmed address only) and delete their own account. Admins list accounts and delete an
   account on request; the audit entry keeps no name or address. The rate limits are `account.auth.*` and
   `account.account.*`.
3. **Emails** (confirmation, reset, existing account) go out in the language of the page the account came from, or the
   site's default language (`linkLanguage`), through the email service ([0010](0010-services-shade-gives-plugins.md));
   a failed send is logged, never shown to the account.

### Account routes
4. **The auth kind `'account'`** is served only on `/api/v1/account/<plugin>/…`; that dispatcher accepts `public` and
   `account`, and the admin mount (`/api/plugins`) answers 404 for it, so an account's session never reaches the admin. The
   dispatcher reads the session (`resolveAccountSession`); accounts must be on and the address confirmed, otherwise
   401. The account reaches the handler as `request.account` (`{ id, email, roles }`). An account is not an actor and holds no
   permissions: `ctx.actor` is the plugin's own actor, with what its `uses` lists
   ([0008](0008-one-capabilities-declaration.md)). Answers are `no-store`. Account GET routes must not change anything.
   The account API has two kinds of plugin route: calls, and sockets (point 21), a route that upgrades to a WebSocket,
   with the same auth choices, checked as a call before the upgrade is accepted.
5. **Data that belongs to an account.** The SDK has `accountReference(name)` (a column referring to an account, on delete
   cascade; a team member's column is `teamMemberReference`) and `ownedBy(column, account)`: the where-clause for "only
   this account's rows". With `request.account` it matches the account's id; with `{ email }` (a personal data source's
   `find` and `erase`) the account with that address. Without an account it throws UNAUTHORIZED instead of matching every
   row. A plugin table with a foreign key to accounts must be listed in an erasing `personalData` source, or the
   plugin does not load (privacy's `registerAccountTable`). An account's id kept in a plain column, without the foreign
   key, cannot be told apart from any other value: that is the plugin's own fault, and the plugins guide says so.
   A person met before or beside an account is a contact, referred to with `contactReference` (on delete restrict)
   and linked to an account only by a confirmed address ([0053](0053-plugins-stay-apart-and-connect.md) point 6),
   under the same loader rule (privacy's `registerContactTable`); an account route reads its account's rows of a contact with
   `ownedByContact`. (to be built) Rows an organisation owns refer to it with `organisationReference`, under the same
   loader rule ([0054](0054-organisations-group-accounts.md) points 6 and 7).
6. **A profile table, keyed to the account** (built 18 November 2026, batch C12; commerce's delivery address is its
   first account). `accounts.profile: { table, column }`: a plugin may keep one table of what it knows about an account (a
   delivery address, a member number), one row per account. The loader (`shade/features/accounts/server/manifest.ts`)
   refuses a profile whose `table` (its SQL name) is not in the plugin's `db.tables`, whose `column` is not a foreign
   key to the account (`accountReference`), unique and not null, or whose table refers to accounts through another column
   too. Core finds and exports the row with the account's data and erases it with the account (the account data kind
   `account-profiles`, `shade/features/accounts/server/profiles.ts`; the row also goes with the account, on delete cascade),
   so the plugin lists the table in no `personalData` source of its own. It holds the plugin's own fields only, never
   sign-in data; the plugin reads and writes it with `ownedBy` on account routes. A profile is the account's only: what a
   plugin keeps about a person without an account refers to their contact instead
   ([0053](0053-plugins-stay-apart-and-connect.md) point 6), and what an organisation owns refers to the organisation
   ([0054](0054-organisations-group-accounts.md) point 6), never a profile.
7. **Rate limits.** What a route may count by is fixed per auth kind: a public route per `ip` only; an account route per
   `ip` or `account`; session and token routes per `ip` or `token`. `limit` is a whole number of at least 1, `windowMs`
   at least 1000; the loader refuses anything else.
   - Account routes get 60 a minute per account (`DEFAULT_USER_RATE_LIMIT`) unless they declare one, counted after the
     session is read.
   - Every account route is also limited to 300 a minute per IP (`USER_ROUTE_IP_LIMIT`, counted under
     `<plugin>:<METHOD> <path>:ip`) before the session is read, so requests without a session, or with a new forged
     cookie each time, cannot make the API read sessions endlessly. Any other limit is counted before the session is
     read.
   - Public routes of trusted plugins must declare a limit, as untrusted plugins' already must.
   - The counters are in Redis; while Redis is down every limited request gets 503, never let through uncounted
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)).
8. **Cookies and CSRF.**
   - The Site URL's origin ([0017](0017-frontends-and-the-rendering-core.md)) is the only one trusted with an account's
     session: credentialed CORS on the accounts' endpoints and the plugins' account routes, for that origin only.
     Other frontends may call public routes, never with the cookie. The plugins' public routes also take credentialed
     calls from that origin, for the plugins' starter components: a page's route call sends the cookie whatever the
     route ([0014](0014-pages-are-a-typed-node-tree.md)), and a public route never reads it. Preflights are matched
     against the route the browser asks to call.
   - Any method but GET and HEAD needs an `Origin` header that is the site's (403 otherwise, also without one).
   - `Sec-Fetch-Site: cross-site` is refused on every method (403): the cookie is SameSite=Lax and rides along on
     another site's link or redirect. Same-site requests and callers that send no such header (servers) pass.
   - Both checks run before the session is read.
   - An `idempotent` account route keeps its keys per account.
   - Frontends reach the account API on their own domain through path routing for `/api/v1/account/*` (any reverse proxy),
     which keeps the session cookie first-party. A frontend on a domain that is neither the site's nor a subdomain of
     it goes through that routing.
9. **The client and the OpenAPI document.** `callAccountRoute(plugin, path, options)` in `@shadestack/client`
   (`@shadestack/client/account`) sends credentials and throws `ShadeApiError` for a refusal; it refuses a path that
   could leave the plugin's routes once a browser resolves it (`..`, `%2e%2e`, a backslash or `%5c` in any case, `?`
   or `#`). A frontend server finds the account API at `SHADE_ACCOUNT_URL`. The public and account routes of enabled trusted
   plugins loaded at start are in the OpenAPI document (untrusted plugins' routes stay out), one tag per plugin, under
   the `Account` tag's routes and the `accountSession` scheme, each with its own `doc` when it gives one. The document is
   kept until a plugin switches. It is served once start-up is done (a plugin load that fails stops start-up); in
   maintenance mode, with no plugins loaded, it describes core's routes
   ([0002](0002-an-instance-anywhere-docker-runs.md) point 16).
10. **Personal content renders on the server**: a frontend shows an account's own data through account routes and server
    islands ([0017](0017-frontends-and-the-rendering-core.md)), never built into a static page. Account sessions live on
    the frontend's server and the account routes, never on the team's side (old 0014).

### Account roles
11. **A plugin declares its account roles** in its manifest part `accounts`, a feature part of the accounts feature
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
      ([0054](0054-organisations-group-accounts.md) point 5).
    - `includes` makes the layers; it names only the plugin's own roles and forms no cycle.
    - The grant `{ ability: 'accounts.roles.give', roles: [...] }` in `can` ([0050](0050-one-permission-model.md) point 9;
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
12. **Core keeps the memberships** in `account_roles`: the account (`account_id`, on delete cascade), the role (`role`),
    an optional scope with its table (`scope_table`, both or neither), who gave it (`given_by_team_member` for a team
    member or `given_by_user` for an account, set null when that account goes) and when; one row per account, role and scope.
    The accounts part registers it with privacy (`account-roles`): found, exported to the account, erased. Memberships are
    records and live in Postgres ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)); the table came
    with migration `0007_visitors_memberships` and took its name with `0011_users_team_and_users_renamed`.
    Uninstalling a plugin backs its memberships up with its data and removes them, so a reinstalled plugin's roles
    start empty.
13. **One optional scope.** `scope: 'locations'` means a row of the plugin's own table `<plugin>_locations`, which must
    be in its `db.tables` and have an `id` column; the scope is checked to exist when a role is given. Beside plugins'
    tables, core will have one scope kind of its own, `organisation` ([0054](0054-organisations-group-accounts.md)
    point 5, to be built); the loader already refuses `scope: 'organisation'` (`CORE_SCOPE_NAMES`), so no plugin's
    table takes the name. No other
    nesting: no roles across plugins, no per-row permission lists, no policy language. A membership counts only while
    it fits its role as declared now; one given before an update added, changed or removed a scope gives nothing
    (routes, `inScope`, `accounts.roles.give`), so an update never widens what members may do. The admin sees it marked and takes
    it or gives the role again. A membership whose scope row is deleted stays and matches no row.
14. **Core checks before the plugin's code runs.** A route declares `auth: { account: 'bookings.manage' }`. The
    dispatcher reads the session (401 without one), then the account's memberships (`accountRolesFor`), and answers 403
    unless one gives the ability; a route whose ability it cannot read answers 403 too (the loader refuses it first).
    Memberships are read on every request (one indexed query, only for plugins with roles or requiring one that
    shares them), never kept in the session cookie, so taking a role away counts at once. `request.account.roles` holds
    each role the plugin can see, with its scope and abilities.
15. **`inScope(column, account, ability)`** is the where-clause for "rows in a scope where this account has this ability".
    Only memberships with a scope count; it throws UNAUTHORIZED without an account, matches nothing without such a
    membership, and on a uuid column a scope that is no uuid matches nothing instead of failing. It reads a
    membership's scope as an id of the column it is given.
16. **Who gives roles.**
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
      `account-roles` security alert ([0019](0019-errors-alerts-and-security-testing.md)).
17. **Plugins stay apart.** A plugin reads and gives only its own roles. A plugin that requires another may check the
    abilities of roles that plugin shares (shared roles, `shares: { accountRoles: ['host'] }`,
    [0009](0009-the-sdk-contract-and-where-plugins-appear.md)), named `<plugin>:<ability>`
    (`auth: { account: 'appointments:bookings.read' }`); it never gives them. An ability of a plugin it does not require,
    or one no shared role gives, is refused at load and left out at start. On the consent the provider lists the roles
    it shares (`shared role host`) and the consumer lists the other plugin's abilities it checks, both in English and
    Dutch like every line of the consent.
18. **Abilities are not actions, and the two never cross.** Team members' **actions** are checked by `can()`: in the
    admin, the admin API, API tokens and core's services. Accounts' **abilities** live in their own namespace and are
    checked only on account routes, sockets and by `inScope`. An ability never reaches `can()`, the admin, the admin API
    or a token; an action never opens an account route or a scope. A plugin's writes still run as the plugin with its
    grants.
19. **Untrusted plugins** keep `public` and `session` routes only: no account routes, no account roles, no ability routes,
    no profile table, no sockets.
20. **Tests can't give roles in shipped code.** `shade-plugin build` refuses a plugin whose shipped code imports
    `@shadestack/plugin-sdk/testing` or `/test-database` (where `accountRouteContext` lives); the API's module hook
    (`apps/api/src/plugins/plugin-modules.ts`, on `module.registerHooks`) refuses a server package's `import()` or
    `require` of either entry by name or by path.
21. **Two-way connections with visitors: sockets.** For chat, co-editing and live collaboration, a trusted plugin may
    keep WebSocket connections with visitors, without an outside service. Node has no WebSocket server of its own, so
    `ws` (8.22.1, MIT, no dependencies) is a dependency of `apps/api`, imported in one file,
    `apps/api/src/http/sockets.ts`, in `noServer` mode with compression off (`perMessageDeflate: false`) and a 64 KB
    frame limit. Everything else is core, without a Node import (the admin's bundle reaches the kernel). The docs'
    guide is *Realtime*, section *Two-way connections: sockets*. Sockets are the second channel of the `realtime`
    capability, beside its updates ([0049](0049-what-belongs-in-core.md) point 9.1, renamed from `live` on 15 November
    2026).
    - 21.1. **A trusted plugin may declare a socket route** in its manifest part `realtime: { sockets }`, the realtime
      feature's (`shade/features/realtime/server/manifest.ts`, `sockets.ts`; was the part `sockets`): `path`, `auth`, `rateLimit`, `messages`,
      `maxMessagesPerSecond`, `maxConnectionsPerAddress`, `topics`, `message`. Its auth choices are an account route's
      (`'public'`, `'account'`, `{ account: '<ability>' }`); the ability is one of the plugin's own roles (a required
      plugin's `<plugin>:<ability>` is not offered for sockets). It is served on the public container role at
      `/api/v1/account/<plugin>/…`. The `realtime` capability covers it for a trusted plugin: its lines join the consent
      under `realtime` (`socket /rooms/:room (account: chat.talk)`) and, for account sockets, under `accounts`, and the
      consent and the Plugins page say in a sentence of its own, apart from the routes' updates, that the plugin keeps
      two-way connections with visitors. An untrusted plugin keeps the updates' "ask again" only: socket messages
      carry data, which is why realtime's updates could open to the sandbox
      ([0008](0008-one-capabilities-declaration.md) point 12.1) and this can't. A `realtime` part is refused for an
      untrusted plugin at load, and a sandbox package's strict schema has no such key.
    - 21.2. **The upgrade is checked like a call.** The server's `upgrade` event becomes a Fetch request of the API's
      own app (`attachSockets`), so it passes the app's middleware and then `socketUpgrade`
      (`apps/api/src/http/controllers/sockets.ts`), in this order: the socket, plugin, `realtime` feature and capability
      (404); the page's `Origin` against the site's origin and the other frontends' (Settings → Other frontends; 403,
      none sent is refused too); the rate limits as an account route's (429); the signed-in account (the `shade_account.*`
      cookie), their ability and the plugin's `topics` (401, 403, or the plugin's own error); this address's open
      connections (429); then the Redis subscriptions (503). The `Sec-Fetch-Site: cross-site` check of account routes
      applies too. A refusal is written on the raw socket as ordinary HTTP; only an admitted upgrade reaches `ws`.
    - 21.3. **Messages are JSON, at most 64 KB**: `{ type, data }` text only, the type one of the socket's `messages`,
      `data` parsed by that type's schema. Binary closes with 1003, JSON that is not that shape or whose data does not
      fit with 1007, an unknown type or more than 20 messages a second (or the plugin's lower number) with 1008, a
      frame over 64 KB with 1009. Messages of one connection run one after the other, at most 50 waiting. Per address:
      10 open connections per container in all, and the plugin's lower `maxConnectionsPerAddress` for its socket. A
      connection listens to at most 20 topics.
    - 21.4. **Across containers through Redis.** `sendRealtimeMessage(ctx, topic, type, data)` (the SDK's server entry,
      was `sendSocketMessage`; the `realtime` capability, the plugin's own context) sends to a topic (a room, or one account, `account:<id>`), published
      on the channel `socket:<plugin>:<topic>`; every container's connections subscribed to it send the text on. The
      messages port has an optional `data` for these channels only (up to 66,000 characters); every other message
      still says "re-read". The plugin's handler runs per message as the plugin's own actor with `message.account` and
      the roles as they are now, like an account route (`forPlugin`, `bindRequestAccount`), so permissions and the audit log
      work as for a route call. A `ShadeError` goes back as an `error` message; any other error closes with 1011 and
      goes to the error log (`scope: 'socket'`). In a transaction (`inTransaction`) `sendRealtimeMessage` publishes once
      it commits, as `sendRealtimeUpdate` does: a message carries its data, so a rollback must never reach visitors.
      Without Redis it fails with UNAVAILABLE before the change; a publish that fails after the commit goes to the
      error log and the change stays.
    - 21.5. **Ends cleanly.** A connection closes with 1001 after 30 minutes (the browser opens a new one through the
      checks again) and when its container stops (`endSockets`, with the realtime streams, within the grace of
      [0002](0002-an-instance-anywhere-docker-runs.md) point 15). Every 15 seconds it checks that the plugin, the
      realtime feature and the `realtime` capability are on (4404) and that the account still has a session and the ability
      (4403), so a sign-out or a lost ability closes it within 15 seconds, not at once. A connection that does not
      answer a ping (every 25 seconds) is cut, and one with over 1 MB unsent is closed with 1013. Metrics
      ([0019](0019-errors-alerts-and-security-testing.md) point 11): `shade_socket_connections_open`,
      `shade_socket_closes_total{reason}`, `shade_socket_messages_total{direction}`. A renewed session cookie is not
      passed on in the upgrade's answer.
    - 21.6. **The islands' actions and state** (built, batch C13 of [0049](0049-what-belongs-in-core.md), 17 November 2026,
      experimental until a second, different plugin gives islands a socket; appointments' Free times, live is the first
      account): the website plugin's engine, not core's ([0013](0013-website-editing-is-an-official-plugin.md)), in
      `@shadestack/render/island` with its code in a chunk of its own (`socket.ts`), loaded only by a page whose island listens.
      - A `socket` state holds what `listenSocket` hears: `{ status, count, type }`, `status` being `connecting`, `open`, `closed` or
        `failed`, `count` the messages heard and `type` the last one's. The page is rendered with it `closed`, so without
        JavaScript the server-rendered state stays as it was; nothing listens until the browser runs the island.
      - `listenSocket` (a `load` action) names the plugin, the socket's declared path (`/rooms/:room`, its `:params` given
        by expressions) and the state; `then` (up to 4 actions, checked as on `load`, never a socket) runs after each message
        and when the connection is back after a drop. `sendSocket` sends `{ type, data }` on it; the plugin's schema decides, and
        `validateTree` checks the type against the plugin's `messages` through `visitorSockets` (`findVisitorSocket` in the SDK).
      - The connection comes back after a drop, waiting 1 s and then twice as long up to 30 s, with jitter, and gives up after 8
        tries that never opened; not after a close the plugin or SHADE meant (1000, 1003, 1007, 1008, 1009, 4403, 4404). It ends
        when the island leaves the page (`stop`).
      - A plugin's message data is not bound: core cannot type what a plugin sends, so a message means "look again" and `then`
        reads the route (the plugin's `GET`, typed by its answer). Typed message data waits for a plugin that declares it.
      - Within the islands' bundle budget (point 21.6's own limit, [0017](0017-frontends-and-the-rendering-core.md)): see the
        history lines of 17 November 2026 for the size.
    - 21.7. **Server-Sent Events stay** for one-way updates: they work through every proxy and need nothing new.

## Rejected alternatives
- **Plugins building their own sign-in or role columns**: each is a new place to get access control wrong, unseen by
  core.
- **Per-plugin account tables** (each plugin keeping its own accounts): one person would have two sign-ins, and privacy
  and sign-in security would be built again, per plugin. One account per instance; a plugin keeps roles and at most a
  profile table keyed to the account.
- **Team members for frontend host**: the admin is where SHADE is run, not where a client's system is used; an account
  must never reach it.
- **An account's session reaching the admin**: refused by separate instances, cookies and mounts.
- **Roles kept in the session cookie**: taking a role away would not count until the session ended.
- **`scoped: true` with the table named elsewhere**: `scope: '<table>'` says both in one key.
- **Moving a membership over when an update changes its scope**: the old scope may mean nothing in the new table.
- **`inScope` taking a table**: roles per different tables simply may not share an ability.
- **`inScope` counting roles without a scope** (an "every location" role): deny by default; such a role is one without
  a scope that the plugin checks itself.
- **An SDK call to list who has a role**: plugins don't read the table; none was needed.
- **Unguessable ids and HMAC links as the way to reach an account's data**: they were workarounds; moving commerce and
  appointments off them is those plugins' own work.
- **A route call per message** (point 21): works, but every message pays a full request with auth; too slow and heavy
  for chat or co-editing.
- **A hosted real-time service** (point 21): SHADE runs with no outside services ([0001](0001-what-shade-is.md)); an
  instance must work on its own.
- **WebSockets for everything, live updates included** (point 21): Server-Sent Events are simpler, pass proxies more
  easily and already work.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Calling an account route without a session, with a forged cookie, or an unconfirmed address | 401 | `apps/api/test/http/controllers/plugins.account-routes.test.ts`: "answers 401 …" |
| Signing up with someone else's address to read their rows | Only a confirmed address counts; confirming needs the token and the password ([0006](0006-accounts-roles-and-permissions.md)) | `plugins.account-routes.test.ts`: "answers 401 …"; `apps/api/test/flows/account-confirm.test.ts`: "gives a stranger who signed up with someone else's address nothing, even when the link is opened" |
| Another site posting with the account's cookie (CSRF) | `Origin` must be the site's on every change, before the session is read | `plugins.account-routes.test.ts`: "refuses a change from another site …"; e2e `e2e/tests/account-routes.spec.ts` |
| Another site linking to an account GET route that changes something | `Sec-Fetch-Site: cross-site` refused on every method | `plugins.account-routes.test.ts`: "refuses a request another site made, whatever its method …" |
| Another site reading an account's answers | Credentialed CORS for the Site URL's origin only | `plugins.account-routes.test.ts`: "sends the session cookie cross-origin …" |
| An account reading or deleting another account's rows | `ownedBy(column, request.account)` | `plugins.account-routes.test.ts`: "keeps each account to their own rows, …" |
| An account's session reaching the admin, or a team route on the account mount | Each mount serves only its own auth kinds (404) | `plugins.account-routes.test.ts`: "never answers an account route on the admin mount, …"; e2e `account-routes.spec.ts` |
| Replaying another account's idempotent answer | Keys kept per account | `plugins.account-routes.test.ts`: "keeps idempotency keys apart per account, …" |
| Flooding an account route as an account | 60 a minute per account by default | `plugins.account-routes.test.ts`: "limits account routes per account: …" |
| Flooding an account route without a session, or a new forged cookie each time | 300 a minute per IP before the session is read | `plugins.account-routes.test.ts`: "limits account routes per IP before the session is read, …" |
| Escaping a public route's limit with a new token each time, or a limit of 0, `Infinity` or 1 ms | Public routes per IP only; limits at least 1 per second | `shade/test/kernel/plugins/loader.test.ts`: "requires a rate limit on public routes …" |
| A plugin keeping accounts' data privacy tools can't find or erase | An account column must be covered by an erasing personal data source | `loader.test.ts`: "refuses a table referring to accounts …" |
| A package gaining account identity or data without the admin knowing | On the consent; installing needs consent to what is new | `shade/test/features/plugin-manager/server/packages.test.ts`: "installs only with consent …", "takes effect after a restart …"; e2e `e2e/tests/plugins-packages.spec.ts` |
| A package whose list hides what its code does | The signature covers the list; a manifest that does more is left out | `shade/plugin-sdk/test/tools/package.test.ts`: "writes what the plugin can do …"; `apps/api/test/plugins/plugin-packages.test.ts`: "refuses a package whose manifest needs more than its signed capabilities declare"; `packages.test.ts`: "finds what the manifest can do that the signed list leaves out, …" |
| A package listing a kind this SHADE can't show | Strict schema | `packages.test.ts`: "installs only what a trusted key signed …" |
| An untrusted plugin asking for account identity | Only public and session routes | `loader.test.ts`: "refuses account routes in an uploaded plugin: …" |
| A frontend's call leaving the plugin's routes (`/../auth/…`, `%5c`) | `callAccountRoute` refuses such paths; `matchPluginRoute` refuses `..` | `packages/client/test/account.test.ts` |
| Making the OpenAPI document rebuild on every request | Kept until a plugin switches; in maintenance mode core's routes only | `apps/api/test/http/openapi.test.ts`: "is built once and kept until a plugin is switched, or other plugins are loaded"; `apps/api/test/http/middleware/maintenance.test.ts`: "always serves the health checks, security.txt and the OpenAPI document, …" |
| An account calling a host route without the role | 403 before the handler; 401 first without a session | `apps/api/test/http/controllers/plugins.account-roles.test.ts`: "answers 403 before the handler to an account without the role, and lets a member in"; e2e `e2e/tests/account-roles.spec.ts`; appointments `e2e/site/host.spec.ts`: "without signing in, or without a role, …" |
| Host of location A reading location B | `inScope` with the memberships' scopes | `plugins.account-roles.test.ts`: "keeps a helper of one place to that place's rows (inScope) …"; `shade/test/features/accounts/server/roles.test.ts`: "narrows rows to the scopes …"; appointments `test/server/service.test.ts`: "shows host the appointments of their own location only, …", `host.spec.ts`: "a host member sees and cancels the appointments of their own location only" |
| A manager making themselves or others a manager, giving host elsewhere, or another plugin's role | `assignAccountRole`'s checks; `accounts.roles.give` kept below by the loader | `plugins.account-roles.test.ts`: "lets a keeper give the helper role in their own place only, never their own level, another plugin's role or to themselves"; `roles.test.ts`: "lets a keeper give and take …"; `shade/test/features/accounts/server/manifest.test.ts`: "refuses canGive of a role at the same level or above, …"; appointments `service.test.ts`: "lets a manager give and take the host role in their own location only, …" |
| A plugin without `accounts.roles.give` giving roles, or another way | The SDK's only write path; the table is outside the SDK | `plugins.account-roles.test.ts`: "refuses a plugin without accounts.roles.give giving roles, its own or another plugin's"; `roles.test.ts`: "refuses giving roles through the SDK for a plugin without canGive, …" |
| A plugin giving roles in a schedule, on a public or session route, or with a `by` from the body | Only as the request's own account | `roles.test.ts`: "gives roles only as the account of the request: never …"; `plugins.account-roles.test.ts`: "gives roles only as the account who called the route: …" |
| Another plugin's hook giving roles as the request's account | `requestAccountOf` answers only for the route's plugin | `roles.test.ts`: "never lets another plugin's hook, run inside a plugin's account request, give roles as that request's account" |
| Shipped code making an account route's context with `accountRouteContext` | The build refuses the import; the API's module hooks refuse loading it | `shade/plugin-sdk/test/tools/package.test.ts`: "refuses a plugin whose shipped code imports the SDK's testing entry; …"; `apps/api/test/plugins/plugin-modules.test.ts`: "never loads the SDK's testing entries for a package, however it names them …" |
| A manager giving host while an admin takes their manager role | The giver's memberships read `FOR SHARE` | `roles.test.ts`: "makes a giver's role taken away while they give count: …" |
| An update changing a scope so members count everywhere or in the wrong rows | A membership counts only while it fits the role as declared now | `roles.test.ts`: "counts a membership only while it fits its role's scope as declared now: …", "matches no row for a scope that is no id of a uuid column, …"; `manifest.test.ts`: "refuses roles per different tables that include each other or give one ability, …" |
| A route with an unreadable ability letting every account in | 403; the loader refuses it first | `plugins.account-roles.test.ts`: "closes a route whose ability SHADE cannot read, …" |
| A plugin reading another plugin's roles | Only its own, or shared roles of a required plugin | `roles.test.ts`: "shows each plugin its own roles and the shared roles of the plugins it requires, never any other"; `plugins.account-roles.test.ts`: "shows a plugin another plugin's roles only when …"; `manifest.test.ts`: "refuses a route needing an ability no role gives, and another plugin's ability unless …" |
| A removed member keeping access with an old session | Memberships read on every request | `plugins.account-roles.test.ts`: "refuses a removed member at once, with the session they still have"; e2e `account-roles.spec.ts` |
| An update quietly adding a powerful role or ability | A line each on the consent; a new line asks again | `packages.test.ts`: "asks again when an update adds an account role, an ability of one, or widens what a role can …"; `manifest.test.ts`: "lists the roles on the consent, …" |
| A manifest with prototype names, unknown keys or oversized lists | Short names, own entries, unknown keys refused, limits | `manifest.test.ts`: "refuses prototype names, unknown keys, malformed parts and oversized lists", "refuses includes of an unknown role, of itself, and includes in a cycle" |
| Giving a role that gives roles without the admins knowing | Audited; an alert | `roles.test.ts`: "raises a security alert when a role that can give others is …"; `shade/test/features/errors/server/alerts.test.ts`: "raises the account-roles rule …" |
| A team member with the `editor` role, a custom role or a plugin giving roles in the admin | `accounts.roles` is the admin's alone | `roles.test.ts`: "lets admins only give and take roles: a permission no custom role and no plugin can hold" |
| Squatting an address to inherit a role given to it | Roles go to confirmed accounts | `roles.test.ts`: "gives a scoped role only for a row of its scope table, …, to a confirmed account, once" |
| An account's roles kept after they asked to be forgotten | Registered personal data | `roles.test.ts`: "is personal data: found, exported to the account, erased, and gone with the account" |
| An untrusted plugin asking for account roles | Not one of its parts | `manifest.test.ts`: "is no part of an uploaded plugin, …" |
| An ability passing for a team action, or a team action for an ability | Abilities are checked only on account routes, sockets and by `inScope`; `can()` knows only registered actions; a route needing an ability no role gives is refused at load | `roles.test.ts`: "keeps abilities and team actions apart, both ways: no ability passes can(), and no action is an ability (decision 0011)"; the access table (`apps/api/test/sweep/access.test.ts` to `access-4.test.ts`, from `access-sweep.ts`: "answers every route as the table says, for every actor": an account's cookie opens no admin route, a team member's session no account route) |
| A default role letting every account give roles, or widening a scoped role to everywhere | A default role has no scope, gives no roles, includes no scoped or giving role, and no role gives it | `manifest.test.ts`: "refuses a default role with a scope, giving roles, including a scoped or giving role, or given by another role" |
| An unconfirmed account holding a default role | Read from the account on every request | `roles.test.ts`: "gives a default role to every confirmed account without a membership, never to an unconfirmed one, and nobody gives it (decision 0011 point 11)" |
| A profile row outliving its account or its person's erasure, or a profile table holding other accounts' data | Erased and exported by core with the account; one unique, required column referring to accounts | `roles.test.ts`: "finds, exports and erases a plugin's profile row with the account, …"; `manifest.test.ts`: "refuses a profile that is no table of the plugin's, …" |
| A burst of requests passing an account route's limit after Redis restarts | Per-account and per-IP limits stay; a restart resets only the counters, and while Redis is down every limited request gets 503, never let through uncounted ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)) | `apps/api/test/http/middleware/protection.rate-limits.test.ts`: "refuses every other limited route with 503 too, quickly once the connection is known to be down"; `shade/test/kernel/protection/protection.test.ts`: "refuses as UNAVAILABLE, counting nothing, without the counters or while they fail (fails closed)" |
| Another site opening a socket with a visitor's cookie (cross-site WebSocket hijacking) (point 21.2) | Origin checked against the site's addresses before upgrading; `Sec-Fetch-Site`; the cookie's SameSite | `apps/api/test/http/sockets.test.ts`: "refuses an upgrade like a call, as ordinary HTTP, before anything opens (point 2)" |
| A visitor flooding a container through sockets (point 21.3) | 64 KB per message, 20 a second, 10 connections per address, at most 50 waiting, a schema per message type | `sockets.test.ts`: "closes on a message that is not valid: text, JSON, a declared type and its schema (point 3)", "limits what one connection and one address may do (point 3)", "keeps ten connections per address, whatever the socket says" |
| A socket message reaching people it shouldn't (point 21.4) | Topics are the plugin's; the handler runs with the visitor and their abilities as they are now | `sockets.test.ts`: "passes a visitor's message to the plugin as the visitor, and sends to every connection of the topic only (points 3 and 4)" |
| An untrusted plugin passing data to visitors through a socket (point 21.1) | `realtime` refused at load and install for an untrusted plugin | `shade/test/features/realtime/server/sockets.test.ts`: "refuses an untrusted plugin that has sockets"; a sandbox package's strict manifest schema has no `sockets` key |
| A socket outliving a sign-out or a lost ability (point 21.5) | Checked every 15 seconds; closed on sign-out, on losing the ability, after 30 minutes, when the plugin or realtime is switched off | `sockets.test.ts`: "closes when the visitor signs out or loses the ability (point 5)", "closes after the connection's time is up, and when the container stops (point 5)", "closes when the plugin or the live feature is switched off (point 5), and refuses new connections" |

## Consequences
- Plugins build "my orders", "my bookings" and host screens on SHADE's own sign-in, and layered access by declaring
  it; core's tests cover the checks once for every plugin. The appointments plugin is the first account of roles
  (locations, `host`, `manager`, a host block on the site).
- Each account route of a plugin with roles costs one indexed query.
- An installed plugin whose public route has no rate limit, or one counted per token, does not load.
- The plugins guide, "Build a client plugin", the frameworks guides (sign-in through accounts) and the admin
  guide's Accounts page describe this.
- The architecture map lets the plugin manager use the accounts part. The SDK's contract names `PluginAccountRole`,
  `PluginAccountRoleDefinition` and `PluginAccountRoles` ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- The profile table and default roles are built (batch C12), with commerce's delivery address and appointments'
  customers as their first accounts.
- Chat, co-editing and live collaboration are possible for a plugin without an outside service (point 21).
- The public container role keeps open connections: its memory and connection limits matter, and the reverse proxy
  must pass WebSocket upgrades (documented for Caddy, Traefik and nginx in the docs' *Run SHADE*, *Self-hosting
  without Coolify*) (point 21).
- The manifest has a `realtime` part with its `sockets`, the SDK a handler type and `sendRealtimeMessage`; changes to them follow the SDK's
  contract ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)) (point 21).

## What this is not
- Not multi-tenant: one instance serves one client's system; scopes are places inside it, not separate customers.
- Not a replacement for team roles: people who work in the admin are team members with a role or custom role
  ([0006](0006-accounts-roles-and-permissions.md)).
- Not single sign-on: accounts sign in with email and password. SSO for a client's host is a later decision, through
  Better Auth's reviewed plugins ([0006](0006-accounts-roles-and-permissions.md)).
- Not a sandbox: a trusted plugin that queries without `ownedBy` or `inScope`, or writes `account_roles` with its
  own SQL, can do what it likes. Core makes the safe path the easy one and checks the route; the plugin's own queries
  are its author's responsibility. The consent lists what the manifest declares, not everything trusted code could do.

## Revisit when
- A client needs SSO for its host, or separate organisations with their own data in one install.
- A system needs more than one scope dimension, or roles across plugins that `shares` doesn't cover.
- Membership queries show up in response times or the error log.
- One container's connections are not enough for a client: then a dedicated container role for sockets, and a cap on
  connections per container, not just per address (point 21).
- A frontend framework can't hold a WebSocket where it renders islands (point 21.6).
- A plugin needs a required plugin's abilities on a socket, or a renewed session cookie passed on in the upgrade's
  answer (point 21).

## History
- 20 October 2026: written, consolidating old 0053, old 0070 and the visitor parts of old 0014, 0016, 0055 and 0069.
- 21 October 2026: accepted; names revised to the glossary's (accounts, account roles, `can`, `canGive`, account routes);
  paths and names follow naming pull requests 2 and 3; the signed abilities kinds became entries of the capabilities
  declaration ([0008](0008-one-capabilities-declaration.md)).
- 22 October 2026: the accounts rename built (naming pull request 7): the manifest part `accounts`, `shares.accountRoles`, the
  `accounts` and `account_roles` tables (migration `0011_users_team_and_users_renamed`), the admin API
  `/api/accounts/…`, the privacy kinds, the alert rule `account-roles` and the `accountSession` scheme; a role's `default` and
  the `profile` refused at load until built (points 6 and 11).
- 22 October 2026: the visitor API became the account API: `/api/v1/account/*`, `callAccountRoute`, `SHADE_ACCOUNT_URL`, the
  cookie `shade_account.*`, the rate limits `account.auth.*` and `account.account.*`, the OpenAPI tag `Account` (points 1, 2
  and 9).
- 23 October 2026: rate-limit counters moved to Redis, failing closed with 503 (point 7).
- 27 October 2026: the accounts work closed; the profile table and default roles wait for their first account (points 6
  and 11).
- 30 October 2026: the plugins' public routes take credentialed calls from the site's origin, for the plugins'
  starter components (point 8).
- 5 November 2026: packages built before the capabilities declaration are refused; the signed `abilities` and their
  reading removed (point 11).
- 11 November 2026: two-way connections with visitors (proposed 7 November) accepted and built, all but the islands'
  part; `ws` approved as a dependency of `apps/api` (point 21; was 0031).
- 13 November 2026: a socket message sent in a transaction goes out once it commits (point 21.4; codebase review F6).
- 13 November 2026: 0031 folded in (point 21); statuses and paths checked against the code.
- 15 November 2026: sockets are the `realtime` capability's second channel: the part `realtime: { sockets }` (was
  `sockets`), `sendRealtimeMessage` (was `sendSocketMessage`), worded apart from the updates on the consent (point 21;
  [0049](0049-what-belongs-in-core.md) point 9.1).
- 15 November 2026: a plugin's profile table (point 6), default roles (point 11) and the islands' sockets (point
  21.6) are built before the first release, no longer with their first account (Dimitri; [0049](0049-what-belongs-in-core.md)
  point 2).
- 16 November 2026: `canGive` is the grant `accounts.roles.give` in a role's `can`, read as before until 0.1.0 (point 4;
  [0050](0050-one-permission-model.md) point 9, batch P1b part 2).
- 17 November 2026: `canGive`, read until 0.1.0, removed: a role gives roles only with `accounts.roles.give` in its `can`
  (point 4), batch K2 (mess review rank 2).
- 17 November 2026: the islands' action and state for sockets (point 21.6) are built (batch C13): the `socket` state and the
  actions `listenSocket` and `sendSocket`, with appointments' Free times, live as their first account; the island bundle is 1.4 k
  of source over its 217 k budget in the largest framework entry, reported rather than raised.
- 17 November 2026: the islands' bundle budget raised from 217 k to 219.5 k of source when phase C wave 1 merged batch C13
  (Dimitri: "up the budget"): the socket state and actions are in every framework's entry, and the largest merged entry,
  Nuxt's, is 218,427 bytes (Next 218,194, SvelteKit 217,457), so about 1 k of room is kept (point 21.6).
- 17 November 2026: a person without an account is a contact (points 5 and 6;
  [0053](0053-plugins-stay-apart-and-connect.md)), and core will have an `organisation` scope kind and
  `organisationReference` (points 5, 6 and 13; [0054](0054-organisations-group-accounts.md)); both to be built.
- 18 November 2026: a plugin's profile table (point 6) and default roles (point 11) are built (batch C12), with
  commerce's delivery address and appointments' `customer` role as their first accounts; a default role is held without a
  membership by every confirmed account and has no scope, no giving and is given by no one; the scope name
  `organisation` is kept for core's own scope kind ([0054](0054-organisations-group-accounts.md) point 5).
- 18 November 2026: the contact is built (point 5; batch C12b): `contactReference`, `ownedByContact` and the loader rule.
