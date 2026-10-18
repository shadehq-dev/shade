# Decisions

Short records of decisions that shape SHADE, with the reasons and what would make us revisit them.
Read these before proposing a change of direction; add a new record instead of editing an accepted one.

## Where things stand
The decisions still in force, per topic. Older records stay for their reasons; when one is replaced, this list
points to the newer one.
- **What SHADE is:** a headless CMS first, hosted by RG Digital, one server and database per client (0005, 0043). Built for the Dutch and European market (0019). TypeScript on Node (0001); Postgres only (0003, 0043).
- **How the code is laid out:** one `shade` package by feature (0009, 0031); the API as its own Hono app with
  `admin` and `public` roles (0033); the admin a single-page Nuxt app. The docs in their own repository,
  `shade-docs`; the decision records stay here (0045).
- **Content:** collections as SQL tables (0003), multi-language (0015), posts and item pages (0021), data sources
  and data blocks (0013), scheduled publishing (0035), reviews (0037), releases (0038).
- **Accounts and access:** Better Auth (0016), custom roles (0036), API, read, data and MCP tokens (0039, 0041).
  Plugins' routes for signed-in visitors (0053).
- **Plugins:** every plugin installed, none built in; signed by a trusted key with full access, otherwise sandboxed
  (0044, building on 0034 and 0040). Core never knows a plugin (0044). Shared services stay in core (0012, 0043).
  Until 0044 is built, appointments and commerce are still a catalog in the image (0011, 0025).
- **Website:** static Astro pages (0004) with server islands for personal pages (0014), layered design (0018), the
  layout in the visual builder (0008). One frontend among others, in its own repository; pages, layout, theme
  and forms stay in the CMS; analytics is a plugin (0047). Other frameworks through packages (0042).
- **Shipping and running:** one image for every client from a registry (0017), private when hosted (0043). Email,
  icons and search (0020); S3 storage (0022); hosted payments (0006) with Dutch and EU VAT (0028, 0029, 0030).
- **Privacy:** retention per kind (0026), the consent banner (0027).
- **Errors and security alerts:** an error log and alert rules in core, emailed to admins (0054).
- **Website editor:** pages become a typed node tree, `@shadecms/tree` (0060); styles are classes, variables and
  breakpoints compiled once, `@shadecms/styles` (0062, proposed).
- **Licence:** FSL-1.1-ALv2 for all of SHADE, each release Apache-2.0 after two years; the name is RG Digital's (0023).
- **Open:** where releases are built and published (0046, proposed).

## All decisions

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-typescript-backend.md) | The backend stays TypeScript (Node) | Accepted |
| [0002](0002-standalone-api.md) | Standalone API with `admin` and `public` roles | Partly superseded by 0010 (roles kept); its standalone API returns in 0033 |
| [0003](0003-collections-as-tables.md) | Collections compile to real SQL tables | Accepted |
| [0004](0004-static-site-and-media.md) | Visitors only ever get static files | Amended by 0014 |
| [0005](0005-one-server-per-client.md) | One server per client | Accepted |
| [0006](0006-hosted-payments.md) | Payments through a hosted checkout | Accepted |
| [0007](0007-go-backend-rejected.md) | A Go backend was tried and rejected | Rejected |
| [0008](0008-layout-in-visual-builder.md) | No separate Globals: the layout is edited in the visual builder | Accepted |
| [0009](0009-feature-folders.md) | One `shade` package, organised by feature | Accepted |
| [0010](0010-admin-and-api-one-app.md) | Admin and API in one app | Superseded by 0033 (roles kept) |
| [0011](0011-switchable-plugins.md) | Plugins: one catalog, switched on and off by client admins | Accepted; its catalog is replaced by 0044 |
| [0012](0012-foundation-services.md) | Foundation services in core | Accepted |
| [0013](0013-data-sources-and-data-blocks.md) | Data sources, data blocks and item templates | Accepted |
| [0014](0014-personal-pages-astro.md) | Personal pages with Astro server islands and on-demand routes | Accepted |
| [0015](0015-multi-language.md) | Multi-language is part of the base | Accepted |
| [0016](0016-better-auth.md) | Better Auth for editors and visitors | Accepted |
| [0017](0017-one-image-every-client.md) | One image for every client, updated from a registry | Accepted; amended by 0043 (private registry, clients get plugins) |
| [0018](0018-layered-design.md) | Layered design: theme first, client CSS on top | Accepted |
| [0019](0019-dutch-and-european-market.md) | Built for the Dutch and European market | Accepted |
| [0020](0020-email-icons-search.md) | Email (SMTP and Brevo), Lucide icons, Pagefind search | Accepted |
| [0021](0021-posts-and-item-pages.md) | A built-in posts collection; how item pages work | Accepted |
| [0022](0022-s3-with-the-aws-sdk.md) | S3 storage with the official AWS SDK | Accepted |
| [0023](0023-licence-and-ownership.md) | Licence and ownership of SHADE's code | Accepted: FSL-1.1-ALv2 |
| [0024](0024-rename-to-shade.md) | The project is renamed SHADE | Accepted |
| [0025](0025-plugin-model.md) | The plugin model: one form feature, analytics in core | Accepted |
| [0026](0026-retention.md) | Personal data is deleted after a period per kind | Accepted |
| [0027](0027-consent-banner.md) | A consent banner in core, for plugins | Accepted |
| [0028](0028-vat-in-the-shop.md) | VAT in the shop: prices include VAT, a rate per product | Accepted |
| [0029](0029-eu-vat.md) | EU VAT in the shop: One-Stop-Shop and reverse charge | Accepted |
| [0030](0030-shipping-by-weight.md) | Shipping by weight in the shop | Accepted |
| [0031](0031-plugin-sdk-and-one-shape.md) | A plugin SDK, and core features in the same shape as plugins | Accepted; point 3 dropped, point 6 changed by 0033 |
| [0032](0032-headless-use.md) | Headless use: any framework, and without a site | Accepted; worked out in 0041 and 0042 |
| [0033](0033-api-app.md) | The API as its own app, laid out like Laravel | Accepted |
| [0034](0034-uploaded-plugins.md) | Uploaded plugins: the sandbox, the file and the consent | Accepted |
| [0035](0035-scheduled-publishing.md) | Scheduled publishing | Accepted |
| [0036](0036-custom-roles.md) | Custom roles | Accepted |
| [0037](0037-review-workflows.md) | Review workflows | Accepted |
| [0038](0038-releases.md) | Releases | Accepted |
| [0039](0039-versioned-api.md) | The versioned API and its OpenAPI document | Accepted, amended (cleanup step 7) |
| [0040](0040-uploaded-plugins-limits-signatures-blocks.md) | Uploaded plugins: resource caps, signatures, blocks and admin pages | Accepted |
| [0041](0041-headless-tokens-analytics-frontends.md) | Headless use: data tokens, analytics for other sites, blocks as data, more frontends | Accepted |
| [0042](0042-no-own-site-and-framework-packages.md) | Without an own website, and packages per framework | Accepted; its switch is replaced by the Preview address (0047) |
| [0043](0043-headless-core-hosted.md) | A bare, headless core, hosted by RG Digital | Accepted |
| [0044](0044-installed-plugins.md) | Installed plugins: signed with full access, or sandboxed | Accepted |
| [0045](0045-docs-repository.md) | The docs in their own repository | Accepted |
| [0046](0046-release-infrastructure.md) | Releases from RG Digital's own server: package registry, image registry, build runner | Proposed |
| [0047](0047-site-as-a-frontend.md) | SHADE's own site as a frontend, analytics as a plugin | Accepted (rewritten after the architecture review) |
| [0048](0048-layers-and-front-doors.md) | Layers, front doors and the architecture test | Accepted |
| [0049](0049-one-site-address.md) | One place for the site's address, and the API's configuration | Accepted |
| [0050](0050-plugin-sdk-surface.md) | What the plugin SDK gives a plugin | Accepted |
| [0051](0051-references.md) | "Who uses this?" answered by the parts that know (the references registry) | Accepted |
| [0052](0052-field-kinds-and-blocks.md) | Field kinds describe, the engine plans; the blocks field is the block system's | Accepted |
| [0053](0053-plugin-routes-for-signed-in-visitors.md) | Plugin routes for signed-in visitors | Accepted |
| [0054](0054-error-log-and-security-alerts.md) | An error log and security alerts in core | Accepted |
| [0060](0060-typed-node-tree.md) | Pages are a typed node tree (`@shadecms/tree`) | Accepted |
| [0061](0061-expressions-typed-tree.md) | Expressions are a typed tree, never code (`@shadecms/expressions`) | Proposed |
| [0062](0062-styles-and-the-css-compiler.md) | Styles are classes, variables and breakpoints, compiled once (`@shadecms/styles`) | Proposed |
