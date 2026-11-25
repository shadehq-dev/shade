# 0001 — What SHADE is, and how it is described

**Status: Accepted** (21 October 2026). Built.
Consolidates what SHADE is for and the words used for it: old records 0043 (points 1, 2, 3, 4 and 6), old 0032 (points
1 and 6, the three levels of use), old 0025 (what plugins are for), old 0047 and old 0059 (website editing is a plugin),
old 0070 (the market), old 0024 and old 0074 (the name and the wording rule), and the platform plan's proposal on how
SHADE describes itself.

## Start here
The records describe SHADE as it is and as it is going. Read these first:
- [0001](0001-what-shade-is.md): what SHADE is, who it is for, the words used for it, and the principles in one list
  (point 11).
- [0002](0002-an-instance-anywhere-docker-runs.md): an instance, its container roles, and how it is updated.
- [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md): what goes in Postgres and what in Redis.
- [0004](0004-the-code-and-the-api.md): how the code is laid out, and the API.
- [0007](0007-trusted-and-untrusted-plugins.md): how plugins arrive and how far they are trusted.
- [0049](0049-what-belongs-in-core.md): what belongs in core; new core work follows its batches.

Some points describe direction that is not built yet. They say so plainly with "(to be built)" or "(when a client
asks)", in the decision and in the threat model; the index's "Not built yet" lists them, and its table gives every
record's status in one line ([index](index.md)).

The words the records use were settled with Dimitri on 21 October 2026: the team and users, trusted and untrusted
plugins, capabilities, manifest parts, schedules, processes, the content API, rebuilds and builds, the kernel and its
layers. The glossary lists each with its Dutch admin word and what it replaces (shade-docs
`content/1.start/3.glossary.md`). The naming pull requests renamed the code to match
([0004](0004-the-code-and-the-api.md) point 18 lists the earlier names; until 0.1.0 none is kept because it is stored,
[0002](0002-an-instance-anywhere-docker-runs.md) point 6). The records' file names keep the words they were written
with.

## Context
SHADE started as a website editor, under another name, and was renamed SHADE in October 2026 (old 0024). The full name
is Self-Hosted Adaptive Data Engine.

A business's or an organisation's systems (bookings, a shop, forms, internal tools) each need the same base: sign-in, accounts and
roles, stored data, an API, email, a place to run background work (old 0043 context). Most of them need systems and
extensions, not only a website (Dimitri, 18 October 2026, platform plan). SHADE grew into that base step by step:
- it worked headless from old 0041 and old 0042, for other frontends and without a website;
- old 0043 made core bare and headless, with the website as something a client may add;
- the first draft of old 0047 tried to move the website into one plugin and found it threaded through core (pages as
  special cases, links with a foreign key to pages, entries calling publishing). Old 0047 kept the website's parts in
  core, and the cleanup that followed removed the special cases;
- old 0059 then made website editing the official plugin `website`, installed for clients with a site.

The words lagged behind. The docs called SHADE "a self-hosted, block-based CMS". The platform plan proposed "a
self-hosted platform for client systems". Old 0074 renamed the `cms` names (`@shadecms`, the `shadecms` organisation,
`cmsOrigin`) and set a wording rule. This record states what SHADE is, once, in the words that rule allows. The plan's
proposed wording ("platform") was not taken.

What changed against the old records:
- Old 0043 point 1 called SHADE "a headless CMS first". It gets no category word now.
- Old 0043 point 5 ("RG Digital hosts and manages the instances") is an operating choice, not what SHADE is. Where and
  how an instance runs is in [0002](0002-an-instance-anywhere-docker-runs.md).
- Old 0043 point 3 (the website as a plugin) was replaced by old 0047 and came back in part with old 0059. What holds is
  in [0013](0013-website-editing-is-an-official-plugin.md).
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): the **team**
  (was "editors" and core's users) uses the admin; a **user** (was "visitor account") is a visitor who signed in on a
  frontend, and the API browsers on a frontend call is the **user API**, `/api/v1/user/*` (was the visitor API,
  `/api/v1/visitor/*`). "Visitor" still means anyone on the site, signed in or not: the render context's `visitor`, the
  tree's `visitor` bindings and the content API's `visitorAccounts` keep the word, and so do the signed `abilities`
  kinds (`visitorRoutes`…). Also the **kernel** (was `platform/`); **capabilities** (was "services plugins build on");
  the **forms intake** (was "forms" in core; since 18 November 2026 it is the forms plugin's). The naming pull requests that renamed the code are listed in
  [0004](0004-the-code-and-the-api.md) point 18.

## Decision
1. **SHADE is the base businesses and organisations run their own systems on.** It is an open project of its own, free under
   Apache-2.0 ([0057](0057-an-open-project-for-the-business.md)). Sign-in, accounts, permissions, the admin, the API, the
   audit log, the error log, privacy and security are built in. Each business adds the official plugins it needs,
   optionally one plugin of its own, and a frontend of its own. The frontend and the business's own plugin hold only
   what is specific to it; everything else stays SHADE's.
2. **Website editing is one optional plugin, not what SHADE is.** It is the official plugin `website`, installed for
   clients with a site ([0013](0013-website-editing-is-an-official-plugin.md)). A client without a site never sees it.
3. **Core holds only what every plugin and system relies on**, and nothing that only one kind of client needs (old 0043
   points 1 and 2):
   - the kernel (the folder `kernel/`, was `platform/`): database, service context, permissions, hooks, errors, the
     vault, the plugin loader;
   - the team and users: the team's sign-in (Better Auth, two-factor, passkeys), roles and custom roles, API tokens, and
     user accounts on the frontends ([0006](0006-accounts-roles-and-permissions.md),
     [0011](0011-visitors-routes-and-groups.md));
   - content: collections and entries, media, languages, versions, scheduled publish, reviews and releases
     ([0005](0005-collections-fields-languages-and-media.md),
     [0012](0012-drafts-schedules-reviews-and-releases.md));
   - the audit log, settings, privacy and retention, consent, AI access (MCP);
   - the capabilities plugins build on, with their providers in foundation: email, payments, kv, the queue,
     processes, live updates, notify, private files and outgoing webhooks
     ([0008](0008-one-capabilities-declaration.md), [0010](0010-services-shade-gives-plugins.md)). A plugin that needs a
     container next to SHADE names the client program it requires (the `programs` capability,
     [0002](0002-an-instance-anywhere-docker-runs.md) point 14); there are no side containers
     ([0049](0049-what-belongs-in-core.md) point 9.4). The capabilities stay in core so a plugin can count on them; no plugin
     depends on another plugin for them.
4. **A fresh instance has no plugins.** Official plugins (website, analytics, commerce, appointments) and client plugins
   are installed per instance ([0007](0007-trusted-and-untrusted-plugins.md)).
5. **Plugins are for features a client switches on as a whole** (old 0025): a shop, appointments, a website, the
   client's own system. A small thing every client could use belongs in core or in a capability.
6. **The HTTP API is the product.** Any frontend uses SHADE over the versioned API; SHADE's own site is one consumer of
   it, in its own repository (old 0032 point 1, [0017](0017-frontends-and-the-rendering-core.md)). A frontend that
   already has its own UI takes only what it needs, at one of three levels (old 0032):
   - **analytics only**: a script tag with a site key, from the analytics plugin;
   - **data**: the client reads collections and media, visitors' forms post to the forms plugin's route on the user API, the
     site keeps its own components;
   - **pages**: the site renders SHADE's node trees, with SHADE's renderers for its framework or its own.

   And no site at all: collections, media, forms, users and plugins work without one (old 0032 point 6).
7. **A client can always leave.** On request, and at the end of a contract, a client gets:
   - a dump of their database and media: the latest encrypted backup with its key
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 9; `restore.mjs handover` copies it,
     point 9.9), or one downloaded from the admin and restored on a server of their own (point 10);
   - beside it, the instance's readable export: one `.tar` of its content that needs no SHADE to read
     ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 11), since only SHADE can restore a backup;
   - the image version they run, and the plugin packages they have installed, with the source of the plugins made for
     them (old 0043 point 6);
   - the docs: an export of the docs site, or access to `shade-docs` (old 0045,
     [0020](0020-releases-licence-and-names.md) point 2);
   - the fiscal records the law keeps ([0055](0055-the-business-layer.md) point 7.9), in the dump and the export, so the client
     can keep them for as long as the law asks after the contract ends;
   - which outside accounts the instance is connected to, and how to connect each again. OAuth grants and their tokens
     are never exported: whoever runs the instance next authorises again ([0049](0049-what-belongs-in-core.md) point 9.9).

   With the licence ([0020](0020-releases-licence-and-names.md) point 3) that is enough for anyone to run and change
   the instance without RG Digital or any other provider. Any competent developer must be able to take an instance
   over: plain TypeScript, a familiar layout, no licence keys and no outside service that
   SHADE needs to run (point 10).
8. **Who it is for:** businesses and organisations, with the owner first; the developer, agency or host who sets
   SHADE up is the second audience ([0057](0057-an-open-project-for-the-business.md) point 2). The site and the docs'
   opening pages speak to the owner; the developer pages to the person setting it up. One instance is one business
   ([0002](0002-an-instance-anywhere-docker-runs.md) point 1). Tenancy is never in scope: organisations group a business's customers inside
   its instance ([0054](0054-organisations-group-accounts.md) point 2), and a product that serves several businesses runs an instance
   for each.
9. **The wording rule** (old 0074, Dimitri), for the admin, emails, the docs, the README, `AGENTS.md`, code comments and
   these records:
   - SHADE gets no category word. Never "CMS", "platform", "engine" or "headless platform" for SHADE itself. Say what it
     does: it is the system your website, shop and bookings run on, and that stays yours.
   - "Self-hosted" goes in its own sentence ("SHADE is self-hosted."), never as an adjective in front of a category.
   - The full name appears at most once per page.
   - The voice of [0057](0057-an-open-project-for-the-business.md) point 14: mixed sentence lengths, paragraphs for
     what people read through, a concrete example over a claim, no formulas, no hype. It replaces "plain words, short
     sentences" (24 November 2026).
   - Names follow it too: no `cms` in a name, and no name that repeats a word (`@shadestack/core`, not
     `@shadestack/shade`; [0020](0020-releases-licence-and-names.md)).
   - History keeps its words: the old records and the archive in git, and the dated plans (`plans/` in the private
     `shade-workspace`), are not rewritten.
   - The words for SHADE's own parts are the glossary's (shade-docs `content/1.start/3.glossary.md`): one word per
     concept, the same in the records, the docs, the admin and the code.
10. **SHADE needs no outside service to run.** Every outside call is the business's choice: declared, off by default,
    made through the kernel's outbound path (`kernel/outbound.ts`) with a circuit breaker
    ([0008](0008-one-capabilities-declaration.md) point 3, [0019](0019-errors-alerts-and-security-testing.md) point 13), and sent to the EU or the
    client's own servers unless the docs name the transfer ([0018](0018-privacy-and-the-european-market.md) point 3). A host outside the EU
    is the business's named choice, never a default.
    - **The one exception: the update notice** (batch UP3). SHADE asks nobody about newer versions of itself unless the
      operator sets a feed (`SHADE_UPDATE_FEED_URL`): opt-in, off by default, with no default address, the operator's
      own choice of feed. It is a plain GET of a small JSON file (format 1, checked with a strict schema, at most 64 KB,
      5 seconds) through the outbound path under the updates' own breaker; it sends nothing about the instance, is kept
      for six hours, and only tells: Settings, Updates names a newer release with its notes, and nothing is downloaded
      or installed. Updating stays the operator's step ([0002](0002-an-instance-anywhere-docker-runs.md) point 5).
11. **The principles, in one list.** Each is decided in the record named; this list is the way in.
    1. SHADE needs no outside service to run; every outside call is the business's choice (point 10).
    2. One instance is one business; no instance shares a Postgres or Redis server with another ([0002](0002-an-instance-anywhere-docker-runs.md)
       point 1).
    3. The instance runs from the image or the flake, frontends anywhere, the instance never on a third-party edge
       ([0002](0002-an-instance-anywhere-docker-runs.md) point 1).
    4. One mechanism per concern: one permission model, one event bus, one capabilities declaration, one outbound path
       ([0050](0050-one-permission-model.md), [0051](0051-one-event-bus.md), [0008](0008-one-capabilities-declaration.md)).
    5. Refusals tell the caller nothing and record why: the caller gets a plain refusal, the reason goes to the audit or
       error log ([0019](0019-errors-alerts-and-security-testing.md)).
    6. Personal data by construction: whatever keeps it registers it, with a retention period, so it can be found,
       exported and erased ([0018](0018-privacy-and-the-european-market.md) point 3).
    7. Data the law keeps beats erasure; nothing else does ([0018](0018-privacy-and-the-european-market.md) point 3).
    8. The AI writes drafts; a person publishes ([0049](0049-what-belongs-in-core.md) point 3).
    9. Users and the team never cross: abilities are users', actions the team's ([0006](0006-accounts-roles-and-permissions.md), [0011](0011-visitors-routes-and-groups.md)).
    10. Core primitives may be built ahead of plugins, never without a user; no speculative product features
        ([0049](0049-what-belongs-in-core.md) point 2).
    11. First users use the public SDK only ([0049](0049-what-belongs-in-core.md) point 2).
    12. Optional means removable, except the guarantees and the business layer ([0049](0049-what-belongs-in-core.md) point 5).
    13. Plugins stay apart: no plugin imports another's server code or tables; they connect through contributions,
        events, `requires` calls and core's shared parts ([0053](0053-plugins-stay-apart-and-connect.md) point 1).
    14. Core never knows a plugin, and a provider is named only in its driver ([0007](0007-trusted-and-untrusted-plugins.md) point 3).
    15. Releases only add, from 0.1.0; before it nothing is live ([0002](0002-an-instance-anywhere-docker-runs.md) point 6).
    16. Experimental covers the SDK's shape, never stored data ([0009](0009-the-sdk-contract-and-where-plugins-appear.md) point 6).

## Rejected alternatives
- **SHADE as a website CMS first.** It was the origin (old 0043 context) and old 0047's first answer, which kept
  the website's parts in core. Most clients need systems, not sites; every instance showed Pages, the editor, Theme and
  Redirects although most frontends never use them (platform plan, point 4).
- **A second framework or product per kind of client** (one for websites, one for tools). Two code bases for one team,
  and the base (sign-in, permissions, audit, privacy) built twice.
- **A category word in the name or the description** ("a self-hosted platform for client systems", "the SHADE engine",
  "headless CMS"). Each undersells or misnames what clients get, and dates fast. The name already ends in Engine.

## Threat model
This record has no checks of its own. The rules that keep it true are in other records:

| Threat | Defence | Proven by |
| --- | --- | --- |
| Core growing a website part again | The architecture test refuses parts named `pages`, `layout`, `theme`, `redirects`, `deploys` ([0004](0004-the-code-and-the-api.md), [0013](0013-website-editing-is-an-official-plugin.md)) | `test/scripts/architecture/architecture.test.ts`: "has none of the website’s parts and imports none" |
| Core naming a plugin, so a plugin becomes part of SHADE | The plugin names rule ([0007](0007-trusted-and-untrusted-plugins.md)) | `test/scripts/plugin-names.test.ts`: "finds no plugin’s name in core’s other files" |
| A business unable to leave | The backup handed over, the readable export, the image and packages ([0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) points 9 to 11); the licence ([0020](0020-releases-licence-and-names.md)) | `apps/api/test/console/restore.test.ts`: "copies the latest backup as it is, encrypted, with a README, and prints no secret"; `shade/test/features/instance-export/server/export.test.ts`: "streams a .tar whose files match the manifest, holds the content and no secret, and is audited before the first byte" |

## Consequences
- `AGENTS.md` in `shade` (which its `CLAUDE.md` loads) describes SHADE in these words in its first paragraph and its
  "Direction" list: no "hosted by RG Digital" as part of what SHADE is, no Coolify as the only way to run it
  ([0002](0002-an-instance-anywhere-docker-runs.md)), trusted and untrusted plugins instead of signed and unsigned
  ([0007](0007-trusted-and-untrusted-plugins.md)), the container roles with the worker role
  ([0002](0002-an-instance-anywhere-docker-runs.md)), and a glossary section pointing to the docs' glossary.
- The docs' home page (shade-docs `content/index.md`), its getting-started pages and the README follow the same words.
  The home page's "pages are edited in the admin and rendered by a fully static Astro site" is about the website plugin
  and moves to its pages.
- The platform plan's proposed wording is closed: not taken.

## Revisit when
- Managed hosting of SHADE starts, from RG Digital or others: check the leaving rule (point 7) against it, with
  [0057](0057-an-open-project-for-the-business.md).

## History
- 21 October 2026: paths and names follow naming pull requests 2 and 3 ([0004](0004-the-code-and-the-api.md) point
  18).
- 22 October 2026: the visitor API became the user API (`/api/v1/user/*`); "visitor" keeps meaning anyone on the site.
- 10 November 2026: the full name reads *Self-Hosted* again; it had read *Self-Hostable* since late October 2026.
- 11 November 2026: a leaving client gets the readable export beside the database dump (point 7;
  [0003](0003-postgres-holds-records-redis-holds-work-in-flight.md) point 11).
- 13 November 2026: statuses and paths checked against the code: the queue, processes, live updates, notify, private
  files and webhooks are built (point 3); the glossary and the plans moved.
- 15 November 2026: side containers dropped (point 3): a plugin that needs a container names the client service it
  requires ([0049](0049-what-belongs-in-core.md) point 9.4).
- 18 November 2026: principles review (Dimitri): point 10 added (no outside service needed; every outside call the business's choice), replacing "no outside services" in point 7; point 11 lists the principles; point 7 adds the fiscal records and reconnecting outside accounts; point 8 says one instance is one business and tenancy is never in scope, and the multi-tenant line leaves Revisit when.
- 18 November 2026: the index's "Start here" moved here (F5b); the index is a table now.
- 18 November 2026: the forms intake left core for the official forms plugin; content in core no longer includes it, and a frontend's forms post to the plugin's route on the user API (batch E3a).
- 19 November 2026: positioning ([0057](0057-an-open-project-for-the-business.md)): point 1 says SHADE is the base a small business runs its own systems on, an open project of its own; point 8 puts that business first; the wording rule's example follows; point 7 drops the client contract; the Context and Revisit when no longer tie SHADE to RG Digital's client work or hosting.
- 24 November 2026: point 10 records its one exception, the update notice (batch UP3): opt-in, off by default, a feed the operator chooses, never a download.
- 24 November 2026: positioning update ([0057](0057-an-open-project-for-the-business.md) points 2 and 14): point 1 and the Context say businesses and organisations; point 8 names the owner first and the person who sets SHADE up second; the wording rule's example follows, and its voice replaces "plain words, short sentences".
