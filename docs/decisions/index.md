# Decisions

Short records of decisions that shape SHADE, with the reasons and what would make us revisit them.
Read these before proposing a change of direction; a change of direction is a new record.

**Accepted records are not rewritten.** The only edits allowed to an existing record are metadata:
- **its Status line**, directly under the title, in one of these forms, with any date or context sentence after it:
  `**Status: Accepted**`, `**Status: Accepted, amended by [0039](…), [0053](…)**`,
  `**Status: Replaced in part by [0047](…) (point 1)**`, `**Status: Replaced by [0033](…)**`, `**Status: Proposed**`,
  `**Status: Rejected**`;
- **a short *Amended by* or *Replaced by* note** listing which points changed, with links;
- **a short *Since then* note**, with its date, listing paths, names and routes that moved (for example
  `/api/visitor/…` → `/api/v1/visitor/…`, `apps/site` → the shade-site repository, `shade/plugins/<name>` → the
  plugin's own repository, `features/plugins` → `features/plugin-manager`, `docs/plugins.md` → shade-docs), without
  editing the body.

Updates already written into a record's body stay as they are.

## Start here
Twelve records that describe SHADE as it is:
- [0043](0043-headless-core-hosted.md): SHADE is a bare, headless core, hosted by RG Digital, one server and database
  per client. Its point 3 (the website as a plugin) was replaced by 0047 and is back in part with 0059; read the three
  together.
- [0047](0047-site-as-a-frontend.md): SHADE's own site is a frontend in its own repository, analytics is a plugin.
  Its points 1 and 2 (pages, layout, theme and redirects in core) are replaced by
  [0059](0059-website-editing-is-an-official-plugin.md) (proposed): website editing is the official plugin `website`; forms stay in core.
- [0044](0044-installed-plugins.md): every plugin is installed, none built in; signed by a trusted key it gets full
  access, otherwise the sandbox; core never knows a plugin.
- [0015](0015-multi-language.md): every language is part of the base: content, slugs and settings per language, with
  fallbacks.
- [0048](0048-layers-and-front-doors.md): core's layers and front doors, enforced by the architecture test.
- [0033](0033-api-app.md): the API is its own Hono app, `apps/api`, laid out like Laravel, with `admin` and `public`
  roles.
- [0060](0060-typed-node-tree.md): the new website editor's pages are a typed node tree, with
  [0061](0061-expressions-typed-tree.md) (expressions, never code) and [0062](0062-styles-and-the-css-compiler.md) (styles,
  compiled once).
- [0003](0003-collections-as-tables.md): collections compile to real SQL tables, with drafts and versions.
- [0016](0016-better-auth.md): Better Auth signs editors and visitors in; SHADE decides what they may do.
- [0050](0050-plugin-sdk-surface.md): what the plugin SDK gives a plugin; a contract, not a sandbox.
- [0053](0053-plugin-routes-for-signed-in-visitors.md): plugin routes for signed-in visitors.
- [0054](0054-error-log-and-security-alerts.md): an error log and security alerts in core.

## Where things stand
The decisions in force, per topic. Older records stay for their reasons; each topic's *History* names the ones
replaced.

**Platform and architecture**
- A bare, headless core, hosted by RG Digital, one server and database per client (0043, 0005). TypeScript on Node
  (0001); Postgres the only database (0043, point 7).
- One `shade` package by feature (0009), in layers with front doors checked by the architecture test (0048).
  "Who uses this?" is answered by the parts that know (0051); one place for the site's address and the API's
  configuration (0049).
- The API is its own Hono app with `admin` and `public` roles; it serves the admin, a single-page Nuxt app (0033).
  Versioned under `/api/v1`, with an OpenAPI document (0039).
- Headless use from any framework (0032): data tokens, blocks as data, more than one frontend (0041).
- Shared services in core: payments, email, scheduling, visitor accounts, consent, search, forms, the paths
  registry (where entries live), the error log (0012, 0043, 0054, 0059). Email over SMTP or Brevo, Lucide icons, Pagefind search (0020); S3 storage (0022).
- *History:* 0002's standalone API, then 0010's one Nuxt app, both replaced by 0033; a Go backend rejected (0007).

**Content and editing**
- Collections as SQL tables (0003); field kinds describe, the engine plans (0052). The blocks field stores
  `@shadestack/tree`'s node trees, its blocks as component nodes of the registry's node types, behind one gate
  (`validateBlocksValue`) with the tree's operations and comparison; the site reads their block view until editor plan
  C9; a migration converted every stored block tree (0058, proposed, amending 0052, 0013 and 0060).
- Multi-language in the base (0015). Data sources, data blocks and item templates (0013, amended by 0058: loops over
  data sources are Each nodes); posts and item pages, the website plugin's (0021, amended by 0059).
- Scheduled publishing (0035), review workflows (0037), releases (0038).
- The header and footer are the website plugin's navigation and footer (0008, amended by 0059); layered design,
  theme first (0018, amended by 0062).
- *History:* none replaced. 0013 and 0052 are amended by 0058 (platform plan step 6); 0008 and 0021 by 0059 (step 7).

**Website and publishing**
- Website editing is the official plugin `website` (0059, proposed): pages, navigation, footer and posts as its
  collections, the theme and the site's styles, redirects, item pages, deploys, the Preview address, its read models
  under `/api/v1/content`, and an accessibility check on every publish, in a worker with a budget. Core keeps the node
  tree, forms, data sources, the paths registry, preview tokens and the Site URL, and gives plugins a read-API slot, a
  paths slot, preview tokens and a deploy trigger. A new instance has none; it is installed for clients with a site.
- SHADE's own site is one frontend, in the `shade-site` repository, built on `@shadestack/astro`, its pages from the
  website plugin (0047, 0059).
- Visitors get static files (0004), with server islands and on-demand routes where a plugin needs them (0014).
- Packages per framework: `@shadestack/client`, `@shadestack/astro`, `@shadestack/next`, `@shadestack/sveltekit`,
  `@shadestack/nuxt` (0042, section 2).
- *History:* 0042's own-site switch (section 1) replaced by 0047; 0047's points 1 and 2 (the website's parts in core)
  by 0059; for 0043 point 3, see *The website's changes of direction* below.

**Plugins**
- Every plugin installed, none built in: signed by a trusted key with full access, otherwise sandboxed in
  `workerd` (0044, building on 0034 and 0040). Core never knows a plugin; the official plugins live in their own
  repositories, joined in `shade-workspace` (0044, points 9 and 10).
- Plugins are switched on and off by admins, with settings and a guided turn-off (0011).
- The plugin SDK, `@shadestack/plugin-sdk`, is the contract (0031, 0050). Plugin routes for signed-in visitors (0053),
  which may need an ability of the visitor's groups (0070, proposed).
- The SDK's promise: every name a plugin may rely on (exports and types, the manifest's parts, the admin host's
  names) is in `contract.json` with the version that added it; a name goes only after a deprecation kept a minor
  version (from 1.0, in a major version), with a warning naming the plugin; a changelog written from it. SHADE's
  version is the SDK's; the packages are ready to publish to RG Digital's registry (`pnpm release:packages`). A
  plugin can require other plugins with the versions it works with, and use the collections they share; the
  consent names both (0057, proposed).
- One form feature, in core (0025). Analytics is the official plugin `analytics` (0047).
- The shop (the commerce plugin): hosted payments (0006), Dutch and EU VAT (0028, 0029), shipping by weight (0030).
- A plugin acts as itself: its jobs, public and visitor routes run as its own actor with exactly the grants it
  declares (`uses`), shown on the consent screen; content services in the SDK; form submissions only for forms
  an admin connects to it; only admins do anything plugin-related (0055).
- Plugins appear in the admin through slots: dashboard widgets, panels beside the entry editor, sections of the
  Settings screen (admins only) and a sidebar group of their own, each in an error boundary that reports to the error
  log; plugins' forms use the admin host's field components (0056).
- A plugin can serve read models and site data under `/api/v1/content` (as its reader), say where its entries live,
  sign its own preview tokens, rebuild the frontends after a change of its own and frame its preview in the admin
  (0059, proposed).
- *History:* 0011's catalog replaced by 0044; 0025's "analytics in core" by 0047; 0031 point 3 dropped by 0033.

**Users, security and privacy**
- Better Auth for editors and visitors, with SHADE's own roles and permissions (0016); custom roles (0036); API,
  read, data and MCP tokens (0016, 0041).
- Better Auth kept within bounds: only its reviewed parts (core, two-factor, passkeys; never the OIDC provider, MCP or
  device authorisation plugins), imported only by the users and visitors parts' auth files, pinned to an exact version
  whose advisories are checked before each release, behind SHADE's own sign-in and sign-up limits; a visitor's
  address is confirmed with the link and the password, never by opening a link (0069).
- An error log and security alerts in core, emailed to admins (0054).
- Security testing built into SHADE and its releases: an access-control test for every route, a hardened deployment
  template, `security.txt`, scans of the dependencies, code and image, weekly scans of a staging instance, release
  gates and a yearly external test (0071, proposed).
- Retention per kind of data (0026); a consent banner in core, for plugins (0027); GDPR by default (0019).
- Visitor groups, declared by plugins and enforced by core: a plugin declares groups with abilities, the lower groups
  they include, one optional scope (a row of its own table, such as a location) and the groups their members may
  give; core keeps the memberships, checks a visitor route's ability before the plugin's code runs, reads them on
  every request, and audits every change; admins give them on the visitor's screen (`visitors.groups`), visitors
  only lower groups in their own scope through `assignVisitorGroup`; `inScope` narrows rows. Bounded on purpose: no
  policy language, not multi-tenant, no SSO (0070, proposed, being built).
- *History:* none replaced. 0016 is amended by 0069; 0036 by 0070.

**Website editor**
- Pages become a typed node tree, `@shadestack/tree` (0060); expressions are a typed tree, never code,
  `@shadestack/expressions` (0061); styles are classes, variables and breakpoints compiled once, `@shadestack/styles`
  (0062). Core's blocks field stores the node tree (0058, platform plan step 6); website editing uses the rest from
  step 7.
- One rendering core, `@shadestack/render`, turns a tree with its components, data, visitor and language into plain
  elements, client island templates and head data; the Astro, Next, Nuxt and SvelteKit packages render it and own
  routing, SEO, images and SHADE's accessible widgets (0063).
- Interactions are data beside the trees (a trigger, target nodes, a timeline), run by one small runtime on the Web
  Animations API that honours reduced motion (colour and opacity only, straight to the end state), binds clicks only
  to elements that are already interactive, holds what no visitor starts to five seconds and lets nothing flash more
  than three times a second (WCAG 2.3.1), `@shadestack/interactions` (0064).
- Accessibility is checked on the tree, `@shadestack/a11y` (0065); only WCAG 2.1 AA failures and what the checker can't
  read block publishing, and what WCAG doesn't require (one `h1`, heading order, labelled navigations, nesting, a focus
  style beside every hover style, colours it can't resolve) is a warning (0072).
- *History:* none replaced. 0065 is amended by 0072. The editor plan's later steps record 0063–0068.

**Operations, releases and licence**
- One image for every client, updated from a private registry (0017, 0043). Where releases are built and published:
  0046, proposed (the packages' release script is ready, 0057); each release checks Better Auth's security advisories
  first (0069, `pnpm advisories:better-auth`).
- The docs in their own repository, `shade-docs`; the decision records stay here (0045).
- `shade` and `shade-docs` are public; the site, the official plugins and the workspace stay private for now. Core
  and the apps are under the Business Source License 1.1: any production use except offering SHADE as a competing
  product or service, and each version becomes AGPL-3.0-or-later two years after it is published. The SDK and the
  framework packages keep FSL-1.1-ALv2 (Apache-2.0 after two years), so clients' plugins and sites stay their own.
  No outside code contributions until a contributor agreement exists (0073, amending 0023). The name is RG
  Digital's (0023). The project became SHADE (0024); its names are `shadehq.dev`, the npm scope `@shadestack` (core:
  `@shadestack/core`) and the GitHub organisation `shadehq-dev` (0074, amending 0024).
- *History:* none replaced. 0023 is amended by 0073 (FSL-1.1-ALv2 for all of SHADE became the split above).

**Market and product**
- Built for the Dutch and European market: the admin in Dutch and English, privacy by default, WCAG 2.1 AA,
  EU-first providers (0019).
- A headless core first, hosted by RG Digital; a client can always leave with their data and code (0043, points 1,
  5 and 6).
- *History:* none replaced.

## The website's changes of direction
0043 point 3 took the website out of core, as an official plugin. The first draft of 0047 worked that out as one
`website` plugin and found the website threaded through core; Dimitri then chose to keep pages, blocks, layout,
theme, redirects, preview and forms in core, and 0047 as accepted moves only SHADE's Astro site (to `shade-site`)
and analytics (to a plugin) out of core. Platform plan step 7, decision 0059 (proposed), makes website editing an
official plugin again, now that the coupling 0047 found is gone; forms, data sources and the node tree stay in core.

## All decisions
Numbers 0066–0068 are reserved by the website editor plan; 0055–0059 are platform plan steps 3–7 and 0069 was step 8;
each record is written with its step. 0057 (step 5), 0058 (step 6) and 0059 (step 7) are Proposed while they are
built, and so is 0070 (platform plan step 9); 0071 (security testing) is Proposed while its code parts are built.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-typescript-backend.md) | The backend stays TypeScript (Node) | Accepted |
| [0002](0002-standalone-api.md) | Standalone API with `admin` and `public` roles | Replaced by [0033](0033-api-app.md) |
| [0003](0003-collections-as-tables.md) | Collections compile to real SQL tables | Accepted |
| [0004](0004-static-site-and-media.md) | Visitors only ever get static files | Accepted, amended by [0014](0014-personal-pages-astro.md), [0032](0032-headless-use.md) |
| [0005](0005-one-server-per-client.md) | One server per client | Accepted, amended by [0043](0043-headless-core-hosted.md) |
| [0006](0006-hosted-payments.md) | Payments through a hosted checkout | Accepted |
| [0007](0007-go-backend-rejected.md) | A Go backend was tried and rejected | Rejected |
| [0008](0008-layout-in-visual-builder.md) | No separate Globals: the layout is edited in the visual builder | Accepted, amended by [0059](0059-website-editing-is-an-official-plugin.md) |
| [0009](0009-feature-folders.md) | One `shade` package, organised by feature | Accepted, amended by [0033](0033-api-app.md), [0047](0047-site-as-a-frontend.md), [0048](0048-layers-and-front-doors.md) |
| [0010](0010-admin-and-api-one-app.md) | Admin and API in one app | Replaced by [0033](0033-api-app.md) |
| [0011](0011-switchable-plugins.md) | Plugins: one catalog, switched on and off by client admins | Replaced in part by [0044](0044-installed-plugins.md) (the catalog) |
| [0012](0012-foundation-services.md) | Foundation services in core | Accepted, amended by [0043](0043-headless-core-hosted.md), [0047](0047-site-as-a-frontend.md), [0054](0054-error-log-and-security-alerts.md), [0059](0059-website-editing-is-an-official-plugin.md) |
| [0013](0013-data-sources-and-data-blocks.md) | Data sources, data blocks and item templates | Accepted, amended by [0058](0058-core-keeps-the-node-tree.md) |
| [0014](0014-personal-pages-astro.md) | Personal pages with Astro server islands and on-demand routes | Accepted, amended by [0060](0060-typed-node-tree.md) |
| [0015](0015-multi-language.md) | Multi-language is part of the base | Accepted |
| [0016](0016-better-auth.md) | Better Auth for editors and visitors | Accepted, amended by [0039](0039-versioned-api.md), [0053](0053-plugin-routes-for-signed-in-visitors.md), [0054](0054-error-log-and-security-alerts.md), [0069](0069-better-auth-within-bounds.md) |
| [0017](0017-one-image-every-client.md) | One image for every client, updated from a registry | Accepted, amended by [0043](0043-headless-core-hosted.md), [0044](0044-installed-plugins.md) |
| [0018](0018-layered-design.md) | Layered design: theme first, client CSS on top | Accepted, amended by [0062](0062-styles-and-the-css-compiler.md) |
| [0019](0019-dutch-and-european-market.md) | Built for the Dutch and European market | Accepted, amended by [0065](0065-accessibility-checked-on-the-tree.md) |
| [0020](0020-email-icons-search.md) | Email, icons and site search | Accepted |
| [0021](0021-posts-and-item-pages.md) | Posts, and how item pages work | Accepted, amended by [0059](0059-website-editing-is-an-official-plugin.md) |
| [0022](0022-s3-with-the-aws-sdk.md) | S3 storage with the official AWS SDK | Accepted |
| [0023](0023-licence-and-ownership.md) | Licence and ownership of SHADE's code | Accepted, amended by [0073](0073-public-with-an-agpl-future.md) |
| [0024](0024-rename-to-shade.md) | The project is renamed SHADE | Accepted, amended by [0074](0074-names-shadehq-and-shadestack.md) |
| [0025](0025-plugin-model.md) | The plugin model: one form feature, analytics in core | Replaced in part by [0047](0047-site-as-a-frontend.md) (analytics in core) |
| [0026](0026-retention.md) | Retention: personal data is deleted after a period | Accepted, amended by [0047](0047-site-as-a-frontend.md), [0054](0054-error-log-and-security-alerts.md) |
| [0027](0027-consent-banner.md) | A consent banner in core, for plugins | Accepted |
| [0028](0028-vat-in-the-shop.md) | VAT in the shop: prices include VAT, a rate per product | Accepted |
| [0029](0029-eu-vat.md) | EU VAT in the shop: One-Stop-Shop and reverse charge | Accepted |
| [0030](0030-shipping-by-weight.md) | Shipping by weight in the shop | Accepted |
| [0031](0031-plugin-sdk-and-one-shape.md) | A plugin SDK, and core features in the same shape as plugins | Accepted, amended by [0033](0033-api-app.md), [0044](0044-installed-plugins.md), [0050](0050-plugin-sdk-surface.md), [0055](0055-plugins-act-as-themselves.md) |
| [0032](0032-headless-use.md) | Headless use: any framework, and without a site | Accepted, amended by [0033](0033-api-app.md), [0059](0059-website-editing-is-an-official-plugin.md) |
| [0033](0033-api-app.md) | The API as its own app, laid out like Laravel | Accepted, amended by [0039](0039-versioned-api.md) |
| [0034](0034-uploaded-plugins.md) | Uploaded plugins: the sandbox, the file and the consent | Accepted, amended by [0040](0040-uploaded-plugins-limits-signatures-blocks.md), [0044](0044-installed-plugins.md) |
| [0035](0035-scheduled-publishing.md) | Scheduled publishing | Accepted |
| [0036](0036-custom-roles.md) | Custom roles | Accepted, amended by [0055](0055-plugins-act-as-themselves.md), [0070](0070-visitor-groups-declared-by-plugins.md) |
| [0037](0037-review-workflows.md) | Review workflows | Accepted |
| [0038](0038-releases.md) | Releases | Accepted |
| [0039](0039-versioned-api.md) | The versioned API and its OpenAPI document | Accepted, amended by [0053](0053-plugin-routes-for-signed-in-visitors.md) |
| [0040](0040-uploaded-plugins-limits-signatures-blocks.md) | Uploaded plugins: resource caps, signatures, blocks and admin pages | Accepted, amended by [0044](0044-installed-plugins.md) |
| [0041](0041-headless-tokens-analytics-frontends.md) | Headless use: data tokens, analytics for other sites, blocks as data, more frontends | Accepted, amended by [0039](0039-versioned-api.md), [0047](0047-site-as-a-frontend.md) |
| [0042](0042-no-own-site-and-framework-packages.md) | Without an own website, and packages per framework | Replaced in part by [0047](0047-site-as-a-frontend.md) (section 1), amended by [0059](0059-website-editing-is-an-official-plugin.md) |
| [0043](0043-headless-core-hosted.md) | A bare, headless core, hosted by RG Digital | Replaced in part by [0047](0047-site-as-a-frontend.md) (point 3), amended by [0059](0059-website-editing-is-an-official-plugin.md) |
| [0044](0044-installed-plugins.md) | Installed plugins: signed with full access, or sandboxed | Accepted, amended by [0053](0053-plugin-routes-for-signed-in-visitors.md), [0055](0055-plugins-act-as-themselves.md), [0056](0056-where-plugins-appear-in-the-admin.md), [0059](0059-website-editing-is-an-official-plugin.md) |
| [0045](0045-docs-repository.md) | The docs in their own repository | Accepted |
| [0046](0046-release-infrastructure.md) | Releases from RG Digital's own server: package registry, image registry, build runner | Proposed, amended by [0069](0069-better-auth-within-bounds.md), [0057](0057-the-sdks-promise-to-plugin-authors.md) |
| [0047](0047-site-as-a-frontend.md) | SHADE's own site as a frontend, analytics as a plugin | Replaced in part by [0059](0059-website-editing-is-an-official-plugin.md) (points 1 and 2), amended by [0053](0053-plugin-routes-for-signed-in-visitors.md) |
| [0048](0048-layers-and-front-doors.md) | Layers, front doors and the architecture test | Accepted, amended by [0056](0056-where-plugins-appear-in-the-admin.md) |
| [0049](0049-one-site-address.md) | One place for the site's address, and the API's configuration | Accepted, amended by [0059](0059-website-editing-is-an-official-plugin.md) |
| [0050](0050-plugin-sdk-surface.md) | What the plugin SDK gives a plugin | Accepted, amended by [0053](0053-plugin-routes-for-signed-in-visitors.md), [0055](0055-plugins-act-as-themselves.md) |
| [0051](0051-references.md) | "Who uses this?" answered by the parts that know | Accepted |
| [0052](0052-field-kinds-and-blocks.md) | Field kinds describe, the engine plans; the blocks field is the block system's | Accepted, amended by [0058](0058-core-keeps-the-node-tree.md) |
| [0053](0053-plugin-routes-for-signed-in-visitors.md) | Plugin routes for signed-in visitors | Accepted, amended by [0070](0070-visitor-groups-declared-by-plugins.md) |
| [0054](0054-error-log-and-security-alerts.md) | An error log and security alerts in core | Accepted, amended by [0055](0055-plugins-act-as-themselves.md), [0056](0056-where-plugins-appear-in-the-admin.md) |
| [0055](0055-plugins-act-as-themselves.md) | Plugins act as themselves, with permissions they declare | Accepted, amended by [0070](0070-visitor-groups-declared-by-plugins.md) |
| [0056](0056-where-plugins-appear-in-the-admin.md) | Where plugins appear in the admin | Accepted |
| [0057](0057-the-sdks-promise-to-plugin-authors.md) | The SDK's promise to plugin authors | Proposed |
| [0058](0058-core-keeps-the-node-tree.md) | Core keeps the node tree; components are data | Proposed |
| [0059](0059-website-editing-is-an-official-plugin.md) | Website editing is an official plugin | Proposed |
| [0060](0060-typed-node-tree.md) | Pages are a typed node tree | Accepted, amended by [0061](0061-expressions-typed-tree.md), [0062](0062-styles-and-the-css-compiler.md), [0064](0064-interactions-runtime.md), [0058](0058-core-keeps-the-node-tree.md) |
| [0061](0061-expressions-typed-tree.md) | Expressions are a typed tree, never code | Accepted, amended by [0063](0063-rendering-core.md), [0064](0064-interactions-runtime.md) |
| [0062](0062-styles-and-the-css-compiler.md) | Styles are classes, variables and breakpoints, compiled once | Accepted, amended by [0065](0065-accessibility-checked-on-the-tree.md) |
| [0063](0063-rendering-core.md) | One rendering core; the packages own routing, SEO, images and accessible widgets | Accepted |
| [0064](0064-interactions-runtime.md) | Interactions are data, run by one small runtime | Accepted |
| [0065](0065-accessibility-checked-on-the-tree.md) | Accessibility is checked on the tree and blocks publishing | Accepted, amended by [0072](0072-accessibility-blocks-only-wcag-failures.md) |
| [0069](0069-better-auth-within-bounds.md) | Better Auth kept within bounds | Accepted |
| [0070](0070-visitor-groups-declared-by-plugins.md) | Visitor groups, declared by plugins and enforced by core (platform plan step 9, being built) | Proposed |
| [0071](0071-security-testing-built-in.md) | Security testing built into SHADE and its releases | Proposed |
| [0072](0072-accessibility-blocks-only-wcag-failures.md) | The accessibility check blocks only WCAG failures | Accepted |
| [0073](0073-public-with-an-agpl-future.md) | Public from the start, with AGPL-3.0 as the future licence | Accepted |
| [0074](0074-names-shadehq-and-shadestack.md) | SHADE's names: shadehq.dev, @shadestack, shadehq-dev | Accepted |
