# 0001 — What SHADE is, and an open project for the business

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built: wording, repositories and the principles, with no code of its own. Changes: [history](history/0001.md).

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
  how an instance runs is in [0004](0004-an-instance.md).
- Old 0043 point 3 (the website as a plugin) was replaced by old 0047 and came back in part with old 0059. What holds is
  in [0012](0012-the-plugin-sdk-and-how-plugins-connect.md).
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/1.start/3.glossary.md`): the **team**
  (was "editors" and core's users) uses the admin; a **user** (was "visitor account") is a visitor who signed in on a
  frontend, and the API browsers on a frontend call is the **user API**, `/api/v1/user/*` (was the visitor API,
  `/api/v1/visitor/*`). "Visitor" still means anyone on the site, signed in or not: the render context's `visitor`, the
  tree's `visitor` bindings and the content API's `visitorAccounts` keep the word, and so do the signed `abilities`
  kinds (`visitorRoutes`…). Also the **kernel** (was `platform/`); **capabilities** (was "services plugins build on");
  the **forms intake** (was "forms" in core; since 18 November 2026 it is the forms plugin's). The naming pull requests that renamed the code are listed in
  [0003](0003-the-code-and-the-api.md) point 18.

SHADE was described as the base RG Digital builds client systems on: "it runs underneath client systems", RG Digital
hosting its clients on Coolify, three official plugins kept private as signed packages, and a trademark policy with
lists of what others may and may not say. That framing made SHADE look like an agency's in-house product.

On 19 November 2026 Dimitri set SHADE's position apart from RG Digital's, after Coolify's approach: SHADE is an open
project of its own, written for the businesses and organisations that run on it. Anyone may host it. The name carries a request,
not a claim. Help comes from the project. RG Digital built it and is one possible provider among others.

On 24 November 2026 Dimitri widened the audience to organisations, named the people who set SHADE up as the second
audience, and settled the one-liner, the description, the "Our approach" text and the voice SHADE writes in. points 13,
6, 8, 12 and 13 changed, and points 24 and 25 were added.

## Decision
1. **SHADE is the base businesses and organisations run their own systems on.** It is an open project of its own, free under
   Apache-2.0 ([0001](0001-what-shade-is.md)). Sign-in, accounts, permissions, the admin, the API, the
   audit log, the error log, privacy and security are built in. Each business adds the official plugins it needs,
   optionally one plugin of its own, and a frontend of its own. The frontend and the business's own plugin hold only
   what is specific to it; everything else stays SHADE's.
2. **Website editing is one optional plugin, not what SHADE is.** It is the official plugin `website`, installed for
   clients with a site ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)). A client without a site never sees it.
3. **Core holds only what every plugin and system relies on**, and nothing that only one kind of client needs (old 0043
   points 1 and 2):
   - the kernel (the folder `kernel/`, was `platform/`): database, service context, permissions, hooks, errors, the
     vault, the plugin loader;
   - the team and users: the team's sign-in (Better Auth, two-factor, passkeys), roles and custom roles, API tokens, and
     user accounts on the frontends ([0010](0010-permissions.md),
     [0009](0009-signing-in.md));
   - content: collections and entries, media, languages, versions, scheduled publish, reviews and releases
     ([0008](0008-content.md),
     [0008](0008-content.md));
   - the audit log, settings, privacy and retention, consent, AI access (MCP);
   - the capabilities plugins build on, with their providers in foundation: email, payments, kv, the queue,
     processes, live updates, notify, private files and outgoing webhooks
     ([0011](0011-trusted-and-untrusted-plugins.md), [0013](0013-capabilities-shade-gives-plugins.md)). A plugin that needs a
     container next to SHADE names the client program it requires (the `programs` capability,
     [0006](0006-programs-and-shade-desk.md) point 2); there are no side containers
     ([0002](0002-what-belongs-in-core.md) point 9.4). The capabilities stay in core so a plugin can count on them; no plugin
     depends on another plugin for them.
4. **A fresh instance has no plugins.** Official plugins (website, analytics, commerce, appointments) and client plugins
   are installed per instance ([0011](0011-trusted-and-untrusted-plugins.md)).
5. **Plugins are for features a client switches on as a whole** (old 0025): a shop, appointments, a website, the
   client's own system. A small thing every client could use belongs in core or in a capability.
6. **The HTTP API is the product.** Any frontend uses SHADE over the versioned API; SHADE's own site is one consumer of
   it, in its own repository (old 0032 point 1, [0016](0016-frontends-and-the-rendering-core.md)). A frontend that
   already has its own UI takes only what it needs, at one of three levels (old 0032):
   - **analytics only**: a script tag with a site key, from the analytics plugin;
   - **data**: the client reads collections and media, visitors' forms post to the forms plugin's route on the user API, the
     site keeps its own components;
   - **pages**: the site renders SHADE's node trees, with SHADE's renderers for its framework or its own.

   And no site at all: collections, media, forms, users and plugins work without one (old 0032 point 6).
7. **A client can always leave.** On request, and at the end of a contract, a client gets:
   - a dump of their database and media: the latest encrypted backup with its key
     ([0007](0007-postgres-and-redis.md) point 9; `restore.mjs handover` copies it,
     point 9.9), or one downloaded from the admin and restored on a server of their own (point 10);
   - beside it, the instance's readable export: one `.tar` of its content that needs no SHADE to read
     ([0007](0007-postgres-and-redis.md) point 11), since only SHADE can restore a backup;
   - the image version they run, and the plugin packages they have installed, with the source of the plugins made for
     them (old 0043 point 6);
   - the docs: an export of the docs site, or access to `shade-docs` (old 0045,
     [0005](0005-releases-docs-and-the-native-flake.md) point 2);
   - the fiscal records the law keeps ([0002](0002-what-belongs-in-core.md) point 21.9), in the dump and the export, so the client
     can keep them for as long as the law asks after the contract ends;
   - which outside accounts the instance is connected to, and how to connect each again. OAuth grants and their tokens
     are never exported: whoever runs the instance next authorises again ([0002](0002-what-belongs-in-core.md) point 9.9).

   With the licence (point 26) that is enough for anyone to run and change
   the instance without RG Digital or any other provider. Any competent developer must be able to take an instance
   over: plain TypeScript, a familiar layout, no licence keys and no outside service that
   SHADE needs to run (point 10).
8. **Who it is for:** businesses and organisations, with the owner first; the developer, agency or host who sets
   SHADE up is the second audience (point 13). The site and the docs'
   opening pages speak to the owner; the developer pages to the person setting it up. One instance is one business
   ([0004](0004-an-instance.md) point 1). Tenancy is never in scope: organisations group a business's customers inside
   its instance ([0009](0009-signing-in.md) point 22), and a product that serves several businesses runs an instance
   for each.
9. **The wording rule** (old 0074, Dimitri), for the admin, emails, the docs, the README, `AGENTS.md`, code comments and
   these records:
   - SHADE gets no category word. Never "CMS", "platform", "engine" or "headless platform" for SHADE itself. Say what it
     does: it is the system your website, shop and bookings run on, and that stays yours.
   - "Self-hosted" goes in its own sentence ("SHADE is self-hosted."), never as an adjective in front of a category.
   - The full name appears at most once per page.
   - The voice of point 24: mixed sentence lengths, paragraphs for
     what people read through, a concrete example over a claim, no formulas, no hype. It replaces "plain words, short
     sentences" (24 November 2026).
   - Names follow it too: no `cms` in a name, and no name that repeats a word (`@shadestack/core`, not
     `@shadestack/shade`; [0005](0005-releases-docs-and-the-native-flake.md)).
   - History keeps its words: the old records and the archive in git, and the dated plans (`plans/` in the private
     `shade-workspace`), are not rewritten.
   - The words for SHADE's own parts are the glossary's (shade-docs `content/1.start/3.glossary.md`): one word per
     concept, the same in the records, the docs, the admin and the code.
10. **SHADE needs no outside service to run.** Every outside call is the business's choice: declared, off by default,
    made through the kernel's outbound path (`kernel/outbound.ts`) with a circuit breaker
    ([0011](0011-trusted-and-untrusted-plugins.md) point 13, [0018](0018-errors-alerts-and-security-testing.md) point 13), and sent to the EU or the
    client's own servers unless the docs name the transfer ([0017](0017-privacy-and-the-european-market.md) point 3). A host outside the EU
    is the business's named choice, never a default.
    - **The one exception: the update notice** (batch UP3). SHADE asks nobody about newer versions of itself unless the
      operator sets a feed (`SHADE_UPDATE_FEED_URL`): opt-in, off by default, with no default address, the operator's
      own choice of feed. It is a plain GET of a small JSON file (format 1, checked with a strict schema, at most 64 KB,
      5 seconds) through the outbound path under the updates' own breaker; it sends nothing about the instance, is kept
      for six hours, and only tells: Settings, Updates names a newer release with its notes, and nothing is downloaded
      or installed. Updating stays the operator's step ([0004](0004-an-instance.md) point 5).
11. **The principles, in one list.** Each is decided in the record named; this list is the way in.
    1. SHADE needs no outside service to run; every outside call is the business's choice (point 10).
    2. One instance is one business; no instance shares a Postgres or Redis server with another ([0004](0004-an-instance.md)
       point 1).
    3. The instance runs from the image or the flake, frontends anywhere, the instance never on a third-party edge
       ([0004](0004-an-instance.md) point 1).
    4. One mechanism per concern: one permission model, one event bus, one capabilities declaration, one outbound path
       ([0010](0010-permissions.md), [0014](0014-one-event-bus-and-realtime.md), [0011](0011-trusted-and-untrusted-plugins.md)).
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
        events, `requires` calls and core's shared parts ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 23).
    14. Core never knows a plugin, and a provider is named only in its driver ([0011](0011-trusted-and-untrusted-plugins.md) point 3).
    15. Releases only add, from 0.1.0; before it nothing is live ([0004](0004-an-instance.md) point 6).
    16. Experimental covers the SDK's shape, never stored data ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 6).
12. **SHADE is a project in its own right.** It is open source under Apache-2.0. It is not RG Digital's in-house
   product, and it does not exist only to serve RG Digital's clients. "Free" means the licence (free to use, change and
   build on), not a promise about price.
13. **SHADE is for businesses and organisations.** Shops, practices and studios, but also clubs, foundations and
   verenigingen. Businesses are the main example, not the fence around it.
   - 13.1. Someone else usually sets SHADE up: a developer, an agency or a host. They are the second audience. The site
     and the docs' opening pages speak to the owner about what they get; the developer pages speak to the person
     setting it up about how it works.
   - 13.2. The core promise is "it's yours". Whoever builds it, the developer can leave and the host can change, and the
     business keeps the system, the data and the setup.
   - 13.3. What it replaces: WordPress with a pile of plugins, a custom build only one developer understands, and a
     stack of subscriptions. The first doors are shown side by side: a shop, bookings and a content-driven site.
   - 13.4. Words for owners: "your own setup, on a server you choose", not "instance" or "your own server". Developer
     pages, the code and the API keep "instance".
   - 13.5. The one-liner, used on the home page and as the GitHub description (the first line alone where only one
     fits): "Hosted by you or for you, shaped to fit, and always yours. Start with a website, a shop or bookings, and
     add what you need as you go." The full name belongs on the "Our approach" page, not under a headline; outside the
     full name, "engine" stays out of the copy.
   - 13.6. The vision: a free, open-source base that businesses and organisations run their own systems on, which they
     own and are never locked into, whoever sets it up for them.
14. **Anyone may host and run SHADE**, commercially too, with no licence fee, no licence key and no permission.
   Managed hosting of SHADE by others is fine, the way WordPress hosting works. Every licence, policy and term around
   SHADE matches this.
15. **No paywalled features, ever.** Every official plugin is free and public under Apache-2.0.
   - 15.1. Appointments, commerce, analytics and error forwarding go public at the first release. The planned plugins
     (payments, forms, editorial, import) are public from the start.
   - 15.2. Another host installs and runs them without anything only RG Digital holds. Signing stays as 0011 decides:
     the public key that signs the official packages is published in the docs, and any operator may build a plugin
     from its source and sign it with a key of their own, or approve the package.
16. **The name and the logo: made by RG Digital, with no trademark claim.** RG Digital made the name SHADE and its
   logo, and the `NOTICE` attribution stays. There is no plan to register SHADE as a trademark: no ® or ™, and nothing
   is worded as if the name were a registered or enforceable trademark. The brand files say RG Digital made them, with
   no usage rules. The KvK trade name is a fact about the company and is not a trademark.
17. **`BRAND.md` is a short, plain note** (named `TRADEMARKS.md` until 24 November 2026, a name that suggested more
   than a note). It says SHADE is Apache-2.0 and free for any purpose, and that RG
   Digital made the name and the logo. It ends with one request, framed as a request and not a rule: "The licence
   allows it, but please don't rebrand SHADE and sell it as your own product." It has no list of allowed uses, no
   permission form, no enforcement language and no partner scheme.
18. **RG Digital is one possible provider, not the gatekeeper.** It gets no special rights: no exclusive features, no
   closed part only RG Digital can run, and no "official host". RG Digital is the home for Dimitri's own projects
   (SHADE among them); its client work and business plans are kept outside SHADE's repositories.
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
    features, the plugin system, the roadmap), the Apache-2.0 licence, the DCO sign-off, and the wording rule of 0001
    point 9 apart from its voice, which point 24 replaces.
24. **The voice.** The old "plain words, short sentences" made the copy choppy. Docs, the site, READMEs and every new
    text now mix sentence lengths: a longer sentence explains a thought, and a short one lands it. Anything people read
    through is written in paragraphs, and lists are kept for reference (settings, steps, specs). We write as if
    explaining it to an owner across the table, with "you" and "we", and give a concrete example rather than claim a
    promise. No formulas: no "It isn't X. It's Y." contrasts, no reflexive lists of three, no bold label in front of
    every point, no stacks of negations. The rest of point 9 holds: no category word, no hype, nothing promised
    that isn't built, "self-hosted" in its own sentence and the full name at most once per page.
25. **Built in Europe first, usable anywhere.** EU rules are the baseline for everyone: privacy by design, export and
    erasure, no outside call unless switched on, the audit log and EU providers as defaults. What differs per country
    can be swapped, with the EU and the Netherlands built first: tax (EU VAT first), payments (Mollie first, more
    through the payments plugin), retention periods (the Dutch seven years is the default for Dutch setups, not a rule
    for everyone; a period per country is to be built, [0017](0017-privacy-and-the-european-market.md) point 4), and
    languages and address formats (Dutch and English first). The business running SHADE follows the law where it
    operates, and SHADE gives it the tools; the docs say so.
26. **Licence** (old 0023, old 0073; Dimitri, 28 October 2026). Not legal advice.
   - **SHADE's code is under the Apache License 2.0** (`Apache-2.0`): core and the apps, the SDK and the framework
     packages, the official plugins (`shade-plugin-*`), `shade-docs`, `shade-site` and `shade-programs`
     ([0006](0006-programs-and-shade-desk.md) point 2). Each version is Apache-2.0 from the day it is
     published; there is no change date and no change licence. `shade-workspace` has no licence: it only gathers the
     other repositories to work on them together.
   - **Why:** anyone should be able to check what they may do with the code without asking. A change sent back as a
     pull request helps everyone who runs SHADE; a licence that limits use pushes people towards forks instead. Any use
     is allowed, hosting SHADE for others included.
   - **What keeps the attribution:** the `NOTICE` file, which a fork must keep under the Apache License (its section
     4(d)); `BRAND.md`, a short note with one request (point 26's name paragraph); and the admin's About screen, which shows the `NOTICE` text read from the built image (`apps/api/src/http/controllers/about.ts`), so it
     stays visible in a running fork.
   - `package.json` `license` is `Apache-2.0` everywhere. Each repository has the Apache License as `LICENSE` and
     SHADE's `NOTICE`. `pnpm release:packages` refuses a package with another `license` or a licence file of its own,
     and checks that every packed tarball carries `LICENSE` and `NOTICE`. `apps/admin/LICENSE` (the MIT notice of the
     Nuxt UI dashboard template) stays, and `NOTICE` names it.
   - **Contributions:** outside pull requests are welcome, signed off under the Developer Certificate of Origin
     (`git commit -s`, `CONTRIBUTING.md`); no contributor agreement, since there is no later licence choice for one to
     keep.
   - **Repositories public at the first stable release:** `shade`, `shade-docs`, `shade-site`, `shade-programs`, every
     official plugin (`shade-plugin-*`: website, appointments, commerce, analytics, error forwarding and nl; payments,
     forms, editorial and import are public from the start), `shade-desk`, and `shade-frontend` once 0016 point 12 has moved
     the kit there, so anyone can run SHADE with a
     website and client services from public code, as the docs describe (roadmap, "Public repositories and CI"). Each
     has `LICENSE`, `NOTICE`, `SECURITY.md`, `CONTRIBUTING.md` and a README, and its whole history is scanned for
     secrets, before it goes public (`shade` on 19 October 2026 with gitleaks: no real secrets; four test fixtures
     allow-listed in `.gitleaks.toml`); GitHub's private vulnerability reporting and Dependabot alerts are switched on
     that day. RG Digital's internal pages are kept in a private repository of their own.
   - **Private:** `shade-workspace`, which only gathers the repositories for SHADE's maintainers; `shade-brand`.
     Making a repository public changes nothing in its licence.
   - **What a business owns:** its content, media, accounts and database; the plugins and sites made for it (their own
     code under their own licence; the plugin template adds none); its server where it hosts itself. RG Digital holds
     the copyright of SHADE's code and the official plugins, under the licence above. Every official plugin is free
     and public; no feature is paywalled (point 15). A provider's own
     contracts and terms are its business documents, kept outside SHADE's repositories.
   - **The name and the logo:** RG Digital made the name SHADE, the logo and the brand files (`shade-brand`, and the
     brand files in the code repositories). No trademark is registered or planned. `BRAND.md` asks, as a request
     and not a rule, that no one rebrands SHADE and sells it as their own product
     (points 16 and 17).
   - **No legal entity of SHADE's own yet:** RG Digital holds the copyright; an external penetration test comes before
     the first release ([0018](0018-errors-alerts-and-security-testing.md) point 10).
27. **Names** (old 0024, old 0074):
   - **SHADE**, renamed from its first name in October 2026 as a clean break: no fallbacks for old names. The full name
     is Self-Hosted Adaptive Data Engine, spelled out on the "Our approach" page and nowhere under a headline
     (point 13.5). How SHADE is described (no category word) is in
     [0001](0001-what-shade-is.md).
   - **The words for SHADE's parts were revised on 21 October 2026** (team and users, trusted and untrusted plugins,
     capabilities, manifest parts, schedules and processes, the content API, rebuild and build, the layers). The
     glossary in shade-docs (`content/1.start/3.glossary.md`) lists each with its Dutch admin word and what it
     replaces; the naming pull requests that renamed the code are listed in [0003](0003-the-code-and-the-api.md) point
     18. The same clean break holds: nothing is live, so there are no aliases or fallbacks for the old names.
   - **Domain** `shadehq.dev`: the site at `www.shadehq.dev`, the docs at `docs.shadehq.dev`, SHADE's own instance at
     `admin.shadehq.dev`. Examples reach an instance at an `admin.` host (`admin.example.com`).
   - **npm scope** `@shadestack`; the core package is `@shadestack/core` (entry points `@shadestack/core/services` and
     `@shadestack/core/permissions`, so no import reads `core/core`); the others keep their names under it
     (`@shadestack/plugin-sdk`, `@shadestack/tree`, `@shadestack/astro`, …).
   - **GitHub organisation** `shadehq-dev`: every link, submodule URL, CI checkout and the security reporting address
     point there; published packages' `repository`, `bugs` and `homepage` name their repository and
     `https://docs.shadehq.dev`.
   - **The frontend option** `adminOrigin` (the admin's origin a preview accepts messages from and may be framed by),
     with `data-admin-origin` on the site.
   - **Code and runtime names:** `Shade*` in code (`ShadeError`, `ShadePlugin`, `createShadeClient`, `useShade`);
     environment variables `SHADE_*` (`SHADE_API_ROLE`, `SHADE_API_URL`, `SHADE_ADMIN_URL`, `SHADE_API_TOKEN`,
     `SHADE_USER_URL`, `SHADE_MEDIA_BASE_URL`, `SHADE_TEST_*`) and the site's build secret `shade_api_token`; cookies
     `shade.*` (the team), `shade_user.*` (users), `shade_admin_locale`; browser storage `shade-consent` and the
     islands' kept state `shade.kept.<name>` ([0015](0015-pages-are-typed-data.md)), the `shade:consent` event;
     CSS classes `.shade-*`, `data-shade-*` attributes, the meta tags `shade-user-api` and `shade-preview`, the preview
     bridge's `source: 'shade'`; key derivation: the vault's HKDF salt `shade` with purposes `shade:secrets` and
     `shade:plugin-settings`, and the users' auth key `shade:user-auth:`; default hosts `shade-api` and
     `shade-preview`; API tokens prefixed `shd_` (older `vsl_` tokens are refused).
   - **Not renamed:** environment variables keep the `SHADE_` prefix (none was named `cms`), Docker images (`shade`,
     `shade-site`, `shade-preview`, `shade-site-runner`), database names (`shade`, `shade_e2e_*`, `shade_test_*`),
     plugins' package names (`shade-plugin-*`), and history: the old archive in git and the dated plans keep the names
     they were written with.
   - Names follow the wording rule: no category word for SHADE, and no name that repeats a word.

## Rejected alternatives
- **SHADE as a website CMS first.** It was the origin (old 0043 context) and old 0047's first answer, which kept
  the website's parts in core. Most clients need systems, not sites; every instance showed Pages, the editor, Theme and
  Redirects although most frontends never use them (platform plan, point 4).
- **A second framework or product per kind of client** (one for websites, one for tools). Two code bases for one team,
  and the base (sign-in, permissions, audit, privacy) built twice.
- **A category word in the name or the description** ("a self-hosted platform for client systems", "the SHADE engine",
  "headless CMS"). Each undersells or misnames what clients get, and dates fast. The name already ends in Engine.

None recorded.

## Threat model
This record has no checks of its own. The rules that keep it true are in other records:

| Threat | Defence | Proven by |
| --- | --- | --- |
| Core growing a website part again | The architecture test refuses parts named `pages`, `layout`, `theme`, `redirects`, `deploys` ([0003](0003-the-code-and-the-api.md), [0012](0012-the-plugin-sdk-and-how-plugins-connect.md)) | `test/scripts/architecture/architecture.test.ts`: "has none of the website’s parts and imports none" |
| Core naming a plugin, so a plugin becomes part of SHADE | The plugin names rule ([0011](0011-trusted-and-untrusted-plugins.md)) | `test/scripts/plugin-names.test.ts`: "finds no plugin’s name in core’s other files" |
| A business unable to leave | The backup handed over, the readable export, the image and packages ([0007](0007-postgres-and-redis.md) points 9 to 11); the licence ([0005](0005-releases-docs-and-the-native-flake.md)) | `apps/api/test/console/restore.test.ts`: "copies the latest backup as it is, encrypted, with a README, and prints no secret"; `shade/test/features/instance-export/server/export.test.ts`: "streams a .tar whose files match the manifest, holds the content and no secret, and is audited before the first byte" |

| Threat | Answer | Test |
| --- | --- | --- |
| A package ships under another licence, or without `LICENSE` and `NOTICE` | The release script refuses it | `test/scripts/release-packages.test.ts`: "finds every package Apache-2.0 under the repository's LICENSE and NOTICE, and refuses another field or file" |
| Core comes to depend on one plugin, so it stops being optional | The plugin names rule ([0011](0011-trusted-and-untrusted-plugins.md)) | `test/scripts/plugin-names.test.ts`: "finds no plugin’s name in core’s other files" |
| An instance trusts RG Digital's key without its operator choosing it | No key is trusted by default; the operator sets `SHADE_TRUSTED_PLUGIN_KEYS` | To be built (the default is empty in `apps/api/src/config.ts`; no test pins it) |
| Old framing returns in docs or site copy (private plugins, trademark lists, hosting offers) | This record, the wording rule, review of each docs PR | To be built (no check; review only) |

## Consequences
- `AGENTS.md` in `shade` (which its `CLAUDE.md` loads) describes SHADE in these words in its first paragraph and its
  "Direction" list: no "hosted by RG Digital" as part of what SHADE is, no Coolify as the only way to run it
  ([0004](0004-an-instance.md)), trusted and untrusted plugins instead of signed and unsigned
  ([0011](0011-trusted-and-untrusted-plugins.md)), the container roles with the worker role
  ([0004](0004-an-instance.md)), and a glossary section pointing to the docs' glossary.
- The docs' home page (shade-docs `content/index.md`), its getting-started pages and the README follow the same words.
  The home page's "pages are edited in the admin and rendered by a fully static Astro site" is about the website plugin
  and moves to its pages.
- The platform plan's proposed wording is closed: not taken.

## Revisit when
- Managed hosting of SHADE starts, from RG Digital or others: check the leaving rule (point 7) against it, with
  [0001](0001-what-shade-is.md).

- Managed hosting starts (RG Digital's, through a BV, or another provider's): check points 18 and 19.
- SHADE gets a legal entity of its own: the `NOTICE`, the copyright holder and point 16.
- The community accounts exist: the placeholders of point 20 are replaced and this line goes.
- A shop scenario is load-tested (R0): until then no performance claim against other shop software is published.
- Someone rebrands SHADE and sells it as their own: whether a request is still enough.
