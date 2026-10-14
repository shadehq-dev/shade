# Decisions

Short records of decisions that shape SHADE, with the reasons and what would make us revisit them.
Read these before proposing a change of direction; add a new record instead of editing an accepted one.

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
| [0011](0011-switchable-plugins.md) | Plugins: one catalog, switched on and off by client admins | Accepted |
| [0012](0012-foundation-services.md) | Foundation services in core | Accepted |
| [0013](0013-data-sources-and-data-blocks.md) | Data sources, data blocks and item templates | Accepted |
| [0014](0014-personal-pages-astro.md) | Personal pages with Astro server islands and on-demand routes | Accepted |
| [0015](0015-multi-language.md) | Multi-language is part of the base | Accepted |
| [0016](0016-better-auth.md) | Better Auth for editors and visitors | Accepted |
| [0017](0017-one-image-every-client.md) | One image for every client, updated from a registry | Accepted |
| [0018](0018-layered-design.md) | Layered design: theme first, client CSS on top | Accepted |
| [0019](0019-dutch-and-european-market.md) | Built for the Dutch and European market | Accepted |
| [0020](0020-email-icons-search.md) | Email (SMTP and Brevo), Lucide icons, Pagefind search | Accepted |
| [0021](0021-posts-and-item-pages.md) | A built-in posts collection; how item pages work | Accepted |
| [0022](0022-s3-with-the-aws-sdk.md) | S3 storage with the official AWS SDK | Accepted |
| [0023](0023-licence-and-ownership.md) | Licence and ownership of SHADE's code | Proposed |
| [0024](0024-rename-to-shade.md) | The project is renamed SHADE | Accepted |
| [0025](0025-plugin-model.md) | The plugin model: one form feature, analytics in core | Accepted |
| [0026](0026-retention.md) | Personal data is deleted after a period per kind | Accepted |
| [0027](0027-consent-banner.md) | A consent banner in core, for plugins | Accepted |
| [0028](0028-vat-in-the-shop.md) | VAT in the shop: prices include VAT, a rate per product | Accepted |
| [0029](0029-eu-vat.md) | EU VAT in the shop: One-Stop-Shop and reverse charge | Accepted |
| [0030](0030-shipping-by-weight.md) | Shipping by weight in the shop | Accepted |
| [0031](0031-plugin-sdk-and-one-shape.md) | A plugin SDK, and core features in the same shape as plugins | Accepted; point 3 dropped, point 6 changed by 0033 |
| [0032](0032-headless-use.md) | Headless use: any framework, and without a site | Proposed |
| [0033](0033-api-app.md) | The API as its own app, laid out like Laravel | Accepted |
| [0034](0034-uploaded-plugins.md) | Uploaded plugins: the sandbox, the file and the consent | Accepted |
| [0035](0035-scheduled-publishing.md) | Scheduled publishing | Accepted |
| [0036](0036-custom-roles.md) | Custom roles | Accepted |
| [0037](0037-review-workflows.md) | Review workflows | Accepted |
| [0038](0038-releases.md) | Releases | Accepted |
| [0039](0039-versioned-api.md) | The versioned API and its OpenAPI document | Accepted |
| [0040](0040-uploaded-plugins-limits-signatures-blocks.md) | Uploaded plugins: resource caps, signatures, blocks and admin pages | Accepted |
| [0041](0041-headless-tokens-analytics-frontends.md) | Headless use: data tokens, analytics for other sites, blocks as data, more frontends | Proposed |
| [0042](0042-no-own-site-and-framework-packages.md) | Without an own website, and packages per framework | Proposed |
