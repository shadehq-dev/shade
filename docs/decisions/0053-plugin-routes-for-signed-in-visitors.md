# 0053 — Plugin routes for signed-in visitors

**Status: Accepted, amended by [0070](0070-visitor-groups-declared-by-plugins.md)** (October 2026). Step 1 of the platform plan (`docs/platform-plan-2026-10-18.md`).

**Amended by** [0070](0070-visitor-groups-declared-by-plugins.md) (points 1 and 2: visitor routes may need an ability of the visitor's groups, `auth: { visitor: '<ability>' }`, `request.visitor` gains `groups` and the SDK `inScope`; point 5: the signed abilities gain `visitorGroups` and `sharedVisitorGroups`).

## Context
A plugin's routes for visitors were `auth: 'public'` only (`shade/platform/plugins/define.ts`, `PluginRoute.auth`),
so a plugin route could not tell which visitor was signed in, although SHADE has visitor accounts (0016). The
official plugins worked around it: commerce with unguessable order ids, appointments with an HMAC cancel token sent
as a link. A frontend that wanted "my orders" or "my bookings" would have had to bring its own sign-in, which is the
part of custom software that is hardest to get right.

Public routes of trusted plugins were also the only routes without a required rate limit: uploaded plugins' public
routes need one (`plugin-manager/shared/uploads.ts`), installed ones only "should". And the install consent of a
package with full access (0044, point 2) said only "full access": nothing told the admin that a plugin would know
which visitor is signed in, or keep visitors' data. The platform plan's security rule 2 asks that every new ability
appear on the consent screen, and that an update asking for more ask again.

## Decision
1. **A new auth kind, `'visitor'`.** It is served only on `/api/v1/visitor/<plugin>/…`: that dispatcher accepts
   `['public', 'visitor']`, the admin mount (`/api/plugins`) answers 404 for it, so a visitor's session never
   reaches the admin. The dispatcher reads the session with `runtime.visitorAuth.api.getSession`, as
   `privacy.ownData` does (`resolveVisitorSession`); visitor accounts must be on and the address confirmed, otherwise
   it answers 401. The visitor reaches the handler as `request.visitor` (`{ id, email }`). It is not an actor:
   `ctx.actor` stays null, and a visitor holds no permissions. Answers to visitor routes are `no-store`.
2. **Data that belongs to a visitor.** The plugin SDK gains:
   - `visitorReference(name)`, like `userReference`: a column referring to a visitor account, on delete cascade;
   - `ownedBy(column, visitor)`: the where-clause for "only this visitor's rows". With `request.visitor` it matches
     the account's id; with `{ email }` (a personal data source's `find` and `erase`) the account with that address.
     Without a visitor it throws UNAUTHORIZED instead of matching every row.

   A plugin table with a foreign key to visitor accounts must be listed in the `tables` of one of the plugin's
   `personalData` sources that erases, or the plugin does not load. Privacy keeps a registry of account tables
   (`registerAccountTable`; the visitors part registers `visitors`), so the check names no other part.

   **Visitor-owned columns must use `visitorReference`.** A visitor's id kept in a plain column (`text`, `uuid`)
   without the foreign key cannot be told apart from any other value: the loader cannot refuse it, the account's
   deletion does not take the rows with it, and the consent screen does not list the table. This is accepted, and
   the plugins guide says so; it is the plugin's own fault, as is a query without `ownedBy` (see "What this is not").
3. **Rate limits.**
   - `rateLimit.key` gains `'visitor'`, for visitor routes only. What a route may count by is fixed per auth kind,
     so no caller can escape its limit by changing what is counted: a public route per `ip` only (anyone can send a
     new `Authorization` header each time); a visitor route per `ip` or `visitor`; session and token routes per `ip`
     or `token`. `limit` is a whole number of at least 1 and `windowMs` a whole number of at least 1000, as an
     uploaded plugin's route already needs (`UploadRoute`). The loader refuses any other limit.
   - Visitor routes get 60 a minute per visitor (`DEFAULT_VISITOR_RATE_LIMIT`) unless they declare one, counted
     after the session is read. Every visitor route is also limited to 300 a minute per IP
     (`VISITOR_ROUTE_IP_LIMIT`, budget `<plugin>:<METHOD> <path>:ip`) before the session is read, so requests
     without a session, or with a new forged cookie each time, cannot make the API read sessions endlessly. Any
     other limit is counted before the session is read.
   - Trusted plugins' public routes must now declare a limit, as uploaded plugins' already must; the loader refuses
     one without.
4. **Cookies and CSRF.**
   - **The Site URL's origin is the only one trusted with a visitor's session**, as Better Auth trusts only it for
     sign-in (0016, 0049). Credentialed CORS is widened from `/auth/` and `/account/` to the plugins' visitor routes,
     for that origin only; the other frontends of 0041 may call public routes, never with the cookie. Preflights are
     matched against the route the browser asks to call.
   - A visitor route with any method but GET and HEAD needs an `Origin` header that is the site's (403 otherwise,
     also without one), as Better Auth checks for its own routes.
   - A visitor route refuses a request the browser marks as made by another site (`Sec-Fetch-Site: cross-site`,
     403) whatever its method. The session cookie is SameSite=Lax, so it rides along when another site links or
     redirects to a GET route; visitor GET routes must not change anything (`PluginRoute.auth`'s documentation and
     the plugins guide say so), and this check keeps one that does from being used by another site all the same.
     Same-origin and same-site requests, and callers that send no such header (servers), are not affected.
   - Both checks run before the session is read.
   - An `idempotent` visitor route keeps its keys per visitor, so one visitor's key never replays another's answer.
   - Frontends reach the visitor API on their own domain, through the path routing for `/api/v1/visitor/*` planned
     for Coolify, which keeps the session cookie first-party.
5. **Consent to what a package can do beyond the admin.**
   - `shade-plugin build` writes the package's **abilities** into it (`abilities`, next to `files`), from the
     manifest (`shade/platform/plugins/abilities.ts`, `pluginAbilities`): its routes for signed-in visitors
     (`visitorRoutes`, as `GET /notes`), its routes for anyone (`publicRoutes`), its tables referring to visitor
     accounts (`visitorTables`), its personal data sources (`personalData`), the outside addresses its site parts
     and admin screens load from (`outsideSources`) and its background jobs (`jobs`). The kernel lists its own parts;
     a feature's slot lists its part (`PluginSlot.abilities`: the personal data slot gives `personalData` and
     `visitorTables`). The list is in the signed bytes, and its schema is strict: a kind this SHADE does not know is
     refused, never ignored.
   - The install consent lists them in plain words, in English and Dutch, each with its names. For an update it says
     when the version can do more than the installed one, and marks each new ability.
   - Installing sends what the admin agreed to (`acceptAbilities`, the list the consent showed). `installPluginPackage`
     refuses (VALIDATION) unless it covers every ability the installed version did not have, all of them for a new
     install or one replacing a development folder: an update that can do more asks for consent again, as uploads
     already do (0034). The installed version is read inside the install's transaction, under a lock.
   - At start, the API refuses to load a package whose `plugin.mjs` can do anything its signed list leaves out
     (`unlistedAbilities`): it is left out with the reason in the log, like a package whose signature no longer
     checks out, so one bad package does not stop the instance. The admin consented to the list, not to the code.
   - A package built before this step lists nothing; if it has any of these abilities it must be built and signed
     again.
6. **OpenAPI.** The public and visitor routes of the plugins loaded at start that are on are in the document, one
   tag per plugin; visitor routes under the `visitorSession` scheme. A route may describe itself (`doc`: a summary
   and the schemas its handler parses with), so frontends get types for it. Uploaded plugins' routes stay out. The
   document is built once and kept until other plugins are loaded or one is switched on or off; when the plugins
   cannot be loaded it describes core's own routes rather than failing.
7. **Packages.** `@shadecms/client` gets `callVisitorRoute(plugin, path, options)`, which sends credentials and
   throws `ShadeApiError` for a refusal. It refuses a path that could leave the plugin's routes once the browser
   resolves it: `..` (also `%2e%2e`), a backslash or `%5c` (any case), which browsers read as `/`, and `?` or `#`.
8. **Uploaded plugins** keep `'public' | 'session'`: `setUploadedPlugins` refuses any other route.

## Earlier decisions and what changes
- **0016** (Better Auth): "CORS sends cookies for the site's origin only, on these endpoints only" becomes "…on
  visitor accounts' endpoints and the plugins' visitor routes". "A visitor account can never reach the admin" stays,
  and is now enforced by the dispatcher too.
- **0039** and **0047**: "plugins' visitor routes … stay out [of the OpenAPI document] for now" is replaced: they
  are in it.
- **0044**, point 2: "visitors" in the list of core services a trusted plugin gets becomes real, through
  `request.visitor`, `visitorReference` and `ownedBy`. "The consent screen says plainly that it can read and change
  everything" stays, and the screen now also lists what the plugin does beyond the admin; an update that can do more
  asks again. The package format (2) gains `abilities`.
- **0050**, point 1: the SDK's list gains `visitorReference` and `ownedBy`.
- **0034**: unchanged. Uploaded plugins keep `'public' | 'session'`, and its list of what an uploaded plugin may not
  read (personal data) stays as it is. Its rule that an update asking for more asks again now holds for packages
  too.
- **0014**: unchanged; visitor sessions still live on the visitor routes.

## Consequences
- An installed plugin whose public route has no rate limit, or one counted per token, no longer loads. The official
  plugins' public routes all declare one per IP; core's fixtures (dev-probe, package-probe) were given one.
- A package built before this step that has public or visitor routes, visitors' tables, personal data, outside
  addresses or jobs is not loaded until it is built and signed again (the log and the Plugins screen say why). The
  e2e packages (`e2e/fixtures/dev-probe-*`) were rebuilt and signed with a new key, with a 0.0.3 that adds a visitor
  route for the consent's "asks again".
- **Before this ships**, the official plugins (appointments, commerce, analytics) must be rebuilt with this
  `shade-plugin build` (which writes their list of abilities into the package), signed again with RG Digital's key
  and released, and those releases installed with the SHADE release that brings this change. An instance that
  updates SHADE while it still has the old packages keeps them installed but runs without them until they are
  updated: the Plugins screen marks them "Not running" with the reason.
- Plugins can build "my orders", "my bookings" and wishlists on SHADE's own sign-in. Moving commerce and
  appointments off their workarounds is left to those plugins.
- A frontend on a domain that is neither the site's nor a subdomain of it cannot use visitor routes from the
  browser: it goes through the path routing, as the frameworks guide shows.
- `plugin-visitor-routes.test.ts` (the API, with core's `visitor-probe` fixture), the loader's tests, the packages'
  tests and `e2e/tests/visitor-routes.spec.ts` and `plugins-packages.spec.ts` prove each check.
- The Next, SvelteKit and Nuxt guides show sign-in through SHADE's visitor accounts.

## Threat model
| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| Calling a visitor route without a session, with a forged cookie, or with an unconfirmed address | The dispatcher answers 401 | `plugin-visitor-routes.test.ts`: "answers 401 …" |
| Signing up with someone else's address to read their rows | Only a confirmed address counts; `ownedBy` with `{ email }` matches the account | the same, and the loader's privacy tests |
| Another site posting with the visitor's cookie (CSRF) | `Origin` must be the site's on every change (403), before the session is read | "refuses a change from another site …", e2e `visitor-routes.spec.ts` |
| Another site linking or redirecting to a visitor GET route that changes something, with the Lax cookie | `Sec-Fetch-Site: cross-site` is refused on every method (403), before the session is read; GET routes must not change anything | "refuses a request another site made, whatever its method …" |
| Another site reading a visitor's answers | Credentialed CORS for the Site URL's origin only; other frontends and sites get no CORS headers | "sends the session cookie cross-origin …" |
| A visitor reading or deleting another visitor's rows | `ownedBy(column, request.visitor)`; another's row is not found | "keeps each visitor to their own rows …" |
| A visitor's session reaching the admin, or an editor route on the visitor mount | Each mount serves only its own auth kinds (404) | "never answers a visitor route on the admin mount …", e2e |
| Replaying another visitor's idempotent answer with the same key | Keys are kept per visitor | "keeps idempotency keys apart per visitor …" |
| Flooding a visitor route as a signed-in visitor | 60 a minute per visitor by default, or the route's own | "limits visitor routes per visitor …" |
| Flooding a visitor route without a session, or with a new forged cookie each time | 300 a minute per IP before the session is read | "limits visitor routes per IP before the session is read …" |
| Escaping a public route's limit by sending a new token each time, or a limit of 0, `Infinity` or a 1 ms window | The loader refuses a public route counted per token, and any limit below 1 or window under a second | `loader.test.ts`: "requires a rate limit on public routes …" |
| A plugin keeping visitors' data the privacy tools cannot find or erase | The loader refuses a visitor column not covered by an erasing personal data source | `loader.test.ts`: "refuses a table referring to visitor accounts …" |
| A package gaining visitor identity or visitors' data without the admin knowing | The consent lists the signed abilities; installing needs consent to all that is new | `packages.test.ts`: "installs only with consent …", "takes effect after a restart …"; e2e `plugins-packages.spec.ts` |
| A package whose signed list hides what its code does | The signature covers the list; the API refuses a package whose manifest can do more than it lists | `package.test.ts`: "writes what the plugin can do …"; `apps/api/src/plugin-packages.test.ts`; `packages.test.ts`: `unlistedAbilities` |
| A package listing an ability this SHADE cannot show | The list's schema is strict: an unknown kind is refused | `packages.test.ts`: "installs only what a trusted key signed …" |
| An uploaded plugin asking for visitor identity | `setUploadedPlugins` refuses any route but public and session | `loader.test.ts`: "refuses visitor routes in an uploaded plugin …" |
| A frontend's call leaving the plugin's routes (`/../auth/…`, `/items\..\auth`, `%5c`) | `callVisitorRoute` refuses such paths; `matchPluginRoute` refuses `..` parameters | `packages/client/src/visitor.test.ts` |
| Making the OpenAPI document fail or rebuild on every request | It is kept until a plugin switches, and falls back to core's routes | `apps/api/src/http/openapi.test.ts`, `routes/openapi.test.ts` |

What this is not: a trusted plugin still runs with full access in the API's process (0050, "What this is not").
`ownedBy` makes the honest path the easy one; a plugin that queries without it, or keeps a visitor's id in a plain
column without `visitorReference`, is the plugin's own fault and cannot be detected. The consent lists what the
manifest declares, not everything the code could do with full access.
