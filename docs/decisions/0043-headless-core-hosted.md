# 0043 — A bare, headless core, hosted by RG Digital

**Status: Replaced in part by [0047](0047-site-as-a-frontend.md) (point 3), amended by [0059](0059-website-editing-is-an-official-plugin.md)** (October 2026).
Amends [0005](0005-one-server-per-client.md), [0012](0012-foundation-services.md),
[0017](0017-one-image-every-client.md) and [0042](0042-no-own-site-and-framework-packages.md). Plugins are in
[0044](0044-installed-plugins.md); the licence follows in [0023](0023-licence-and-ownership.md).

**Replaced in part by** [0047](0047-site-as-a-frontend.md): point 3's website plugin was not built. 0047 kept pages, blocks, layout, theme, redirects, preview and forms in core and moved SHADE's site and analytics out. Platform plan step 7 (decision 0059) brings point 3 back in part: website editing becomes an official plugin; forms stay in core.

**Amended by** [0059](0059-website-editing-is-an-official-plugin.md) (point 3, in part: website editing is the official plugin `website`; forms stay in core, analytics is already a plugin).

## Context
- RG Digital's services are integrations, custom tools and automation (rg-digital.dev/en/services), not websites.
  Each of them needs the same base: sign-in, users and roles, stored data, an API, email, a place to run jobs.
- SHADE started as a website CMS and grew into that base: since 0041 and 0042 it works headless, for other
  frontends and without a website. But core still holds everything, the website included, and every plugin ships in
  every image.
- Dimitri wants SHADE to be that base first: a headless CMS, with the website as one thing a client may add. Clients
  should be able to have their own services built into it, and own that code.

## Decision
1. **SHADE is a headless CMS first.** Core holds what every plugin and service relies on, and nothing that only one
   kind of client needs.
2. **What core holds:**
   - the platform: database, service context, permissions, hooks, jobs, errors, the vault, the plugin loader;
   - sign-in and accounts: editors (Better Auth, two-factor, passkeys), users, roles and custom roles, API tokens;
   - content: collections and entries, media, languages, versions, scheduled publishing, reviews, releases;
   - the audit log, settings, email, privacy and retention, AI access (MCP);
   - the shared services plugins build on (0012): payments, scheduling, visitor accounts and consent. They stay in
     core so a plugin can count on them; no plugin depends on another plugin.
3. **The website becomes an official plugin**: pages and the visual editor, layout, theme, redirects, preview, forms,
   site analytics and the Astro site build. A client who wants a website installs it; a headless client never sees
   it. This replaces the "own website" switch of 0042 once it is built. Until then the switch stays.
4. **A fresh instance has no plugins.** Official plugins (the website, the shop, appointments) and client plugins
   are installed per instance (0044).
5. **RG Digital hosts and manages the instances.** One server (or Coolify app) and one database per client still
   (0005). RG Digital updates SHADE and the installed plugins, from a private registry, in waves, with a backup
   before each migration (0017). Being open source is not needed for any of it.
6. **A client can always leave.** On request, and at the end of the contract, they get: a dump of their database,
   their media, the image version they run and the plugin packages they have installed, with their source for
   plugins made for them. With the licence (0023) that is enough for another developer to run and change their
   instance without RG Digital. This is written in the client contract.
7. **Postgres stays the only database.** Splitting plugin data into other databases would lose the transactions,
   foreign keys, privacy and retention queries and single backup that span core and plugins. The roadmap item
   "other databases" is closed. A SQLite file per sandboxed plugin, as its own storage, may come later (0044).

## Consequences
- Moving the website out of core into a plugin is a large refactor: the page editor and its admin screens, the site
  build and runner, and the parts of `entries` that only pages use. It comes after installed plugins (0044) work,
  because the website plugin needs everything they need.
- The "own website" switch (0042), `SiteSettings.ownSite`, goes away with that move; headless is the default.
- 0017's "clients never get code of their own" no longer holds: they get plugins (0044). The image stays one for
  every client.
- The roadmap's release pipeline stays, as a private one.

## Revisit when
- A client needs data that must live outside Postgres (then a data source, 0013, not a second database).
- Hosting by RG Digital stops being the main way SHADE is used.
