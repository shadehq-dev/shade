# 0016 — Frontends: any framework, one rendering core, their caches and the kit

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except, in point 11, Caddy's `CDN-Cache-Control`. How it is built: `shade/modules/delivery/content-delivery/README.md`, `shade/modules/settings/settings/README.md` (the Site URL), `shade/modules/team/team/README.md` (data tokens) and `shade/modules/content/paths/README.md`; the frontend kit's packages in `shade-frontend` and the site in `shade-site`. Changes: [history](history/0016.md).

## Context
A frontend is a client's website, app or other system that reads from SHADE and writes to it over HTTP. SHADE began
with one Astro site built into it (old 0004). Since then the HTTP API became the contract any framework uses, versioned
under `/api/v1` with an OpenAPI document (old 0032, old 0039; [0003](0003-the-code-and-the-api.md)); data tokens,
content as data and a list of frontends let other systems use SHADE (old 0041); packages per framework gave every
frontend the same way in (old 0042 section 2); SHADE's own Astro site and the Astro components left core for
`shade-site` (old 0047 points 3 and 4); the site's address got one place, the Site URL setting (old 0049); and pages
became a typed node tree ([0015](0015-pages-are-typed-data.md)) rendered by one core shared by four renderers (old
0063). The old blocks and their renderers were removed on 29 October 2026.

Against the old records: the own-site switch (old 0042 section 1) is gone, website editing being the official plugin
`website` ([0012](0012-the-module-sdk-and-how-modules-connect.md)); "visitors only ever get static files" (old 0003)
holds for SHADE's own site, not every frontend; the package scope is `@shadestack` (old 0074) and `cmsOrigin` is
`adminOrigin` (`data-admin-origin`); old 0047 point 4's wait is for publishing to npm
([0005](0005-releases-docs-and-the-native-flake.md)); how instances run is [0004](0004-an-instance.md). **Names** (21
October 2026; shade-docs `content/1.start/3.glossary.md`): the content API; `PublishedPage`, `PublishedSiteData`; a
rebuild asks the frontends to build, a build is what a frontend runs, a build hook is a frontend's webhook; a user is a
visitor who signed in, whose projection a server island holds as `visitor`; a token's kind; `SHADE_API_URL` and
`SHADE_ADMIN_URL`; a person in the admin is a team member. "Visitor" still means anyone on the site, signed in or not
(the render context's `visitor`, the tree's bindings, the content API's `visitorAccounts`, the `abilities` kinds).

Before point 11, a published change could stay hidden behind a CDN or reverse proxy until its copy expired: SHADE
asked for one rebuild per burst and called build hooks, but no code called a CDN, the paths registry knows an entry's
own addresses but not the pages that show it, and a plugin route could be cached for up to a day.

## What it decides
1. **Any framework talks to SHADE over the versioned API**, a contract that is stable, versioned, described and
   documented; a framework can't tell how the API runs. Three levels of use (old 0032; [0001](0001-what-shade-is.md)):
   **analytics only** (a script tag with a site key; the analytics plugin keeps its sites for other frontends in its
   own table, [0017](0017-privacy-and-the-european-market.md));
   **data** (the client reads collections and media, forms post to the user API, the site keeps its own components);
   **pages** (the site renders SHADE's node trees with the packages of point 3). The content API and the user API are a
   promise: a breaking change needs `/api/v2` ([0003](0003-the-code-and-the-api.md)); the docs have an API reference
   next to the guide.
2. **SHADE's own Astro site is one frontend, in its own repository, `shade-site`** (old 0047 point 4): the site, its
   runner, Dockerfile targets, Caddy configurations and browser tests, depending only on the frontend packages and
   core's client entries (`@shadestack/core/sdk`, `/schema`). It is the workspace's `site` submodule, which `pnpm dev`
   there starts beside SHADE. Core names no frontend and holds no `.astro` file (only test fixtures do); SHADE's own
   `pnpm dev` and tests start no site. `@shadestack/e2e` exports a test instance (a seeded database and the built API on
   a port) for the site's and the plugins' site tests. The plugin SDK's site helpers re-export the Astro components from
   `@shadestack/astro` (`shade/module-sdk/site.ts`; old 0047 point 3). The site renders the header and footer trees the
   website plugin gives it around the page (`PublishedPage.header`, `.footer`), or the defaults on its own pages.
3. **Packages per framework, released with SHADE** (old 0042 section 2, old 0047 point 3), in the frontend kit (point 12):
   - **`@shadestack/client`**, framework-free and knowing no plugin. Its root entry needs none of the editor's packages:
     core's read client (`createShadeClient`, reading a plugin's read model by path with `read<T>(path, query)`),
     `reportErrors` ([0018](0018-errors-alerts-and-security-testing.md)) and `callUserRoute` ([0009](0009-signing-in.md)).
     `render`, `tree` and `interactions` are optional peers for its `./render` entry (`createSiteClient` with the
     website plugin's reads, `shadeFromEnv`, `findPage`, `slugOfSegments`, `hasMainHeading`, rendering a published
     page, the theme as CSS, the island route) and `./canvas`; a frontend without the website plugin installs none.
     The page shapes (`PublishedPage`, `PublishedPart`, `PublishedLayout`, `PublishedComponent`, `PublishedSeo`,
     `PageMedia`, `PublishedTheme`) and `sourceItemValue` are `@shadestack/render`'s: dependencies point from the website
     plugin and the frontends to the engine, and from it to nothing of core; a plugin export would have made frontends
     and the shade repository's packages depend on a plugin. Core keeps its own shapes (`PublishedSiteData` without the
     theme, `PublishedMedia`, `PublishedPageSummary`), typed without the tree. The theme as CSS (`themeToCss`,
     `fontFacesCss`) is `@shadestack/styles`', given again by `render` and `client/render`; it comes with the site data
     only when the website plugin is on, else the frontend styles itself
     ([website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) point 5).
   - **A plugin's own client package** (26 November 2026; [0012](0012-the-module-sdk-and-how-modules-connect.md) point
     29): what a frontend needs of one plugin's visitor routes without the website plugin (typed route functions,
     stores of state and actions such as a cart) is `@shadestack/<plugin>-client`, in the plugin's `client/` folder,
     published at its version. Its only run-time dependency is `@shadestack/client` as a peer (`callAccountRoute`,
     `./store`, `./kept`, `./live`); its types are the JSON forms of the routes' schemas, held by the plugin's type
     check; it shares the browser's kept state (`shade.kept.*`) with the starter components, so a site mixing both has
     one cart. No framework adapters: stores give `subscribe` and `getSnapshot`, which Svelte, React and Vue read in a
     few lines. Commerce's `@shadestack/commerce-client` is the first; an embed of custom elements waits until asked.
   - **`@shadestack/astro`, `next` (React), `nuxt` (Vue) and `sveltekit` (Svelte)**: each has the tree renderer
     (`ShadeTree`, point 8), its head writer, the catch-all helpers (point 9) and deferred server islands; Next, Nuxt
     and SvelteKit also export the site client, the theme as CSS, `slugOfSegments` and `hasMainHeading`. A frontend
     renders with `ShadeTree` and shows the editor's drafts on its edit route; no package has a block renderer.
   - **Preview and rebuild in Next, Nuxt and SvelteKit** (13 November 2026), one contract from `@shadestack/client/preview`
     and `/rebuild`: `/preview?token=…` read with the token (400 without, the expiry message for one SHADE refuses),
     never cached, indexed or sent on as a referrer, the site's policy with only the admin allowed to frame it, the
     page's own scripts marked as its framework marks them (Next's nonce from `shadePreviewProxy`, Nuxt's from the
     module's server plugin, SvelteKit's under `kit.csp` by `shadePreviewHandle`), never what the body holds. The rebuild
     route takes only `SHADE_REBUILD_TOKEN`, compared in constant time: Next revalidates every page (`revalidateRoute`),
     Nuxt clears Nitro's cached pages (`POST /shade-rebuild`); a prerendered SvelteKit site, like any static export, is
     rebuilt through the host's deploy hook. Core's previews of entries and releases use the same contract at a
     frontend's *Preview address* (`readContentPreview`; [0012](0012-the-module-sdk-and-how-modules-connect.md) point 31).
   - **Astro and Nuxt wiring**: Nuxt's module registers `<ShadeTree>` and the core's stylesheet. Astro's one `shade()`
     integration takes the site's address (point 5), copies media, builds the search index (point 10), adds the CSP
     (point 6), fetches the plugins' site parts (only `head`) and writes a static host's files; it compiles every
     `@shadestack` package in SSR (they ship TypeScript), so `astro dev` loads the renderer.
   - **Host adapters for static hosts** (built 18 November 2026): `@shadestack/cloudflare` runs a static build on
     Workers with static assets (a `wrangler.jsonc` template). Personal parts are rendered on the instance, never on the
     host (18 November 2026): the build seals them (`SHADE_ISLAND_SECRET`; an Astro build with it seals instead of
     `server:defer`) and the pages fill them from the site's Node server at its own address under the user API's
     (`SHADE_ISLAND_URL`, `islands.api.example.com`), answering the site's origin only, with CORS and credentials
     (`serverIslandRoute`'s `siteOrigin`). The user cookie stays on the user API's host and subdomains
     (`SHADE_USER_COOKIE_DOMAIN`, [0009](0009-signing-in.md) point 3), so forms, sign-in and accounts go from the browser
     to the instance and the host serves only public files ([0017](0017-privacy-and-the-european-market.md)). The Worker
     only forwards `/api/v1/user/*` (`@shadestack/client/forward`, Netlify's too), off unless `USER_API_URL` is set, and
     the docs say personal data then passes through the host. A Worker rendering islands passed the conformance suite
     on workerd too, but would give the host each signed-in visitor's cookie. `/preview` stays on the instance.
   - Approved dependencies: `next`, `react`, `react-dom`, `@sveltejs/kit` and `svelte` for those packages only (Nuxt
     and Vue were in already); `wrangler` as the site's devDependency only (the template and `wrangler dev`);
     `@iconify-json/lucide` (point 10) and `prismjs` (MIT, for `shade:code`) for `@shadestack/render`.
   - They live in `shade-frontend` (`frontend/`) with the starters (point 12, since 24 November 2026) and carry the
     kit's version, but for `next`, `nuxt` and `sveltekit`, which have lines of their own supporting a range of kit
     versions ([0012](0012-the-module-sdk-and-how-modules-connect.md) point 7). `@shadestack/interactions` is
     published with the others. Sites link `@shadestack/render/render.css` once, beside the compiled styles.
4. **What other systems and frontends get** (old 0041):
   - **data tokens** with grants per collection, `read` or `write`, for `/api/v1/data/collections/<slug>/…`, acting as
     the team member they belong to with only what the grants allow (`read` gives `collections.<slug>.read`, `write`
     also create, update, delete and publish), and nothing else (no pages, media, users or settings), with the same
     services, checks and audit (`via: api`). Tokens are [0010](0010-permissions.md)'s;
   - **content as data**: pages as node trees with their library components, and the theme as CSS variables, under
     `/api/v1/content/…`; components are data, so renderers need no code per component;
   - **more than one frontend**: admins add frontends (a name, an origin, optionally a build hook, each call kept in
     the build hooks' log); the user API's routes (forms, page views, accounts) accept every listed origin (CORS) and
     every rebuild calls each build hook. Preview and the editor stay with the site at the Preview address.
   - **Build hooks are strictly https**, with no exception, by one browser-safe rule for the form, the schema and the
     call, and go out through the plugins' way out ([0011](0011-trusted-and-untrusted-modules.md) point 13): every
     resolved address public, the connection pinned to it (no second lookup), 10 seconds and 5 MB at most; a refusal
     is one sentence in English and Dutch. The site runner's plain-http `/rebuild` is the website plugin's hook with
     its own exception, never a frontend's. An http hook stored before
     still loads, fails its rebuild, shows the refusal when its form is opened, and must be changed or cleared to save
     again.
   - **A redirect is never followed**: the failed build names only the scheme and host of its `Location` (its path or
     query often holds a secret; a relative one resolved against the hook's own address, none or an unreadable one
     only "a redirect") and asks for the address to be updated, in the build hooks' log, the error log and the admin.
5. **One place for the site's address: the Site URL setting** (old 0049 as amended by old 0059; it stays in core for
   emails, CORS and accounts). Team members with Settings access see and change it; everything else only reads it.
   Every container role picks a change up without a restart, at once or within 60 seconds
   ([0007](0007-postgres-and-redis.md) point 3), as it does the frontends' origins; Astro's `site` follows with the next
   build unless the site sets `site` itself, and a build fails when SHADE can't be reached. `SITE_URL` is not read;
   users' email links and the sign-in cookie belong to `SHADE_USER_URL` (else `SHADE_API_URL`), and the container roles
   that serve visitors warn at start-up when that host is not the site's. The API's own addresses
   are `SHADE_API_URL` and `SHADE_ADMIN_URL` (one address by default; an admin subdomain is routed to the same
   containers, [0003](0003-the-code-and-the-api.md) point 13). A frontend's variables keep their names, each a
   different address: renaming them would break every frontend's settings for no gain. An instance with SHADE's site
   sets the Site URL right after the first admin, and the website plugin adds the Preview address and build hook; one
   without a site sets neither and loses only the live preview.
6. **SHADE's own site is static by default** (old 0004, old 0014). Three ways a page renders, in one Astro app:
   **static** (built on publish, served as files by Caddy; every image a page uses is copied into the build as
   `/media/…`, so visitors never call SHADE for it and publishing asks for one rebuild whatever the traffic; a CDN in
   the client's own account is optional, the site can run on its own server, and point 11 purges that CDN after each
   build); **static with server islands** (a personal part renders per request with the visitor's cookies, a
   placeholder meanwhile, Astro's `server:defer`); **on demand** (the whole route, `export const prerender = false`, for
   account pages, checkout and member pages, when a plugin needs one). The site's Node server serves islands and
   on-demand routes; Caddy forwards `/_server-islands/*` to it, answered `private, no-store`, and `/api/v1/user/*` to the
   API's `public` role, so the session cookie belongs to the site's domain. Forms, checkout and accounts go to the
   `public` role, never `admin`. A fixed `ASTRO_KEY` is set: Astro otherwise makes a new key per build to encrypt island
   props, and SHADE rebuilds the files without restarting the server. A site without personal features stays pure files.
   One framework, not a second for dynamic sites. Live parts aren't cached like files: their load grows with users.
   - **Personal parts are server islands of the page's tree** (point 8), deferred (`serverIslands: 'defer'`), so a
     prerendered page greets whoever is signed in; an island reads `visitor.signedIn` besides the projection's fields
     (`visitorValue`). In the canvas they render for nobody. The account page is islands too, with the account action.
   - **Who the user is**: the island asks the API's `public` role (`/api/v1/user/session` at `SHADE_USER_URL`, else
     `SHADE_API_URL`; `userSessionUrl`) with the visitor's `shade_user.*` cookie, and passes the user on as `visitor`;
     the answer is never cached.
   - **The site's Content-Security-Policy** (`contentSecurity` in `@shadestack/astro`) allows its own files and the
     inline scripts that run and its `<style>` blocks by hash, never `'unsafe-inline'`. `style` attributes (an `Image`'s
     focal point) are allowed by their values' hashes with `'unsafe-hashes'` (`styleAttributeHashes`, read as the browser
     reads them), only on a page that has some. `/preview` and the canvas get the same styles policy (`previewPolicy`;
     the canvas writes its styles into constructed sheets,
     [website:0002](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0002-editing-over-the-real-frontend.md)).
     `frame-ancestors` is unchanged; island data is a JSON script, left unhashed.
   - **The consent banner** keeps its markup and takes its look from the site's variables (`--consent-background`,
     `-text`, `-border`, `-accent`, `-accent-contrast`, `-radius`), each falling back to the theme. The site has no block
     preview: `/preview` shows a saved draft, `/preview/canvas` is the editor's.
7. **The site runner image** (`shade-site`, Dockerfile target `runner`, `runner/runner.mjs`): one image holds the site's
   code for every client. On start and on every `POST :8081/rebuild` (the site's build hook, with a token) it builds
   against the client's instance into a new folder, then switches the `current` link in one step; Caddy serves it and
   that build's Node server handles islands and previews. Builds queue one at a time; the newest two are kept.
   `GET /health` reports the last build: a failed one after a good one keeps the good one served, with the failure in
   the body, the log and the report to SHADE; 503 only while none was ever served. It installs only the site's and its
   SHADE packages' dependencies (2.1 GB to 1.7 GB); `pnpm deploy` of the site alone waits for npm
   ([0005](0005-releases-docs-and-the-native-flake.md)). Base images are pinned to digests.
8. **One rendering core, `@shadestack/render`** (old 0063), framework-free on `tree`, `expressions` and `styles`; its
   `dom` entry is the browser side, its `conformance` entry the suite.
   - **`resolvePage(input)`** resolves a page on the server into plain elements and texts. It takes the stored tree
     (read again: migrated, shape checked), the component library (the website plugin's data; a published page carries
     the components its tree uses, each `component-<name>`), the entry, the page (`page`) and its id (`pageId`, kept
     with a form's submission), the site, the user's allow-listed projection (`visitor`), the data sources' items
     fetched first (`pageSources` names them), the language and default, time zone, texts, media and link resolvers,
     the local styles' keys and the interactions' nodes (`interactionNodes`). It gives the nodes, client islands' data,
     classes used, local styles written (`compileStyles`' CSS, linked once), interaction markers and **issues** (what
     wasn't rendered, with a code and path, never the data's values). It never throws for a tree or data.
   - **Bindings** run on one interpreter per render; a failing one shows nothing and is reported. **Every URL place**
     (links, quotations, media and `srcset`, menu links, `navigate`) goes through the runtime's `url` with its own
     schemes, literal or bound; every attribute is checked against its spec again. **If** renders only the branch that
     holds (removed, not hidden); **Each** repeats per keyed item, a gone source giving `empty`. **Component instances**
     take their properties (per language, bound or defaults), slots in the scope written, fallbacks and variant classes;
     a bound property is held to its type, else its empty value is used and reported. **Text** is the page's language,
     else the default's (old 0015), and stays text. **Rich text** renders only its schema's nodes and marks (paragraphs,
     headings `h2` to `h4`, lists, quotes, line breaks; bold, italic, underline, code, links through the allow-list), as
     much as may stand there (blocks where blocks may, else texts and marks joined by line breaks, text in an option).
     A link value or media image where a URL goes (`href`, `poster`, `navigate`) is its address, checked like any URL.
   - **Variants** are classes (and default props) on the component's top elements, since styles only select classes
     ([0015](0015-pages-are-typed-data.md)). **Code components** a frontend registers resolve to a `code` node every
     package renders with the frontend's component, on the server only, held to the conformance suite.
   - **Images** from the media library get `srcset` (the original among the sizes), `sizes` (default `100vw`),
     dimensions, `loading="lazy"` and the library's alt text; AVIF and WebP make a `<picture>`. An empty alt is
     decorative; none is written decorative and reported (blocked before publishing, [0015](0015-pages-are-typed-data.md)).
     A media library address may be http as well as https (`MEDIA_FILE_SCHEMES`), so images show on a developer's own
     instance (`http://localhost:3000/uploads`); an address written in a tree keeps its place's schemes.
   - **Server islands** (old 0014 as amended by old 0060): `visitor`, the projection the caller made, is in scope only
     there. An island renders with the user by default; with `serverIslands: 'defer'` it is a placeholder whose
     **payload** `renderServerIsland` renders per request, reading only the fields it names (`name` and `email` at
     most). A payload is **never part of the result's data** (`serverIslandPayload` reads it from a `WeakMap`), so page
     data carries none; only the original result can render deferred islands. A page rendered for a user is that
     user's (`result.personal`) and sent `Cache-Control: private, no-store` (`cacheHeaders`: in Astro the frontmatter
     calls `applyCacheHeaders`, as a nested component can run after the headers went out; Next, SvelteKit and Nuxt's
     server route call `shadeNoStore`, and Next's and SvelteKit's `ShadeTree` tell once of a personal result it never saw).
   - **Client islands** get their state's first values and a template with the rest decided on the server; each live
     expression carries only the fields it reads, never the user. They are **interpreted** by the shared runtime
     (`createIsland`, `listenIsland`), never compiled (that would need `eval` or `new Function`). `setState` keeps the
     type, `navigate` goes only to an allowed URL (checked when it runs), `submitForm` submits the island's form,
     `callRoute` goes through `callUserRoute`; a form is sent by `callRoute` with `form` to a plugin's route (the forms
     plugin's `POST /api/v1/user/forms/submit`) at the `shade-user-api` meta tag's address, else the frontend's origin,
     without the visitor's cookies (`sendForm` is gone); `searchSite` searches (point 10), replaceable
     (`IslandOptions.search`); `playInteraction` dispatches `shade:interaction` with its tree id. The account action
     (`accountStep`, `accountLink`) is the same in all four frameworks: SHADE's account routes on a fixed list with the
     visitor's cookie, the email link's token (`#confirm=`, `#reset=`) read once and taken off the address bar, the
     visitor's data saved as a file; every frontend with accounts reads those fragments the same way
     ([0010](0010-permissions.md)). A failing action stops the rest and is reported: in a browser `reportIslandError`
     throws outside the island, so `reportErrors` sends its key and code only; on a server it is silent and the failure
     is an issue. New data makes a new island and the old one stops listening. Events are caught once on the wrapper
     and found by `data-shade-on`, so no framework binds handlers. The browser loads only the runtime
     (`@shadestack/render/island`, `@shadestack/expressions/evaluation`; `@shadestack/client/user` and the account action
     as chunks fetched only when needed), never the resolver, sanitiser, schemas, type checker or compilers, within 30 KB
     minified and gzipped (`island-entry.test.ts`). The `<shade-island>` wrapper (`display: contents`) holds what styles
     read (0015 points 17 and 18): fixed options' states as `data-shade-state="<name>:<value> …"` from the first view, and
     ranged numbers as `--shade-value-<name>`, written by `connectIsland` at most once a frame with `@shadestack/styles/write`.
   - **Deferred server islands in every framework.** Astro uses `server:defer`. A static Next, Nuxt or SvelteKit page
     gets a copy of the result (`sealServerIslands(result, secret)`, server only) whose placeholders carry their payload
     **sealed**, not only signed, in `data-shade-defer`: AES-256-GCM through Web Crypto, its key derived from the site's
     `SHADE_ISLAND_SECRET` (at least 32 characters, the same when building and serving) with HKDF-SHA-256, a fresh IV per
     seal. The sealed copy may go through page data. The route, `GET /shade-island?island=<sealed payload>`, opens it
     (`openServerIsland`: null for anything changed, cut, made up, sealed with another secret or over 8,000 characters,
     `SERVER_ISLAND_TOKEN_LIMIT`, also the most a seal gives: a larger island stays for nobody, a `too-large` issue),
     projects the visitor from the `shade_user.*` cookie (`visitorProjection`) and answers the core's HTML (`toHtml`)
     `private, no-store`. Deny by default: GET only, `Sec-Fetch-Site` other than `same-origin` refused, every refusal an
     empty 4xx, a failure an empty 500 with its reason only in the log (`answerServerIsland`, `serverIslandRoute`). In the
     browser `loadServerIslands` (`@shadestack/render/server-islands`, loaded only with deferred islands) asks once per
     placeholder on the same origin and puts the answer, parsed in a `<template>`, in the wrapper, which stays empty
     until then or on failure (nothing announced). The base path comes only from the framework's `ShadeTree` (Next's
     `basePath` prop, default none; Nuxt's `app.baseURL` through the module's plugin; SvelteKit's `base`), and the loader
     refuses any base but `/`-led segments (no `//`, `\`, scheme, query or fragment). Next exports
     `deferServerIslands(result)` and `serverIslandRoute()` (for `app/shade-island/route.ts`), Nuxt's module adds the
     route (on Nitro's `#imports`), SvelteKit exports both for a `+server.ts`; each `ShadeTree` starts the loader.
     Changing the secret refuses earlier pages' islands until the next build. A seal opens for a year
     (`SERVER_ISLAND_MAX_AGE`; 13 November 2026): a copied token stops working, and a static page is rebuilt within that
     time or its islands stay for nobody.
   - **Interactions** ([0015](0015-pages-are-typed-data.md)): a published page carries its `interactions`
     (`PageInteractions`). `resolvePage` writes `data-shade-interaction="<tree id>:<node id>"` on the nodes they use (in
     edit mode on every element) and lists them. Every `ShadeTree` starts the same runtime (`bootPageInteractions`) once
     mounted, only for a page that has some (`hasPageInteractions`): Astro from the page's JSON script
     (`ShadeInteractions`), the others from page data; it restarts with the next page's when the framework keeps the
     component (SvelteKit, Nuxt with a page key of its own) and stops when the page goes. An island's
     `shade:interaction` bubbles to the document, where it goes to the runtime's `play()`; the islands' runtime imports
     nothing of it, so a page without interactions loads none.
   - **Edit mode** (`edit: true`) adds `data-shade-node` and `data-shade-instance` (on a widget's top element and each
     tab or menu item, an embed's top elements, an island's wrapper) and changes nothing else (a test strips them and
     compares); server islands render for nobody. The canvas builds on them
     ([website:0002](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0002-editing-over-the-real-frontend.md));
     in it `component` previews a component alone: its tree as the page's, its sample properties as `props`, its slots'
     fallbacks.
   - **The embed sanitiser** (`sanitizeEmbed`) builds elements from a strict allow-list with its own tokenizer and no
     dependency: scripts, styles, `iframe`, `object`, `embed`, `svg`, `math`, `template`, `noscript`, forms and controls,
     media, `base`, `meta` and `link` go with their content; unknown tags are unwrapped; no `on…`, `style`, `srcset` or
     `srcdoc`; URLs through the allow-lists; clobbering ids and `shade-`/`site-` classes dropped; a new tab gets
     `noopener noreferrer`; at most 2,000 nodes and 32 levels; what it removed reported. It applies the tree's nesting
     rules from where the embed stands, as a browser does (so no hydration mismatches), unwrapping or closing rather than
     refusing, so a pasted embed keeps its content.
   - **Render limits:** components nest 16 deep and one inside itself is refused at once; a loop renders 1,000 items; a
     render resolves 20,000 nodes and 2,000,000 characters of text (attributes, embed attributes, widget labels and
     island data count; client islands' first views share the budget). Past a limit the part or render gives nothing
     and an issue, never part of it; an island's template in the browser is held to the same limits.
   - **Head data** (`headData`): title, description, canonical, `hreflang` with `x-default`, Open Graph and JSON-LD by
     `scriptJson` (`<`, `>` and `&` escaped), every address an absolute http(s) URL (an Open Graph image https), no
     control characters; written by Astro's `<ShadeHead>`, Next's `Metadata` (`shadeMetadata`) and `<ShadeJsonLd>`,
     Nuxt's `useHead(shadeHead(…))` and Svelte's `<ShadeHead>` in `<svelte:head>`. `sitemapXml` writes the sitemap with
     each page's other languages, checked and escaped. With dark colours `MODE_SCRIPT` is the page's first script,
     setting the mode before the page draws, allowed by its hash.
   - **The four renderers** (Astro `ShadeTree`/`ShadeHead`; Next `ShadeTree` as a server component with
     `ShadeClientIsland` and `shadeMetadata`; Nuxt render functions and `shadeHead`; SvelteKit on runes) render with their
     own components and hydration. **None sets HTML from a string** (`set:html`, `v-html`, `innerHTML`,
     `dangerouslySetInnerHTML`, `{@html}`). Each checks names again (`isWritableTag`, `writableAttributes`) and leaves out
     what it can't write, never throws; JSON-LD only as `isScriptJson` passes. Nuxt tells Vue `shade-…` tags are custom
     elements. **Form controls follow the islands' state the same way**: React keeps bound values, checks and selections
     controlled (also when the state turns one off); Vue writes a value the state doesn't set as the attribute only;
     Astro's patcher (`patch.ts`) changes only what the view changed and sets live values only for bound attributes, so
     what the visitor or a widget changed (an open `<details>`, a tab, a dialog, typed text) stays.
   - **Accessible widgets** are components named `shade:<name>` (interfaces in `@shadestack/tree`, `WIDGETS` and
     `isWidgetName`, so whoever checks a tree knows them; markup and behaviour the renderer's). Team members choose
     meaning, never ARIA; one framework-free set of custom elements (`defineWidgets`) behaves for all four. The website
     plugin keeps the library and answers the tree's lookups for them with `WIDGETS`, and lists them to AI clients beside
     the library (`website_list_components`). Pages with islands or widgets load the runtime or `defineWidgets`. An
     instance's classes go on its widget's outermost element (a tab's on its tab, a menu item's on its list item); the
     inner elements a site may style are the widget's named **parts** (`ComponentInterface.parts`: a tab list, each tab
     and panel; a menu's button, list and links; the navigation's button, `nav` and content; a disclosure's summary and
     content; a dialog's button, dialog, title, close button and body; the mode switch's and pause control's button),
     which take the site's classes in an instance's `parts` (`{ tab: ['pill'] }`), never free selectors. Their buttons
     are 24px high at least (WCAG 2.5.8) by `render.css`.
     - `shade:disclosure`, `shade:accordion` (`<details>`, no script); `shade:dialog`, a modal `<dialog>` labelled by
       its title (focus moves in and stays, Escape and a backdrop click close it, focus goes back); `shade:tabs`/`tab`
       (`tablist`, `tab`, `tabpanel` linked by ids, arrows, Home, End); `shade:menu`/`menu-item` (the menu button
       pattern for links: arrows, Home, End, Escape with focus back, Tab); `shade:skip-link` to `#main` (or `target`),
       hidden until focused, placed by the layout's header part, not by `ShadeTree`: the tree decides where the page starts.
     - `shade:navigation`, a labelled `<nav>` whose button opens it on narrow screens (Escape or a click outside close it):
       below 48rem, or below the site's breakpoint its `foldAt` names (the website plugin's compiled styles carry those
       rules, `navigationFoldCss`), or never with `none`. `shade:menu` takes an `icon` before its label, and its items
       may come from a loop (a language menu over `page.languages`), each `shade:menu-item` with its `language`
       (`hreflang` and `lang`) and `current` (`aria-current="page"`).
     - `shade:icon`, a Lucide icon (point 10), hidden from screen readers unless labelled; in a client island only with a
       fixed name, its SVG written by the server into the template (no icon set to the browser) and rebuilt by the
       patcher from SVG's shapes and drawing attributes, never HTML; a name bound to state is refused.
     - `shade:year`, the render's year in the site's time zone, set to the visitor's own by `shade-year`.
     - `shade:mode-switch`, for a theme with dark colours (`darkColors` in `ThemeTokens`, the same nine colours, making
       the theme's variables two modes, `themeVariables`, which `themeToCss` writes as the compiled styles write modes:
       for a visitor whose setting is dark and who chose nothing, and under `[data-shade-mode=…]`). Hidden until
       `shade-mode-switch` shows it; it shows the page's mode (a sun and Light, a moon and Dark), named "Colour mode:
       Light", without `aria-pressed`; a press shows the other mode on `<html>` and keeps it (`shade-mode`).
     - `shade:pause-motion`, a button (`Pause animations` / `Animaties pauzeren` by default) hidden until
       `shade-pause-motion` shows it, pressed while animations are paused; a press keeps the choice (`shade-motion`) and
       sends `shade:motion` on `document` (`detail: { paused }`), which the interactions runtime and every other pause
       control follow (WCAG 2.2.2). A tree whose self-started interactions repeat forever needs one
       ([0015](0015-pages-are-typed-data.md)).
     - `shade:code` (`code`, `language` one of plain, html, css, javascript, typescript, json, bash), highlighted on the
       server with Prism's tokenizer, tokens as `span`s classed by kind, never HTML.
     - `shade:embed` (`category`, `url`, `title`, `ratio` 16:9, 4:3 or 1:1): an outside player or map behind consent
       ([0017](0017-privacy-and-the-european-market.md) point 6). The render's `consent` input must hold `category` and
       `url` must load over https from one of its hosts, else nothing renders and the resolver says why. It renders a
       notice (title, host, the provider's privacy statement, *Load this one*, *Always allow*), never a frame:
       `@shadestack/client/consent` makes the frame once allowed. The same markup as `consentEmbedHtml`, held by the suite.
     - Year, mode switch, pause motion, code and embed never stand in a client island.

     Links get no rule for every `a` ([0015](0015-pages-are-typed-data.md) point 19 stands): the editor gives a new link
     the site's Link class. Widget ids are scoped to the render (`shade:<treeId>:<n>`), and widgets that need ids can't
     stand in a live part of a client island. Focus between pages is each framework's own; landmarks are the tree's.
   - **The conformance suite:** fixture trees with the HTML every renderer must give, exactly from the core and after
     `normalizeHtml` from the four, with the interactions' markers and deferred islands (`DEFERRED_FIXTURES`: the
     placeholders, the route's answer for a signed-in visitor and for nobody, a changed payload refused); browser tests
     run the widgets and the runtime with axe, hydrate one island page with React, Vue, Svelte and Astro's runtime and
     hold all four to the same behaviour, and fill a deferred island with React, Vue and Svelte at the root and under a
     base path.
9. **The packages own, not the editor:** routing (a catch-all route, data fetching, pagination), SEO through each
   framework's head API, images, accessible widgets, escaping and the user's projection, forms, i18n routing, the
   consent gate, cache headers (`cacheHeaders`), the interactions runtime and error reporting (editor plan, "What the web
   packages own"; built 18 November 2026; [0013](0013-capabilities-shade-gives-modules.md)). Forms come from the forms
   plugin's definitions: its Form starter puts a form's fields into the tree as elements, drawn the same way in every
   frontend with validation on both sides, spam protection and accessible errors; core has no forms intake. **Routing**
   is a catch-all route in the frontend's own code: `findPage` gives the published page at the route's segments (each
   framework's own form of it), `renderPublishedPage` and `renderInputFor` turn it and the fetched data into
   `resolvePage`'s input, and the packages re-export `resolvePage` and `pageSources`. They ship helpers, not a route;
   SHADE's site's is `site/src/pages/[...slug].astro`.
10. **Icons and search on SHADE's site** (old 0020, old 0012): icons from Lucide (`@iconify-json/lucide`, the admin's
    set), looked up by `@shadestack/render` and inlined as SVG (`shade:icon`), so visitors load nothing extra; team
    members pick `i-lucide-*` names. Search on a static site is Pagefind: after the build the `shade()` integration
    indexes the built pages' `<main>` per `<html lang>` into `/pagefind`, leaving out `noindex` pages; search runs in the
    browser with no server or database. A client island's `searchSite` loads the index once and keeps its first 20
    results as plain text. Not in the canvas; personal or live content is not searchable. The content API's full-text
    search (`GET /api/v1/content/search`, [0008](0008-content.md) point 12) serves every other frontend, the admin and
    MCP; Pagefind stays for static sites built with `@shadestack/astro`, since it needs no server at all.
11. **Purging frontends' HTTP caches on publish** (built 14 November 2026, Fastly and Netlify on 17 November 2026;
    Caddy's `CDN-Cache-Control` to be built before the first release, [0002](0002-what-belongs-in-core.md) point 2).
    Builds on point 6, [0012](0012-the-module-sdk-and-how-modules-connect.md) (the rebuild target and the site's
    builds), [0008](0008-content.md), [0013](0013-capabilities-shade-gives-modules.md) point 18 (the cache of plugin
    routes, which this amends) and [0007](0007-postgres-and-redis.md) point 8. A published change then shows behind a
    CDN within the burst plus the build, and a CDN may keep pages for a day; nothing changes without a CDN, or on
    Cloudflare Pages and Netlify, which serve each deploy fresh. The static hosts page and the publishing guide say when
    a page shows, with and without a purge target.
    - 11.1. **A purge is one more step of the rebuild burst.** No new call sites: whatever asks for a rebuild (gathered
      for 30 seconds, at most 2 minutes) asks for a purge.
    - 11.2. **A purge target** is a cache in front of something SHADE serves, added by admins beside the frontends: a
      name, a driver, its settings and a token. **SHADE's own site** is purged only after the build reports `succeeded`
      (earlier, the CDN fetches the old page again). **Another frontend** is purged when the burst fires if it has no
      build hook, else after its builder reports `succeeded` with a build token (`build.report`), the admin showing the
      outcome. **The API's public role** is purged by tag when the burst fires. A builder that doesn't report gets no
      purge, and the settings say so.
    - 11.3. **Everything for a site, a tag for the API.** A site target purges everything on its host (a change shows on
      pages SHADE can't list). The API target purges the tag `shade-routes`, which SHADE sets on every cacheable plugin
      answer. No single paths. A media address behind a purge target is purged by URL when a file is deleted: erasure
      ([0017](0017-privacy-and-the-european-market.md)) needs it.
    - 11.4. **Headers.** The content API is build traffic behind a token: `private, no-store`, never cached or purged.
      Read models stay `no-store`; cacheable plugin routes keep their lifetimes plus the tag, the plugin's own tag
      headers dropped as its other cache headers are; site pages keep `max-age=0, must-revalidate`, with a purge target
      `CDN-Cache-Control: public, max-age=86400` (Caddy builds only; other hosts set their own caching); `/_astro/*`,
      `/media/*` and uploads stay immutable for a year, since their names change with their contents. Instances without
      a CDN see no change.
    - 11.5. **Drivers in core, as email and payments have**: Cloudflare (by zone), Fastly (by service), Netlify (by site)
      and a signed **purge webhook** for an operator's proxy or script. Each CDN driver calls its own fixed API host. A
      trusted plugin may add a driver later through the same registry, not in the first step.
    - 11.6. **The token lives with the target**, sealed with the vault, set only by `settings.update`, shown masked,
      never returned, never in a plugin's context or a log line, changes audited as `settings.update`. The settings ask for the narrowest token the CDN
      has.
    - 11.7. **Sent on the queue**: one `content-delivery.purge` job per target ([0007](0007-postgres-and-redis.md) point
      8), retried after 1, 2 and 4 minutes, through the outbound rules (https, public addresses, no redirects), at most
      one a minute per target, a later burst merged into the waiting job; the outcome kept on the target, a failure in
      the error log ([0018](0018-errors-alerts-and-security-testing.md)) in SHADE's words, never the CDN's answer.
    - 11.8. **Clear cache now**, beside Rebuild now, for `rebuild.trigger`: every target at once.
    - 11.9. **As built**: Cloudflare and the purge webhook first (14 November 2026), Fastly and Netlify after, each
      purging hard and held to the provider's documented API by contract tests; never Fastly's soft purge, since a stale
      copy may still be served. A target says what it is in front of (the site, a frontend, the API or media); a test
      purge and a "no purge" warning behind a CDN exist. Caddy's `CDN-Cache-Control` waits for a site setting (14
      November 2026). Details: `shade/modules/delivery/content-delivery/README.md`.
12. **The frontend kit in its own repository** (built 24 November 2026), moved before the first publish, since the
    release order is public repositories, then CI, then npm with provenance (0005 point 1). Until core is on npm,
    `shade-frontend` installs and checks inside the workspace only, with no lockfile of its own. The pull request that
    moved it also amended [0012](0012-the-module-sdk-and-how-modules-connect.md) and this record.
    1. **`shadehq-dev/shade-frontend`** (workspace `frontend/`) holds `client`, `render`, `tree`, `expressions`,
       `styles`, `interactions`, `a11y`, `astro`, `next`, `nuxt`, `sveltekit`, `cloudflare` and the starters, under
       their names under `packages/` and `starters/`. Its history starts from a copy at `shade`'s commit `934bb880`,
       which its first commit names, scanned before the first push (`pnpm security:scan secrets`); the earlier history
       stays in `shade`.
    2. **What the image is built from stays in `shade`**: the apps, core, the plugin SDK, `@shadestack/svg` (core checks
       every uploaded SVG with it, so the image would otherwise depend on another repository) and `@shadestack/e2e`.
       The image never installs a kit package. Kit code still runs in instances: plugin server packages are bundled
       (`shade-plugin build`), so the website plugin's signed package carries `tree`, `expressions`, `styles`,
       `interactions`, `render` and `a11y` into the API's process, a path the website plugin guards (see *Threat model*).
    3. **One version line for the kit**, starting at 0.1.0; the three adapters keep their own lines inside it.
       `SHADE_VERSION` covers core, the plugin SDK and `svg` only, as does the equal-versions test
       (`shade/test/kernel/modules/compat.test.ts`); the line is in `shade-frontend`'s root `package.json`.
    4. **The kit names the SHADE versions it works with**: `client` and `astro` depend on `@shadestack/core` within one
       range (`^0.1.0` to start; `workspace:^0.1.0` in the workspace, packed as `^0.1.0`), reading only `/api/v1/*`
       ([0003](0003-the-code-and-the-api.md)), so a kit release works with every SHADE release in its range; its
       `CHANGELOG.md` states the range on every release, as the website plugin's does.
    5. **Moving the read client is not part of this step**: it stays in `@shadestack/core/sdk`, re-exported by the
       client; a later step may move it, with a small types-only entry of core, once depending on all of core is found
       to cost something.
    6. **Tests.** The kit's unit tests run with no database, Redis or Docker (`pnpm install && pnpm test` there), and
       the conformance suite (`renderer-contract.json`) stays in `render`. Browser tests that need an instance run in
       the workspace, where `@shadestack/e2e` starts the test instance from the pinned source; it stays private and in
       `shade`, since publishing it would make a test harness a public API. The renderer's browser tests that need no
       instance (render-dom, render-deferred, render-frameworks, render-preview, interactions) run on the kit's own
       Playwright (`e2e/`); slots stays in `shade`. The nightly framework matrix (`scripts/framework-matrix.mjs`) moved
       with the kit; its workflow comes with the kit's CI, once core is on npm. A test in `shade` refuses any
       `@shadestack/*` dependency of `apps/api`, `apps/admin`, core or the plugin SDK beyond core, the SDK and `svg`
       (`test/checks/image-packages.test.ts`), keeping the image free of the kit; the SDK's site entry stopped giving
       the Astro `Image` for it.
    7. **The workspace keeps working as one**: `frontend/` is a submodule listed in `pnpm-workspace.yaml`, the site and
       plugins use the kit's source, one `pnpm dev` runs everything, and a change across both repositories lands as a
       pull request in each, merged together, then the pointers move, as for the plugins.
    8. **Releases**: `pnpm release:packages` is split: `shade` publishes core, the SDK and `svg` and builds the image;
       `shade-frontend` publishes the kit.
       Neither release needs the other, unless SHADE's API changed in a way the kit uses.
    9. **When**: before the first publish and going public (24 November 2026); the kit is public under Apache-2.0 (0001
       point 26).
    10. **Docs**: the frontend pages name the repository, and the contributing page has a "which repository" table:
        API, admin, core, SDK → `shade`; renderers, adapters, editor engine → `shade-frontend`; plugins → their own
        repositories; the site → `shade-site`.
    11. **Public surface**: every entry of a kit package is a named list, never `export *`; test-only names sit in its
        `/testing` entry, and the full sets its own tests need stay internal; a name is exported only when something
        outside imports it through that entry (an adapter, the site, a plugin through the website SDK, the other kit
        packages) or the docs name it.

## Rejected alternatives
- **A second framework for dynamic sites** (old 0014): every part, each plugin's too, written and kept twice.
- **The frameworks' own image components** (`next/image`, `astro:assets`, `@nuxt/image`): they would fetch and
  re-encode media SHADE already resizes, need a remote image allow-list per site and render different markup in each
  framework, which the conformance suite can't hold.
- **Compiling client islands at request time** (old 0061's first plan): it needs `eval` or `new Function`;
  `compileTemplate` stays for writing a tree out as code.
- **Four widget implementations**: four places to get ARIA wrong. One set of custom elements, checked once.
- **Signing a deferred payload instead of sealing it** (point 8): both branches of a visitor condition stay readable.
  **Keeping it on the server by an id**: a static build has no store.
- **A highlighter in the browser** (point 8): a tokenizer for every visitor; the server highlights once.
- **The own-site switch** (old 0042 section 1): theme, layout and redirects serve every frontend; what it really
  switched off (preview and the site's builds) depends on whether a site answers.
- **The site's address in three places** (`SITE_URL` on the API, the setting, `SITE_URL` on the build; old 0049): they
  had to agree and nothing made them, so forms or sign-in failed only on the live site.
- **Renaming the frontends' address variables**: it would break every frontend's settings. The API's own `PUBLIC_URL`
  was renamed all the same, since nothing was live.
- **Build hooks over plain http, or following a redirect** (point 4): either can point inside the server's network.
- **Analytics, icons or search as outside services**: each would send visitor data out or need a server.
- **Purging paths from the paths registry** (point 11): it misses list pages, menus and footers, silently.
- **Purging on publish, before the build** (point 11): the CDN fetches the old page again.
- **A plugin per CDN** (point 11): a core step would need a plugin, and its token would sit in a plugin's settings.
  Drivers in core follow email and payments: they are small, and their tokens need the vault.
- **Short lifetimes instead of purging** (point 11): they hold only while the CDN keeps them, and don't remove an
  erased page or a deleted image.
- **Caching the content API at the edge** (point 11): it needs a token; a cached answer could reach anyone.
- **The CDN token in the server's environment** (point 11): each client brings their own CDN account.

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
| Another site's page calling the visitor routes with a user's cookie | CORS and sign-in trust only the Site URL's origin and the listed frontends | `apps/api/test/routes/user.test.ts`: "lets browsers on the site and on the listed frontends call the visitor routes, and no others (decision 0016)"; `apps/api/test/bootstrap/app.test.ts`: "answers CORS preflight for visitor routes from the site origin only" |
| Users' email links or the sign-in cookie going to another host than the site's | Start-up warning; the Site URL is the one address | `app.test.ts`: "warns when visitor links would not go to the site" |
| A data token reaching more than its grants | The token acts as its team member with only its grants, on collections only | `apps/api/test/routes/data.test.ts`: "refuses everything else: other collections, writing with a read grant, no token", "needs collections for a data token, and only for a data token" |
| A frontend's build hook reaching into the server's own network (cloud metadata, the database, Redis, the site runner), by an address, a DNS answer, DNS rebinding or a redirect | Saved only over https (`buildHookProblem`); `postWebhook` through `guardedFetch`: https only, every address public with no exception, the connection pinned to the address checked, redirects not followed | `shade/test/modules/delivery/content-delivery/shared/frontends.test.ts`: "refuses a public http:// address", "refuses an internal http:// address, the site runner's http://…/rebuild included"; `shade/test/modules/delivery/content-delivery/server/frontends.test.ts`: "saves a build hook only over https, never the site runner’s http://…/rebuild, and keeps loading an http one stored before", "never lets a frontend’s build hook reach an internal address, the site runner’s /rebuild included, even when one is stored"; `shade/test/kernel/post-webhook.test.ts`: "refuses a lookup that answers public first and internal second, and connects only to the address it checked", "refuses a redirect to an internal address: the redirect is reported, never followed", "never reaches an internal address, written as IP or resolved, whatever its path, the site runner's /rebuild included" |
| A build hook's secret token shown to the admin or kept in the error log, through a redirect's `Location` | A redirect is never followed; its message keeps only the scheme and host (`redirectTarget`) | `shade/test/kernel/post-webhook.test.ts`: "fails a build on a 301, 302 or 307, saying the scheme and host it points to, never its path or query", "resolves a relative Location against the hook's own address, and says only "a redirect" without one it can read"; `shade/test/modules/delivery/content-delivery/server/frontends.test.ts`: "fails a frontend’s build on a redirect, telling the admin where it points and to update the address, in the error log too"; `plugins/website/test/server/builds.test.ts`: "fails a build on a 301, 302 or 307, saying the scheme and host it points to and to update the address, never its path or query" |
| Anyone triggering a site rebuild | The runner, and the Next and Nuxt rebuild routes, take only the rebuild token they were given, compared in constant time, and refuse everything without one | `site/test/runner/runner.test.ts`: "only takes the rebuild token it was given"; `packages/client/test/rebuild.test.ts`; `packages/next/test/preview.test.ts`: "revalidates nothing for a wrong token, a GET, or while the site has no token"; `packages/nuxt/test/runtime/server/rebuild-route.test.ts`: "clears nothing for a wrong token, or while the site has none" |
| A draft from the preview route of Next, Nuxt or SvelteKit cached, indexed, framed by another site, its token sent on as a referrer, or a script that slipped into its body run | `previewHeaders` and `previewPolicyFromEnv` (`@shadestack/client/preview`) on every adapter's preview; the page's own scripts only as its framework marks them | `packages/client/test/preview.test.ts`; `packages/next/test/preview.test.ts`, `packages/nuxt/test/preview-policy.test.ts`, `packages/sveltekit/test/preview.test.ts`; `e2e/tests/render-preview.spec.ts`: "runs the page's own scripts and styles and its island, and nothing that slipped into its body", "may be framed by the admin only" |
| An inline script on the site running without the policy's consent | The site's Content-Security-Policy hashes the inline scripts that run | `packages/astro/test/integrations/content-security.test.ts`: "hashes the inline scripts that run, not structured data or script files" |
| CSS put into a site page or the preview some other way than the page's own (a field that slipped through as HTML) | The site's and the preview's policies name the page's `<style>` blocks and `style` attributes by hash, never `'unsafe-inline'`; the canvas's styles go into constructed sheets | `content-security.test.ts`: "hashes the page's style blocks, and allows no other inline style", "allows a page's style attributes by hash with 'unsafe-hashes', only on a page that has some", "hashes a style attribute's value as the browser reads it", "gives the preview the same policy as a header, framed only by the admin"; `packages/astro/test/site/Image.test.ts` |
| A leaked CDN token changes the zone (point 11) | The narrowest token is asked for; sealed with the vault, never returned, set by admins only, audited | `shade/test/modules/delivery/content-delivery/server/purge-targets.test.ts`: "is added and removed by admins only, the token sealed and never returned, audited as a settings change"; `e2e/tests/purge-targets.spec.ts` |
| The CDN token or the CDN's answer in a log or the admin (point 11) | Errors in SHADE's words only; the token never in a message | `shade/test/modules/delivery/content-delivery/server/purge-targets.test.ts`: "keeps a failure on the target in SHADE’s words and retries; after the last try it goes to the error log, never thrown at what asked" |
| A purge before the build is live re-caches the old site (point 11) | Site targets purge only on a `succeeded` report | `shade/test/modules/delivery/content-delivery/server/purge-targets.test.ts`: "purges with the rebuild burst only the API and frontends without a build hook; one with a builder after its report succeeded, not failed"; `plugins/website/test/server/builds.test.ts`: "purges the caches in front of the site after a build that succeeded, never after one that failed" |
| A public route purging the CDN without end (point 11) | Purges ride the bursts; `requestRebuild` needs `rebuild.request`; one purge a minute per target | `shade/test/modules/delivery/content-delivery/server/rebuild.test.ts` (the bursts and `rebuild.request`); `shade/test/modules/delivery/content-delivery/server/purge-targets.test.ts`: "merges a burst of publishes into one purge, and sends at most one a minute per target" |
| A plugin tagging its answers to dodge or force purges (point 11) | The plugin's `Cache-Tag` and `Surrogate-Key` dropped; SHADE sets the tag | `apps/api/test/http/module-answers.test.ts`: "tags a cacheable answer shade-routes for the CDN to purge, and drops the plugin’s own tags (point 11)" |
| A content API answer cached and served to anyone (point 11) | `private, no-store` on every content API answer; the token is required | `apps/api/test/routes/content.test.ts`: "never lets a shared cache keep an answer: private, no-store, on a refusal too (point 11.4)" |
| A purge webhook sent to an internal address (point 11) | The outbound rules: https, public addresses, the address pinned, no redirects | `shade/test/kernel/post-webhook.test.ts` |
| An erased page or deleted image kept on a CDN (point 11) | Everything purged after the next build; a deleted file's address by URL; Clear cache now | `shade/test/modules/delivery/content-delivery/server/purge-targets.test.ts`: "purges a deleted media file’s address on the media’s targets only (erasure)", "clears every cache now for those who may rebuild, at once, audited"; `shade/test/modules/media/media/server/media.test.ts`: "tells who listens the addresses of the files it deleted, when it deletes them, for a CDN purge (point 11.3)" |

**Not covered here:** who may embed or change what ([website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)),
what a trusted plugin's user route does ([0009](0009-signing-in.md)), styles and the accessibility of what team members
build ([0015](0015-pages-are-typed-data.md)).

## Revisit when
- A widget is missing (a combobox, a carousel): add it to `WIDGETS` with ARIA's pattern and a browser test, never by
  letting team members write roles.
- A second Astro frontend wants the site's pages: `shade-site` becomes a template.
- Another plugin needs to change the site's layout beyond the head: a layout slot.
- A client needs something that is really an application rather than a website.
- A client's CDN is not among the drivers (point 11): a driver in core, or a trusted plugin's through the registry.
