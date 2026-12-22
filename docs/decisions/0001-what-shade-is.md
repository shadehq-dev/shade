# 0001 — What SHADE is, and an open project for the business

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built: wording, repositories and the principles, with no code of its own. Not built: a default-empty trusted key pinned by a test, and a check for the old framing (Threat model). The names in code are listed in `shade/kernel/README.md`, the licence's checks in the `README.md` at the repository's root. Amended by [0019](0019-kernel-modules-and-presets.md) (accepted 2 December 2026, to be built): points 3 and 10; the body changes with the batch that builds each. Changes: [history](history/0001.md).

## Start here
The records describe SHADE as it is and as it is going. Read these first:
- [0001](0001-what-shade-is.md): what SHADE is, who it is for, the words used for it, and the principles in one list
  (point 11).
- [0004](0004-an-instance.md): an instance, its container roles, and how it is updated.
- [0007](0007-postgres-and-redis.md): what goes in Postgres and what in Redis.
- [0003](0003-the-code-and-the-api.md): how the code is laid out, and the API.
- [0011](0011-trusted-and-untrusted-modules.md): how plugins arrive and how far they are trusted.
- [0002](0002-what-belongs-in-core.md): what belongs in core; new core work follows its batches.

Some points describe direction that is not built yet. They say so plainly with "(to be built)" or "(when a client
asks)", in the decision and in the threat model; the index's "Not built yet" lists them, and its table gives every
record's status in one line ([index](index.md)).

The words the records use were settled with Dimitri on 21 October 2026: the team and users, trusted and untrusted
plugins, capabilities, manifest parts, schedules, processes, the content API, rebuilds and builds, the kernel and its
layers. The glossary lists each with its Dutch admin word and what it replaces (shade-docs
`content/1.start/3.glossary.md`). The naming pull requests renamed the code to match
([0003](0003-the-code-and-the-api.md) point 18 lists the earlier names; until 0.1.0 none is kept because it is stored,
[0004](0004-an-instance.md) point 6). The records' file names keep the words they were written with.

## Context
SHADE started as a website editor, under another name, and was renamed SHADE in October 2026 (old 0024). A business's
or an organisation's systems (bookings, a shop, forms, internal tools) each need the same base: sign-in, accounts and
roles, stored data, an API, email, a place to run background work (old 0043). SHADE grew into that base step by step:
headless from old 0041 and old 0042; core bare with the website as something a client may add (old 0043); the website's
parts first kept in core, threaded through it, then cleaned out (old 0047); website editing the official plugin
`website` (old 0059). The words lagged behind ("a self-hosted, block-based CMS"; the platform plan's "a self-hosted
platform for client systems", not taken). Old 0074 renamed the `cms` names and set the wording rule this record follows.
Old 0043's "RG Digital hosts and manages the instances" is an operating choice, not what SHADE is
([0004](0004-an-instance.md)).

SHADE was described as the base RG Digital builds client systems on, with three official plugins kept private and a
trademark policy, which made it look like an agency's in-house product. On 19 November 2026 Dimitri set SHADE's
position apart from RG Digital's, after Coolify's approach: an open project of its own, for the businesses and
organisations that run on it, which anyone may host, with a name that carries a request, not a claim, and help from the
project. On 24 November 2026 he widened the audience to organisations, named the people who set SHADE up as the second
audience, and settled the one-liner, the description, the "Our approach" text and the voice SHADE writes in: points
13, 17, 19, 22 and 23 changed, and points 24 and 25 were added.

## What it decides
1. **SHADE is the base businesses and organisations run their own systems on.** An open project of its own, free under
   Apache-2.0: free to use, change and build on, which is the licence and not a promise about price. It is not RG
   Digital's in-house product and does not exist only to serve RG Digital's clients. Sign-in, accounts, permissions,
   the admin, the API, the audit log, the error log, privacy and security are built in. Each business adds the official
   plugins it needs, optionally one plugin of its own, and a frontend of its own, which hold only what is specific to
   it; everything else stays SHADE's.
2. **Website editing is one optional plugin, not what SHADE is**: the official plugin `website`, installed for clients
   with a site ([0012](0012-the-module-sdk-and-how-modules-connect.md)). A client without a site never sees it.
3. **Core holds only what every plugin and system relies on**, and nothing only one kind of client needs (old 0043
   points 1 and 2): the kernel (was `platform/`: database, service context, permissions, hooks, errors, the vault,
   the plugin loader); the team's sign-in (Better Auth, two-factor, passkeys), roles and custom roles, API tokens, and
   user accounts on the frontends ([0010](0010-permissions.md), [0009](0009-signing-in.md)); content: collections and
   entries, media, languages, versions, scheduled publish, reviews and releases ([0008](0008-content.md)); the audit
   log, settings, privacy and retention, consent, AI access (MCP); and the capabilities plugins build on, with their
   providers in foundation: email, payments, kv, the queue, processes, live updates, notify, private files and outgoing
   webhooks ([0011](0011-trusted-and-untrusted-modules.md), [0013](0013-capabilities-shade-gives-modules.md)). They
   stay in core so a plugin can count on them; no plugin depends on another for them. A plugin that needs a container
   names the client program it requires (the `programs` capability, [0006](0006-programs-and-shade-desk.md) point 2);
   there are no side containers ([0002](0002-what-belongs-in-core.md) point 9.4).
4. **A fresh instance has no installed modules.** Official modules (website, analytics, commerce, appointments) and a
   client's own modules are installed per instance ([0011](0011-trusted-and-untrusted-modules.md)).
5. **Plugins are for features a client switches on as a whole** (old 0025): a shop, appointments, a website, the
   client's own system. A small thing every client could use belongs in core or in a capability.
6. **The HTTP API is the product.** Any frontend uses SHADE over the versioned API; SHADE's own site is one consumer of
   it, in its own repository (old 0032, [0016](0016-frontends-and-the-rendering-core.md)). A frontend with its own UI
   takes one of three levels: **analytics only** (a script tag with a site key, from the analytics plugin); **data**
   (it reads collections and media, visitors' forms post to the forms plugin's route on the user API, the site keeps its
   own components); **pages** (it renders SHADE's node trees, with SHADE's renderers or its own). And no site at all:
   collections, media, forms, users and plugins work without one.
7. **A client can always leave.** On request, and at the end of a contract, a client gets the latest encrypted backup
   with its key, or one downloaded from the admin ([0007](0007-postgres-and-redis.md) points 9, 9.9 and 10); beside
   it the readable export, which needs no SHADE to read (point 11 there), since only SHADE can restore a backup; the
   image version and the plugin packages, with the source of the plugins made for them; the docs (an export or access
   to `shade-docs`, [0005](0005-releases-docs-and-the-native-flake.md) point 2); the fiscal records the law keeps, in
   the dump and the export ([0002](0002-what-belongs-in-core.md) point 21.9); and which outside accounts are connected
   and how to connect each again (OAuth tokens are never exported, [0002](0002-what-belongs-in-core.md) point 9.9).
   With the licence (point 26) anyone can run and change the instance without RG Digital or any other provider: plain
   TypeScript, a familiar layout, no licence keys and no outside service SHADE needs to run (point 10). Any competent developer must be able to take an instance over.
8. **Who it is for:** businesses and organisations, with the owner first: shops, practices and studios, but also clubs,
   foundations and verenigingen. Businesses are the main example, not the fence around it. Someone else usually sets
   SHADE up (a developer, an agency or a host), the second audience. The site and the docs' opening pages speak to the
   owner about what they get; the developer pages to the person setting it up about how it works. One instance is one
   business ([0004](0004-an-instance.md) point 1). Tenancy is never in scope: organisations group a business's customers
   inside its instance ([0009](0009-signing-in.md) point 22), and a product serving several businesses runs an
   instance for each.
9. **The wording rule** (old 0074, Dimitri), for the admin, emails, the docs, the README, `AGENTS.md` (whose first
   paragraph and "Direction" list describe SHADE in these words), code comments and these records:
   - SHADE gets no category word: never "CMS", "platform", "engine" or "headless platform" for SHADE itself. Say what
     it does: it is the system your business or organisation runs on, and that stays yours.
   - "Self-hosted" goes in its own sentence ("SHADE is self-hosted."), never as an adjective in front of a category.
   - The full name appears at most once per page.
   - The voice, for the docs, the site, READMEs and every new text: sentence lengths are mixed, a longer sentence
     explains a thought and a short one lands it. Anything people read through is written in paragraphs, and lists are
     kept for reference (settings, steps, specs). We write as if explaining it to an owner across the table, with "you"
     and "we", and give a concrete example rather than claim a promise. No formulas: no "It isn't X. It's Y."
     contrasts, no reflexive lists of three, no bold label in front of every point, no stacks of negations. No hype,
     and nothing promised that isn't built.
   - Names follow it too: no `cms` in a name, and no name that repeats a word (`@shadestack/core`, not
     `@shadestack/shade`; [0005](0005-releases-docs-and-the-native-flake.md)).
   - History keeps its words: the old records and the archive in git, and the dated plans (`plans/` in the private
     `shade-workspace`), are not rewritten.
   - The words for SHADE's own parts are the glossary's: one word per concept, the same in the records, the docs, the
     admin and the code.
10. **SHADE needs no outside service to run.** Every outside call is the business's choice: declared, off by default,
    made through the kernel's outbound path with a circuit breaker ([0011](0011-trusted-and-untrusted-modules.md) point
    13, [0018](0018-errors-alerts-and-security-testing.md) point 13), and sent to the EU or the client's own servers
    unless the docs name the transfer ([0017](0017-privacy-and-the-european-market.md) point 3). A host outside the EU
    is the business's named choice, never a default.
    - **The one exception: the update notice.** SHADE asks nobody about newer versions unless the operator sets a feed:
      opt-in, off by default, no default address. A plain GET of a small JSON file (at most 64 KB, 5 seconds) under the
      updates' own breaker; it sends nothing about the instance, is kept six hours, and only names a newer release in
      Settings, Updates; nothing is downloaded or installed. Updating stays the operator's step
      ([0004](0004-an-instance.md) point 5; `shade/modules/operations/upgrades/README.md`).
11. **The principles, in one list.** Each is decided in the record named; this list is the way in.
    1. SHADE needs no outside service to run; every outside call is the business's choice (point 10).
    2. One instance is one business; no instance shares a Postgres or Redis server with another
       ([0004](0004-an-instance.md) point 1).
    3. The instance runs from the image or the flake, frontends anywhere, the instance never on a third-party edge
       ([0004](0004-an-instance.md) point 1).
    4. One mechanism per concern: one permission model, one event bus, one capabilities declaration, one outbound path
       ([0010](0010-permissions.md), [0014](0014-one-event-bus-and-realtime.md), [0011](0011-trusted-and-untrusted-modules.md)).
    5. Refusals tell the caller nothing and record why: the caller gets a plain refusal, the reason goes to the audit or
       error log ([0018](0018-errors-alerts-and-security-testing.md)).
    6. Personal data by construction: whatever keeps it registers it, with a retention period, so it can be found,
       exported and erased ([0017](0017-privacy-and-the-european-market.md) point 3).
    7. Data the law keeps beats erasure; nothing else does ([0017](0017-privacy-and-the-european-market.md) point 3).
    8. The AI writes drafts; a person publishes ([0002](0002-what-belongs-in-core.md) point 3).
    9. Users and the team never cross: abilities are users', actions the team's ([0010](0010-permissions.md), [0009](0009-signing-in.md)).
    10. Core primitives may be built ahead of plugins, never without a user; no speculative product features
        ([0002](0002-what-belongs-in-core.md) point 2).
    11. First users use the public SDK only ([0002](0002-what-belongs-in-core.md) point 2).
    12. Optional means removable, except the guarantees and the business layer ([0002](0002-what-belongs-in-core.md) point 5).
    13. Plugins stay apart: no plugin imports another's server code or tables; they connect through contributions,
        events, `requires` calls and core's shared parts ([0012](0012-the-module-sdk-and-how-modules-connect.md) point 23).
    14. Core never knows a plugin, and a provider is named only in its driver ([0011](0011-trusted-and-untrusted-modules.md) point 3).
    15. Releases only add, from 0.1.0; before it nothing is live ([0004](0004-an-instance.md) point 6).
    16. Experimental covers the SDK's shape, never stored data ([0012](0012-the-module-sdk-and-how-modules-connect.md) point 6).
12. **SHADE is a project in its own right**: see point 1.
13. **SHADE is for businesses and organisations**: see point 8.
   - 13.1. Who sets SHADE up, the second audience: see point 8.
   - 13.2. The core promise is "it's yours". Whoever builds it, the developer can leave and the host can change, and the
     business keeps the system, the data and the setup.
   - 13.3. What it replaces: WordPress with a pile of plugins, a custom build only one developer understands, and a
     stack of subscriptions. The first doors are shown side by side: a shop, bookings and a content-driven site.
   - 13.4. Words for owners: "your own setup, on a server you choose", not "instance" or "your own server". Developer
     pages, the code and the API keep "instance".
   - 13.5. The one-liner, on the home page and as the GitHub description (the first line alone where only one fits):
     "Hosted by you or for you, shaped to fit, and always yours. Start with a website, a shop or bookings, and add what
     you need as you go." The full name belongs on the "Our approach" page, not under a headline; outside the full
     name, "engine" stays out of the copy.
   - 13.6. The vision: a free, open-source base that businesses and organisations run their own systems on, which they
     own and are never locked into, whoever sets it up for them.
14. **Anyone may host and run SHADE**, commercially too, with no licence fee, no licence key and no permission. Managed
   hosting by others is fine, the way WordPress hosting works. Every licence, policy and term around SHADE matches this.
15. **No paywalled features, ever.** Every official plugin is free and public under Apache-2.0.
   - 15.1. Appointments, commerce, analytics and error forwarding go public at the first release. The planned plugins
     (payments, forms, editorial, import) are public from the start.
   - 15.2. Another host installs and runs them without anything only RG Digital holds. Signing stays as 0011 decides:
     the public key that signs the official packages is published in the docs, and any operator may build a plugin
     from its source and sign it with a key of their own, or approve the package.
16. **The name and the logo: made by RG Digital, with no trademark claim.** The `NOTICE` attribution stays. There is no
   plan to register SHADE as a trademark: no ® or ™, and nothing worded as if the name were a registered or enforceable
   trademark. The brand files say RG Digital made them, with no usage rules. The KvK trade name is a fact about the
   company, not a trademark.
17. **`BRAND.md` is a short, plain note** (named `TRADEMARKS.md` until 24 November 2026, a name that suggested more than
   a note): SHADE is Apache-2.0 and free for any purpose, and RG Digital made the name and the logo. It ends with one
   request, not a rule: "The licence allows it, but please don't rebrand SHADE and sell it as your own product." No list
   of allowed uses, no permission form, no enforcement language and no partner scheme.
18. **RG Digital is one possible provider, not the gatekeeper.** No special rights: no exclusive features, no closed part
   only RG Digital can run, and no "official host". RG Digital is the home for Dimitri's own projects (SHADE among
   them); its client work and business plans are kept outside SHADE's repositories.
19. **Managed hosting is mentioned, never pitched.** SHADE's own pages may say that managed hosting exists, from RG
   Digital or others. They advertise no offer, publish no price and promise nothing.
20. **Help comes from the project.** Questions go to GitHub Discussions on the `shade` repository; chat to Discord;
   announcements and release news to Mastodon on an EU instance. Until each account exists, pages carry a marked
   placeholder, never an invented address. Neither RG Digital nor a third party is SHADE's support channel. Security
   reports are not support: they go privately through GitHub's private reporting or to security@shadehq.dev.
21. **AI use is stated openly.** SHADE's code is mostly written with Claude Code; Dimitri reviews every pull request;
    security scans run, and an external penetration test comes before the first release (0018 point 10).
    - 21.1. The hard line: no customer data, production data, instance data, backups or secrets ever go into an AI
      tool.
    - 21.2. `AI_USE.md` in the `shade` repository says this, linked from the README and the docs.
22. **"Our approach".** A docs page, with a matching section on the site, uses Dimitri's model text of 24 November
    2026: why SHADE exists, that it stays yours, free and open source with one request, help from the project, built
    in Europe and usable anywhere, and honest about AI and about how young SHADE is. It is the one page that spells out
    the full name.
23. **What does not change.** SHADE's technical design (one instance per business or organisation, the Dutch and EU
    features, the plugin system, the roadmap), the Apache-2.0 licence, the DCO sign-off, and the wording rule of
    point 9, whose voice changed on 24 November 2026.
24. **The voice**: see point 9.
25. **Built in Europe first, usable anywhere.** EU rules are the baseline for everyone: privacy by design, export and
    erasure, no outside call unless switched on, the audit log and EU providers as defaults. What differs per country
    can be swapped, with the EU and the Netherlands built first: tax (EU VAT first), payments (Mollie first, more
    through the payments plugin), retention periods (the Dutch seven years is the default for Dutch setups, not a rule
    for everyone; a period per country is to be built, [0017](0017-privacy-and-the-european-market.md) point 4), and
    languages and address formats (Dutch and English first). The business running SHADE follows the law where it
    operates, and SHADE gives it the tools; the docs say so.
26. **Licence** (old 0023, old 0073; Dimitri, 28 October 2026). Not legal advice.
   - **All of SHADE's code is under the Apache License 2.0**: core and the apps, the SDK and the framework packages, the
     official plugins, `shade-docs`, `shade-site` and `shade-programs` ([0006](0006-programs-and-shade-desk.md) point 2),
     each version from the day it is published, with no change date and no change licence. `shade-workspace` has no
     licence: it only gathers the other repositories. Why: anyone can check what they may do without asking; a change
     sent back helps everyone, where a licence that limits use pushes people towards forks. Any use is
     allowed, hosting SHADE for others included.
   - **The attribution stays** through the `NOTICE` file a fork must keep (the licence's section 4(d)), `BRAND.md`
     (point 17) and the admin's About screen, which shows the `NOTICE` text from the built image so it stays visible in
     a running fork. Every package and repository carries the licence, and the release refuses one that does not.
   - **Contributions** come as issues, not pull requests: pull requests from outside the team are not accepted, the
     team does the work itself, and the person who opened an issue that leads to a fix or a feature is credited for
     it, in the commit that resolves it (`Reported by @<username>`) and in the release notes.
   - **Public at the first stable release:** `shade`, `shade-docs`, `shade-site`, `shade-programs`, every official
     plugin (website, appointments, commerce, analytics, error forwarding and nl; payments, forms, editorial and import
     public from the start), `shade-desk`, and `shade-frontend` once 0016 point 12 has moved the kit there, so anyone
     can run SHADE with a website and client services from public code. Each has its licence files, `SECURITY.md`,
     `CONTRIBUTING.md` and a README, its whole history scanned for secrets first, and GitHub's private vulnerability
     reporting and Dependabot alerts on from that day. Private: `shade-workspace`, `shade-brand`, and RG Digital's
     internal pages in a repository of their own. Making a repository public changes nothing in its licence.
   - **What a business owns:** its content, media, accounts and database; the plugins and sites made for it (under their
     own licence; the plugin template adds none); its server where it hosts itself. RG Digital holds the copyright of
     SHADE's code and the official plugins, under the licence above; no feature is paywalled (point 15). A provider's
     own contracts and terms are kept outside SHADE's repositories.
   - **The name and the logo** are RG Digital's work (`shade-brand` and the brand files in the code repositories), with
     no trademark registered or planned and one request in `BRAND.md` (points 16 and 17).
   - **No legal entity of SHADE's own yet:** RG Digital holds the copyright; an external penetration test comes before
     the first release ([0018](0018-errors-alerts-and-security-testing.md) point 10).
27. **Names** (old 0024, old 0074):
   - **SHADE**, renamed from its first name in October 2026 as a clean break: no fallbacks for old names. The full name,
     Self-Hosted Adaptive Data Engine, is spelled out on the "Our approach" page and nowhere under a headline (point
     13.5). How SHADE is described is point 9.
   - **The words for SHADE's parts were revised on 21 October 2026** (see Start here); the same clean break holds:
     nothing is live, so there are no aliases or fallbacks for the old names. A **user** is a visitor who signed in on
     a frontend, calling the **user API**; "visitor" still means anyone on the site, signed in or not, and the code's
     names for that keep the word.
   - **Domain** `shadehq.dev`: the site at `www.`, the docs at `docs.`, SHADE's own instance at `admin.`; examples
     reach an instance at an `admin.` host (`dash.example.com`).
   - **npm scope** `@shadestack`, the core package `@shadestack/core` (so no import reads `core/core`); the others keep
     their names under it. **GitHub organisation** `shadehq-dev`, which every link, checkout and published package's
     metadata point at.
   - **In code and at runtime** the names carry SHADE's prefix: `Shade*` in code, `SHADE_*` environment variables,
     `shade` in cookies, browser storage, events, CSS classes, attributes, meta tags, key derivation and default hosts,
     and API tokens start `shd_`. The frontend option is `adminOrigin`. The list is in `shade/kernel/README.md`.
   - **Not renamed:** the `SHADE_` prefix (none was named `cms`), Docker images, database names, plugins' package names
     (`shade-plugin-*`), and history, which keeps the names it was written with.

## Rejected alternatives
- **SHADE as a website CMS first.** It was the origin and old 0047's first answer. Most clients need systems, not sites;
  every instance showed Pages, the editor, Theme and Redirects although most frontends never use them.
- **A second framework or product per kind of client** (one for websites, one for tools). Two code bases for one team,
  and the base (sign-in, permissions, audit, privacy) built twice.
- **A category word in the name or the description** ("a self-hosted platform for client systems", "the SHADE engine",
  "headless CMS"). Each undersells or misnames what clients get, and dates fast. The name already ends in Engine.

## Threat model
Most rules that keep this record true are checked in other records.

| Threat | Defence | Proven by |
| --- | --- | --- |
| Core growing a website part again | The architecture test refuses parts named `pages`, `layout`, `theme`, `redirects`, `deploys` ([0003](0003-the-code-and-the-api.md), [0012](0012-the-module-sdk-and-how-modules-connect.md)) | `test/scripts/architecture/architecture.test.ts`: "has none of the website’s parts and imports none" |
| Core naming or coming to depend on a plugin, so it stops being optional | The installed-module names rule ([0011](0011-trusted-and-untrusted-modules.md)) | `test/scripts/installed-module-names.test.ts`: "finds no plugin’s name in core’s other files" |
| A business unable to leave | The backup handed over, the readable export, the image and packages ([0007](0007-postgres-and-redis.md) points 9 to 11); the licence ([0005](0005-releases-docs-and-the-native-flake.md)) | `apps/api/test/console/restore.test.ts`: "copies the latest backup as it is, encrypted, with a README, and prints no secret"; `shade/test/features/instance-export/server/export.test.ts`: "streams a .tar whose files match the manifest, holds the content and no secret, and is audited before the first byte" |
| A package ships under another licence, or without `LICENSE` and `NOTICE` | The release script refuses it | `test/scripts/release-packages.test.ts`: "finds every package Apache-2.0 under the repository's LICENSE and NOTICE, and refuses another field or file" |
| An instance trusts RG Digital's key without its operator choosing it | No key is trusted by default; the operator sets `SHADE_TRUSTED_MODULE_KEYS` | To be built (the default is empty in `apps/api/src/config.ts`; no test pins it) |
| Old framing returns in docs or site copy (private plugins, trademark lists, hosting offers) | This record, the wording rule, review of each docs PR | To be built (no check; review only) |

## Revisit when
- Managed hosting starts (RG Digital's, through a BV, or another provider's): check the leaving rule (point 7) and
  points 18 and 19 against it.
- SHADE gets a legal entity of its own: the `NOTICE`, the copyright holder and point 16.
- The community accounts exist: the placeholders of point 20 are replaced and this line goes.
- A shop scenario is load-tested: until then no performance claim against other shop software is published.
- Someone rebrands SHADE and sells it as their own: whether a request is still enough.
