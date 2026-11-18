# Decisions

Short records of the decisions that shape SHADE: what was decided, why, what was turned down, how it is defended,
and what would make us look again. Read the ones that touch a change before making it. A change of direction is a
new record.

## Start here
SHADE runs underneath client systems. It gives every project the same base: sign-in for the team and for users,
permissions, the admin, a versioned API, collections and media, the audit and error logs, privacy and security. Each
project adds the official plugins it needs, a plugin of its own and a frontend of its own. Website editing is one of
those plugins, and it is optional.

SHADE is self-hosted. An instance is one business: SHADE's one image (or the flake), Postgres and Redis of its own.
SHADE needs no outside service to run, and a client can always leave with everything needed to run it. The principles
are listed in one place, [0001](0001-what-shade-is.md) point 11.

Read these first:
- [0001](0001-what-shade-is.md): what SHADE is, who it is for, and the words used for it.
- [0002](0002-an-instance-anywhere-docker-runs.md): an instance, its container roles, and how it is updated.
- [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md): what goes in Postgres and what in Redis.
- [0004](0004-the-code-and-the-api.md): how the code is laid out, and the API.
- [0007](0007-trusted-and-untrusted-plugins.md): how plugins arrive and how far they are trusted.
- [0049](0049-what-belongs-in-core.md): what belongs in core; new core work follows its batches.

Some points describe direction that is not built yet. They say so plainly with "(to be built)" or "(when a client
asks)", in the decision and in the threat model; "Not built yet" below lists them.

The words the records use were settled with Dimitri on 21 October 2026: the team and users, trusted and untrusted
plugins, capabilities, manifest parts, schedules, processes, the content API, rebuilds and builds, the kernel and its
layers. The glossary lists each with its Dutch admin word and what it replaces (shade-docs
`content/1.start/3.glossary.md`). The naming pull requests renamed the code to match
([0004](0004-the-code-and-the-api.md) point 18 lists the earlier names; until 0.1.0 none is kept because it is stored, [0002](0002-an-instance-anywhere-docker-runs.md) point 6). The records' file
names keep the words they were written with.

## The records
Each record is accepted. Its Status line says what of it is built; in the body, a point that is not built starts
with "(to be built)" or "(when a client asks)".

### What SHADE is

| Record | Title | Built |
| --- | --- | --- |
| [0001](0001-what-shade-is.md) | What SHADE is, and how it is described | Built |

### Instances and their data

| Record | Title | Built |
| --- | --- | --- |
| [0002](0002-an-instance-anywhere-docker-runs.md) | An instance: one business, one image, Postgres and Redis, and how it is run | Built, except update waves, the release script, read replicas, parts of graceful shutdown; several instances when a client asks; the host of client code built, not yet released |
| [0052](0052-native-on-nixos.md) | Native on NixOS: a flake beside the image, experimental in 0.1 | Accepted (15 November 2026); not built yet |
| [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) | Postgres holds every record, Redis only work in flight: the queue, backups and exports | Built, except importing an export or from WordPress |

### The code and the API

| Record | Title | Built |
| --- | --- | --- |
| [0004](0004-the-code-and-the-api.md) | The code: TypeScript, one core by feature, layers, features as locked boxes, and the API app | Built, except a rebuild request when a feature the site uses is switched off, counting a feature's errors and serving the admin apart |
| [0049](0049-what-belongs-in-core.md) | What belongs in core: the content model, its guarantees, the plugin platform and safe primitives | Accepted (15 November 2026); not built yet, applied batch by batch |
| [0055](0055-the-business-layer.md) | The business layer: facts several product plugins must agree on, kept once by core | Accepted (18 November 2026); contacts and money built, the rest built in phase E |

### Content and publishing

| Record | Title | Built |
| --- | --- | --- |
| [0005](0005-collections-fields-languages-and-media.md) | Collections, field kinds, languages, media, data sources and search | Built, except the forms plugin, live data sources and parts of search |
| [0012](0012-drafts-schedules-reviews-and-releases.md) | Drafts, scheduled publish, reviews and releases | Built |

### The team, users, privacy and security

| Record | Title | Built |
| --- | --- | --- |
| [0006](0006-accounts-roles-and-permissions.md) | The team and users: sign-in, roles and permissions; Better Auth within bounds; the system actor | Built |
| [0011](0011-visitors-routes-and-groups.md) | Users: accounts on the frontends, their roles, plugin routes and sockets | Built, except the islands' sockets |
| [0018](0018-privacy-and-the-european-market.md) | Privacy and the European market | Built, except the bookkeeping connector and its switch for commerce's invoices |
| [0050](0050-one-permission-model.md) | One permission model: principals, roles of grants, ceilings by action class | Accepted (15 November 2026); built (P1b, 17 November 2026) |
| [0054](0054-organisations-group-accounts.md) | Organisations group accounts: a small core part, one scope kind, never tenancy | Accepted (17 November 2026); to be built after phase C (M4) |
| [0019](0019-errors-alerts-and-security-testing.md) | Errors, logs, alerts, outside services and security testing | Built, except scans of a staging instance, the release gates and some log settings |

### Plugins

| Record | Title | Built |
| --- | --- | --- |
| [0007](0007-trusted-and-untrusted-plugins.md) | Plugins are trusted or untrusted | Built |
| [0008](0008-one-capabilities-declaration.md) | One capabilities declaration, what untrusted plugins get, and plugins act as themselves | Built |
| [0009](0009-the-sdk-contract-and-where-plugins-appear.md) | The plugin SDK: its contract, what it offers, where plugins appear, and the dashboard | Built |
| [0010](0010-services-shade-gives-plugins.md) | Capabilities SHADE gives plugins | Built, except the forms plugin, live updates for the team and untrusted listeners |
| [0051](0051-one-event-bus.md) | One event bus: events written in the transaction, two kinds of delivery, everything else an adapter | Accepted (15 November 2026); built (P2b, 16 November 2026); forms and payments adapters with their plugins |
| [0053](0053-plugins-stay-apart-and-connect.md) | Official plugins stay apart and connect through four ways, with one contact core keeps | Accepted (17 November 2026); point 6, the contact, built (C12b, 18 November 2026); the rest to be built with phase C and E (D8, E2, E3) |

### Frontends and the website editor

| Record | Title | Built |
| --- | --- | --- |
| [0013](0013-website-editing-is-an-official-plugin.md) | Website editing is an official plugin | Built, except publishing to npm and the WordPress importer's entry |
| [0014](0014-pages-are-a-typed-node-tree.md) | Pages are a typed node tree; expressions are data, never code | Built |
| [0015](0015-styles-and-interactions.md) | Styles and interactions are typed data, compiled once | Built, except copying a page |
| [0016](0016-accessibility-blocks-only-wcag-failures.md) | Accessibility is checked on the tree; only WCAG failures block publishing | Built, except warnings for content that starts hidden |
| [0017](0017-frontends-and-the-rendering-core.md) | Frontends: any framework, one rendering core, and their caches | Built, except Caddy's `CDN-Cache-Control` and forms from the forms plugin |
| [0021](0021-editing-over-the-real-frontend.md) | Editing over the real frontend | Built, except canvas helpers for frameworks other than Astro |
| [0022](0022-what-each-editor-role-may-change.md) | What each editor role may change | Built |

### Releases and the project

| Record | Title | Built |
| --- | --- | --- |
| [0020](0020-releases-licence-and-names.md) | Releases, docs, licence, names and the frontend kit's repository | Built, except the release job and the frontend kit's repository |

### Not built yet
Decided, and waiting for what each names:
- **Before the first release or with it**: the release job ([0020](0020-releases-licence-and-names.md) point 1), publishing the
  website plugin's package ([0013](0013-website-editing-is-an-official-plugin.md) point 20) and the scans and release gates of security testing
  ([0019](0019-errors-alerts-and-security-testing.md) points 9 and 10).
- **Batch by batch, before new core work**: what belongs in core ([0049](0049-what-belongs-in-core.md) points 7 to 9);
  its batches also amend the records it names (forms out of core; side containers dropped and `live` renamed, both done),
  and build the primitives before the release (point 2), among them schedules for untrusted plugins
  ([0008](0008-one-capabilities-declaration.md) point 11, built 17 November 2026), a plugin's user profile table and default roles
  ([0011](0011-visitors-routes-and-groups.md) points 6 and 11, built 18 November 2026) and the islands' sockets
  ([0011](0011-visitors-routes-and-groups.md) point 21.6).
- **After the first publish**: the frontend kit in its own repository ([0020](0020-releases-licence-and-names.md) point 5).
- **With phase C and the moves of phase E**: how official plugins connect, and one contact per person
  ([0053](0053-plugins-stay-apart-and-connect.md)).
- **After phase C, its own batch (M4)**: organisations ([0054](0054-organisations-group-accounts.md)).
- **In phase E, part by part**: the business layer ([0055](0055-the-business-layer.md)): locations, time rules,
  holds, tax, numbering, codes and signed links, fiscal records, the lifecycle guard and terms acceptance, and
  calendars split between it and appointments.
- **With its first user**: the forms plugin ([0010](0010-services-shade-gives-plugins.md) point 9).
- **When a client asks**: importing an export and importing from WordPress ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) points 11.7 to
  11.11), one client on several instances ([0002](0002-an-instance-anywhere-docker-runs.md) point 18), read replicas
  ([0002](0002-an-instance-anywhere-docker-runs.md) point 13).

Each record's Status line lists the smaller parts still open.

Each record starts as Proposed. Dimitri accepts each one; its Status line then reads `**Status: Accepted**` with the
date.

## How records change
- **A proposed record may be edited** until it is accepted.
- **Until 0.1.0 is released, an accepted record may be amended in place** when Dimitri settles a change: the body is
  edited to state the decision as it now stands, and a dated line in the *History* list at its end says what changed,
  without the detail the body now holds. Nothing is live before then, so one current text beats a chain of records (the same reason SDK names change
  directly, [0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
- **After that, an accepted record is not rewritten.** It changes only through a new record. The only edits allowed to
  it are metadata:
  - **its Status line**, directly under the title, in one of these forms, with any date or context sentence after
    it: `**Status: Accepted**`, `**Status: Accepted, amended by [NNNN](…)**`,
    `**Status: Replaced in part by [NNNN](…) (point N)**`, `**Status: Replaced by [NNNN](…)**`,
    `**Status: Proposed**`, `**Status: Rejected**`;
  - **a short *Amended by* or *Replaced by* note** listing which points changed, with links;
  - **a short *Since then* note**, with its date, listing paths, names and routes that moved, without editing the
    body.
- A new record takes the next free number from 0049 (the next is 0056); 0023 to 0048 were folded on 13 November 2026 and are not used
  again. Each record follows the same shape: the title; the Status line with its date, what of it is built and what it
  consolidates or took in; then *Context*, *Decision* (numbered points; a point folded from another record has its
  points as sub-points, cited as "0003 point 9.4"), *Rejected alternatives*, *Threat model* (each row naming the real
  test that proves it, or "To be built"), *Consequences*, *Revisit when* and *History* (one dated line per change). A
  few records keep a section of their own, such as "What this is not".
- Records follow the wording rule of [0001](0001-what-shade-is.md): no category word for SHADE, "self-hosted" in its
  own sentence, the full name at most once per page, plain words and short sentences.

## Folded on 13 November 2026
On 13 November 2026 the records after 0022 were folded into the records above, each as one new point with its own
points as sub-points (0035 point 4 is now 0003 point 9.4). Their numbers are not used again. Git keeps their files
(`git log --diff-filter=D -- docs/decisions/<file>` in the `shade` repository).

| Was | Title | Now |
| --- | --- | --- |
| 0023 | Schedules for untrusted plugins | [0008](0008-one-capabilities-declaration.md) point 11 |
| 0024 | A host for client code | [0002](0002-an-instance-anywhere-docker-runs.md) point 14 |
| 0025 | Events between plugins | [0010](0010-services-shade-gives-plugins.md) point 27 |
| 0026 | Later work on one queue | [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 8 |
| 0027 | A system actor | [0006](0006-accounts-roles-and-permissions.md) point 14 |
| 0028 | More capabilities for untrusted plugins | [0008](0008-one-capabilities-declaration.md) point 12 |
| 0029 | Error messages by key | [0004](0004-the-code-and-the-api.md) point 19 |
| 0030 | Long-lived connections for plugin processes | [0010](0010-services-shade-gives-plugins.md) point 28 |
| 0031 | Two-way connections with visitors | [0011](0011-visitors-routes-and-groups.md) point 21 |
| 0032 | Features as locked boxes | [0004](0004-the-code-and-the-api.md) point 20 |
| 0033 | Logs, traces and metrics | [0019](0019-errors-alerts-and-security-testing.md) point 11 |
| 0034 | Readiness and graceful shutdown | [0002](0002-an-instance-anywhere-docker-runs.md) point 15 |
| 0035 | Backups with a tested restore | [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 9 |
| 0036 | Full-text search in Postgres | [0005](0005-collections-fields-languages-and-media.md) point 12 |
| 0037 | Our own S3 client | [0005](0005-collections-fields-languages-and-media.md) point 13 |
| 0038 | Dashboard modules | [0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 22 |
| 0039 | The frontend kit in its own repository | [0020](0020-releases-licence-and-names.md) point 5 |
| 0040 | Downloading a backup from the admin | [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 10 |
| 0041 | Maintenance mode | [0002](0002-an-instance-anywhere-docker-runs.md) point 16 |
| 0042 | Purging frontends' HTTP caches on publish | [0017](0017-frontends-and-the-rendering-core.md) point 11 |
| 0043 | Bounces and complaints for SHADE's email | [0010](0010-services-shade-gives-plugins.md) point 29 |
| 0044 | Exporting an instance, and importing from WordPress | [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 11 |
| 0045 | Usage limits per instance | [0002](0002-an-instance-anywhere-docker-runs.md) point 17 |
| 0046 | Exporting the audit log | [0019](0019-errors-alerts-and-security-testing.md) point 12 |
| 0047 | Circuit breakers for outside services | [0019](0019-errors-alerts-and-security-testing.md) point 13 |
| 0048 | One client, several instances | [0002](0002-an-instance-anywhere-docker-runs.md) point 18 |

## Earlier records
The 71 earlier records (old 0001 to old 0074; old 0066 to old 0068 were reserved and never written) were replaced on 20
October 2026 by records 0001 to 0020 above, which carry every rule, limit, reason, rejected alternative and threat-model row
that still holds. The old files are deleted from this folder. Git keeps them: the last commit that had them is
`2d9e7ac7` (`git show 2d9e7ac7:docs/decisions/<file>` in the `shade` repository). Where an old record conflicted with
the direction of 20 October 2026, the new record states the direction and says what changed.

| Old | Title | Now in |
| --- | --- | --- |
| 0001 | The backend stays TypeScript (Node) | [0004](0004-the-code-and-the-api.md) |
| 0002 | Standalone API with `admin` and `public` roles | [0004](0004-the-code-and-the-api.md) (roles also in [0002](0002-an-instance-anywhere-docker-runs.md)) |
| 0003 | Collections compile to real SQL tables | [0005](0005-collections-fields-languages-and-media.md) |
| 0004 | Visitors only ever get static files | [0017](0017-frontends-and-the-rendering-core.md) |
| 0005 | One server per client | [0002](0002-an-instance-anywhere-docker-runs.md) |
| 0006 | Payments through a hosted checkout | [0010](0010-services-shade-gives-plugins.md) |
| 0007 | A Go backend was tried and rejected | [0004](0004-the-code-and-the-api.md) |
| 0008 | No separate Globals: the layout is edited in the visual builder | [0013](0013-website-editing-is-an-official-plugin.md) |
| 0009 | One `shade` package, organised by feature | [0004](0004-the-code-and-the-api.md) |
| 0010 | Admin and API in one app | [0004](0004-the-code-and-the-api.md) (roles and memory also in [0002](0002-an-instance-anywhere-docker-runs.md)) |
| 0011 | Plugins: one catalog, switched on and off by client admins | [0007](0007-trusted-and-untrusted-plugins.md) (polling replaced by Redis messaging in [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)) |
| 0012 | Foundation services in core | [0010](0010-services-shade-gives-plugins.md) (redirects in [0013](0013-website-editing-is-an-official-plugin.md), analytics in [0018](0018-privacy-and-the-european-market.md), search in [0017](0017-frontends-and-the-rendering-core.md)) |
| 0013 | Data sources, data blocks and item templates | [0005](0005-collections-fields-languages-and-media.md) (item templates in [0013](0013-website-editing-is-an-official-plugin.md), Each nodes in [0014](0014-pages-are-a-typed-node-tree.md)) |
| 0014 | Personal pages with Astro server islands and on-demand routes | [0017](0017-frontends-and-the-rendering-core.md) (visitor sessions in [0011](0011-visitors-routes-and-groups.md)) |
| 0015 | Multi-language is part of the base | [0005](0005-collections-fields-languages-and-media.md) |
| 0016 | Better Auth for editors and visitors | [0006](0006-accounts-roles-and-permissions.md) (visitor half also in [0011](0011-visitors-routes-and-groups.md)) |
| 0017 | One image for every client, updated from a registry | [0002](0002-an-instance-anywhere-docker-runs.md) (release tags also in [0020](0020-releases-licence-and-names.md)) |
| 0018 | Layered design: theme first, client CSS on top | [0015](0015-styles-and-interactions.md) (custom CSS field in [0013](0013-website-editing-is-an-official-plugin.md)) |
| 0019 | Built for the Dutch and European market | [0018](0018-privacy-and-the-european-market.md) (accessibility in [0016](0016-accessibility-blocks-only-wcag-failures.md)) |
| 0020 | Email, icons and site search | [0010](0010-services-shade-gives-plugins.md) (icons and search in [0017](0017-frontends-and-the-rendering-core.md)) |
| 0021 | Posts, and how item pages work | [0013](0013-website-editing-is-an-official-plugin.md) |
| 0022 | S3 storage with the official AWS SDK | [0005](0005-collections-fields-languages-and-media.md) |
| 0023 | Licence and ownership of SHADE's code | [0020](0020-releases-licence-and-names.md) |
| 0024 | The project is renamed SHADE | [0020](0020-releases-licence-and-names.md) |
| 0025 | The plugin model: one form feature, analytics in core | [0010](0010-services-shade-gives-plugins.md) (analytics part in [0018](0018-privacy-and-the-european-market.md)) |
| 0026 | Retention: personal data is deleted after a period | [0018](0018-privacy-and-the-european-market.md) |
| 0027 | A consent banner in core, for plugins | [0018](0018-privacy-and-the-european-market.md) |
| 0028 | VAT in the shop: prices include VAT, a rate per product | [0018](0018-privacy-and-the-european-market.md) |
| 0029 | EU VAT in the shop: One-Stop-Shop and reverse charge | [0018](0018-privacy-and-the-european-market.md) |
| 0030 | Shipping by weight in the shop | [0018](0018-privacy-and-the-european-market.md) |
| 0031 | A plugin SDK, and core features in the same shape as plugins | [0007](0007-trusted-and-untrusted-plugins.md) (SDK in [0009](0009-the-sdk-contract-and-where-plugins-appear.md), MCP and admin name in [0004](0004-the-code-and-the-api.md)) |
| 0032 | Headless use: any framework, and without a site | [0017](0017-frontends-and-the-rendering-core.md) (what SHADE is in [0001](0001-what-shade-is.md)) |
| 0033 | The API as its own app, laid out like Laravel | [0004](0004-the-code-and-the-api.md) |
| 0034 | Uploaded plugins: the sandbox, the file and the consent | [0007](0007-trusted-and-untrusted-plugins.md) (capabilities and consent in [0008](0008-one-capabilities-declaration.md)) |
| 0035 | Scheduled publishing | [0012](0012-drafts-schedules-reviews-and-releases.md) |
| 0036 | Custom roles | [0006](0006-accounts-roles-and-permissions.md) |
| 0037 | Review workflows | [0012](0012-drafts-schedules-reviews-and-releases.md) |
| 0038 | Releases | [0012](0012-drafts-schedules-reviews-and-releases.md) |
| 0039 | The versioned API and its OpenAPI document | [0004](0004-the-code-and-the-api.md) |
| 0040 | Uploaded plugins: resource caps, signatures, blocks and admin pages | [0007](0007-trusted-and-untrusted-plugins.md) |
| 0041 | Headless use: data tokens, analytics for other sites, blocks as data, more frontends | [0017](0017-frontends-and-the-rendering-core.md) (data tokens also in [0006](0006-accounts-roles-and-permissions.md), analytics in [0018](0018-privacy-and-the-european-market.md)) |
| 0042 | Without an own website, and packages per framework | [0017](0017-frontends-and-the-rendering-core.md) (section 1 in [0013](0013-website-editing-is-an-official-plugin.md)) |
| 0043 | A bare, headless core, hosted by RG Digital | [0001](0001-what-shade-is.md) (hosting in [0002](0002-an-instance-anywhere-docker-runs.md), Postgres in [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md)) |
| 0044 | Installed plugins: signed with full access, or sandboxed | [0007](0007-trusted-and-untrusted-plugins.md) |
| 0045 | The docs in their own repository | [0020](0020-releases-licence-and-names.md) |
| 0046 | Releases from RG Digital's own server: package registry, image registry, build runner | [0020](0020-releases-licence-and-names.md) (replaced: npm, GHCR, GitHub runners) |
| 0047 | SHADE's own site as a frontend, analytics as a plugin | [0013](0013-website-editing-is-an-official-plugin.md) (site out and packages in [0017](0017-frontends-and-the-rendering-core.md), analytics plan in [0018](0018-privacy-and-the-european-market.md)) |
| 0048 | Layers, front doors and the architecture test | [0004](0004-the-code-and-the-api.md) |
| 0049 | One place for the site's address, and the API's configuration | [0017](0017-frontends-and-the-rendering-core.md) (`config.ts` rule in [0004](0004-the-code-and-the-api.md)) |
| 0050 | What the plugin SDK gives a plugin | [0009](0009-the-sdk-contract-and-where-plugins-appear.md) |
| 0051 | "Who uses this?" answered by the parts that know | [0004](0004-the-code-and-the-api.md) |
| 0052 | Field kinds describe, the engine plans; the blocks field is the block system's | [0005](0005-collections-fields-languages-and-media.md) |
| 0053 | Plugin routes for signed-in visitors | [0011](0011-visitors-routes-and-groups.md) (abilities and consent in [0008](0008-one-capabilities-declaration.md)) |
| 0054 | An error log and security alerts in core | [0019](0019-errors-alerts-and-security-testing.md) |
| 0055 | Plugins act as themselves, with permissions they declare | [0008](0008-one-capabilities-declaration.md) (form submissions in [0010](0010-services-shade-gives-plugins.md); adds the `deploy.request` finding) |
| 0056 | Where plugins appear in the admin | [0009](0009-the-sdk-contract-and-where-plugins-appear.md) (browser reports in [0019](0019-errors-alerts-and-security-testing.md)) |
| 0057 | The SDK's promise to plugin authors | [0009](0009-the-sdk-contract-and-where-plugins-appear.md) (publishing in [0020](0020-releases-licence-and-names.md)) |
| 0058 | Core keeps the node tree; components are data | [0014](0014-pages-are-a-typed-node-tree.md) |
| 0059 | Website editing is an official plugin | [0013](0013-website-editing-is-an-official-plugin.md) |
| 0060 | Pages are a typed node tree | [0014](0014-pages-are-a-typed-node-tree.md) |
| 0061 | Expressions are a typed tree, never code | [0014](0014-pages-are-a-typed-node-tree.md) |
| 0062 | Styles are classes, variables and breakpoints, compiled once | [0015](0015-styles-and-interactions.md) |
| 0063 | One rendering core; the packages own routing, SEO, images and accessible widgets | [0017](0017-frontends-and-the-rendering-core.md) |
| 0064 | Interactions are data, run by one small runtime | [0015](0015-styles-and-interactions.md) |
| 0065 | Accessibility is checked on the tree and blocks publishing | [0016](0016-accessibility-blocks-only-wcag-failures.md) |
| 0066–0068 | Reserved for the editor's own decisions (C1, C5, C6); never written | C1 is [0021](0021-editing-over-the-real-frontend.md) and C6 is [0022](0022-what-each-editor-role-may-change.md); C5 needed no record of its own ([0013](0013-website-editing-is-an-official-plugin.md)) |
| 0069 | Better Auth kept within bounds | [0006](0006-accounts-roles-and-permissions.md) |
| 0070 | Visitor groups, declared by plugins and enforced by core | [0011](0011-visitors-routes-and-groups.md) |
| 0071 | Security testing built into SHADE and its releases | [0019](0019-errors-alerts-and-security-testing.md) (point 8 replaced: internal testing, no paid pentest) |
| 0072 | The accessibility check blocks only WCAG failures | [0016](0016-accessibility-blocks-only-wcag-failures.md) |
| 0073 | Public from the start, with AGPL-3.0 as the future licence | [0020](0020-releases-licence-and-names.md) |
| 0074 | SHADE's names: shadehq.dev, @shadestack, shadehq-dev | [0020](0020-releases-licence-and-names.md) |
