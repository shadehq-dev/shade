# Decisions

Short records of the decisions that shape SHADE: what was decided, why, what was turned down, how it is defended,
and what would make us look again. Read the ones that touch a change before making it; a change of direction is a new
record. Where to start, and the principles in one list, are in [0001](0001-what-shade-is.md).

## The records
Each record is accepted. Its Status line says what of it is built; in the body, a point that is not built starts with
"(to be built)" or "(when a client asks)". The frontend kit's folders (`packages/` but `svg`, and `starters/`) have been
in `shadehq-dev/shade-frontend` since 24 November 2026 ([0016](0016-frontends-and-the-rendering-core.md) point 12): records name them by their paths
there. An official plugin's own decisions are in its repository's `docs/decisions`, cited as `<plugin>:NNNN point N`.

| Record | Title | Status | In one line |
| --- | --- | --- | --- |
| [0001](0001-what-shade-is.md) | What SHADE is, and an open project for the business | Built, except a default-empty trusted key pinned by a test and a check for the old framing | SHADE is the base businesses and organisations run their own systems on, an open project free to host; the wording rule, the voice; the principles in one list |
| [0002](0002-what-belongs-in-core.md) | What belongs in core: the platform, its primitives and the business layer | Built, except the bookkeeping connector | Product features are plugins; core keeps the content model, its guarantees, the plugin platform, safe primitives and the business layer |
| [0003](0003-the-code-and-the-api.md) | The code: TypeScript, one core by feature, kernel and modules, locked boxes and the API app | Built, except a rebuild request when a feature the site uses is switched off, counting a feature's errors and serving the admin apart | The kernel, the modules and front doors held by a test; each feature owns its tables; the versioned API |
| [0004](0004-an-instance.md) | An instance: one business, one image, Postgres and Redis, and how it runs | Built, except update waves, the release script, read replicas, parts of graceful shutdown; several instances when a client asks | One instance is one business; container roles, updates, limits, maintenance mode, secrets generated on the first start, the owner's account on the first visit |
| [0005](0005-releases-docs-and-the-native-flake.md) | Releases, docs and the native flake | Built, except the release job (from GitHub Actions, after going public); native on NixOS built, experimental | npm and GHCR releases; the docs beside the code; the same release run natively from a flake |
| [0006](0006-programs-and-shade-desk.md) | Programs beside an instance, and Shade Desk | Built; the host of client code not yet released | No side containers; programs beside an instance run client code; Shade Desk is a developer tool |
| [0007](0007-postgres-and-redis.md) | Postgres holds every record, Redis only work in flight: the queue, backups and exports | Built, except importing an export or from WordPress | What lives where; the queue; backups with a tested restore; the readable export |
| [0008](0008-content.md) | Content: collections, fields, languages, media, drafts and versions | Built, except live data sources and parts of search | Collections compile to real tables; languages in the base; media and S3; search in Postgres; drafts and versions |
| [0009](0009-signing-in.md) | Signing in: the team, accounts and organisations | Built | The team signs in to the admin, accounts on the frontends; Better Auth within reviewed bounds; organisations group accounts |
| [0010](0010-permissions.md) | Permissions: principals, roles of grants, ceilings and account roles | Built, except the entries condition on modules' own actions | Every principal holds grants through roles, capped by its action classes; custom roles, tokens, account roles |
| [0011](0011-trusted-and-untrusted-modules.md) | Modules are trusted or untrusted, and declare what they do | Built, except the module catalogue in a release | Every module installed; trusted by signature or approval, or untrusted in the sandbox; one capabilities declaration drives consent and checks |
| [0012](0012-the-module-sdk-and-how-modules-connect.md) | The module SDK, where modules appear, and how modules connect | Built, except panels across modules, MCP tools for the modules without them and two headless helpers, each with its first user | The SDK's names are a contract; where modules appear; official modules stay apart and connect four ways, with one contact core keeps |
| [0013](0013-capabilities-shade-gives-modules.md) | Capabilities SHADE gives modules, and channels | Built | Email, payments, forms, the queue, processes, webhooks, notify, files, channels and the rest modules build on |
| [0014](0014-one-event-bus-and-realtime.md) | One event bus, and realtime | Built, except live updates for the team, untrusted listeners and the islands' sockets | Events written in the transaction, three kinds of delivery (the third in the transaction, for the audit record since RS4b); realtime updates and sockets |
| [0015](0015-pages-are-typed-data.md) | Pages are typed data: the node tree, styles, interactions and the accessibility check | Built, except warnings for content that starts hidden | A versioned tree of typed nodes; classes, variables and interactions as data; the accessibility check before publishing |
| [0016](0016-frontends-and-the-rendering-core.md) | Frontends: any framework, one rendering core, their caches and the kit | Built, except Caddy's `CDN-Cache-Control` | One rendering core held to a conformance suite; server islands; purging on publish; the kit's repository |
| [0017](0017-privacy-and-the-european-market.md) | Privacy and the European market | Built | Dutch and English; personal data registered, kept for a period and erasable; consent; VAT; outside services in the EU |
| [0018](0018-errors-alerts-and-security-testing.md) | Errors, logs, alerts, outside services and security testing | Built, except scans of a staging instance and some log settings | An error log and alerts in core; logs, traces and metrics for the operator; breakers; security testing |
| [0019](0019-kernel-modules-and-flavours.md) | A small kernel, first-party modules and flavours | Accepted (2 December 2026; point 15 on 3 December 2026), built in steps (point 3.1's move of contacts, the module manifests with the architecture test, and the jobs in the kernel are built) | A small kernel, everything else in core a module in a minimal image, official plugins signed by a release key and installed from a signed catalogue, flavours as signed manifests, a scoped data handle with row-level security, Redis optional, and one concept, the module, keyed on source, required and trust |

## Not built yet
Decided, and waiting for what each names:
- **Before the first release or with it**: the release job ([0005](0005-releases-docs-and-the-native-flake.md) point 1), publishing the
  website plugin's package (in its own records) and the staging scans and the penetration test of security testing
  ([0018](0018-errors-alerts-and-security-testing.md) points 9 and 10).
- **With each plugin's first use**: the islands' sockets ([0014](0014-one-event-bus-and-realtime.md) point 15.6),
  panels across plugins, MCP tools for the plugins without them, and commerce's order status and appointments'
  booking as headless helpers ([0012](0012-the-module-sdk-and-how-modules-connect.md) points 27, 28 and 29).
- **Once CI runs**: the native install's checks on every change ([0005](0005-releases-docs-and-the-native-flake.md) point 8); they pass today, run by hand.
- **In steps, before 0.1.0**: the restructure into a small kernel, first-party modules and flavours
  ([0019](0019-kernel-modules-and-flavours.md)); its Postgres drivers come after 0.1.0 unless measured close to Valkey.
- **When a client asks**: importing an export and importing from WordPress ([0007](0007-postgres-and-redis.md) points 11.7 to
  11.11), one client on several instances ([0004](0004-an-instance.md) point 16), read replicas
  ([0004](0004-an-instance.md) point 12).

Each record's Status line lists the smaller parts still open.

## How records change
- **A proposed record may be edited** until it is accepted. Each record starts as Proposed; Dimitri accepts it, and its
  Status line then reads `**Status: Accepted**` with the date.
- **Until 0.1.0 is released, an accepted record may be amended in place** when Dimitri settles a change: the body is
  edited to state the decision as it now stands, and one dated line says what changed, without the detail the body now
  holds. In a record in the short shape the line goes in its appendix, `history/NNNN.md`; in one not yet brought to it
  (F5c), in the *History* list at its end. Nothing is live before then, so one current text beats a chain of records
  (the same reason SDK names change directly, [0012](0012-the-module-sdk-and-how-modules-connect.md)).
- **After that, an accepted record is not rewritten.** It changes only through a new record. The only edits allowed to
  it are metadata:
  - **its Status line**, directly under the title, in one of these forms, with any date or context sentence after
    it: `**Status: Accepted**`, `**Status: Accepted, amended by [NNNN](…)**`,
    `**Status: Replaced in part by [NNNN](…) (point N)**`, `**Status: Replaced by [NNNN](…)**`,
    `**Status: Proposed**`, `**Status: Rejected**`;
  - **a short *Amended by* or *Replaced by* note** listing which points changed, with links;
  - **a short *Since then* note**, with its date, listing paths, names and routes that moved, without editing the
    body.
- **The short shape** (F5, 18 November 2026; [0018](0018-errors-alerts-and-security-testing.md) was the first, and every
  new record is written in it):
  1. the title, the decision in a few words;
  2. the **Status** line: its date, what of it is built and where (the features' `README.md`), what it consolidates or
     amends, and `Changes: [history](history/NNNN.md)`;
  3. **What it decides**: numbered points, each one to five lines, the rule and why. No file lists, routes, tables or
     constant names: those are the README's, beside the code. Keep the number that matters ("five a day"), not the
     constant's name. A point that holds several rules has numbered sub-points, cited as "0018 point 13.4". A record
     may open with a short *Context* (a paragraph or two) when the why spans several points;
  4. **Rejected alternatives**, each with why not;
  5. **Threat model**: each row names the real test that proves it, or "To be built";
  6. **Revisit when**.

  A record is 150 to 250 lines. One that cannot get there is split by subject only when its points are a subject of
  their own, never to start the numbering again.
- **Point numbers stay.** A point may shrink to one line or say "see the README", but keeps its number, and so do the
  sub-points anything cites. `node scripts/decisions.mjs` fails when a file in `shade`, the docs, the site or a plugin
  cites a point its record no longer has (`scripts/decision-points.mjs`).
- **Numbers.** On 26 November 2026 the records were renumbered from 0001 (the table below maps every earlier
  number and point). The next record is 0020, and there are at most 20: a 21st means folding two first. A number is
  never used again. Dated plans, git history and the records' history appendices use the numbers of their day.
- Records follow the wording rule of [0001](0001-what-shade-is.md): no category word for SHADE, "self-hosted" in its
  own sentence, the full name at most once per page, plain words and short sentences.

## Superseded

### Renumbered on 26 November 2026
On 26 November 2026 the 31 records of that day (0001 to 0022, and 0049 to 0057) were folded into the 18 records above and
the official plugins' own records, and numbered again from 0001. Each point moved unchanged, keeping its sub-points;
only its top-level number changed. An earlier number in a dated plan, a commit or a record's history means the record
of this table, not the record that has the number now. Git keeps the earlier files (`git log --diff-filter=D --
docs/decisions/<file>` in the `shade` repository). On 27 November 2026 the plugin-specific sub-points of four points
moved again, into the payments, forms, analytics and commerce plugins' own records, numbered from 1; the table names
them.

| Was | Title | Now |
| --- | --- | --- |
| 0001 | What SHADE is, and how it is described | points 1 to 11: [0001](0001-what-shade-is.md) points 1 to 11 |
| 0002 | An instance: one business, one image, Postgres and Redis, and how it is run | points 1 to 8: [0004](0004-an-instance.md) points 1 to 8; point 9: [0006](0006-programs-and-shade-desk.md) point 1; points 10 to 13: [0004](0004-an-instance.md) points 9 to 12; point 14: [0006](0006-programs-and-shade-desk.md) point 2; points 15 to 18: [0004](0004-an-instance.md) points 13 to 16 |
| 0003 | Postgres holds every record, Redis only work in flight: the queue, backups and exports | points 1 to 13: [0007](0007-postgres-and-redis.md) points 1 to 13 |
| 0004 | The code: TypeScript, one core by feature, layers, features as locked boxes, and the API app | points 1 to 20: [0003](0003-the-code-and-the-api.md) points 1 to 20 |
| 0005 | Collections, field kinds, languages, media, data sources and search | points 1 to 15: [0008](0008-content.md) points 1 to 15 |
| 0006 | The team and users: sign-in, roles and permissions; Better Auth within bounds; the system actor | points 1 to 9: [0009](0009-signing-in.md) points 1 to 9; points 10 to 17: [0010](0010-permissions.md) points 12 to 19; point 18: [0009](0009-signing-in.md) point 10 |
| 0007 | Plugins are trusted or untrusted | points 1 to 10: [0011](0011-trusted-and-untrusted-modules.md) points 1 to 10 |
| 0008 | One capabilities declaration, what untrusted plugins get, and plugins act as themselves | points 1 to 8: [0011](0011-trusted-and-untrusted-modules.md) points 11 to 18; point 9: [0014](0014-one-event-bus-and-realtime.md) point 14; points 10 to 12: [0011](0011-trusted-and-untrusted-modules.md) points 19 to 21 |
| 0009 | The plugin SDK: its contract, what it offers, where plugins appear, and the dashboard | points 1 to 22: [0012](0012-the-module-sdk-and-how-modules-connect.md) points 1 to 22 |
| 0010 | Capabilities SHADE gives plugins | points 1 to 3: [0002](0002-what-belongs-in-core.md) points 12 to 14; points 4 to 9: [0013](0013-capabilities-shade-gives-modules.md) points 1 to 6 (since 27 November 2026, point 6's sub-points on the provider's logic, the calls, the webhook, events and refunds are [payments:0001](https://github.com/shadehq-dev/shade-plugin-payments/blob/main/docs/decisions/0001-payments-through-a-hosted-checkout.md) points 1 to 5, and point 9's on the builder, visitors' posts, the contact form, submissions and the inbox are [forms:0001](https://github.com/shadehq-dev/shade-plugin-forms/blob/main/docs/decisions/0001-the-forms-plugin-owns-the-builder-and-the-intake.md) points 1 to 5); point 10: [0014](0014-one-event-bus-and-realtime.md) point 10; points 11 to 23: [0013](0013-capabilities-shade-gives-modules.md) points 7 to 19; point 24: [0014](0014-one-event-bus-and-realtime.md) point 11; points 25 to 26: [0013](0013-capabilities-shade-gives-modules.md) points 20 to 21; points 27 to 28: [0014](0014-one-event-bus-and-realtime.md) points 12 to 13; points 29 to 32: [0013](0013-capabilities-shade-gives-modules.md) points 22 to 25 |
| 0011 | Accounts: accounts on the frontends, their roles, plugin routes and sockets | points 1 to 10: [0009](0009-signing-in.md) points 11 to 20; points 11 to 20: [0010](0010-permissions.md) points 20 to 29; point 21: [0014](0014-one-event-bus-and-realtime.md) point 15 |
| 0012 | Drafts, scheduled publish, reviews and releases | points 1 to 4: [0008](0008-content.md) points 16 to 19; points 5 to 23: [editorial:0001](https://github.com/shadehq-dev/shade-plugin-editorial/blob/main/docs/decisions/0001-scheduled-publish-reviews-and-releases.md) points 1 to 19 |
| 0013 | Website editing is an official plugin | points 1 to 13: [website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) points 1 to 13; points 14 to 17: [0012](0012-the-module-sdk-and-how-modules-connect.md) points 31 to 34; points 18 to 20: [website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) points 18 to 20 |
| 0014 | Pages are a typed node tree; expressions are data, never code | points 1 to 15: [0015](0015-pages-are-typed-data.md) points 1 to 15 |
| 0015 | Styles and interactions are typed data, compiled once | points 1 to 19: [0015](0015-pages-are-typed-data.md) points 16 to 34 |
| 0016 | Accessibility is checked on the tree; only WCAG failures block publishing | points 1 to 10: [0015](0015-pages-are-typed-data.md) points 35 to 44 |
| 0017 | Frontends: any framework, one rendering core, and their caches | points 1 to 11: [0016](0016-frontends-and-the-rendering-core.md) points 1 to 11 |
| 0018 | Privacy and the European market | points 1 to 8: [0017](0017-privacy-and-the-european-market.md) points 1 to 8 (since 27 November 2026, point 7's sub-points are [analytics:0001](https://github.com/shadehq-dev/shade-plugin-analytics/blob/main/docs/decisions/0001-analytics-is-the-official-plugin.md) points 1 to 13); point 9: [0002](0002-what-belongs-in-core.md) point 25 (since 27 November 2026, its sub-points on shipping are [commerce:0001](https://github.com/shadehq-dev/shade-plugin-commerce/blob/main/docs/decisions/0001-the-shops-shipping-rules.md) points 1 and 2) |
| 0019 | Errors, logs, alerts, outside services and security testing | points 1 to 13: [0018](0018-errors-alerts-and-security-testing.md) points 1 to 13 |
| 0020 | Releases, docs, licence, names and the frontend kit's repository | points 1 to 2: [0005](0005-releases-docs-and-the-native-flake.md) points 1 to 2; points 3 to 4: [0001](0001-what-shade-is.md) points 26 to 27; point 5: [0016](0016-frontends-and-the-rendering-core.md) point 12 |
| 0021 | Editing over the real frontend | points 1 to 7: [website:0002](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0002-editing-over-the-real-frontend.md) points 1 to 7 |
| 0022 | What each editor role may change | points 1 to 7: [website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md) points 1 to 7 |
| 0049 | What belongs in core: the content model, its guarantees, the plugin platform and safe primitives | points 1 to 11: [0002](0002-what-belongs-in-core.md) points 1 to 11 |
| 0050 | One permission model: principals, roles of grants, ceilings by action class | points 1 to 11: [0010](0010-permissions.md) points 1 to 11 |
| 0051 | One event bus: events written in the transaction, two kinds of delivery, everything else an adapter | points 1 to 9: [0014](0014-one-event-bus-and-realtime.md) points 1 to 9 |
| 0052 | Native on NixOS: a flake beside the image, experimental in 0.1 | points 1 to 9: [0005](0005-releases-docs-and-the-native-flake.md) points 3 to 11 |
| 0053 | Official plugins stay apart and connect through four ways, with one contact core keeps | points 1 to 5: [0012](0012-the-module-sdk-and-how-modules-connect.md) points 23 to 27; point 6: [0002](0002-what-belongs-in-core.md) point 24; points 7 to 9: [0012](0012-the-module-sdk-and-how-modules-connect.md) points 28 to 30 |
| 0054 | Organisations group accounts: a small core part, one scope kind, never tenancy | points 1 to 11: [0009](0009-signing-in.md) points 21 to 31 |
| 0055 | The business layer: facts several product plugins must agree on, kept once by core | points 1 to 9: [0002](0002-what-belongs-in-core.md) points 15 to 23 |
| 0056 | Channels: core sends plugins' messages to the team's chats, plugins write them | points 1 to 8: [0013](0013-capabilities-shade-gives-modules.md) points 26 to 33 |
| 0057 | An open project for the business: free to host, a name with no claim, help from the project | points 1 to 10: [0001](0001-what-shade-is.md) points 12 to 21; point 11: [0006](0006-programs-and-shade-desk.md) point 3; points 12 to 15: [0001](0001-what-shade-is.md) points 22 to 25 |


### Folded on 13 November 2026
On 13 November 2026 the records after 0022 were folded into the records above, each as one new point with its own
points as sub-points (0035 point 4 became old 0003's point 9.4, now [0007](0007-postgres-and-redis.md) point 9.4). Their numbers are not used again. Git keeps their files
(`git log --diff-filter=D -- docs/decisions/<file>` in the `shade` repository).

| Was | Title | Now |
| --- | --- | --- |
| 0023 | Schedules for untrusted plugins | [0011](0011-trusted-and-untrusted-modules.md) point 20 |
| 0024 | A host for client code | [0006](0006-programs-and-shade-desk.md) point 2 |
| 0025 | Events between plugins | [0014](0014-one-event-bus-and-realtime.md) point 12 |
| 0026 | Later work on one queue | [0007](0007-postgres-and-redis.md) point 8 |
| 0027 | A system actor | [0010](0010-permissions.md) point 16 |
| 0028 | More capabilities for untrusted plugins | [0011](0011-trusted-and-untrusted-modules.md) point 21 |
| 0029 | Error messages by key | [0003](0003-the-code-and-the-api.md) point 19 |
| 0030 | Long-lived connections for plugin processes | [0014](0014-one-event-bus-and-realtime.md) point 13 |
| 0031 | Two-way connections with visitors | [0014](0014-one-event-bus-and-realtime.md) point 15 |
| 0032 | Features as locked boxes | [0003](0003-the-code-and-the-api.md) point 20 |
| 0033 | Logs, traces and metrics | [0018](0018-errors-alerts-and-security-testing.md) point 11 |
| 0034 | Readiness and graceful shutdown | [0004](0004-an-instance.md) point 13 |
| 0035 | Backups with a tested restore | [0007](0007-postgres-and-redis.md) point 9 |
| 0036 | Full-text search in Postgres | [0008](0008-content.md) point 12 |
| 0037 | Our own S3 client | [0008](0008-content.md) point 13 |
| 0038 | Dashboard modules | [0012](0012-the-module-sdk-and-how-modules-connect.md) point 22 |
| 0039 | The frontend kit in its own repository | [0016](0016-frontends-and-the-rendering-core.md) point 12 |
| 0040 | Downloading a backup from the admin | [0007](0007-postgres-and-redis.md) point 10 |
| 0041 | Maintenance mode | [0004](0004-an-instance.md) point 14 |
| 0042 | Purging frontends' HTTP caches on publish | [0016](0016-frontends-and-the-rendering-core.md) point 11 |
| 0043 | Bounces and complaints for SHADE's email | [0013](0013-capabilities-shade-gives-modules.md) point 22 |
| 0044 | Exporting an instance, and importing from WordPress | [0007](0007-postgres-and-redis.md) point 11 |
| 0045 | Usage limits per instance | [0004](0004-an-instance.md) point 15 |
| 0046 | Exporting the audit log | [0018](0018-errors-alerts-and-security-testing.md) point 12 |
| 0047 | Circuit breakers for outside services | [0018](0018-errors-alerts-and-security-testing.md) point 13 |
| 0048 | One client, several instances | [0004](0004-an-instance.md) point 16 |

### Earlier records
The 71 earlier records (old 0001 to old 0074; old 0066 to old 0068 were reserved and never written) were replaced on 20
October 2026 by the records 0001 to 0020 of that day (renumbered since, in the first table), which carry every rule, limit, reason, rejected alternative and threat-model row
that still holds. The old files are deleted from this folder. Git keeps them: the last commit that had them is
`2d9e7ac7` (`git show 2d9e7ac7:docs/decisions/<file>` in the `shade` repository). Where an old record conflicted with
the direction of 20 October 2026, the new record states the direction and says what changed.

| Old | Title | Now in |
| --- | --- | --- |
| 0001 | The backend stays TypeScript (Node) | [0003](0003-the-code-and-the-api.md) |
| 0002 | Standalone API with `admin` and `public` roles | [0003](0003-the-code-and-the-api.md) (roles also in [0004](0004-an-instance.md)) |
| 0003 | Collections compile to real SQL tables | [0008](0008-content.md) |
| 0004 | Visitors only ever get static files | [0016](0016-frontends-and-the-rendering-core.md) |
| 0005 | One server per client | [0004](0004-an-instance.md) |
| 0006 | Payments through a hosted checkout | [0013](0013-capabilities-shade-gives-modules.md) |
| 0007 | A Go backend was tried and rejected | [0003](0003-the-code-and-the-api.md) |
| 0008 | No separate Globals: the layout is edited in the visual builder | [0012](0012-the-module-sdk-and-how-modules-connect.md) |
| 0009 | One `shade` package, organised by feature | [0003](0003-the-code-and-the-api.md) |
| 0010 | Admin and API in one app | [0003](0003-the-code-and-the-api.md) (roles and memory also in [0004](0004-an-instance.md)) |
| 0011 | Plugins: one catalog, switched on and off by client admins | [0011](0011-trusted-and-untrusted-modules.md) (polling replaced by Redis messaging in [0007](0007-postgres-and-redis.md)) |
| 0012 | Foundation services in core | [0013](0013-capabilities-shade-gives-modules.md) (redirects in [0012](0012-the-module-sdk-and-how-modules-connect.md), analytics in [0017](0017-privacy-and-the-european-market.md), search in [0016](0016-frontends-and-the-rendering-core.md)) |
| 0013 | Data sources, data blocks and item templates | [0008](0008-content.md) (item templates in [0012](0012-the-module-sdk-and-how-modules-connect.md), Each nodes in [0015](0015-pages-are-typed-data.md)) |
| 0014 | Personal pages with Astro server islands and on-demand routes | [0016](0016-frontends-and-the-rendering-core.md) (visitor sessions in [0009](0009-signing-in.md)) |
| 0015 | Multi-language is part of the base | [0008](0008-content.md) |
| 0016 | Better Auth for editors and visitors | [0010](0010-permissions.md) (visitor half also in [0009](0009-signing-in.md)) |
| 0017 | One image for every client, updated from a registry | [0004](0004-an-instance.md) (release tags also in [0005](0005-releases-docs-and-the-native-flake.md)) |
| 0018 | Layered design: theme first, client CSS on top | [0015](0015-pages-are-typed-data.md) (custom CSS field in [0012](0012-the-module-sdk-and-how-modules-connect.md)) |
| 0019 | Built for the Dutch and European market | [0017](0017-privacy-and-the-european-market.md) (accessibility in [0015](0015-pages-are-typed-data.md)) |
| 0020 | Email, icons and site search | [0013](0013-capabilities-shade-gives-modules.md) (icons and search in [0016](0016-frontends-and-the-rendering-core.md)) |
| 0021 | Posts, and how item pages work | [0012](0012-the-module-sdk-and-how-modules-connect.md) |
| 0022 | S3 storage with the official AWS SDK | [0008](0008-content.md) |
| 0023 | Licence and ownership of SHADE's code | [0005](0005-releases-docs-and-the-native-flake.md) |
| 0024 | The project is renamed SHADE | [0005](0005-releases-docs-and-the-native-flake.md) |
| 0025 | The plugin model: one form feature, analytics in core | [0013](0013-capabilities-shade-gives-modules.md) (analytics part in [0017](0017-privacy-and-the-european-market.md)) |
| 0026 | Retention: personal data is deleted after a period | [0017](0017-privacy-and-the-european-market.md) |
| 0027 | A consent banner in core, for plugins | [0017](0017-privacy-and-the-european-market.md) |
| 0028 | VAT in the shop: prices include VAT, a rate per product | [0017](0017-privacy-and-the-european-market.md) |
| 0029 | EU VAT in the shop: One-Stop-Shop and reverse charge | [0017](0017-privacy-and-the-european-market.md) |
| 0030 | Shipping by weight in the shop | [0017](0017-privacy-and-the-european-market.md) |
| 0031 | A plugin SDK, and core features in the same shape as plugins | [0011](0011-trusted-and-untrusted-modules.md) (SDK in [0012](0012-the-module-sdk-and-how-modules-connect.md), MCP and admin name in [0003](0003-the-code-and-the-api.md)) |
| 0032 | Headless use: any framework, and without a site | [0016](0016-frontends-and-the-rendering-core.md) (what SHADE is in [0001](0001-what-shade-is.md)) |
| 0033 | The API as its own app, laid out like Laravel | [0003](0003-the-code-and-the-api.md) |
| 0034 | Uploaded plugins: the sandbox, the file and the consent | [0011](0011-trusted-and-untrusted-modules.md) (capabilities and consent in [0011](0011-trusted-and-untrusted-modules.md)) |
| 0035 | Scheduled publishing | [0008](0008-content.md) |
| 0036 | Custom roles | [0010](0010-permissions.md) |
| 0037 | Review workflows | [0008](0008-content.md) |
| 0038 | Releases | [0008](0008-content.md) |
| 0039 | The versioned API and its OpenAPI document | [0003](0003-the-code-and-the-api.md) |
| 0040 | Uploaded plugins: resource caps, signatures, blocks and admin pages | [0011](0011-trusted-and-untrusted-modules.md) |
| 0041 | Headless use: data tokens, analytics for other sites, blocks as data, more frontends | [0016](0016-frontends-and-the-rendering-core.md) (data tokens also in [0010](0010-permissions.md), analytics in [0017](0017-privacy-and-the-european-market.md)) |
| 0042 | Without an own website, and packages per framework | [0016](0016-frontends-and-the-rendering-core.md) (section 1 in [0012](0012-the-module-sdk-and-how-modules-connect.md)) |
| 0043 | A bare, headless core, hosted by RG Digital | [0001](0001-what-shade-is.md) (hosting in [0004](0004-an-instance.md), Postgres in [0007](0007-postgres-and-redis.md)) |
| 0044 | Installed plugins: signed with full access, or sandboxed | [0011](0011-trusted-and-untrusted-modules.md) |
| 0045 | The docs in their own repository | [0005](0005-releases-docs-and-the-native-flake.md) |
| 0046 | Releases from RG Digital's own server: package registry, image registry, build runner | [0005](0005-releases-docs-and-the-native-flake.md) (replaced: npm, GHCR, GitHub runners) |
| 0047 | SHADE's own site as a frontend, analytics as a plugin | [0012](0012-the-module-sdk-and-how-modules-connect.md) (site out and packages in [0016](0016-frontends-and-the-rendering-core.md), analytics plan in [0017](0017-privacy-and-the-european-market.md)) |
| 0048 | Layers, front doors and the architecture test | [0003](0003-the-code-and-the-api.md) |
| 0049 | One place for the site's address, and the API's configuration | [0016](0016-frontends-and-the-rendering-core.md) (`config.ts` rule in [0003](0003-the-code-and-the-api.md)) |
| 0050 | What the plugin SDK gives a plugin | [0012](0012-the-module-sdk-and-how-modules-connect.md) |
| 0051 | "Who uses this?" answered by the parts that know | [0003](0003-the-code-and-the-api.md) |
| 0052 | Field kinds describe, the engine plans; the blocks field is the block system's | [0008](0008-content.md) |
| 0053 | Plugin routes for signed-in visitors | [0009](0009-signing-in.md) (abilities and consent in [0011](0011-trusted-and-untrusted-modules.md)) |
| 0054 | An error log and security alerts in core | [0018](0018-errors-alerts-and-security-testing.md) |
| 0055 | Plugins act as themselves, with permissions they declare | [0011](0011-trusted-and-untrusted-modules.md) (form submissions in [0013](0013-capabilities-shade-gives-modules.md); adds the `deploy.request` finding) |
| 0056 | Where plugins appear in the admin | [0012](0012-the-module-sdk-and-how-modules-connect.md) (browser reports in [0018](0018-errors-alerts-and-security-testing.md)) |
| 0057 | The SDK's promise to plugin authors | [0012](0012-the-module-sdk-and-how-modules-connect.md) (publishing in [0005](0005-releases-docs-and-the-native-flake.md)) |
| 0058 | Core keeps the node tree; components are data | [0015](0015-pages-are-typed-data.md) |
| 0059 | Website editing is an official plugin | [0012](0012-the-module-sdk-and-how-modules-connect.md) |
| 0060 | Pages are a typed node tree | [0015](0015-pages-are-typed-data.md) |
| 0061 | Expressions are a typed tree, never code | [0015](0015-pages-are-typed-data.md) |
| 0062 | Styles are classes, variables and breakpoints, compiled once | [0015](0015-pages-are-typed-data.md) |
| 0063 | One rendering core; the packages own routing, SEO, images and accessible widgets | [0016](0016-frontends-and-the-rendering-core.md) |
| 0064 | Interactions are data, run by one small runtime | [0015](0015-pages-are-typed-data.md) |
| 0065 | Accessibility is checked on the tree and blocks publishing | [0015](0015-pages-are-typed-data.md) |
| 0066–0068 | Reserved for the editor's own decisions (C1, C5, C6); never written | C1 is [website:0002](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0002-editing-over-the-real-frontend.md) and C6 is [website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md); C5 needed no record of its own ([0012](0012-the-module-sdk-and-how-modules-connect.md)) |
| 0069 | Better Auth kept within bounds | [0010](0010-permissions.md) |
| 0070 | Visitor groups, declared by plugins and enforced by core | [0009](0009-signing-in.md) |
| 0071 | Security testing built into SHADE and its releases | [0018](0018-errors-alerts-and-security-testing.md) (point 8 replaced: internal testing, no paid pentest) |
| 0072 | The accessibility check blocks only WCAG failures | [0015](0015-pages-are-typed-data.md) |
| 0073 | Public from the start, with AGPL-3.0 as the future licence | [0005](0005-releases-docs-and-the-native-flake.md) |
| 0074 | SHADE's names: shadehq.dev, @shadestack, shadehq-dev | [0005](0005-releases-docs-and-the-native-flake.md) |
