# 0017 — Frontends: any framework, one rendering core, and their caches

**Status: Accepted** (21 October 2026). Built, except, in point 11, Caddy's `CDN-Cache-Control` (forms drawn from the forms plugin's
definitions, point 9, are built: batch E3a, 18 November 2026). Consolidates how frontends use SHADE: old records 0004 (static by
default), 0014 (server islands and on-demand routes), 0032 (any framework over the API), 0041 (sections 1, 3 and 4),
0042 (section 2: packages per framework), 0047 (points 3 and 4), old 0049 (one place for the site's address), 0063 (the
rendering core), 0020 (icons and search), 0012 (implementation notes: search), 0017 (the site runner image), and the
website editor plan ("What the web packages own", B4). On 13 November 2026 it took in 0042 (point 11), which was a
record of its own.

## Context
A frontend is a client's website, app or other system that reads from SHADE and writes to it over HTTP. SHADE began with
one Astro site built into it (old 0004). Since then:
- the HTTP API became the contract any framework uses, versioned under `/api/v1` with an OpenAPI document (old 0032,
  old 0039; the API itself is in [0004](0004-the-code-and-the-api.md));
- data tokens, content as data and a list of frontends let other systems and sites use SHADE (old 0041);
- packages per framework gave every frontend the same way in (old 0042 section 2);
- SHADE's own Astro site and the Astro components left core (old 0047 points 3 and 4); the site lives in its own
  repository, `shade-site`;
- the site's address got one place, the Site URL setting (old 0049);
- pages became a typed node tree (old 0060, [0014](0014-pages-are-a-typed-node-tree.md)), rendered by one core shared by
  four renderers (old 0063). The old blocks and their renderers were removed on 29 October 2026 (editor plan C9).

What changed against the old records:
- Old 0042 section 1 (the own-site switch) was replaced by old 0047 point 2 and then by old 0059: website editing is the
  official plugin `website` ([0013](0013-website-editing-is-an-official-plugin.md)). The switch is gone.
- Old 0004's "visitors only ever get static files" holds for SHADE's own site, not for every frontend (old 0032). Its
  Caddy file and Docker targets live in `shade-site`.
- The package scope is `@shadestack` (old 0074), not `@shadecms`; the frontend option `cmsOrigin` is `adminOrigin`.
- Old 0047 point 4's "until SHADE's packages are published (old 0046)" now waits for publishing to npm
  ([0020](0020-releases-licence-and-names.md)), not for RG Digital's own registry.
- How instances run and update is in [0002](0002-an-instance-anywhere-docker-runs.md).
- **Names** (21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): the content API (was "read
  API"); `PublishedPage`, `PublishedSiteData`; a rebuild asks the frontends to build, a build is what a frontend runs,
  a build hook is a frontend's webhook (was "deploy webhook"); a user is a visitor who signed in, and the scope name
  `visitor` in a server island holds the user's projection; a token's kind (was its scope); `SHADE_API_URL` and
  `SHADE_ADMIN_URL` (was `PUBLIC_URL`); a person in the admin is a team member. "Visitor" still means anyone on the
  site, signed in or not: the render context's `visitor`, the tree's `visitor` bindings, the content API's
  `visitorAccounts` and the signed `abilities` kinds (`visitorRoutes`…) keep the word.

**Caches in front of frontends (point 11).** When a frontend sits behind a CDN or a reverse proxy, a published change
can stay hidden until the cached copy expires. What exists:
- **One rebuild per burst.** Every change visitors see calls `ctx.rebuild.request(reason)`: publish, unpublish and
  delete of a collection with a public API, a save in one without drafts (from the entries' events on the worker,
  `content-delivery/server/rebuild-events.ts`, and a publish with addresses only after its path moves, decision 0051), media
  used on a published page, the site settings, a plugin switched on or off (`media/server/media.ts`,
  `settings/server/settings.ts`, `plugin-manager/server/plugins.ts`). Scheduled publishes and releases run the same
  publish services; a release defers the requests until its transaction commits (`content-delivery/server/deferred.ts`).
  The website plugin asks with `requestRebuild` for the theme, its parts and redirects. The trigger
  (`shade/features/content-delivery/server/rebuild-trigger.ts`) gathers them for 30 seconds, at most 2 minutes (`REBUILD_DEBOUNCE_MS`,
  `REBUILD_MAX_WAIT_MS`), then calls
  every other frontend's build hook (`frontends.ts`, `rebuildFrontends`) and each plugin's rebuild target. A burst
  carries text reasons only, not paths.
- **One build-hook path.** Every call of a build hook, a frontend's or a plugin's (the website plugin's site), is a
  row in one delivery log, `build_hook_deliveries` (`shade/features/content-delivery/server/build-hooks.ts`, batch ES5), on
  the kernel's delivery state machine (`settleDelivery`, `sweepDeliveries`): `pending`, then `sent` or `failed`, a call
  cut off by a restart swept to `failed` after a minute, purged after its retention period (each owner's newest
  kept). A plugin calls its build hook with `callBuildHook` (through `pluginFetch`) and reads its own calls with
  `listBuildHooks`.
- **Build reports.** A builder reports back (`build.report`): the site runner through the website plugin
  (`reportBuild`, on `reportBuildHooks`), a frontend's builder at `POST /api/frontends/:id/builds/report`; the outcome
  goes on the calls made before the build started. Another builder does not, and the admin shows "Sent to the
  builder". A frontend's last rebuild is its newest finished call in the log.
- **Paths.** `publicAddresses` (`shade/features/paths/server/addresses.ts`) knows each entry's own addresses, and
  `followPublicPaths` (`moves.ts`) the moves. It does not know which other pages show an entry (loops, navigation,
  the footer, data sources).
- **Headers.** Site pages: `public, max-age=0, must-revalidate`; `/_astro/*` and `/media/*`
  `public, max-age=31536000, immutable` (`site/Caddyfile`, `packages/astro/src/static-host/files.ts`). Uploads:
  immutable, with a new key whenever a file is replaced (`apps/api/src/http/middleware/uploads.ts`, `media.ts`). The
  content API's core routes (`apps/api/src/routes/content.ts`, `http/controllers/content.ts`) set no `Cache-Control`
  and no `ETag`, and need a read token; plugins' read models send `no-store`. Plugin public `GET` routes may declare
  `cache` (up to a day); SHADE sets `public, max-age=…` and drops the plugin's own cache headers
  (`apps/api/src/http/plugin-answers.ts`). Islands are `private, no-store`.
- **Outgoing webhooks** (`shade/features/webhooks/server/webhooks.ts`) carry plugins' events to addresses admins
  choose. Core's `entry.published` is an event inside SHADE, not a webhook.
- **Nothing purges.** No code calls a CDN. A rebuilt page shows at once behind a CDN only while the CDN keeps the
  origin's `max-age=0` for pages.

So the gaps are: a CDN told to keep pages longer than the origin says, a plugin route cached for up to a day, and a
deleted image or erased page left on a CDN for as long as it keeps it.

## Decision
1. **Any framework talks to SHADE over the versioned API.** A framework can't tell how the API runs; what makes SHADE
   usable from it is the API as a contract: stable, versioned, described and documented. Three levels of use (old 0032;
   also in [0001](0001-what-shade-is.md)):
   - **analytics only:** a script tag with a site key (the analytics plugin,
     [0018](0018-privacy-and-the-european-market.md));
   - **data:** the client reads collections and media, forms post to the user API; the site keeps its own components;
   - **pages:** the site renders SHADE's node trees with the packages below.
2. **SHADE's own Astro site is one frontend, in its own repository, `shade-site`** (old 0047 point 4). It holds the
   site, its runner, its Dockerfile targets and Caddy configurations, and its browser tests. It depends on the frontend
   packages (`@shadestack/astro`, `@shadestack/client`) and core's client entries (`@shadestack/core/sdk`, `/schema`)
   only. In the SHADE workspace it is the `site` submodule; `pnpm dev` there starts it next to SHADE. Core names no
   frontend. SHADE's `@shadestack/e2e` exports a **test instance** (a seeded database and the built API, started on a
   port) that `shade-site`'s browser tests and the plugins' site tests use. SHADE's own `pnpm dev` and tests start no
   site. Core's package holds no `.astro` file (only test fixtures do); the plugin SDK's site helpers re-export the
   Astro components from `@shadestack/astro` (`shade/plugin-sdk/site.ts`; old 0047 point 3). SHADE's site renders the
   header and footer trees the website plugin gives it around the page (`PublishedPage.header`, `.footer`), or the
   defaults on its own pages.
3. **Packages per framework, released with SHADE** (old 0042 section 2, old 0047 point 3), in `packages/`:
   - **`@shadestack/client`**, framework-free. Its root entry needs none of the website editor's packages: core's read
     client (`createShadeClient`, which knows no plugin and reads a plugin's read model by path with
     `read<T>(path, query)`), `reportErrors` (old 0054, [0019](0019-errors-alerts-and-security-testing.md)) and
     `callUserRoute` (old 0053, [0011](0011-visitors-routes-and-groups.md)). `@shadestack/render`, `@shadestack/tree`
     and `@shadestack/interactions` are its optional peer dependencies, for its `./render` entry (the site client
     `createSiteClient` with the website plugin's reads, `shadeFromEnv`, `findPage`, `slugOfSegments`,
     `hasMainHeading`, rendering a published page, the theme as CSS, the island route) and its `./canvas` entry; a
     frontend without the website plugin installs none of them. The page shapes (`PublishedPage`, `PublishedPart`,
     `PublishedLayout`, `PublishedComponent`, `PublishedSeo`, `PageMedia`, `PublishedTheme`) and `sourceItemValue` are
     `@shadestack/render`'s, not core's: the dependencies point from the website plugin and the frontends to the
     engine, and from the engine to nothing of core; a website plugin export would have made frontends and the shade
     repository's packages depend on a plugin. Core keeps the shapes of its own content API (`PublishedSiteData`
     without the theme, `PublishedMedia`, `PublishedPageSummary`), typed without the tree. The theme as CSS
     (`themeToCss`, `fontFacesCss`) is `@shadestack/styles`', given again by `@shadestack/render` and
     `@shadestack/client/render`. A site's theme comes with the site data only when the website plugin is on; without it
     the frontend styles itself ([0013](0013-website-editing-is-an-official-plugin.md) point 5).
   - **A plugin's own client package** (26 November 2026, Dimitri; [0053](0053-plugins-stay-apart-and-connect.md)
     point 8). `@shadestack/client` knows no plugin, and stays so: what a frontend needs of one plugin's visitor routes
     without the website plugin (typed route functions, and stores of state and actions such as a cart) is a package
     of that plugin's own, `@shadestack/<plugin>-client`, in its repository's `client/` folder and published from it,
     at the plugin's version. Its only run-time dependency is `@shadestack/client`, as a peer, for the plugin-agnostic
     parts it builds on (`callAccountRoute`, the store contract `./store`, the kept state `./kept`, live updates
     `./live`); its types are the JSON forms of the schemas the routes declare, held to them by the plugin's type
     check; and it shares the browser's kept state (`shade.kept.*`) with the plugin's starter components, so a site
     mixing both has one cart. No framework adapters: every store gives `subscribe` and `getSnapshot`, which Svelte,
     React and Vue read as they are or in a few lines. Commerce's `@shadestack/commerce-client` is the first; an
     embed (ready-made custom elements for any site) waits until someone asks.
   - **`@shadestack/astro`**, **`@shadestack/next`** (React), **`@shadestack/nuxt`** (Vue) and
     **`@shadestack/sveltekit`** (Svelte). Each has the node tree's renderer (`ShadeTree`, point 8), its head writer,
     the catch-all helpers (point 9) and deferred server islands; Next, Nuxt and SvelteKit also export the site client,
     the theme as CSS, `slugOfSegments` and `hasMainHeading` from `@shadestack/client/render`. A frontend renders pages
     with `ShadeTree` and shows the editor's drafts on its edit route; no package has a block renderer any more.
     Next, Nuxt and SvelteKit have the preview route and the rebuild path Astro's site has (Dimitri, 13 November
     2026, built in K7), with one contract from `@shadestack/client/preview` and `/rebuild`: `/preview?token=…` read
     with the token (400 without one, the expiry message for one SHADE refuses), never cached, indexed or sent on as a
     referrer, and the site's policy with only the admin allowed to frame it, the page's own scripts marked as its
     framework marks them (Next's nonce from `shadePreviewProxy`; what Nuxt wrote itself, from the module's server
     plugin; SvelteKit's own nonce under `kit.csp`, by `shadePreviewHandle`), never what the body holds; and a rebuild
     route for the build hook that takes only `SHADE_REBUILD_TOKEN`, compared in constant time: Next revalidates every
     page (`revalidateRoute`), Nuxt's module clears Nitro's cached pages (`POST /shade-rebuild`). SvelteKit has no
     revalidation of its own: a prerendered SvelteKit site, like any static export, is rebuilt through the host's
     deploy hook. Core's own previews of entries and releases (C14) use the same contract at a frontend's *Preview
     address* (`readContentPreview`; [0013](0013-website-editing-is-an-official-plugin.md) point 14). Nuxt's module registers `<ShadeTree>` and the rendering core's stylesheet. For Astro, one
     `shade()` integration in `astro.config` takes the site's address (point 5), copies media, builds the search index
     (point 10), adds the Content-Security-Policy (point 6), fetches the plugins' site parts (only their `head`) and
     writes a static host's files; it compiles every `@shadestack` package in SSR (they ship TypeScript), so
     `astro dev` loads the renderer.
   - **Host adapters for static hosts** (plan FK1, built 18 November 2026): `@shadestack/cloudflare` runs a static
     build on Cloudflare Workers with static assets, with a `wrangler.jsonc` template. Personal parts are rendered on
     the instance, never on the host (Dimitri, 18 November 2026): the build seals them (`SHADE_ISLAND_SECRET`; an
     Astro build with it seals instead of `server:defer`), and the pages fill them from the site's Node server at its
     own address under the user API's (`SHADE_ISLAND_URL`, `islands.api.example.com`), which answers the site's origin
     only, with CORS and credentials (`serverIslandRoute`'s `siteOrigin`). The user cookie stays on the user API's
     host and its subdomains (`SHADE_USER_COOKIE_DOMAIN`, [0006](0006-accounts-roles-and-permissions.md) point 3), so
     the host never gets it, and forms, sign-in and accounts go from the browser to the instance directly: the host
     serves only public files ([0018](0018-privacy-and-the-european-market.md)). The Worker only forwards
     `/api/v1/user/*` (`@shadestack/client/forward`, Netlify's too), off unless `USER_API_URL` is set, and the docs
     say personal data then passes through the host. A Worker rendering islands passed the conformance suite on
     workerd too, but would give the host each signed-in visitor's cookie. `/preview` stays on the instance. Dimitri
     approved `wrangler` as a devDependency of the site only (the template and `wrangler dev`).
   - Dimitri approved `next`, `react` and `react-dom`, and `@sveltejs/kit` and `svelte`, as dependencies of those
     packages only. Nuxt and Vue were in the repository already.
   - `@iconify-json/lucide` is a dependency of `@shadestack/render` (point 10); `prismjs` (MIT) too, for `shade:code`
     (point 8).
   - They live in the frontend kit's own repository, `shade-frontend` (`frontend/` in the SHADE workspace), with the
     starters ([0020](0020-releases-licence-and-names.md) point 5, since 24 November 2026). They carry the kit's
     version and are published with it, but for `@shadestack/next`, `@shadestack/nuxt` and `@shadestack/sveltekit`,
     which have version lines of their own and support a range of kit versions
     ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 7). `@shadestack/interactions` is published with
     the others.
4. **What other systems and frontends get** (old 0041):
   - **data tokens:** a token of kind `data` (the column `kind`) with grants per collection, `read` or `write`, for
     `/api/v1/data/collections/<slug>/…` (list, read, create, update, delete, publish, unpublish), in the OpenAPI
     document. The token acts as the team member it belongs to, with their permissions and only what its grants allow:
     `read` allows `collections.<slug>.read`; `write` also create, update, delete and publish. Nothing else (no pages,
     media, users or settings). The same services, checks and audit as team members, with `via: api`. Tokens are in
     [0006](0006-accounts-roles-and-permissions.md);
   - **content as data:** pages as node trees with the library components they use, and the theme as CSS variables,
     under `/api/v1/content/…` (the website plugin's read models). Components are data, so renderers need no code per
     component;
   - **more than one frontend:** admins add frontends in the settings (table `frontends`), each a name, an origin and
     optionally a build hook (`buildHookUrl`; each call is kept in the build hooks' log). The user API's routes (forms, page
     views, accounts) accept every listed origin (CORS); publishing asks for a rebuild (`createRebuildTrigger`), which
     calls each frontend's build hook. Preview and the editor stay with the site that answers the Preview address (the
     website plugin's, [0013](0013-website-editing-is-an-official-plugin.md)).
   - **Build hooks are strictly https**, with no exception: the admin's form and the input schema that saves one refuse
     any other address, with one sentence in English and Dutch, and one browser-safe function, `buildHookProblem`
     (`shade/features/content-delivery/shared/build-hooks.ts`), is the rule for the form, the schema and `postWebhook`. They
     go out through `guardedFetch` (`shade/kernel/outbound.ts`), the way out plugins use
     ([0008](0008-one-capabilities-declaration.md) point 3): https only, every address the host resolves to must be
     public, the connection goes to the address that was checked (no second lookup that a changed DNS answer could
     send inside), 10 seconds and at most 5 MB of answer. A frontend's build hook never reaches an address inside the
     server's network: the site runner's plain-http `/rebuild` is the website plugin's build hook, a setting of the
     plugin called through `pluginFetch` with its own exception ([0008](0008-one-capabilities-declaration.md) point 3),
     never a frontend's, so `postWebhook` keeps no exception for it. A build hook over plain http stored before still
     loads, without a migration: its rebuild fails, the form shows the refusal when it is opened, and saving it again
     needs the hook changed or cleared.
   - **A redirect is never followed**; the failed build says where it points and what to do ("The build hook answered
     with a redirect to https://api.vercel.com. Update the build hook address to the new one."), with the scheme and
     host of its `Location` only, never its path or query, which often hold a secret token (a relative one resolved
     against the hook's own address; none, or one that can't be read, says only "a redirect").
     `buildHookRedirectMessage` (`build-hooks.ts`) writes it for the frontends' build hooks and, through
     `callBuildHook`, the website plugin's; the build hooks' log and the error log keep it
     (the rebuild trigger puts every failed build hook and failed rebuild target there), and the admin shows it in
     Dutch through `serverMessage`.
5. **One place for the site's address: the Site URL setting** (old 0049, as amended by old 0059: the setting stays in
   core; emails, CORS and user accounts need it).
   - Team members with Settings access see and change it (`settings.update`); everything else reads it. The API reads
     its origin from the setting (`Runtime.siteOrigin()`) once and keeps it until a change is announced through Redis
     (the `site` message, [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 3) or the 60-second
     safety re-read, so a change on the `admin` container role reaches the `public` container role's processes too:
     CORS on the user API, the users' sign-in's trusted origins (Better Auth takes them as a function), the admin's
     Content-Security-Policy (`frame-src`) and the link in a confirmation email resent by a team member. The other
     frontends' origins (CORS) are kept the same way.
   - The `shade()` Astro integration takes Astro's `site` from SHADE (`GET /api/v1/content/site`) unless the site sets
     `site` itself; a build fails when SHADE can't be reached, as it would anyway.
   - `SITE_URL` is not read.
   - The user-URL check is at start-up: users' email links and the sign-in cookie belong to `SHADE_USER_URL` (else
     `SHADE_API_URL`); the API warns on the container roles that serve visitors when its host is not the site's.
   - **The API's own addresses** are `SHADE_API_URL` (where the API answers) and `SHADE_ADMIN_URL` (where the team
     opens the admin), which replaced `PUBLIC_URL` (naming pull request 10). Both default to one address. The admin on
     a subdomain of the same domain (`admin.example.com` beside `api.example.com`) is routed to the same containers
     ([0004](0004-the-code-and-the-api.md) point 13).
   - **A frontend's variables keep their names**, each a different address: a frontend's own `SHADE_API_URL` names the
     API as that frontend reaches it (for a site's build often inside the instance's network, `http://shade-api:4000`);
     `SHADE_USER_URL` is where visitors' browsers reach the user API (`/api/v1/user/*`); `USER_API_URL` is where the
     site's Caddy forwards them (the API's `public` container role). Renaming these would break every frontend's
     settings for no gain; `.env.example` and the deployment guide say which is which.
6. **SHADE's own site is static by default** (old 0004, old 0014). Three ways a page renders, in one Astro app:
   - **static:** built on publish, served as files by Caddy. Every image a page uses is copied into the build
     (`/media/…`), so visitors never call SHADE for it and a popular site doesn't load the instance: publishing
     asks for one rebuild, whatever the traffic. A CDN in the client's own account is optional; the site can run on its
     own server, since it is files. Point 11 adds purging that CDN after each build;
   - **static with server islands:** a personal part of a public page renders on the server when the page loads, with
     the visitor's cookies, a placeholder meanwhile (Astro's `server:defer`);
   - **on demand:** the whole route per request (`export const prerender = false`), for account pages, checkout and
     member pages, when a plugin needs one.
   The site's Node server serves islands and on-demand routes; Caddy forwards `/_server-islands/*` to it, answered
   `private, no-store`, and `/api/v1/user/*` to the API's `public` container role, so the users' session cookie
   belongs to the site's domain. Dynamic features (forms, checkout, accounts) go to the `public` container role, never
   to the `admin` one. A fixed `ASTRO_KEY` is set: Astro otherwise makes a new key per build to encrypt island props,
   and SHADE rebuilds the files without restarting the Node server. A site without personal features stays pure files.
   - **Personal parts are server islands of the page's tree** (point 8). SHADE's site defers them
     (`serverIslands: 'defer'`, rendered per request with `server:defer`), so a prerendered page greets whoever is signed
     in; a server island reads `visitor.signedIn` besides the projection's fields (`visitorValue`). In the editor's
     canvas they render for nobody. The account page is islands too, with the account action (point 8).
   - **Who the user is:** the island asks the API's `public` container role who is signed in
     (`/api/v1/user/session` at `SHADE_USER_URL`, else `SHADE_API_URL`; `userSessionUrl`), forwarding the
     visitor's `shade_user.*` cookie, and passes the user on as `visitor`. Its answer is never cached
     (`Cache-Control: private, no-store`).
   - **The site's Content-Security-Policy** (`contentSecurity` in `@shadestack/astro`) allows its own files, the inline
     scripts that run and its pages' `<style>` blocks by hash, never `'unsafe-inline'`. A page's `style` attributes (an
     image's focal point, `object-position` from `Image` in `@shadestack/astro/site`) are allowed by the hashes of their
     values with `'unsafe-hashes'` (`styleAttributeHashes`: either quotes or none, character references decoded and
     line breaks read as the browser reads them), only on a page that has some: a page without keeps the strict policy.
     The /preview page and the website editor's canvas get the same styles policy (`previewPolicy`): the canvas writes
     the editor's styles and its outlines into constructed style sheets
     ([0021](0021-editing-over-the-real-frontend.md)), which `style-src` doesn't restrict. `frame-ancestors` is
     unchanged. Island data is JSON in a `type="application/json"` script, which the policy leaves unhashed.
   - **The consent banner** keeps its markup and takes its look from the site's own variables (`--consent-background`,
     `--consent-text`, `--consent-border`, `--consent-accent`, `--consent-accent-contrast`, `--consent-radius`), each
     falling back to the theme.
   - SHADE's site has no block preview: `/preview` shows a saved draft, `/preview/canvas` is the editor's.
   One framework, not a second one for dynamic sites: every part would be written and kept twice.
7. **The site runner image** (`shade-site`, Dockerfile target `runner`, `runner/runner.mjs`): one image holds the site's
   code for every client. On start and on every `POST :8081/rebuild` (the site's build hook, with a token) it runs the
   Astro build against the client's instance into a new folder, then switches the `current` link in one step. Caddy
   serves it; that build's Node server handles islands and previews. Builds queue one at a time; the newest two are
   kept. `GET /health` reports the last build: a failed build after a good one keeps the last good build served, with
   the failure in the body, the log and the report to SHADE; it answers 503 only while no build was ever served. The
   runner installs only the site's dependencies and those of the SHADE packages it uses, not the admin's, the API's or
   the plugins' (the image went from 2.1 GB to 1.7 GB); copying the site out on its own (`pnpm deploy`) waits for the
   packages to be published ([0020](0020-releases-licence-and-names.md)). Its base images are pinned to digests.
8. **One rendering core, `@shadestack/render`** (old 0063), framework-free, depending on `@shadestack/tree`,
   `@shadestack/expressions` and `@shadestack/styles`. Its `dom` entry is the browser side, its `conformance` entry the
   suite.
   - **`resolvePage(input)`** resolves a page on the server into a resolved tree of plain elements and texts. It takes
     the stored tree (read again: migrated, shape checked), the component library (data, kept by the website plugin;
     a published page carries the library components its tree uses, each with its tree id `component-<name>`), the
     page's entry, the page itself (`page`, what bindings read as `page`) and its id (`pageId`, kept with a form's
     submission), the site, the signed-in user's allow-listed projection (`visitor` in scope), the data sources' items
     (fetched by the caller first; `pageSources` names them), the language and the site's default, the time zone and
     texts, a media resolver, a link resolver, the local styles' keys and the nodes the page's interactions use
     (`interactionNodes`, by tree id). It gives the nodes, the client islands' data, the classes used, the local styles
     written (the CSS is `compileStyles`', linked once), the interactions' markers and the **issues**: what wasn't
     rendered and where, with an error code and path but never the data's values. It never throws for a tree or data.
   - **Bindings** are evaluated by the expressions' interpreter on one runtime per render; a failing binding shows
     nothing and is reported. **Every URL place** (links, quotations, media and their `srcset`, menu links, `navigate`'s
     target) goes through the runtime's `url` with that place's schemes, literal or bound; every attribute value is
     checked against its spec again. **If** keeps the branch that holds; the other is never rendered (removed, not
     hidden). **Each** repeats per item with its key; a source that is gone gives its `empty` branch. **Component
     instances** render with their properties (literal per language, bound, or defaults), slots in the scope they were
     written in, the slot's fallback when empty, and their variant's classes; **a bound property is held to its declared
     type**, else its empty value is used and reported. **Text** is chosen in the page's language, the default
     language's where missing (old 0015), and stays text. A text node bound to rich text renders the document from its
     schema's nodes and marks only (paragraphs, headings `h2` to `h4`, lists, quotes, line breaks; bold, italic,
     underline, code, links through the allow-list), as much of it as may stand there: blocks where blocks may, texts
     and marks joined by line breaks in a paragraph, its text in an option. A link value or a media library image where
     a URL goes (`href`, a video's `poster`, `navigate`) is its address (an entry's through the caller's link resolver),
     checked with the place's schemes like any URL.
   - **Variants** are classes (and default props) on the component's top elements: styles only select classes and local
     styles ([0015](0015-styles-and-interactions.md)), so a variant can't be an attribute.
   - **Code components** are components a frontend registers in its own code; they resolve to a `code` node every
     package renders with the frontend's component, on the server only, held to the conformance suite.
   - **Images** from the media library get `srcset` (the original among the sizes), the tree's `sizes` (default
     `100vw`), their dimensions, `loading="lazy"` and the library's alt text; other formats (`image/avif`, `image/webp`)
     become a `<picture>`. An empty alt marks an image decorative; an image with none is written decorative and reported
     (the accessibility check, [0016](0016-accessibility-blocks-only-wcag-failures.md), stops it before publishing). A
     media library image's address, which SHADE resolves from its own configuration, and its other sizes', may be http
     as well as https (`MEDIA_FILE_SCHEMES` in `packages/render/src/attributes.ts`), so images show on a developer's own
     instance (`http://localhost:3000/uploads`); an address written in a tree keeps its place's schemes.
   - **Islands** (old 0014 as amended by old 0060): a **server island** reads `visitor`, the projection the caller made
     on the server; outside server islands `visitor` is not in scope at all. It renders with the user by default;
     with `serverIslands: 'defer'` it is a placeholder with a **payload** rendered per request by
     `renderServerIsland`, which reads only the fields the payload names (`name` and `email` at most). A payload is
     **never part of the result's data** (`serverIslandPayload` reads it from a `WeakMap` beside the result), so a
     result serialised into a framework's page data carries none; the price is that only the original result object
     can render deferred islands. A page with a server island rendered for a user is that user's (`result.personal`)
     and is sent `Cache-Control: private, no-store` (`cacheHeaders`; in Astro the page's frontmatter calls
     `applyCacheHeaders`, because a nested component can run after the headers went out; Next, SvelteKit and Nuxt's
     server route call `shadeNoStore`, and Next's and SvelteKit's `ShadeTree` tell once on the server of a personal
     result it never saw). A **client island** gets its
     state's first values and a template with everything else decided on the server; each live expression carries only
     the fields it reads, never the user. Client islands are **interpreted** in the browser by the shared runtime
     (`createIsland`, `listenIsland`), never compiled: pages arrive as data at request time, and compiling them would
     need `eval` or `new Function`. `setState` keeps the state's type, `navigate` goes only to an allowed URL (checked
     when it runs), `submitForm` submits a form of the island, `callRoute` goes through `callUserRoute`.
     `playInteraction` dispatches a `shade:interaction` event from the island with its tree id
     (`packages/render/src/island.ts`). `sendForm` is gone (batch E3a): a form is sent by `callRoute` with `form` to a
     plugin's route (the forms plugin's `POST /api/v1/user/forms/submit`) at the address the page's `shade-user-api`
     meta tag names, else on the frontend's own origin, without the visitor's cookies; `searchSite` searches the site
     (point 10); it is an option a framework may replace (`IslandOptions.search`). The account action (`accountStep`, `accountLink`) is
     the same in all four frameworks: SHADE's own account routes on a fixed list with the visitor's cookie, the email
     link's token (`#confirm=`, `#reset=`) read once and taken off the address bar, the visitor's data saved as a file
     in their browser. An action that fails stops the rest and is reported: in a browser `reportIslandError` throws
     outside the island, so `reportErrors` ([0019](0019-errors-alerts-and-security-testing.md)) sends it with the
     island's key and the error's code only. On a server the islands' reporter is silent and the failure is
     `resolvePage`'s issue: a server never throws for a page's data. Islands are the frameworks' own components keyed by
     the island: new data for one (the next page of a route, a refresh after a publish) makes a new island, and the old
     one stops listening. Events are caught once on the island's wrapper and found by the element's `data-shade-on`
     index, so no framework binds handlers of its own. The browser loads only the islands' runtime
     (`@shadestack/render/island`, `@shadestack/expressions/evaluation`), with `@shadestack/client/user` and the account
     action's code as chunks of their own, fetched only by a page whose islands call a route or have an account step:
     never the resolver, the sanitiser, the tree's schemas, the type checker or the compilers, held to a budget of
     30 KB minified and gzipped, what a visitor downloads (`island-entry.test.ts`). Islands render in a `<shade-island>` wrapper
     (`display: contents`). The wrapper holds what styles read of the island (0015 points 2 and 3): its text states of
     fixed options as `data-shade-state="<name>:<value> …"`, from the first view, and once it runs each number state
     with a range kept to it as `--shade-value-<name>`, written by `connectIsland` at most once a frame with
     `@shadestack/styles/write`, so every framework gets it without binding anything.
   - **Deferred server islands in every framework.** Astro renders deferred islands with `server:defer`. A static Next,
     Nuxt or SvelteKit page defers them as Astro's does: `sealServerIslands(result, secret)` (server only) gives a copy
     of the result whose placeholders carry their payload **sealed**, not only signed, in `data-shade-defer`:
     AES-256-GCM through Web Crypto, its key derived from the site's `SHADE_ISLAND_SECRET` (at least 32 characters, the
     same when building and serving) with HKDF-SHA-256, a fresh IV per seal. A payload holds both branches of a
     condition on the visitor, so a signature alone would leave it readable in the page; keeping it on the server by an
     id would need a store a static build doesn't have. The sealed copy may go through a framework's page data. The
     site's own route, `GET /shade-island?island=<sealed payload>`, opens it (`openServerIsland`: null for anything
     changed, cut, made up, sealed with another secret or over `SERVER_ISLAND_TOKEN_LIMIT`, 8,000 characters, which is
     also the most a seal may give: a larger island stays for nobody, with a `too-large` issue), projects the visitor
     from their `shade_user.*` cookie (`visitorProjection`) and answers the island's content as the core's HTML
     (`toHtml`) with `Cache-Control: private, no-store`. Deny by default: GET only, a `Sec-Fetch-Site` other than
     `same-origin` refused, every refusal an empty 4xx, a failure an empty 500 with its reason only in the server's log
     (`answerServerIsland`, `serverIslandRoute` in `@shadestack/client/render`). In the browser `loadServerIslands`
     (`@shadestack/render/server-islands`, its own chunk, loaded only by a page that has deferred islands) asks the
     route once per placeholder on the same origin and puts the answer, parsed in a `<template>`, inside the wrapper,
     which stays empty until then and when the request fails (nothing is announced). The route is under the site's base
     path, which only the framework's `ShadeTree` gives the loader, never the page or its tree: Next's `basePath` as a
     prop (default none, as Next has no public way to read it), Nuxt's `app.baseURL` through a plugin the module adds,
     SvelteKit's `base` from `$app/paths`; the loader refuses, before any request, a base that is not empty or a path
     of `/`-led segments (no `//`, `\`, scheme, query or fragment), so the route stays on the page's own origin. Next
     exports `deferServerIslands(result)` and `serverIslandRoute()` (for `app/shade-island/route.ts` in the frontend's
     own code), the Nuxt module adds the route itself (on Nitro's `#imports`), SvelteKit exports both for a
     `+server.ts`; each `ShadeTree` starts the loader. Changing the secret refuses every earlier page's islands until
     the next build. A seal carries when it was made and opens for a year (`SERVER_ISLAND_MAX_AGE`; Dimitri, 13 November 2026): a token copied
     from a page stops working, and a static page is built again within that time or its islands stay for nobody.
   - **Interactions** ([0015](0015-styles-and-interactions.md)): a published page carries its `interactions` (the
     `PageInteractions` its last publish made). `resolvePage` writes `data-shade-interaction="<tree id>:<node id>"` on
     the nodes they use, and in edit mode on every element; its result lists them. Every framework's `ShadeTree` takes
     a page's `interactions` and starts the same runtime (`bootPageInteractions`) once the page is mounted, only for a
     page that has some (`hasPageInteractions`): Astro writes the page's JSON script (`ShadeInteractions`), the others
     take them as data from the framework's page data. Each starts it again with the next page's interactions when the
     framework keeps the page's component (SvelteKit, and Nuxt with a page key of its own), and stops it when the page
     goes. The `shade:interaction` event an island dispatches bubbles to the document, where `bootPageInteractions`
     hands it to the runtime's `play()` with its tree and the element whose action ran; the islands' runtime imports
     nothing of the interactions runtime, so a page without interactions loads none of it.
   - **Edit mode** (`edit: true`) adds `data-shade-node` and `data-shade-instance` markers (a widget's top element and
     each tab or menu item carry its instance's id, an embed's top elements the embed's, an island's wrapper the
     island's) and changes nothing else (a test strips them and compares). Server islands render for nobody in edit
     mode. The editor's canvas builds on these markers ([0021](0021-editing-over-the-real-frontend.md)); in it,
     `component` previews a component alone: its tree as the page's, its sample properties as `props`, its slots'
     fallbacks.
   - **The embed sanitiser** (`sanitizeEmbed`) builds elements from a strict allow-list with its own tokenizer and no
     dependency: scripts, styles, `iframe`, `object`, `embed`, `svg`, `math`, `template`, `noscript`, forms and their
     controls, media, `base`, `meta` and `link` go with their content; unknown tags are unwrapped; no `on…`, `style`,
     `srcset` or `srcdoc`; URLs through the scheme allow-lists; ids that would clobber the DOM and classes under
     `shade-` or `site-` dropped; a new tab gets `rel="noopener noreferrer"`; at most 2,000 nodes and 32 levels; what it
     removed is reported. It applies the tree's own nesting rules from where the embed stands, as a browser does, so no
     framework's hydration mismatches: what may not stand where it is is unwrapped, or closes what a browser closes,
     rather than refusing the embed, so what a team member pastes keeps its content.
   - **Render limits:** components nest at most 16 deep and a component inside itself is refused at once; a loop renders
     at most 1,000 items; a render resolves at most 20,000 nodes and 2,000,000 characters of text (attribute values,
     embed attributes, widget labels and what client islands carry count too). The client islands' first views share the
     page's one budget. Past a limit the part, or the whole render, gives nothing and an issue, never part of what it
     should have been. An island's template in the browser is held to the same limits.
   - **Head data** (`headData`): title, description, canonical, `hreflang` with `x-default`, Open Graph and structured
     data as JSON-LD written by `scriptJson` (with `<`, `>` and `&` escaped), every address an absolute http(s) URL (an
     Open Graph image https), text without control characters; written by each framework's own head API: Astro's
     `<ShadeHead>`, Next's `Metadata` (`shadeMetadata`) and `<ShadeJsonLd>`, Nuxt's `useHead(shadeHead(…))`, Svelte's
     `<ShadeHead>` in `<svelte:head>`. **`sitemapXml`** writes the sitemap with each page's other languages, every
     address checked and every value escaped. On a site with dark colours, `MODE_SCRIPT` is the page's first script:
     it sets the chosen mode before the page draws, a fixed text a Content-Security-Policy allows by its hash.
   - **The four renderers** (Astro `ShadeTree`/`ShadeHead`, Next `ShadeTree` as a server component with
     `ShadeClientIsland` and `shadeMetadata`, Nuxt render functions and `shadeHead`, SvelteKit on runes) render the
     resolved tree with their own components and hydration. **None sets HTML from a string** (`set:html`, `v-html`,
     `innerHTML`, `dangerouslySetInnerHTML`, `{@html}`). Each checks names again (`isWritableTag`, `writableAttributes`)
     and leaves out what it can't write, never throws on it; each JSON-LD writer writes only what `isScriptJson` passes.
     Nuxt's module tells Vue that `shade-…` tags are custom elements. **Form controls follow the islands' state the same
     way in each**: React keeps a bound value, checked state or a select's selected option controlled (also when the
     state turns it off); Vue writes a value the state doesn't set as the attribute only (it would otherwise put it back
     over what was typed); Astro's DOM patcher (`patch.ts`) changes only the attributes the island's view changed and
     sets live values only for bound attributes, so what the visitor or a widget changed in between (an open
     `<details>`, a selected tab, an open dialog, what was typed) stays.
   - **Accessible widgets** as components named by a reserved id, `shade:<name>` (their interfaces in `@shadestack/tree`,
     `WIDGETS` and `isWidgetName`, so whoever checks a tree knows them without the renderer; their markup and behaviour
     are the renderer's). Team members choose meaning, never ARIA; one framework-free set of custom elements
     (`defineWidgets`) gives the behaviour for all four frameworks.
     - `shade:disclosure` and `shade:accordion` (`<details>`, no script); `shade:dialog`, a modal `<dialog>` labelled by
       its title (focus moves in and stays, Escape and a click on the backdrop close it, focus goes back to the button);
       `shade:tabs`/`shade:tab`, linking `tablist`, `tab` and `tabpanel` by ids, with the arrows, Home and End;
       `shade:menu`/`shade:menu-item`, the menu button pattern for a menu of links (arrows, Home, End, Escape with
       focus back, Tab); `shade:skip-link` to `#main` (or its `target`), hidden until it has focus. The skip link is a
       widget the layout's header part places, not something each `ShadeTree` adds: the tree decides where the page
       starts.
     - `shade:navigation`, a labelled `<nav>` whose button opens it on narrow screens (Escape and a click outside close
       it).
     - `shade:icon`, a Lucide icon by name (point 10), hidden from screen readers unless it has a label. In a client
       island only when its name is fixed: the server writes its SVG, from the icon set, into the island's template,
       so no icon set goes to the browser; the islands' DOM patcher rebuilds it from SVG's shapes and drawing
       attributes only, never as HTML. A name bound to the island's state is refused.
     - `shade:year`, this year as the render's in the site's time zone, which `shade-year` sets to the visitor's own so
       a page built last year shows this one. Never in a client island.
     - `shade:mode-switch`, for a theme with dark colours (`darkColors` in `ThemeTokens`, the same nine colours, which
       make the theme's variable collection two modes, `themeVariables`, and which `themeToCss` writes as the compiled
       styles write modes: for a visitor whose setting is dark and who chose nothing, and under
       `[data-shade-mode=…]`). A button hidden until `shade-mode-switch` shows it; it shows the page's mode (a sun and
       Light, a moon and Dark), named "Colour mode: Light", without `aria-pressed`. A press shows the other mode on
       `<html>` and keeps it in the browser (`shade-mode`), so it follows the visitor's setting until they press it.
       Never in a client island.
     - `shade:pause-motion`, a button (its label `Pause animations` / `Animaties pauzeren` by default) hidden until
       `shade-pause-motion` shows it, pressed while the page's animations are paused. A press keeps the choice in the
       browser (`shade-motion`: `paused`, or nothing) and sends `shade:motion` on `document` (`detail: { paused }`),
       which the interactions runtime and every other pause control on the page follow (WCAG 2.2.2). A tree whose
       self-started interactions repeat forever needs one ([0015](0015-styles-and-interactions.md)). Never in a client
       island.
     - `shade:code` (`code`, `language` one of plain, html, css, javascript, typescript, json, bash) renders a code
       sample highlighted on the server with Prism's tokenizer, its tokens as `span`s classed by kind, never HTML; no
       tokenizer goes to the browser, so never in a client island.
     - `shade:embed` (`category`, `url`, `title`, `ratio` one of 16:9, 4:3, 1:1): an outside player or map behind the
       visitor's consent ([0018](0018-privacy-and-the-european-market.md) point 6). The render's `consent` input (the
       site data's categories) must hold `category`, and `url` must load over https from one of its hosts; else nothing
       renders and the resolver says why. It renders a notice in the frame's place (its title, the host, the provider's
       privacy statement, *Load this one* and *Always allow*), never a frame: `@shadestack/client/consent`'s runtime
       makes the frame once allowed. Never in a client island. The same markup as `consentEmbedHtml`, held to it by the
       conformance suite.

     Links get no rule for every `a` ([0015](0015-styles-and-interactions.md) point 4 stands): the editor gives a new
     link the site's Link class instead. Widget ids are scoped to the render (`shade:<treeId>:<n>`), and widgets that
     need ids can't stand in a live part of a client island. Focus between pages is each framework's own; landmarks
     are the tree's own elements.
   - **The conformance suite:** fixture trees with the HTML every renderer must give, run against the core exactly and
     the four renderers after `normalizeHtml`, including the interactions' markers and the deferred islands
     (`DEFERRED_FIXTURES`: the placeholders, the route's answer for a signed-in visitor and for nobody, a changed
     payload refused); with browser tests that run the widgets and the islands' runtime with axe, that hydrate one
     island page with React, Vue, Svelte and Astro's DOM runtime and hold all four to the same behaviour, and that fill
     a deferred island with React, Vue and Svelte at the root and under a base path.
9. **The packages own, not the editor:** routing (a catch-all route, data fetching, pagination), SEO metadata through
   each framework's head API, images, accessible widgets, escaping and the user's projection, forms, i18n routing, the
   consent gate, cache headers (`cacheHeaders`), the interactions runtime and error reporting (editor plan, "What the
   web packages own"). (Built 18 November 2026, batch E3a; [0010](0010-services-shade-gives-plugins.md).)
   Forms drawn from the forms plugin's definitions: its Form starter puts a form's fields into the tree as elements,
   so the shared rendering packages draw a form the same way in every frontend, with validation on both sides, spam
   protection and accessible errors; core has no forms intake, the plugin owns it. **Routing** is a catch-all route in the frontend's own code, built
   from the packages' helpers: `findPage` gives the published page at the route's segments (each framework package's
   own form of it, on `@shadestack/client/render`), `renderPublishedPage` and `renderInputFor`
   (`packages/client/src/render.ts`) turn it and the data already fetched into `resolvePage`'s input, and the
   packages re-export `resolvePage` and `pageSources`. The packages ship these helpers, not a ready-made catch-all
   route; SHADE's site's is `site/src/pages/[...slug].astro`.
10. **Icons and search on SHADE's site** (old 0020, old 0012): icons from Lucide (`@iconify-json/lucide`, the set the
    admin uses), looked up by `@shadestack/render` when rendering and inlined as SVG (`shade:icon`), so visitors load
    nothing extra; team members pick `i-lucide-*` names. Search on a static site is Pagefind: after the build, the
    `shade()` integration (`packages/astro/src/integrations/search-index.ts`) indexes the built pages' `<main>` per
    `<html lang>` into static files under `/pagefind`, leaving out `noindex` pages; search runs in the visitor's browser
    with no server or database. A client island's `searchSite` loads Pagefind's index (`/pagefind/pagefind.js`) once and
    keeps its first 20 results as plain text. It is not in the editor's canvas, and personal or live content is not
    searchable. Beside it, the content API's full-text search (`GET /api/v1/content/search`,
    [0005](0005-collections-fields-languages-and-media.md) point 12) serves every other frontend, the admin and MCP;
    Pagefind stays for static sites built with `@shadestack/astro`, since it needs no server at all.
11. **Purging frontends' HTTP caches on publish** (built 14 November 2026, the Fastly and Netlify drivers on 17 November
    2026, as 11.9 says; Caddy's `CDN-Cache-Control` to be built before the first release, [0049](0049-what-belongs-in-core.md) point 2). Builds on point 6 (the site is static, a CDN in the
    client's own account is optional; other frontends and their build hooks),
    [0013](0013-website-editing-is-an-official-plugin.md) (the rebuild target and the site's builds),
    [0012](0012-drafts-schedules-reviews-and-releases.md) (scheduled publish and releases),
    [0010](0010-services-shade-gives-plugins.md) (point 22: the cache of plugin routes, which this amends when built)
    and [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8 (the queue).
    - 11.1. **A purge is one more step of the rebuild burst.** No new call sites: whatever asks for a rebuild asks for a
      purge. That covers publish, unpublish, delete, scheduled publishes, releases, media used on a published page, site
      settings, plugins switched on or off, and the theme, parts and redirects.
    - 11.2. **A purge target** is a cache in front of something SHADE serves. Admins add it in the settings, beside the
      frontends: a name, a driver, the driver's settings and a token. Three kinds, each with its own moment:
      - **SHADE's own site**: purged **after the build reports `succeeded`**, never on the hook call. Purging earlier
        would let the CDN fetch the old page again. With a builder that does not report, SHADE does not purge, and the
        settings say so.
      - **Another frontend** without a build hook (rendered on request): purged when the burst fires. One with a build
        hook: purged **after its builder reports the build `succeeded`**, as SHADE's own site is, so every frontend
        stays in line. Core's frontends get the report the website plugin's site has: the builder calls a report route
        for its frontend with a build token (`build.report`, the action build tokens already hold), and the admin shows
        the build's outcome beside its last rebuild. A builder that does not report gets no purge, and the settings say
        so.
      - **The API's public role** (plugin public routes with `cache`): purged by tag when the burst fires.
    - 11.3. **Everything for a site, a tag for the API.** A site target purges everything on its host: a change shows
      on pages SHADE cannot list, and after a full build every page may differ. The API target purges the tag
      `shade-routes`, which SHADE adds to every cacheable plugin answer in the header its driver names (`Cache-Tag` or
      `Surrogate-Key`). SHADE does not purge single paths. Media behind a CDN at `STORAGE_PUBLIC_BASE_URL`: when that
      address is a purge target, a deleted file's address is purged by URL; erasure
      ([0018](0018-privacy-and-the-european-market.md)) needs it.
    - 11.4. **Headers.**

      | Answer | Today | With purging |
      | --- | --- | --- |
      | Content API, core routes | none set | `private, no-store` |
      | Content API, read models | `no-store` | unchanged |
      | Plugin public route with `cache` | `public, max-age=…[, stale-while-revalidate=…]` | unchanged, plus the tag |
      | Plugin's own `Cache-Tag`, `Surrogate-Key` | passed on | dropped, as its other cache headers |
      | Site pages | `public, max-age=0, must-revalidate` | unchanged; with a purge target, `CDN-Cache-Control: public, max-age=86400` (Caddy builds only; other hosts set their own caching) |
      | `/_astro/*`, `/media/*`, uploads | immutable, a year | unchanged: their names change with their contents |

      The content API is build traffic behind a token, so it is never cached and never purged.
    - 11.5. **Drivers in core, as email and payments have.** `features/content-delivery/server/purge/`: Cloudflare (by zone),
      Fastly (by service), Netlify (by site) and a **purge webhook**: a signed POST, as outgoing webhooks are signed,
      for a reverse proxy or a script of the operator's. Each CDN driver calls its own fixed API host. A trusted plugin
      may add a driver later through the same registry; not in the first step.
    - 11.6. **The token lives with the target**, sealed with the vault as provider secrets are
      (`shade/features/providers/server/settings.ts`). Only `settings.update` sets it; it is shown masked, never
      returned, never in a plugin's context, never in a log line. The settings ask for the narrowest token the CDN has
      (Cloudflare: purge on one zone; Fastly: the purge scopes on one service; Netlify has nothing narrower than a
      personal access token, and the form says so). Changes are audited as `settings.update`.
    - 11.7. **Sent on the queue.** Each target gets a `content-delivery.purge` job
      ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8) with retries after 1, 2 and 4
      minutes, through the outbound rules (`kernel/post-webhook.ts`: https, public addresses, no redirects). At most one
      purge per target a minute; a later burst merges into the waiting job. The outcome is kept on the target
      (`last_purge_*`); a failure goes to the error log as `purge: <name>`
      ([0019](0019-errors-alerts-and-security-testing.md)) in SHADE's words, never the CDN's answer.
    - 11.8. **Clear cache now**, beside Rebuild now, for team members with `rebuild.trigger`. It purges every target at
      once.
    - 11.9. **As built** (14 November 2026; `features/content-delivery/server/purge-targets.ts`, `purge/`, the table
      `purge_targets`):
      - **The first drivers** are Cloudflare and the purge webhook (Dimitri). Cloudflare calls
        `api.cloudflare.com/client/v4/zones/<zone>/purge_cache` with the target's API token (Zone › Cache Purge), one
        kind per call (`hosts`, `tags`, `files`), at most 30 values a call, and counts only `success: true` as done.
        "Everything on its host" is Cloudflare's purge by host, not the whole zone. The purge webhook is signed with
        Standard Webhooks headers as outgoing webhooks are; its body is
        `{ type: 'cache.purge', timestamp, data: { hosts, tags, urls } }`, at most 500 URLs a message; SHADE makes its
        signing secret and shows it once, as the Webhooks screen does, so the webhook target has no token field.
      - **Fastly and Netlify** (17 November 2026, batch C11), each on its own fixed host, every purge hard, any 2xx
        done; their requests follow the providers' documented APIs, cited beside each request in `purge/fastly.ts`
        and `purge/netlify.ts`, and are held to them by contract tests on a fake provider. Fastly is by service, with
        a token in `Fastly-Key` that has only `purge_select` and `purge_all`: everything is `purge_all` on the
        service (Fastly has no purge by host, so a service with more domains is cleared whole), tags go as
        `surrogate_keys` (at most 256 a call), URLs one a call as host and path, and past 25 URLs the service is
        purged whole. Never Fastly's soft purge: it only marks a copy stale, and a stale copy may still be served,
        which erasure (11.3) doesn't allow. Netlify is by site (its Project ID), with a personal access token as a
        bearer token, at `api.netlify.com/api/v1/purge`: everything is `site_id` alone, tags go as `cache_tags`
        (Netlify reads `Cache-Tag`), and a URL purges the site whole, since Netlify purges no single URL. The target's
        `cdn_id` (`cdnId`; `zone_id` until 17 November 2026) holds the CDN's id of what is purged: the zone, the
        service or the site.
      - **What a target is in front of** (`fronts`): `site`, `frontend` (with its frontend; removed with it), `api` or
        `media` (the files' public address). A media target purges a deleted file's address when media deletes a stored
        file (the event `media.file.deleted`, decision 0051): forever from the trash, by retention through the orphans job,
        or replaced. Clear cache now purges a media target's whole host.
      - **The site's moment**: the website plugin's report route calls `purgeSiteCaches(ctx)` (plugin SDK, server
        entry; it needs `build.report`) after a `succeeded` report. Core's frontends report at
        `POST /api/frontends/:id/builds/report` with a build token (`reportFrontendBuild`, 30 a minute per token), kept
        as `last_build_*` and on its calls in the build hooks' log.
      - **The tag header**: SHADE sets both `Cache-Tag` and `Surrogate-Key` to `shade-routes` on every cacheable plugin
        answer, so each CDN reads its own and no request needs the targets' drivers.
      - **Merging and the limit**: what waits is kept on the target (`pending`: everything, tags, URLs; past 2,000 URLs
        everything), with a counter so a purge clears only what it sent. One `content-delivery.purge` job per target, keyed by
        its id; a first try within a minute of the last purge waits for the minute. Retries after 1, 2 and 4 minutes;
        a breaker that is open waits without using a try.
      - **Outcomes** are SHADE's own words (`token`, `rejected`, `limited`, `answered`, `redirect`, `internal`,
        `unreachable`, `timeout`, `paused`, `secret`) with the status, in `last_purge_*`; after the last try the error
        log gets `purge: <name>`. Calls go out through `guardedFetch` under publishing's breaker per host, whose
        `outside-service` alert covers a CDN that keeps failing (0019 point 13).
      - **Send test purge** purges the tag `shade-purge-test`, which nothing carries, at once, and keeps the outcome.
      - **The "no purge" warning**: with no target, the settings card warns when the admin's own request came through a
        CDN (`CF-Ray`, `CDN-Loop`, `X-Amz-Cf-Id`, `Fastly-Client-IP`, `CDN-RequestId`).
      - **Clear cache now with no targets** queues nothing, audits nothing and answers `{ targets: 0 }`; the screens say no
        CDN caches are set and point to Settings › CDN caches.
      - **Not yet**: Caddy's `CDN-Cache-Control` for site pages with a purge target is left
        for a site setting later (Dimitri, 14 November 2026): the site's Caddy can't know a target exists without one.

## Rejected alternatives
- **A second framework for dynamic sites** (old 0014): every part, including each plugin's, written and kept twice.
- **The frameworks' own image components** (`next/image`, `astro:assets`, `@nuxt/image`): SHADE resizes its media
  already; they would fetch and re-encode them again, need a remote image allow-list per site, and render different
  markup in each framework, which the conformance suite can't hold.
- **Compiling client islands at request time** with `compileTemplate` (old 0061's first plan): it would need `eval` or
  `new Function`. `compileTemplate` stays for writing a tree out as code in a frontend's own repository.
- **Four widget implementations**, one per framework: more code, four places to get ARIA wrong. One set of custom
  elements, checked once.
- **Signing a deferred island's payload instead of sealing it** (point 8): the payload holds both branches of a
  condition on the visitor, readable in the page. **Keeping it on the server by an id**: a static build has no store.
- **A highlighter in the browser** (point 8, `shade:code`): it would send a tokenizer to every visitor; the server
  highlights once.
- **The own-site switch** (old 0042 section 1): theme, layout and redirects serve every frontend; what it really
  switched off was preview and the site's builds, which depend on whether a site answers. Replaced by old 0047 and old
  0059.
- **The site's address in three places** (`SITE_URL` on the API, the setting, `SITE_URL` on the build): they had to
  agree and nothing made them; forms or sign-in failed only on the live site (old 0049).
- **Renaming the frontends' address variables** (old 0049 point 4, which kept every address variable's name): it would
  break every frontend's settings for no gain. The API's own `PUBLIC_URL` was renamed all the same (to `SHADE_API_URL`
  and `SHADE_ADMIN_URL`, point 5), because nothing was live yet.
- **Build hooks over plain http, or following a redirect** (point 4): an http hook or a redirect can point inside the
  server's network; the site runner's `/rebuild` is the website plugin's hook, with its own exception.
- **Analytics, icons or search as outside services**: each would send visitor data out or need a server at runtime.
- **Purging paths from the paths registry** (point 11): it knows an entry's own address, not the list pages, menus and
  footers that show it; a missed page stays stale with no sign of it.
- **Purging on publish, before the build** (point 11): the CDN fetches the old page again and keeps it.
- **A plugin per CDN** (point 11): every instance behind a CDN would need a plugin for a core step, and the token would
  sit in a plugin's settings. Drivers in core follow email (`brevo`, `smtp`) and payments (`mollie`); they are small,
  and their tokens need the vault.
- **Short lifetimes instead of purging** (point 11): that is how it works now. It holds while the CDN keeps them;
  purging also removes an erased page or a deleted image.
- **Caching the content API at the edge** (point 11): it needs a token and is build traffic; a cached answer could reach
  anyone.
- **The CDN token in the server's environment** (point 11): each client brings their own CDN account; admins set it per
  target.

## Threat model
Attackers: a team member with fewer rights than the page needs, a compromised team member's account, the AI tools
writing what a prompt injection asked, anyone who stores a crafted tree past the save gate (a bug, a direct database
write, an old version), data shaped to trip the renderer (an entry, a plugin's answer, a user's own name), a visitor
tampering with what reaches their browser, another site's page, and anyone holding or wanting a CDN token.

| Threat | Defence | Proven by |
| --- | --- | --- |
| Script in a text, a title or an attribute (`<script>`, `"><img onerror>`) | Text stays text in every renderer; attribute values written as values | `packages/render/test/resolve.test.ts`: "writes text as text…"; the conformance fixtures `elements and text` and `bindings and URLs` (`packages/render/test/conformance/conformance.test.ts` and the four renderers' tree tests) |
| Markup through a bound property (a dialog `level` bound to `1><img onerror>`) | Every bound property held to its declared type; renderers leave out an element whose tag isn't a tag name (`isWritableTag`) | `packages/render/test/hardening/hardening.test.ts`: "never lets a bound dialog level name a tag", "checks every type…"; each renderer (`packages/astro/test/tree/tree.test.ts`, `packages/next/test/tree.test.tsxx`, `packages/sveltekit/test/tree.test.ts`, `packages/nuxt/test/tree.test.ts`): "leaves out an element whose tag can't be written…" |
| Rich text carrying script (a `javascript:` link, an `onerror`) | Only the schema's nodes and marks are read; links through the allow-list | `hardening.test.ts`: "renders a rich text document from its schema…" |
| A `javascript:`, `data:` or `//host` URL, bound or stored past the save gate | Every URL place through the runtime's `url` with its own schemes; media addresses and `srcset` checked again | `resolve.test.ts`: "refuses a bound javascript: href…", "refuses script and data URLs written in a stored tree…", "checks other URL places with their own schemes…", "resolves media library images and checks their address again" |
| A script URL typed by a visitor into an island's state, then `navigate` or a bound `href` | The islands' runtime checks `navigate`'s target and every live URL with `url` in the browser | `packages/render/test/island.test.ts`: "navigates only to URLs on the links' allow-list, whatever was typed", "checks live URL attributes in the browser too"; `e2e/tests/render-dom.spec.ts`: "navigates only to URLs on the links' allow-list, whatever was typed" |
| Raw HTML in an embed: scripts, `on…`, `iframe`, `style`, forms, `svg`/`math` mutation XSS, character-reference tricks | A strict allow-list sanitiser into elements; nothing written as HTML | `packages/render/test/sanitize.test.ts`: "keeps nothing that runs, loads or styles, for every known vector", "survives any input: random fragments…", "refuses script URLs however they are written…" |
| A tag or attribute off the allow-list stored past the save gate | Checked against the tree's allow-lists again when rendering | `resolve.test.ts`: "refuses tags and attributes off the allow-lists, also in a tree that skipped the save gate" |
| An event handler attribute through island data tampered with in the browser | Template evaluation and every writer refuse `on…` names | `island.test.ts`: "never writes an event handler attribute, even from island data that was tampered with" |
| Members-only content reaching everyone (hidden, not removed) | If keeps only the branch that holds | `resolve.test.ts`: "removes the branch that doesn't hold: it is not in the page at all" |
| The signed-in user's data in a static part or a client island | `visitor` is in scope only in server islands; client island data never holds it | `resolve.test.ts`: "reads the visitor only inside a server island", "never gives a client island the visitor" |
| More of an entry than an island shows reaching the browser | Live expressions carry only the fields they read | `resolve.test.ts`: "renders a client island with its first state, and gives the browser only the fields…"; `island.test.ts`: "calls a plugin's visitor route with the body's values" |
| A deferred island's payload (both branches of a visitor condition) read in the browser, or sent with a framework's page data | Rendering with the visitor is the default; payloads are never part of the result's data; the per-request render reads only the fields named, of `name` and `email` | `resolve.test.ts`: "renders a server island with the visitor the caller gives", "defers a server island when asked…", "keeps a deferred island's payload out of the result's data…"; `packages/astro/test/tree/tree.test.ts`: "render their payload per request…"; `packages/client/test/visitor.test.ts`: "gives a deferred server island only the allowed fields it reads" |
| A sealed deferred payload (Next, Nuxt, SvelteKit) read in the page, or changed to render something else | Sealed with AES-256-GCM under a key derived from `SHADE_ISLAND_SECRET`; the route refuses anything that doesn't open (400, empty), and a token over 8,000 characters before opening it | `packages/render/test/seal.test.ts`: "seals each deferred island's payload into its placeholder, readable by nobody…", "refuses a token changed, cut, made up, too long or sealed with another secret…"; the conformance suite's deferred fixtures in each package; `e2e/tests/render-deferred.spec.ts`: "stays empty when the route refuses a payload changed in the page" |
| The island route answering another site, another method, or leaking why it failed, or its answer cached for someone else | GET only, a `Sec-Fetch-Site` other than `same-origin` refused, every refusal and failure an empty body (the reason only in the server's log), `Cache-Control: private, no-store` | `packages/client/test/islands.test.ts`: "denies by default…", "answers 500 with nothing of why…" |
| A server island's answer on SHADE's site served from a cache to someone else | Caddy, Netlify's Edge Function and the island route answer islands with `private, no-store`; the user is asked of the user API per request with their own cookie | `packages/client/test/forward.test.ts`: "answers islands private, no-store from the site's Node server"; `packages/client/test/islands.test.ts`: "answers the site's own origin at another address of the same site with CORS and credentials, and no other (plan FK1)"; `islands.test.ts`: "asks the user API for the session with the visitor's cookie, projected to the fields the island reads"; Caddy's header has no test of its own |
| Island data or structured data closing its script element (`</script>` in an entry's text) | `scriptJson` escapes `<`, `>`, `&` and the line separators; each JSON-LD writer writes only what `isScriptJson` passes | `packages/render/test/head.test.ts`: "writes JSON that can't end the script element it stands in", "tells the JSON-LD writers which texts…"; `packages/astro/test/tree/tree.test.ts`: "writes a client island's data after it as JSON nothing can end"; each renderer's "leaves out a structured data text that could end its script, whoever made it" |
| A heading level in stored rich text naming another tag (`2.5`, `7`, `2"><script>`) | Levels rounded and held to `h2`–`h4` from a fixed list | `hardening.test.ts`: "gives a heading of level 2, 3 or 4 only…" |
| Acting in the visitor's name without them (a `POST` or redirect on `load`), or on another island's state | `LOAD_ACTIONS` checked again; actions only on the island's declared state and type; events only in a client island of the same tree | `resolve.test.ts`: "refuses a load event that would act in the visitor's name", "refuses events outside client islands…"; `island.test.ts`: "reads what was typed, and refuses a value that doesn't fit the state…" |
| Denial of service: a component placing itself, deep nesting, huge loops, loops in loops | Recursion refused at once; nesting, items, nodes and text limited; past a limit nothing of that part | `resolve.test.ts`: "refuses a component that places itself, and components nested past the limit", "refuses a loop past its limit…", "stops a render that resolves to too many nodes…"; `sanitize.test.ts`: "stays within its limits" |
| Denial of service through data or through many client islands (large bound attributes, many first views) | The text limit counts attributes, labels and island data; the islands' first views share the page's budget | `hardening.test.ts`: "refuses a loop of large bound attributes…", "the client islands' first views share the page's budget" (describe) |
| Taking the server down with one bad value in an island's first view | The islands' reporter throws only in a browser; on the server it is `resolvePage`'s issue | `hardening.test.ts`: "a client island's first view on the server" (describe); `packages/next/test/tree.test.tsxx` and `packages/sveltekit/test/tree.test.ts`: "renders a client island whose first view fails, on the server, without throwing now or later" |
| A user's page served from a shared cache to someone else | `result.personal` and `Cache-Control: private, no-store` from each package; in Astro from the page's frontmatter | `resolve.test.ts`: "says when the page is the visitor's own, for the cache headers"; `packages/astro/test/tree/tree.test.ts`: "sends a page that is the visitor's own with no-store from the page's frontmatter…"; `packages/next/test/tree.test.tsxx`: "makes a page that is the visitor's own dynamic, so Next sends it with no-store", "warns once when it renders a page that is the visitor's own that shadeNoStore never saw"; `packages/nuxt/test/tree.test.ts`: "sends a page that is the visitor's own with no-store…", "sends the server route's JSON of a page that is the visitor's own with no-store (shadeNoStore)"; `packages/sveltekit/test/tree.test.ts`: "gives the load function the headers of a page that is the visitor's own…"; `packages/sveltekit/test/no-store.test.ts`: "sends a page that is the visitor's own with no-store from load, and ShadeTree warns once of one it never saw" |
| An embed a browser rebuilds (a link in a link, a block in a paragraph): hydration mismatches, markers on the wrong nodes | The tree's nesting rules in the sanitiser, from where the embed stands | `sanitize.test.ts`: "gives only elements a browser builds as they are…", "obeys where the embed itself stands" |
| An embed's ids clobbering the page's DOM, or its classes restyling SHADE's parts | DOM property names as ids and `shade-`/`site-` classes dropped | `sanitize.test.ts`: "never lets an id clobber the page…", "drops event handlers, styles and unknown attributes…" |
| Two parts' widgets with the same ids | Widget ids scoped to the render | `hardening.test.ts`: "widget ids are scoped to their render" |
| A crafted stored tree (unknown shape, newer version, `__proto__`) | Read again with `migrateTree` and the strict schema first | `resolve.test.ts`: "refuses a tree that is not a node tree" |
| A failing render leaking data into the error log | Issues and island errors carry codes, places and paths only | `resolve.test.ts`: "reports failures without the data's values"; `island.test.ts`: "…reporting it without the value" |
| A widget made inaccessible or a focus trap | ARIA's patterns in the core's markup; axe in a real browser | `e2e/tests/render-dom.spec.ts`: "the widgets pass axe (WCAG 2.1 AA)" |
| One framework drifting from the others | One core; the conformance suite against all four; one island page hydrated by each in a real browser | `packages/render/test/conformance/conformance.test.ts`; the four tree tests; `e2e/tests/render-frameworks.spec.ts`: "hydrates without a mismatch and runs the island's actions", "keeps a checkbox and a select in line with the island's state" |
| The browser bundle growing to carry the resolver, the sanitiser or the schemas | A budget of minified, gzipped code for the islands' entry | `packages/render/test/island-entry.test.ts` ("no resolver, sanitiser, schemas or compilers, within … KB gzipped") |
| Another site's page calling the visitor routes with a user's cookie | CORS and sign-in trust only the Site URL's origin and the listed frontends | `apps/api/test/routes/user.test.ts`: "lets browsers on the site and on the listed frontends call the visitor routes, and no others (decision 0017)"; `apps/api/test/bootstrap/app.test.ts`: "answers CORS preflight for visitor routes from the site origin only" |
| Users' email links or the sign-in cookie going to another host than the site's | Start-up warning; the Site URL is the one address | `app.test.ts`: "warns when visitor links would not go to the site" |
| A data token reaching more than its grants | The token acts as its team member with only its grants, on collections only | `apps/api/test/routes/data.test.ts`: "refuses everything else: other collections, writing with a read grant, no token", "needs collections for a data token, and only for a data token" |
| A frontend's build hook reaching into the server's own network (cloud metadata, the database, Redis, the site runner), by an address, a DNS answer, DNS rebinding or a redirect | Saved only over https (`buildHookProblem`); `postWebhook` through `guardedFetch`: https only, every address public with no exception, the connection pinned to the address checked, redirects not followed | `shade/test/features/content-delivery/shared/frontends.test.ts`: "refuses a public http:// address", "refuses an internal http:// address, the site runner's http://…/rebuild included"; `shade/test/features/content-delivery/server/frontends.test.ts`: "saves a build hook only over https, never the site runner’s http://…/rebuild, and keeps loading an http one stored before", "never lets a frontend’s build hook reach an internal address, the site runner’s /rebuild included, even when one is stored"; `shade/test/kernel/post-webhook.test.ts`: "refuses a lookup that answers public first and internal second, and connects only to the address it checked", "refuses a redirect to an internal address: the redirect is reported, never followed", "never reaches an internal address, written as IP or resolved, whatever its path, the site runner's /rebuild included" |
| A build hook's secret token shown to the admin or kept in the error log, through a redirect's `Location` | A redirect is never followed; its message keeps only the scheme and host (`redirectTarget`) | `shade/test/kernel/post-webhook.test.ts`: "fails a build on a 301, 302 or 307, saying the scheme and host it points to, never its path or query", "resolves a relative Location against the hook's own address, and says only "a redirect" without one it can read"; `shade/test/features/content-delivery/server/frontends.test.ts`: "fails a frontend’s build on a redirect, telling the admin where it points and to update the address, in the error log too"; `plugins/website/test/server/builds.test.ts`: "fails a build on a 301, 302 or 307, saying the scheme and host it points to and to update the address, never its path or query" |
| Anyone triggering a site rebuild | The runner, and the Next and Nuxt rebuild routes, take only the rebuild token they were given, compared in constant time, and refuse everything without one | `site/test/runner/runner.test.ts`: "only takes the rebuild token it was given"; `packages/client/test/rebuild.test.ts`; `packages/next/test/preview.test.ts`: "revalidates nothing for a wrong token, a GET, or while the site has no token"; `packages/nuxt/test/runtime/server/rebuild-route.test.ts`: "clears nothing for a wrong token, or while the site has none" |
| A draft from the preview route of Next, Nuxt or SvelteKit cached, indexed, framed by another site, its token sent on as a referrer, or a script that slipped into its body run | `previewHeaders` and `previewPolicyFromEnv` (`@shadestack/client/preview`) on every adapter's preview; the page's own scripts only as its framework marks them | `packages/client/test/preview.test.ts`; `packages/next/test/preview.test.ts`, `packages/nuxt/test/preview-policy.test.ts`, `packages/sveltekit/test/preview.test.ts`; `e2e/tests/render-preview.spec.ts`: "runs the page's own scripts and styles and its island, and nothing that slipped into its body", "may be framed by the admin only" |
| An inline script on the site running without the policy's consent | The site's Content-Security-Policy hashes the inline scripts that run | `packages/astro/test/integrations/content-security.test.ts`: "hashes the inline scripts that run, not structured data or script files" |
| CSS put into a site page or the preview some other way than the page's own (a field that slipped through as HTML) | The site's and the preview's policies name the page's `<style>` blocks and `style` attributes by hash, never `'unsafe-inline'`; the canvas's styles go into constructed sheets | `content-security.test.ts`: "hashes the page's style blocks, and allows no other inline style", "allows a page's style attributes by hash with 'unsafe-hashes', only on a page that has some", "hashes a style attribute's value as the browser reads it", "gives the preview the same policy as a header, framed only by the admin"; `packages/astro/test/site/Image.test.ts` |
| A leaked CDN token changes the zone (point 11) | The narrowest token is asked for; sealed with the vault, never returned, set by admins only, audited | `shade/test/features/content-delivery/server/purge-targets.test.ts`: "is added and removed by admins only, the token sealed and never returned, audited as a settings change"; `e2e/tests/purge-targets.spec.ts` |
| The CDN token or the CDN's answer in a log or the admin (point 11) | Errors in SHADE's words only; the token never in a message | `shade/test/features/content-delivery/server/purge-targets.test.ts`: "keeps a failure on the target in SHADE’s words and retries; after the last try it goes to the error log, never thrown at what asked" |
| A purge before the build is live re-caches the old site (point 11) | Site targets purge only on a `succeeded` report | `shade/test/features/content-delivery/server/purge-targets.test.ts`: "purges with the rebuild burst only the API and frontends without a build hook; one with a builder after its report succeeded, not failed"; `plugins/website/test/server/builds.test.ts`: "purges the caches in front of the site after a build that succeeded, never after one that failed" |
| A public route purging the CDN without end (point 11) | Purges ride the bursts; `requestRebuild` needs `rebuild.request`; one purge a minute per target | `shade/test/features/content-delivery/server/rebuild.test.ts` (the bursts and `rebuild.request`); `shade/test/features/content-delivery/server/purge-targets.test.ts`: "merges a burst of publishes into one purge, and sends at most one a minute per target" |
| A plugin tagging its answers to dodge or force purges (point 11) | The plugin's `Cache-Tag` and `Surrogate-Key` dropped; SHADE sets the tag | `apps/api/test/http/plugin-answers.test.ts`: "tags a cacheable answer shade-routes for the CDN to purge, and drops the plugin’s own tags (decision 0017 point 11)" |
| A content API answer cached and served to anyone (point 11) | `private, no-store` on every content API answer; the token is required | `apps/api/test/routes/content.test.ts`: "never lets a shared cache keep an answer: private, no-store, on a refusal too (decision 0017 point 11.4)" |
| A purge webhook sent to an internal address (point 11) | The outbound rules: https, public addresses, the address pinned, no redirects | `shade/test/kernel/post-webhook.test.ts` |
| An erased page or deleted image kept on a CDN (point 11) | Everything purged after the next build; a deleted file's address by URL; Clear cache now | `shade/test/features/content-delivery/server/purge-targets.test.ts`: "purges a deleted media file’s address on the media’s targets only (erasure)", "clears every cache now for those who may rebuild, at once, audited"; `shade/test/features/media/server/media.test.ts`: "tells who listens the addresses of the files it deleted, when it deletes them, for a CDN purge (decision 0017 point 11.3)" |

**Not covered here:** who may embed or change what ([0022](0022-what-each-editor-role-may-change.md)), what a trusted
plugin's user route does ([0011](0011-visitors-routes-and-groups.md)), styles
([0015](0015-styles-and-interactions.md)), and the accessibility of what team members build
([0016](0016-accessibility-blocks-only-wcag-failures.md)).

## Consequences
- The content API and the user API are a promise: a breaking change needs `/api/v2`
  ([0004](0004-the-code-and-the-api.md)). The docs have an API reference next to the guide.
- An instance with SHADE's site sets the Site URL right after the first admin; the website plugin adds the Preview
  address and build hook. An instance without a site sets neither and loses only the live preview.
- A Site URL change reaches CORS and sign-in at once without a restart (within 60 seconds if its message is lost),
  and Astro's `site` with the next build.
- Live parts aren't cached like static files: their load grows with signed-in users.
- Sites link `@shadestack/render/render.css` once, next to the compiled styles. Pages with client islands or widgets
  load the islands' runtime or `defineWidgets`.
- The website plugin keeps the component library and answers the tree's lookups for `shade:` widgets with `WIDGETS`.
- Every frontend with user accounts reads `#confirm=` and `#reset=` from the fragment on its account page, as the
  account action does (`packages/render/src/account.ts`, [0006](0006-accounts-roles-and-permissions.md)).
- A Next, Nuxt or SvelteKit site that defers server islands sets `SHADE_ISLAND_SECRET`, the same when building and
  serving; changing it empties earlier pages' islands until the next build.
- `apps/admin`'s and the site's references to `cmsOrigin` are `adminOrigin` (`data-admin-origin`).
- The analytics plugin keeps its sites for other frontends in its own table, `analytics_sites`
  ([0018](0018-privacy-and-the-european-market.md)).
- With purging (point 11): a published change shows behind a CDN within the burst plus the build, not when the cache
  expires; with a purge target a CDN may keep pages for a day, so fewer requests reach the server. Nothing changes for
  instances without a CDN, or for Cloudflare Pages and Netlify, which serve each deploy fresh. Every frontend with a
  build hook reports its builds (a report route and a build token per frontend), so purges follow the build for all
  of them. It brings build reports for core's frontends, a purge targets table with `last_purge_*`, one queue, four
  drivers, a settings screen and the tag header. The static hosts page and the publishing guide say when a page shows,
  with and without a purge target.

## Revisit when
- A widget is missing (a combobox, a carousel): add it to `WIDGETS` with ARIA's pattern and a browser test, never by
  letting team members write roles.
- A second Astro frontend wants the site's pages: `shade-site` becomes a template.
- Another plugin needs to change the site's layout beyond the head: a layout slot.
- A client needs something that is really an application rather than a website.
- A client's CDN is not among the drivers (point 11): a driver in core, or a trusted plugin's through the registry.

## History
- 20 October 2026: written, consolidating old 0004, 0014, 0032, 0041, 0042 section 2, 0047 points 3 and 4, old 0049,
  0063, 0020, 0012's search notes and 0017's site runner.
- 21 October 2026: accepted; names revised to the glossary's.
- 22 October 2026: the Site URL announced between containers through Redis instead of re-read every 10 seconds
  (point 5).
- 22 October 2026: paths and cited test titles follow the team and users rename (naming pull requests 6 and 7).
- 22 October 2026: the visitor API became the user API (`/api/v1/user/*`, `SHADE_USER_URL`, `USER_API_URL`, the
  `shade_user.*` cookie, `callUserRoute`, `userSessionUrl`, `<ShadeTree userApi>`, the `shade-user-api` meta tag).
- 23 October 2026: build hooks go out through `guardedFetch`, strictly https; a redirect is reported with its scheme
  and host only (point 4).
- 24 October 2026: a data token is of kind `data` in the column `kind` (naming pull request 8); `buildHookUrl`,
  `last_rebuild_*`, the website plugin's builds and `createRebuildTrigger` (naming pull request 9).
- 27 October 2026: code components; the canvas builds on edit mode's markers (editor plan C1; point 8).
- 28 October 2026: SHADE's site renders on the rendering core; media library addresses may be http (C3); SHADE's site
  defers its server islands (C4b); published pages carry their library components (C5a); the islands' runtime sends
  forms and searches, and `RenderInput` gains `page` and `pageId` (C5c) (points 6, 8 and 10).
- 29 October 2026: published pages carry their interactions, with markers held to the conformance suite (C7; point 8).
- 29 October 2026: the block renderers, block components, personal and live data blocks, `ShadeBlocks`,
  `ShadePreview` and the preview bridge removed from every frontend package (C9; points 3 and 6).
- 30 October 2026: the site's header and footer as trees; `shade:year`, `shade:navigation` and `shade:icon` join the
  widgets, and Lucide moves to `@shadestack/render`; the consent banner takes the site's variables (points 2, 6 and 8).
- 31 October 2026: the account page as islands, with the account action; the islands' budget to 210 k (point 8).
- 6 November 2026: dark mode: the theme's dark colours, `shade:mode-switch` and `MODE_SCRIPT` (point 8).
- 6 November 2026: the start-up warning for a set `SITE_URL` removed with the other legacy environment warnings
  (point 5).
- 7 November 2026: `@shadestack/client`'s root needs none of the website editor's packages; the page shapes are
  `@shadestack/render`'s (point 3).
- 7 November 2026: deferred server islands in Next, Nuxt and SvelteKit, sealed into their placeholders (point 8).
- 7 November 2026: the site's styles without `'unsafe-inline'` (point 6).
- 7 November 2026: `shade:pause-motion`; interactions in every framework (point 8).
- 11 November 2026: `shade:icon` in client islands with a fixed name; the mode switch shows the page's mode (UI review
  6b); `shade:code` highlighted on the server (UI review 6c) (point 8).
- 11 November 2026: the content API's full-text search beside Pagefind (point 10;
  [0005](0005-collections-fields-languages-and-media.md) point 12).
- 11 November 2026: purging frontends' caches on publish proposed and accepted; other frontends with a build hook
  report their builds and are purged after them (point 11; was 0042).
- 13 November 2026: 0042 folded in (point 11); routing with `findPage`, `renderPublishedPage` and `resolvePage` stated
  as built (point 9); statuses and paths checked against the code.
- 14 November 2026: purging built with Cloudflare and the purge webhook, core frontends' build reports and the tag
  header; what was chosen in 11.9 (point 11).
- 15 November 2026: the Fastly and Netlify drivers are built before the first release, no longer with their first
  user (Dimitri; [0049](0049-what-belongs-in-core.md) point 2).
- 16 November 2026: `shade:embed`, an outside player or map behind its consent category (point 6's widgets;
  [0018](0018-privacy-and-the-european-market.md) point 6, [0049](0049-what-belongs-in-core.md) batch B3c).
- 16 November 2026: a frontend's *Preview address* (Settings, Other frontends) for core's previews of entries and
  releases, on the same `/preview?token=…` contract (`readContentPreview` in `@shadestack/client/preview`; point 3;
  [0013](0013-website-editing-is-an-official-plugin.md) point 14, C14).
- 16 November 2026: the purge and the entries' rebuilds hear events of the event bus (`publishing.build.succeeded`,
  `media.file.deleted`, the entries' events); a publish's build waits for its path moves (point 11;
  [0051](0051-one-event-bus.md), P2b part 4).
- 17 November 2026: the Status names what point 11 still lacks (purging was built on 14 November 2026), and the old record 0049 is written "old 0049" (batch K2, mess review 7b and 7c).
- 17 November 2026: the Fastly and Netlify purge drivers built: Fastly by service, Netlify by site, hard purges only,
  their requests checked against each provider's documented API; the purge targets' `zone_id` renamed `cdn_id`,
  since it holds every CDN's id (Dimitri; point 11.9; batch C11).
- 18 November 2026: host adapters for static hosts, Cloudflare first (point 3, plan FK1): `@shadestack/cloudflare`,
  sealed islands for Astro on a static host, rendered on the instance (Dimitri), the forwarding moved to
  `@shadestack/client/forward`, `staticHost: 'cloudflare-pages'` renamed `'cloudflare'` (Workers with static assets;
  no `_worker.js` or `_routes.json` in the build).
- 18 November 2026: one build-hook path for the frontends and the website plugin, with one delivery log on the kernel's
  delivery state machine and its sweep; `last_rebuild_*` and the website plugin's `website_builds` go, and
  `buildHookRedirectMessage` leaves the SDK (batch ES5).
- 18 November 2026: forms drawn from the forms plugin's definitions are built as the plugin's Form starter; `sendForm` and `IslandOptions.sendForm` are removed from the islands' runtime (a form is sent with `callRoute` and `form`), and core has no forms intake (points 6 and 9; batch E3a).
- 24 November 2026: batch S5 renamed core's `publishing` feature `content-delivery` ([0004](0004-the-code-and-the-api.md) point 18): the folder, `content-delivery.build.succeeded` and the queue `content-delivery.purge`. The page names here follow.
- 24 November 2026: the frontend packages and the starters moved to `shade-frontend`, on the kit's version line
  ([0020](0020-releases-licence-and-names.md) point 5).
- 26 November 2026: the islands' browser bundle budget measures what a visitor downloads, minified and gzipped, with a
  limit of 30 KB per entry, instead of 224,000 characters of source (point 8; Dimitri's decision in chat).
- 26 November 2026: the island's wrapper holds its fixed options' values and its ranged numbers for styles, written by `connectIsland` (point 8).
- 26 November 2026: a plugin's own client package for frontends without the website plugin, `@shadestack/<plugin>-client`, published from the plugin's repository at its version, with `@shadestack/client` as its only peer; commerce's is the first (point 3; [0053](0053-plugins-stay-apart-and-connect.md) point 8; Dimitri approved the plan).
