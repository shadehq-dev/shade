# 0053 — Plugin routes for signed-in visitors

**Status: Proposed** (October 2026). Step 1 of the platform plan (`docs/platform-plan-2026-10-18.md`).

## Context
A plugin's routes for visitors were `auth: 'public'` only (`shade/platform/plugins/define.ts`, `PluginRoute.auth`),
so a plugin route could not tell which visitor was signed in, although SHADE has visitor accounts (0016). The
official plugins worked around it: commerce with unguessable order ids, appointments with an HMAC cancel token sent
as a link. A frontend that wanted "my orders" or "my bookings" would have had to bring its own sign-in, which is the
part of custom software that is hardest to get right.

Public routes of trusted plugins were also the only routes without a required rate limit: uploaded plugins' public
routes need one (`plugin-manager/shared/uploads.ts`), installed ones only "should".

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
3. **Rate limits.** `rateLimit.key` gains `'visitor'`, for visitor routes only. Visitor routes get 60 a minute per
   visitor (`DEFAULT_VISITOR_RATE_LIMIT`) unless they declare one; a limit per visitor is counted after the session
   is read, any other limit before. Trusted plugins' public routes must now declare a limit, as uploaded plugins'
   already must; the loader refuses one without.
4. **Cookies and CSRF.**
   - Credentialed CORS is widened from `/auth/` and `/account/` to the plugins' visitor routes, for the site's own
     origin only (the Site URL, 0049; not the other frontends of 0041, which Better Auth does not trust for sign-in
     either). Preflights are matched against the route the browser asks to call.
   - A visitor route with any method but GET and HEAD needs an `Origin` header that is the site's (403 otherwise,
     also without one), as Better Auth checks for its own routes. It runs before the session is read.
   - An `idempotent` visitor route keeps its keys per visitor, so one visitor's key never replays another's answer.
   - Frontends reach the visitor API on their own domain, through the path routing for `/api/v1/visitor/*` planned
     for Coolify, which keeps the session cookie first-party.
5. **OpenAPI.** The public and visitor routes of the plugins loaded at start that are on are in the document, one
   tag per plugin; visitor routes under the `visitorSession` scheme. A route may describe itself (`doc`: a summary
   and the schemas its handler parses with), so frontends get types for it. Uploaded plugins' routes stay out.
6. **Packages.** `@shadecms/client` gets `callVisitorRoute(plugin, path, options)`, which sends credentials and
   throws `ShadeApiError` for a refusal.
7. **Uploaded plugins** keep `'public' | 'session'`: `setUploadedPlugins` refuses any other route.

## Earlier decisions and what changes
- **0016** (Better Auth): "CORS sends cookies for the site's origin only, on these endpoints only" becomes "…on
  visitor accounts' endpoints and the plugins' visitor routes". "A visitor account can never reach the admin" stays,
  and is now enforced by the dispatcher too.
- **0039** and **0047**: "plugins' visitor routes … stay out [of the OpenAPI document] for now" is replaced: they
  are in it.
- **0044**, point 2: "visitors" in the list of core services a trusted plugin gets becomes real, through
  `request.visitor`, `visitorReference` and `ownedBy`.
- **0050**, point 1: the SDK's list gains `visitorReference` and `ownedBy`.
- **0034**: unchanged. Uploaded plugins keep `'public' | 'session'`, and its list of what an uploaded plugin may not
  read (personal data) stays as it is.
- **0014**: unchanged; visitor sessions still live on the visitor routes.

## Consequences
- An installed plugin whose public route has no rate limit no longer loads. The official plugins' public routes all
  declare one; core's fixtures (dev-probe, package-probe) were given one, and the e2e packages re-signed.
- Plugins can build "my orders", "my bookings" and wishlists on SHADE's own sign-in. Moving commerce and
  appointments off their workarounds is left to those plugins.
- `plugin-visitor-routes.test.ts` (the API, with core's `visitor-probe` fixture), the loader's tests and
  `e2e/tests/visitor-routes.spec.ts` prove each check.
- The Next, SvelteKit and Nuxt guides show sign-in through SHADE's visitor accounts.

## Threat model
| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| Calling a visitor route without a session, with a forged cookie, or with an unconfirmed address | The dispatcher answers 401 | `plugin-visitor-routes.test.ts`: "answers 401 …" |
| Signing up with someone else's address to read their rows | Only a confirmed address counts; `ownedBy` with `{ email }` matches the account | the same, and the loader's privacy tests |
| Another site posting with the visitor's cookie (CSRF) | `Origin` must be the site's on every change (403), before the session is read | "refuses a change from another site …", e2e |
| Another site reading a visitor's answers | Credentialed CORS for the site's origin only; other frontends and sites get no CORS headers | "sends the session cookie cross-origin …" |
| A visitor reading or deleting another visitor's rows | `ownedBy(column, request.visitor)`; another's row is not found | "keeps each visitor to their own rows …" |
| A visitor's session reaching the admin, or an editor route on the visitor mount | Each mount serves only its own auth kinds (404) | "never answers a visitor route on the admin mount …", e2e |
| Replaying another visitor's idempotent answer with the same key | Keys are kept per visitor | "keeps idempotency keys apart per visitor …" |
| Flooding a visitor route | 60 a minute per visitor by default, or the route's own; public routes must declare a limit | "limits visitor routes per visitor …", loader tests |
| A plugin keeping visitors' data the privacy tools cannot find or erase | The loader refuses a visitor column not covered by an erasing personal data source | `loader.test.ts`: "refuses a table referring to visitor accounts …" |
| An uploaded plugin asking for visitor identity | `setUploadedPlugins` refuses any route but public and session | `loader.test.ts`: "refuses visitor routes in an uploaded plugin …" |
| A frontend's call leaving the plugin's routes (`/../auth/…`) | `callVisitorRoute` refuses such paths; `matchPluginRoute` refuses `..` parameters | `packages/client/src/visitor.test.ts` |

What this is not: a trusted plugin still runs with full access in the API's process (0050, "What this is not").
`ownedBy` makes the honest path the easy one; a plugin that queries without it is the plugin's own fault.
