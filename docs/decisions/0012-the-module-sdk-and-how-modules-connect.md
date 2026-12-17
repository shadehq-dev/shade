# 0012 — The module SDK, where modules appear, and how modules connect

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except, each with its first user and marked in its point: the rest of point 27's panels, point 28's tools for the plugins without them, and commerce's order status and appointments' booking in point 29. Comparing the contract with the last release's runs in the release script, a no-op until the first release (point 6). How it is built: `shade/modules/packages/packages/README.md` (the SDK, its contract and release, admin places, requirements, contributions and calls), `shade/modules/admin-shell/dashboard/README.md` (point 22) and `shade/modules/errors/errors/README.md` (point 15). Amended by [0019](0019-kernel-modules-and-flavours.md) (accepted 2 December 2026, to be built): points 2, 4 and 22; the body changes with the batch that builds each. Changes: [history](history/0012.md).

## Context
Every plugin, official or a client's own, is built on one package, `@shadestack/module-sdk`. It began as one entry point
so plugins stopped importing core's files by relative path, where a refactor in core could break a plugin unseen. It
was trimmed when it turned out to hand plugins every core table and any plugin's secrets, and became a written promise:
a contract file, deprecations, a changelog and real versions. Plugins got places in the admin beyond their own pages.
Trusted and untrusted plugins are [0011](0011-trusted-and-untrusted-modules.md)'s; what this record once gave "plugins
with full access" is for trusted plugins. Publishing goes to npm under the owned `@shadestack` scope
([0005](0005-releases-docs-and-the-native-flake.md)); this record keeps what the SDK's package promises. The words
(manifest, manifest parts, core and feature parts, team members, content API, `Published*`) are the glossary's;
[0003](0003-the-code-and-the-api.md) point 18 lists every earlier name. "Visitor" still means anyone on a frontend.

A reading of the code on 17 November 2026 found the official plugins apart but barely connected: each kept its own copy
of a person as a bare email, website editing was the only receiver of contributions, nothing heard the event bus, no
plugin called another, and only website editing had MCP tools. Points 23 to 34 decide how they connect without one
owning a part of another.

## What it decides
1. **One entry for plugins.** `@shadestack/module-sdk` is the only package a plugin imports from SHADE, beside its own
   folder and, for a plugin that gives the website plugin starter components, the website plugin's SDK (an optional
   peer whose builders the plugin bundles, [website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) point 13). A lint rule holds the official plugins and
   the template to it. Shared libraries (Vue, Nuxt UI, Zod, the database client) come from SHADE and are never bundled.
   Behind the SDK, core may change freely. Core's feature that manages plugins is the plugin manager, so "plugins" means
   the plugins themselves.
2. **Core's tables are not in the SDK.** A module reaches core's data through services that check permissions,
   validate, write in a transaction and audit: references to a team member (set to null on delete) and to an account
   (cascade, [0009](0009-signing-in.md)), lookups that are not about trees, the content services checking the context's
   actor, acting as the module's own actor ([0011](0011-trusted-and-untrusted-modules.md)) and the account helpers. Tests
   keep the tables through the testing entry, which follows core's services more loosely than the SDK does.
3. **A plugin reads its own settings only**, for the plugin core recorded on a context it made, never for a name a
   plugin's code sets on a context of its own (FORBIDDEN otherwise). Core's own code reads any plugin's settings through
   a call that is not in the SDK.
4. **Plugins audit their own actions.** The audit recorder and the system actor stay in the SDK; the system's actions
   are told apart from a plugin's by the actor's role and name and by the plugin the audit row names.
5. **The SDK's names are a contract.** It lists per entry point every name a plugin may rely on (values and types, as
   TypeScript sees them), the manifest's parts and the admin host's names, each with `since` and its kind; a test fails
   on a name it does not list, one of another kind, and a listed name gone without a deprecation (a gone entry point is
   all its names gone). The first contract is 0.1.0's, every name `since: "0.1.0"`. The contract and the warnings about a
   plugin are exported for tools outside SHADE (a plugin hub, a CI linter); SHADE's release guards stay internal.
   - The 0.1.0 surface was reviewed name by name (25 November 2026): only the test database's address and the release
     guards became internal. The business helpers and shape types stay a plugin's toolbox, as the business layer is
     ([0002](0002-what-belongs-in-core.md)), even where no official plugin uses them yet.
   - **Public surface.** Every entry point is a named list, never `export *`; what only tests use sits in the testing
     entries. A name is exported when a plugin, starter or the docs use it through that entry, or it belongs to the
     business toolbox; a name only the SDK's own tests need is not. The website plugin's SDK does the same.
6. **A name goes only after a deprecation kept for a minor version, from the first release.** 0.1.0 has no release
   date; until it is released, names change directly in the contract with a release note. From then on a name is marked
   deprecated in the contract and on its declaration (the test checks both agree) and may be removed no earlier than the
   next minor; an earlier removal, one without a deprecation, a deprecation dated before the name was added and one whose
   version never shipped are refused. A plugin using a deprecated name is warned about by name when the API loads it and
   when `shade-plugin build` packages it; types are covered by the deprecation tag when it is type-checked. The Plugins
   screen does not show these warnings yet.
   - The release script compares the contract with the last released one (as built, 14 November 2026): every name that
     release listed must still be listed, with the same kind and `since`, so a name taken out of the code and the
     contract together stops the release; a missing tag stops it too. Before the first release it is a no-op.
   - **Experimental names** (15 November 2026). A name may be marked experimental: it works, but its shape may change in
     a minor version, from 1.0 too; its removal still needs a deprecation, kept for a minor version rather than until the next major. It covers the SDK's
     shape only: stored data follows the release rules ([0004](0004-an-instance.md) point 6). A name leaves the list when
     a second, different plugin uses it, never a fixture; an admin pattern when a second screen does (point 16). In 0.1
     that covers the manifest parts work in 0002 will reshape or no official plugin uses yet, and the newest primitives
     (events, webhooks, OAuth2, money, bulk mail, build hooks, sockets, notify's choices and more; the list with each first
     user is in the plugin manager's README). A plugin that sets an experimental part gets a notice naming it, at build and
     at load, and the changelog lists them.
7. **SHADE's version is the SDK's.** The SDK, `@shadestack/core` and `@shadestack/svg` carry SHADE's version and move
   with it. The frontend kit lives in `shade-frontend` on a line of its own ([0016](0016-frontends-and-the-rendering-core.md) point 12).
   - **The website plugin's package has a line of its own** ([website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) point 20): the SDK as a peer with one caret range
     that holds the version its tests ran against, its own changelog, repository and release job, which hold it to the
     rules SHADE's release script holds an adapter to.
   - **The Next.js, Nuxt and SvelteKit adapters have lines of their own**, so a framework major ships as an adapter
     release without a kit release. The Astro adapter stays on the kit's line: SHADE's site and plugins' site parts use it.
   - **An adapter supports a range of kit versions**: the kit's client, render and interactions packages as peers, never
     dependencies, with one range (`^0.1.0`) within one major; the release script refuses a range that leaves out the
     kit's own version, so a kit release outside an adapter's range waits for that adapter's release.
   - **Its framework by explicit ranges**, one caret per major it is tested on (Next.js `^15.0.0 || ^16.0.0` with React
     `^19.0.0`, Nuxt `^4.0.0` with Vue `^3.5.0`, Svelte `^5.0.0`); a major joins once the framework matrix passes on it.
   - **A changelog per adapter**, by hand, a section per release naming the kit and framework versions; a version
     without its section is refused. The SDK's changelog keeps the SDK's names only.
   - **Released alone**: the kit's packages, or only the named adapters at their own versions; every run packs and
     checks every package.
   - **The framework matrix** runs each adapter's typecheck, tests and the render bundles' browser tests against the
     locked version, the next major's newest release, else pre-release (at least the minimum release age old), the newest
     of each older major its range promises, or an exact one; other versions are installed in CI only, on a throwaway
     checkout and never in the lockfile, nightly and by hand.
   - From 1.0, removing or changing a name is a major version, a whole minor after its deprecation; a plugin's `shade`
     range (`^1.4.0`) then promises every 1.x from 1.4.
   - Before 1.0 a minor may still break plugins (`^0.1.0` is 0.1.x only); every name is in the contract and every change
     in the changelog, and from the first release nothing goes without a deprecation (point 6).
8. **A changelog written from the contract**: what each version added, deprecated and removed, with the release's
   notes. A test fails while the file differs.
9. **The SDK's package depends on core's**, at SHADE's exact version, never a range (Dimitri, 19 October 2026), instead
   of carrying about 360 copied core files. Staging rewrites imports of another published package's file into imports
   of that package; the internal path it falls back to is no name a plugin may rely on. The site entry gives no Astro
   component: the kit's Astro package does, since the SDK depends on no package of the kit
   ([0016](0016-frontends-and-the-rendering-core.md) point 12.6). The packages stay `private` in the workspace; only the
   release script publishes, with `--publish`, where and with which token
   [0016](0016-frontends-and-the-rendering-core.md) says. A server package gets from the instance only the SDK's server and shared
   entries, zod and drizzle.
10. **Plugins depend on plugins: `requires`.** The manifest names each required plugin with a range (a list is refused).
    - The range stays within one major (Dimitri, 19 October 2026: no re-release needed for patch fixes): an exact
      version, `^` or `~`. `*`, `x`, an open end and ranges across majors are refused naming both plugins, at load, build
      and install. The `shade` range keeps npm's forms.
    - Required plugins load first; a cycle, a missing one or one of another version is refused naming both.
    - At the API's start a plugin whose requirements are not met is left out with those that build on it; the rest
      start, and the Plugins screen, the log and the error log say why. The loader itself still refuses such a set.
    - A plugin counts as off while one it requires is off. Switching off, uninstalling or removing a plugin an enabled
      plugin requires is refused; switching on needs the required ones on first. Uninstalling names the plugins that
      build on it while they are off.
    - Versions are read as npm reads them, a pre-release before its release.
    - `requires` is in the package, covered by its signature or approval hash; at start a manifest that differs from that list is left out. Installing
      checks it against what is installed, both ways.
11. **`shares`: what a plugin offers the plugins that require it.**
    - Its own collections only, whose actions a requiring plugin's `uses` may list; anything else is refused at load and
      install and left out at start. Grants go through core's content services as the plugin; the never-grantable list
      ([0011](0011-trusted-and-untrusted-modules.md)) still holds.
    - At install, whose collection a grant names is settled by the plugin that declares or shares it, else by the
      namespace rule over every installed plugin.
    - Account roles (`shares.accountRoles`) whose abilities a requiring plugin may check ([0009](0009-signing-in.md)).
    - Any other key is refused. Both are capabilities on the consent, naming both plugins; an update that starts using
      a shared collection, or a provider that shares more, asks again.
12. **Where a plugin appears in the admin.** The manifest's `admin` part, its screens compiled by `shade-plugin build`.
    The admin has two places: work (the main sidebar: Home, then core's fixed sections in this order, Inbox, Content,
    Customers, Sales, Bookings, Website, Insights, each shown only when it holds something the team member may open, the
    Inbox as one row with the total of what waits; under them a pinned foot with the Trash and Settings) and settings (a
    menu of its own in five groups: Your business, Team and access, Connections, Plugins, Records and safety; Settings
    opens its home, every settings screen as a card in those groups, with a filter).
    - pages under the plugin's own path, optionally full screen (no sidebar, its own header with a way back), still the
      plugin's own markup;
    - sidebar entries in work: in the section an entry or its group names, as links under the section's name after
      core's screens; without one, after the sections, under the plugin's title or a group it names; or in settings'
      Plugins group, which has no sections. A collection names its section the same way, or stays in Content under
      its group. Neither names the Inbox, and an unknown section is refused. There is no catch-all "Extensions" group;
    - inbox sources: what waits for the team member in the plugin (`admin.inbox`: `{ id, label, icon, requires,
      count, items, to }`), beside its sidebar entry, which stays in its own section. `count` and `items` are the
      plugin's routes, answering `{ count }` and `{ items: [{ id, title, detail?, at, to }] }` (newest first, at most
      20, each `to` one of the plugin's pages); `to` is its screen with all of it. Core's features declare theirs the
      same way (AI changes). The Inbox row counts every source the team member may see, the Inbox screen lists their
      items by time with a filter per source and a link to each one's screen, and the top bar's bell names the
      sources with a count. Only what can wait for someone is a source: a list of what is coming (today's bookings)
      stays on its own screen;
    - search sources: what the admin's search (Ctrl+K) finds in the plugin as the team member types (`admin.search`:
      `{ id, label, icon, requires, route }`). `route` is one of the plugin's routes, asked with `?q=` (two characters
      or more) and answering `{ items: [{ id, title, detail?, to }] }` (best first, at most 5, each `to` one of the
      plugin's pages). Each source is a group of its own; one that answers after 1.5 seconds is left out and one that
      fails is one line, so no source holds up the others. Core's entries (drafts too) and contacts are sources the
      same way. Search also finds screens by keywords that are not shown (`keywords` on core's entries and on sidebar
      entries: "klant" finds Contacts), and offers Create: a new entry in each collection the team member may add to,
      a team member, media. Every result opens a screen; search never acts by itself;
    - widgets: the dashboard's cards (point 22);
    - panels beside the entry editor of the collections it names: read-only, changing the entry only through the API
      with the team member's rights; only core's collections and the plugin's own (see Revisit when);
    - settings sections on the plugin's settings page, after its settings form. Labels are translation keys or plain text.
    - **The layout rules of the admin's pages**, for core's screens and the plugins' alike. Page width: a page's content
      fills the sheet at its full width, on every screen, with the shell's padding and no centred column; lists, tables,
      the dashboard and the website editor fill it, and modals and slide-overs keep their own widths, being no pages.
      Forms and settings: their fields and cards flow into columns that fill the width (tracks of at least 22rem, so
      two or three columns on a wide screen); a field group or card that belongs together stays whole in one column.
      Running text (a page intro, a lead, a description) keeps a reading measure of about 70 characters, so the
      paragraph is narrow while the page is not; help text inside a field follows the field. The entry editor's fields
      use the width, with the panels plugins add beside the editor as a column on the right from the `xl` breakpoint up
      (below it they stack under the fields); the version history stays a slide-over.
      Plugin pages follow the same rules through the SDK's parts (the host's `AdminFormGrid` and field forms, point
      16), not through widths of their own; a plugin screen sets no maximum width on its page. Core's screens follow
      the rules; the official plugins' own pages move to them in their own repositories.
    - **The admin's themes.** A theme is data, never CSS: named values (colour mode, accent, the ground in light,
      corners, density, labels, sidebar, active section, cards) checked by one schema in the kernel that the server
      and the admin share. Saving refuses a theme with a pair under 4.5:1 contrast, in light and in dark, and names
      the pair (text, muted text and the button label on the sheet and on the ground, and the accent on both);
      dark derives its accent from the one chosen, lightening the same hue as far as it needs. The admin applies the
      theme at runtime as `--ui-*` and `--shade-*` variables and a few data attributes, with no rebuild. The
      presets (Sheet, Quiet, Console, Layered, Signal, Rail) ship with core as data. Own beats the team's default,
      which beats the preset, each level a whole theme; a team member sets their own, and the team's default needs
      the settings permission (`settings.update`). Light or dark stays the account menu's choice once made.
13. **Who sees what.** Nothing of a plugin shows while it is off. Widgets and panels need `requires` (nothing shows to
    every team member by default): one of the plugin's own actions, a core action, or an action of core's or the
    plugin's collections. Settings sections are configuration, for admins only (`packages.manage`; Dimitri: only admins
    do anything plugin-related), take no `requires`, are sent only to them, and every route a section calls checks `packages.manage` itself.
    Hiding is a convenience; the API decides.
14. **Checked strictly.** The admin part refuses a key SHADE doesn't know at every level; ids are kebab-case and unique
    per kind, sizes known, files `.vue` inside the plugin's folder, `requires` known, paths free of `.`/`..`, `//`,
    backslashes and `%`, texts from inside the folder. Every problem is listed at once; one bad part registers nothing.
15. **Contained failures.** Each widget, panel and settings section has its own error boundary. A failure shows a notice
    naming the part, never the error, and is reported once per part and message as the plugin's, with the path but
    never who was signed in, marked as a browser's, its group including the part; only from signed-in team members, for
    parts of trusted plugins that are on, past the session routes' origin check, 16 KB at most, 30 per account in ten
    minutes, an overflow group past 50 an hour.
    Errors outside Vue are not caught by it. The error log's side is [0018](0018-errors-alerts-and-security-testing.md).
16. **Field forms and admin patterns as host components.** The admin host lists what plugins' screens build forms with
    (the form from field descriptors, the field renderer, every field kind's editor), part of the contract and checked
    against the admin. The admin's layout and data patterns are host components too (18 November 2026), built from Nuxt
    UI and the theme only; Nuxt UI's own components stay what plugins build everything else with, unwrapped. The one
    exception is the top bar (27 November 2026): every screen, a plugin's too, starts with the admin's, so where a
    screen is, search, what waits and the site are the same on each; none draws Nuxt UI's navbar itself, and
    `shade-plugin build` refuses a page that does or has no top bar. A full-screen page brings its own header instead.
    A screen whose address doesn't say what is above it names that screen itself. On a phone the bar keeps the back
    link and what waits, and the site link is in the menu's foot. A phone also has a bottom bar (27 November 2026):
    Home, the Inbox, Content (a sheet of what that section holds), Search and the menu, with every target there and in
    the top bar at least 44 by 44 pixels; a full-screen page has none.
    1. A pattern is something Nuxt UI doesn't have, with no colour or radius of its own; a missing value goes into the
       tokens (`shade-brand`).
    2. It is accessible as a whole: every chart has a table or text summary, every status a word beside its colour, and
       it works by keyboard and at 375 px.
    3. It ships with the screen that first needs it, is shown in each state in the admin's gallery (development only), and is experimental
       until a different plugin's screen uses it (the same plugin's widget, or the admin's own field renderer, doesn't
       count); the contact panel list was stable from the start, since two plugins use it.
17. **Where a package shows is on the consent, for information.** Admin places give no data access the admin code
    didn't have, but a widget runs in every eligible team member's session. So the build writes the places into the package, covered by its signature or approval hash,
    the consent lists them under "Where it shows in the admin" and marks new ones without asking, and at
    start a package that shows in more places than its list is left out ([0011](0011-trusted-and-untrusted-modules.md)).
18. **A package's stylesheet applies to its own markup only.** The build puts every rule under the plugin's root
    element, which wraps its pages, parts and overlays. Global names (keyframes, fonts, registered properties) must carry
    the plugin's prefix, and any other global at-rule, `@scope` and `@import` are refused, naming the plugin and the rule;
    Tailwind's own output is exempt. A selector naming what is outside matches nothing. It keeps mistakes off the admin's screens, not a hostile
    package, whose code can add styles at runtime.
19. **The rest of the SDK's surface** serves [website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) and others: the content API's part, paths
    and their moves, preview tokens, rebuild, save and publish checks, media users, admin frames, the plugin switch's
    event, the versions waiting to be published, a head part for site parts (in every page's head while the plugin is
    on; a site part exports only its head), cross-origin public routes and the account API's client; the json field's checks ([0008](0008-content.md) point 6a); error helpers taking a message key under
    the plugin's own texts ([0003](0003-the-code-and-the-api.md) point 19); an SVG drawn as a PNG with the image library
    SHADE already runs, checked as an SVG upload is (experimental). Page shapes and the theme are the kit's and the website plugin's, not the SDK's.
    The testing names that went with the website may go before 0.1.0 (point 6).
20. **Untrusted plugins get none of points 10 to 18 and 22.** No `requires`, `shares`, `uses` or `admin` part; they keep
    admin pages described with fields, for admins only, and declare their capabilities as server packages do
    ([0011](0011-trusted-and-untrusted-modules.md)). They may contribute (point 21), never accept.
21. **Contributions: data one plugin hands another, never a requirement** (Dimitri, 29 October 2026: keep core out). A
    plugin declares data per receiver and key, plain JSON of at most 256 KB in all; a trusted receiver declares a schema
    per key it accepts and reads what it is given. Core passes it on and never knows what it is.
    - It counts only while both plugins are installed and on; neither requires the other.
    - It is parsed by the receiver's schema when read, never at start, so a changed schema leaves out what no longer
      fits, with why, instead of stopping SHADE. What the receiver does with it is its own to check: the website editor
      checks a given component as any, refuses raw HTML, and shows it only when an admin adds it.
    - Not a capability and not on the consent: the giver gets nothing of the receiver's, and the receiver decides.
    - (Built 18 November 2026.) A contributed starter may ask for one item (point 26); a receiver may accept panels for
      its own screens the same way (point 27).
22. **Dashboard cards** (Dimitri, 11 November 2026). The dashboard is a layout of cards each team member may arrange;
    the plugins' part stays the admin's widgets (point 12).
    1. **Everything on it is a card**, core's and the plugins': an id, a label and description, its sizes and default
       size, whether it is in the default layout, its `requires`, optional settings (fields; core's take none). Each shows only to a
       team member who may open what it shows. Core's are the greeting with quick actions and **Edited lately**: the ten
       entries changed last, everyone's, with who and when, only of collections the viewer may read, never in the trash,
       title only, which field rules never hide. What waits for review or a schedule is the editorial plugin's.
    2. **A layout is a list of cards** with sizes and settings: at most 24, in order, on a 12-column grid (small 4,
       medium 6, wide 12; full width on narrow screens). Settings are checked against the card's fields on save; a
       card of a plugin not installed, or a widget it no longer has, is kept as it is.
    3. **Whose layout.** An instance default that admins set (`settings.update`), each team member's own on top, with
       Reset; without either, the greeting then every default card in load order. Tokens, plugins, services and the
       system are refused, and no team member reads another's.
    4. **Stored in Postgres**, one row per team member and at most one default, audited. A card whose plugin is off,
       removed or not visible to the viewer is left out when rendering and kept; a size no longer allowed renders at the
       default.
    5. **The plugin part.** Widgets gain a description, sizes, a default size (small when left out), whether in the
       default layout (yes) and settings, which the component gets as a prop; without sizes, all three.
    6. **The editor**: add, remove, move (dragging, or by keyboard), size and fill in settings from the fields' defaults; then save, save as
       default for everyone (admins), or reset.
23. **Each module owns its own data and screens; no module owns a part of another.** It connects to others in four ways
    only, chosen in this order:
   1. **Contributions** (point 21): neither requires the other; for what shows inside another module (starters, panels).
   2. **Events** ([0014](0014-one-event-bus-and-realtime.md)): neither requires the other; for what happens after (an
      order paid, a form sent, a booking confirmed).
   3. **Calls** (point 25): only with `requires`, where one can't do its job without the other (commerce taking a payment).
   4. **Core's shared primitives**: what every module needs the same way (notify, spam checks, email templates) and the
      business layer's facts several modules must agree on (the contact of 0002 point 24, money, locations, time rules,
      holds, tax, numbering, codes, fiscal records; [0002](0002-what-belongs-in-core.md)). Rentals, restaurants and
      events use those parts, never require appointments.

   A giver may use the receiver's SDK to write what it contributes, as an optional peer; no module imports another's
   server code or reads its tables, at build time or at run time.
24. **Events first.** Commerce, appointments and forms integrate through events wherever nobody waits for an answer.
   The forms plugin emits `forms.submission.received`, the payments plugin `payments.payment.<status>`, and the others
   hear what they act on in `on`, filtering on the form's key themselves ([0014](0014-one-event-bus-and-realtime.md) point 6). Built for forms
   and payments (18 November 2026). An admin connecting a form to a plugin, a resend and a per-form webhook consent wait
   until after 0.1.0.
25. **Calls between plugins.** A plugin offers typed functions (a Zod input and answer each, as a route's typed answer);
   a plugin that `requires` it calls them by name with checked input and gets a checked answer. The call runs for whoever
   caused it, in the caller's transaction when given one, and the offering plugin checks permissions as in its routes,
   told the caller's name to keep each caller to its own records. The offering plugin publishes the schemas from a
   browser-safe entry, imported as a peer, never its server code. Untrusted plugins neither offer nor call (point 20).
   Built with payments (18 November 2026), commerce the first caller; experimental until a second, different pair.
26. **Contributed starters may ask for one item**: an item of one of the giver's data sources, chosen when an admin adds
   it ("which form?"). The editor lists the items, fills the chosen one into the starter's defaults and allows it once
   per item. A plugin that offers a pick offers the data source too, so the items bind in any frontend. Built 18
   November 2026: the forms plugin's Form starter is the first; the website's own is gone.
27. **Panels across plugins are contributions too.** A plugin whose screens others may add to declares what it accepts
   (commerce's order panels, for example); the giver's panel is an admin module, shown only while both are on and only
   to whom the receiver's screen shows. Core's own screens get their slots as 0002 point 8 plans (the entry editor's and
   list's are built). (the rest to be built, each with its first user)
28. **Every official plugin offers MCP tools for its own data**, under its own permissions, so the AI that builds a
   page can also read and set up what it shows. (built for commerce and payments; to be built for the others, per plugin)
29. **Headless helpers ship with their plugin.** Commerce and appointments each ship their state and actions as a
   framework-free client package in their own repository, at the plugin's version
   ([0016](0016-frontends-and-the-rendering-core.md) point 3). The website editor's starters keep the same state in the
   browser, so a site may mix them with its own pages. Website editing is one frontend, not the way in. (commerce's cart
   built, 26 November 2026; its order status and appointments' booking to be built)
30. **Order.** The shared primitives first (webhook verification, money, notify channels, spam checks, email
   templates; uploads on plugin routes with the forms plugin), then the contact (0002 point 24) and calls (point 25), then the payments and forms plugins
   with points 24 and 26, then panels (point 27), MCP tools (point 28) and the headless helpers (point 29).
31. **What core keeps**, for any collection and any plugin: the json field, whose check the plugin keeping the site
    brings ([0015](0015-pages-are-typed-data.md) point 8); data sources ([0008](0008-content.md)); the paths registry,
    where entries with an address are and were last public, per language; preview tokens and links (the canvas protocol
    is the editor's, [website:0002](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0002-editing-over-the-real-frontend.md)); the Site URL ([0016](0016-frontends-and-the-rendering-core.md)); accounts,
    consent, privacy, retention and media; the site data's own keys (the settings, the plugins that are on, consent,
    outside sources, accounts), in the SDK. **Core keeps no site structure** (Dimitri, 7
    November 2026): navigation and footer are the website plugin's, page shapes the kit's. **No editor engine**: core
    and the SDK import and depend on none of the editor's packages, and lint refuses it.
32. **What core gives a plugin for this**, each through the SDK and in its contract:
    - **read models** under the content API's prefix for the plugin's name, served like core's, and keys of the site
      data. A plugin named like one of core's read segments serves none; two plugins never meet on a route; site keys
      are first come, first served. A read model runs as the plugin's reader (its own actor, reading only what its
      `uses` list and what is published, never writing, never another plugin's drafts, whoever's token called it), in a read-only transaction core locks before the first statement; its own
      answer goes out only as a 2xx or 4xx of an allowed type. Core hard-codes no plugin's path.
    - **paths**: a plugin's address sources and item paths, counted while it is on; after a publish core compares where entries are with
      where they were and states that addresses moved, reading only what the publish may have moved. The same follow
      keeps each address's summary in core's address index, which every plugin's address list reads in one query; a
      full follow before each rebuild and every 15 minutes keeps it from drifting. The address list answers what the
      system reads (published content of collections with a public API only), whoever asks, so it checks no permission.
    - **preview tokens per plugin**, signed with the API's secret and read back only by the plugin that made them, in code SHADE called as it.
    - **core's previews of entries and releases** (16 November 2026): a link to a frontend's preview address for an
      entry's version or a release, 10 minutes, or 1 hour to 7 days as a share link, kept (never its token), listed and revocable; checked every time as its
      maker, audited, the token never logged. A plugin's records get a link there too (experimental); the website
      plugin's pages keep their own preview for now.
    - **a rebuild target**, run once per burst after the other frontends' hooks, as the plugin; what a target asks for
      itself is dropped, so rebuilds can't loop. Asking for one needs the grantable rebuild action ([0011](0011-trusted-and-untrusted-modules.md)).
    - **the checks of json fields**: the plugin decides a value at every save and publish, with the entry's other
      values, and may describe what changed for history, reviews and AI changes; an item template's collection needs one (a
      top-level json field checked by one of the plugin's own checks) ([0015](0015-pages-are-typed-data.md) points 8 and 9).
    - smaller parts: save checks in the save's transaction; publish prechecks before the publish's transaction (CONFLICT
      when the entry changed meanwhile); media users; admin frames; what it accepts; the plugin switch's event; a
      collection's linkable and template options; thread tasks with a budget ([0013](0013-capabilities-shade-gives-modules.md)
      point 21); the versions waiting to be published.
33. **Core never names the plugin.** The AI's page tools, the layout and the redirects reach core through manifest
    parts and events. The architecture test refuses any part of core named for the site's structure, and the plugin
    names check flags `website` only as the plugin names itself (its namespaces and folder), since it is an everyday word.
34. **The SDK says what went.** The testing names and page hooks that went with the website were removed before 0.1.0
    with release notes: a plugin's tests read the website's read models and add redirects through its own service, and
    a plugin hears the entry events for the pages' collection in `on`, an untrusted plugin in their ids view.

## Rejected alternatives
- **Core's tables in the SDK** (as first built): every core table, accounts and tokens included, for three real uses.
- **Reading plugin settings by name**: one plugin's code could read another's secrets.
- **`requires` as a list, or ranges across majors**: a major that changes what a plugin uses would run under it
  unreviewed. A plugin that works with two majors of another is released once for each.
- **The SDK carrying a copy of core's files**: about 360 files, drifting from core's own.
- **Listing nothing on the consent for admin places**: listing shows an admin that a widget runs on every dashboard.
- **A sub-layer for plugin CSS**: the admin's own utilities beat every rule of its sub-layers, and unscoped `<style>`
  blocks still applied everywhere.
- **Panels beside another plugin's collections without `requires`**: a panel would read data its plugin was never given.
- **A workspace range or a bare range without an owned scope** for a new plugin's SDK: dependency confusion on the public
  registry; with the scope owned ([0005](0005-releases-docs-and-the-native-flake.md)) the template writes the published range.
- **A core part per kind of contributed data** (starters or panels in core): it puts the receivers' words into core.
- **A plugin-to-plugin API through `requires` for contributions**: bookings would need website editing.
- **One dashboard layout for everyone, set by admins only**: a team member handling orders and one writing posts need
  different dashboards.
- **Free grid placement**: more to build and keep accessible; an ordered list with sizes reads sensibly on phones and
  for screen readers.
- **Wrapping Nuxt UI's basics in SHADE components**: a layer to keep in step with Nuxt UI for no gain the theme lacks.
- **A separate admin package of the SDK**: plugins' pages take the admin's components from the host at runtime
  ([0011](0011-trusted-and-untrusted-modules.md)), so a package would ship a second copy.
- **A plugin owning a part of another**: two release lines tied together, and a client without website editing would
  carry its code.
- **An integration plugin per pair**: the number grows with every pair, each breaking when either side changes.
- **Calls without `requires`**: every caller would handle a missing plugin; events and contributions serve those cases.
- **A contacts plugin the others require**: core in all but name, and privacy's erasure, which core guarantees
  ([0002](0002-what-belongs-in-core.md) point 1), would depend on a plugin being on.
- **Matching people by email alone**: typos split one person, a mistyped address joins two, nothing can be confirmed.
- **Contacts holding every plugin's fields**: a CRM in core (0002 point 3), one table every plugin writes to.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| A plugin reading another plugin's settings and secrets through a context it copied or built (`{ ...ctx, plugin }`, `{ db, vault }`) | `getPluginSettings` answers only on a context core made for that plugin (`pluginOfContext`) | `plugins.test.ts`: "keeps secrets encrypted and never sends them back" |
| A plugin picking which plugin `actAsPlugin` acts as | Core's record of the contexts it made | `shade/module-sdk/test/server.content.test.ts`: "never lets a plugin's code pick the plugin actAsPlugin acts as" |
| A plugin reading or changing another plugin's collections without that plugin sharing them | Only shared collections of a required plugin, only the actions its signed `uses` list; refused at load and install, left out at start | `loader.test.ts`: "grants a required plugin's shared collections, never one it does not share, nor any of a plugin not required", "leaves out, for the API's start, a plugin granted a collection its required plugin no longer shares, …"; `packages.test.ts`: "installs a plugin that builds on another only next to a version it works with, …" |
| An update quietly using another plugin's shared collection, or a provider quietly sharing more | Both are in the declaration; the consent marks them new and installing needs consent | `packages.test.ts`: "installs a plugin that builds on another …" |
| A consent hiding whose data a plugin reaches | The consumer's consent names the plugin it builds on, its version and the shared collections it uses | e2e `plugins-packages.spec.ts`: "a plugin that builds on another: its consent names both plugins …" |
| A plugin running against a version of the one it builds on it was not made for | The range and shared collections are checked at install (both ways) and at every start | `loader.test.ts`: "refuses a plugin whose required plugin is missing or of another version, …"; `compat.test.ts`: "puts a pre-release before its release …" |
| A plugin half-working while its required plugin is off, or the provider removed under it | It counts as off; switching off, uninstalling and removing are refused while an enabled plugin needs it; admins only | `loader.test.ts`: "counts a plugin as off while a plugin it requires is off"; `plugins.test.ts`: "switches plugins on and off in the order their requirements allow", "counts a plugin as off while a plugin it requires is off, and never uninstalls or removes …", "leaves plugin management to admins" |
| One package with an unmet requirement keeping the instance from starting | Left out at start with the plugins that build on it | `loader.test.ts`: "leaves out, for the API's start, a plugin whose requirements are not met, …"; e2e `plugins-packages.spec.ts` (needs-probe) |
| A plugin named `constructor` counted as required by every plugin, or crashing an install | `requires` is read by its own entries only | `loader.test.ts`: "reads requires by its own entries only: …"; `packages.test.ts`: "installs a plugin that builds on another only next to a version it works with, naming both and the shared collections it uses (decision 0012)" (its `constructor` case) |
| Plugins requiring each other, to loop the load order or the switch | A cycle is refused at load; the switch's walk stops at a plugin it has seen | `loader.test.ts`: "refuses … plugins that require each other" |
| A malformed `requires` or `shares`, or sharing what isn't its own | `validatePlugin`; the collections manifest part; unknown `shares` keys refused | `loader.test.ts`: "refuses requires that is a list, names no plugin, has a range not within one major version or names itself", "refuses to share what is not its own collection or account role, or anything but collections and account roles" |
| A plugin taking any future major version of the one it builds on | Ranges stay within one major version | `compat.test.ts`: "isRangeWithinMajor …"; `packages.test.ts`: "installs a plugin that builds on another …" |
| An untrusted plugin using `requires` or `shares` | Not a part it may have | `loader.test.ts`: "leaves requires and shares to plugins with full access …" |
| A requirement edited into a package after signing | `requires` is covered by the signature; the manifest's must equal the signed one | `package.test.ts`: "writes the plugins it builds on into the package, covered by its signature"; `apps/api/test/installed/module-packages.test.ts`: "refuses a package whose manifest requires other plugins than its signed list says" |
| A SHADE update silently dropping an SDK name, type, manifest part, host name or entry point | The contract; removals only after a released deprecation and a minor version (from 1.0, in a major) | `shade/module-sdk/test/contract.test.ts`: "refuses a name it doesn't list, one listed of another kind, and one removed or renamed without a deprecation", "keeps a deprecated name for at least one minor version …", "from SHADE 1.0, removes a name only in a major version", "counts an entry point that is gone as every name of it gone", "refuses a deprecation dated before the name was added, and a removal whose deprecation never shipped"; `sdk.test.ts`: "is kept: …", "offers exactly the entry points the contract lists …", "exports at runtime exactly the values the contract lists …" |
| A plugin author not noticing a deprecation | Warnings naming the plugin at load and at build | `apps/api/test/installed/module-packages.test.ts`: "warns about each, naming the plugin …"; `package.test.ts`: "warns, naming the plugin, about each deprecated name it uses …"; `contract.test.ts`: "says which are deprecated, with a warning …" |
| A changelog that says something else than what changed | Written from the contract and checked | `sdk.test.ts`: "has a changelog that says what the contract says"; `contract.test.ts`: "lists per version, newest first, …" |
| A site's adapter running on a SHADE version, or a framework major, it was never tested with | An adapter's SHADE packages are peers with one range, which the release script refuses when it leaves out the SHADE it was tested on; its framework peers are explicit ranges, a major joining once the framework matrix passes on it | `test/scripts/release-packages.test.ts`: "refuses an adapter that depends on SHADE's packages, gives them different ranges, leaves out SHADE's version, or has no changelog section for its version"; `compat.test.ts`: "is not the framework adapters' version: …"; `test/scripts/framework-matrix.test.ts` |
| Publishing what the packages don't use (tests, `.env`, fixtures) or something broken | Staged with only the files the entry points reach; the tarball checked | `release-packages.test.ts`: "takes exactly the files its entry points reach …", "stages the SDK as its folder: core through core's package at SHADE's exact version, no core file in it", "refuses an SDK tarball that holds core's files, …", "stages SHADE's own SDK without core's files …", "refuses a package that is not public, a version other than SHADE's, a dependency that is not published, …" |
| Publishing by mistake, over plain http, or a token in a repository | `private` packages; only the script publishes, only with `--publish`, only to an https registry it is given | `release-packages.test.ts`: "publishes only to an https registry it is given", "is a dry run unless told to publish, whatever registry the environment names" |
| A new plugin installing someone else's `@shadestack/module-sdk` (dependency confusion) | `init` writes the SDK from npm under the owned `@shadestack` scope, in SHADE's range, with no `.npmrc` ([0005](0005-releases-docs-and-the-native-flake.md)) | `shade/module-sdk/test/tools/template.test.ts`: "depends on the SDK from npm in the SHADE range and needs no .npmrc (decision 0005)" |
| Using a package registry to get code onto an instance | An instance never installs from a registry: only trusted (signed or approved) packages ([0011](0011-trusted-and-untrusted-modules.md)) | `packages.test.ts`: "installs only what a trusted key signed, …" |
| An admin part SHADE doesn't check slipping through | Strict schema at every level; a bad load registers nothing | `admin-parts.test.ts`: "refuses a key it does not know, at every level …", "lists every problem at once, and a load with one bad part registers nothing" |
| A widget or panel shown to every team member | `requires` required, and known | `admin-parts.test.ts`: "refuses a widget or panel without requires …", "refuses requires that are another plugin's, undeclared, or unknown to SHADE" |
| A panel beside a collection its plugin was never given | Only core's collections and the plugin's own | `admin-parts.test.ts`: "puts panels only beside core's collections and the plugin's own" |
| A plugin's configuration shown to or changed by a team member with the editor role or a custom role | Sections to `packages.manage` holders only; every section route checks it | `admin-parts.test.ts`: "refuses a settings section with requires …", "hands every signed-in editor the widgets and panels, and settings sections to admins only"; `shade/module-sdk/test/server.test.ts`: "lets admins through, and refuses everyone else …"; e2e `slots.spec.ts`: "shows an editor only the parts their role may see, and plugin settings to admins only" |
| A panel changing an entry with more than the team member's rights | Saving goes through the API as the team member | e2e `slots.spec.ts`: "puts its panel beside the form editor: it reads the entry, and changes it only through the API" |
| A part's file reaching outside the plugin's folder at build | `.vue` inside the folder only | `admin-parts.test.ts`: "refuses ids that are not kebab-case or come twice, sizes it does not know, and files outside the plugin's folder" |
| One failing plugin breaking the dashboard, the editor or a settings page | Own error boundary and `Suspense` per part | e2e `slots.spec.ts`: "shows an admin the plugin's cards, and a widget that throws leaves the dashboard working, its error in the log", "puts its panel beside the form editor: …", "gives an admin its settings section on the plugin's settings page" |
| A team member's text quoted in admins' alert emails as a plugin's error | Reports marked `reported: 'browser'`, counted, never quoted | `alerts.test.ts`: "never quotes what an editor's browser reports of a plugin's admin part, and still quotes the plugin's server errors" |
| A report hiding a plugin's server error or reopening it | The fingerprint includes the part | `shade/test/modules/errors/errors/server/errors.test.ts`: "keeps a report apart from the plugin's server-side groups …" |
| Reports made up for a plugin that is off | `pluginHasAdminPart` knows enabled plugins' parts only | `admin-parts.test.ts`: "knows the loaded plugins' widgets, panels and settings sections, and nothing else" |
| Flooding the error log or the inboxes with made-up reports | Signed-in team members only, 30 per account in ten minutes, 16 KB, an overflow group past 50 an hour | `errors.test.ts`: "takes reports from signed-in editors only …", "counts made-up errors past the hourly limit in one overflow group …"; `apps/api/test/http/controllers/errors.module-parts.test.ts`: "refuses anyone not signed in …", "takes at most 16 KB, and 30 reports per account in ten minutes" |
| Another site sending reports with a team member's cookie | The session routes' origin check | `errors.module-parts.test.ts`: "refuses a report another site's page sends, before anything is read" |
| A report carrying personal data | Only the error, part and path without query | `errors.test.ts`: "records a failing widget as the plugin's error …" |
| A package's stylesheet restyling the admin | Every rule under the plugin's root; markup inside `PluginScope` | `scope-css.test.ts`: "puts every style rule under the plugin's root, …"; `package.test.ts`: "compiles dashboard widgets, entry panels and settings sections like pages …"; e2e `slots.spec.ts`: "applies a package's stylesheet to the plugin's own markup only, …" |
| A stylesheet reaching past the scoping (`@scope (body)`, `@import`, `@keyframes spin`) | The build refuses them; Tailwind's own output exempt | `scope-css.test.ts`: "refuses @scope and @import, …", "refuses a global name without the plugin's prefix …", "takes Tailwind's own keyframes and registered properties …"; `package.test.ts`: "builds Tailwind's own keyframes, and refuses a global name of the plugin's own without its prefix" |
| A link, page or badge resolving outside the plugin's paths, or texts read from outside its folder | `adminPathProblem`; `locales` inside the folder | `admin-parts.test.ts`: "keeps pages and sidebar entries under the plugin's own paths", "reads the plugin's admin texts from a folder inside its own" |
| An untrusted plugin putting code into the admin | The admin manifest part accepts no untrusted plugins | `admin-parts.test.ts`: "leaves admin parts to plugins with full access …" |
| An update quietly adding admin parts | Listed for information, signed, checked at start | `admin-parts.test.ts`: "asks no new consent …"; `packages.test.ts`: "lists where an update shows in the admin for information …", "lists where it shows in the admin, and finds the places its signed list leaves out"; `apps/api/test/installed/module-packages.test.ts`: "refuses a package whose manifest shows in more places of the admin than its signed list says" |
| A host component a plugin's screens rely on missing from the admin | The admin is checked against `ADMIN_HOST_COMPONENTS` | `apps/admin/test/app/module-host.test.ts`: "has every component it promises plugins' forms, among them every field kind's editor" |
| A contribution carrying code, filling memory, or reaching a plugin that is off | Plain JSON only, 256 KB at most, checked at load; counted only while both plugins are on | `shade/test/kernel/modules/contributions.test.ts`: "checks a manifest's contributions on their own …"; `shade/test/modules/packages/packages/server/contributions.test.ts`: "hands the receiver what trusted and untrusted plugins that are on give it, …" |
| A receiver changing its schema and stopping SHADE from starting, or taking what doesn't fit | Parsed by the receiver's schema when read; what doesn't fit is left out with why | `shade/test/kernel/modules/contributions.test.ts`: "leaves out what doesn't fit the receiver's schema, saying why, and keeps the rest" |
| A team member reading or changing another's dashboard layout (point 22) | A layout is read and written by the signed-in member's own id only | `shade/test/modules/admin-shell/dashboard/server/dashboard.test.ts`: "never shows another member's layout" |
| A token, plugin, service or the system writing a layout (point 22) | Team members in person only (`assertInPerson`), FORBIDDEN otherwise | `dashboard.test.ts`: "is for team members in person only" |
| A team member setting everyone's dashboard (point 22) | The default needs `settings.update`, to save and to reset; audited | `dashboard.test.ts`: "needs settings.update for the default, which editors without a layout of their own then see", "resets the default, audited" |
| A layout storing settings a card does not take, or growing without end (point 22) | Each card's settings checked against its own fields, none on a core card; at most 24 cards, ids `<plugin>:<card>` | `dashboard.test.ts`: "checks an installed plugin widget's settings against its fields, and keeps those of plugins that are not installed", "refuses settings on a core card", "refuses more than 24 cards and bad card ids" |
| A layout showing a team member a card they may not see (point 22) | Cards are named by id; only those the admin gets for this member render (`requires`, the API's parts per role) | `admin-parts.test.ts`: "hands every signed-in editor the widgets and panels, and settings sections to admins only"; e2e `slots.spec.ts`: "shows an editor only the parts their role may see, and plugin settings to admins only" |
| A plugin's card breaking the dashboard (point 22) | Each in `PluginPart`'s boundary, like every admin part (point 15) | e2e `slots.spec.ts`: "shows an admin the plugin's cards, and a widget that throws leaves the dashboard working, its error in the log" |
| A visitor learns whether an address is known (enumeration) | `findOrAddContact` answers the same either way and public routes never return a contact | To be built |
| Someone types another person's address and sees their orders or bookings | Data of a contact shows to a visitor only through a confirmed address or the linked account; an unconfirmed contact links to no account | To be built |
| A plugin reads what another plugin keeps about a contact | The contact holds no plugin data; each plugin reads only its own tables; the People screen checks each plugin's read action | To be built |
| Erasure misses a copy | Every `contactReference` column must be in an erasing `personalData` source or the plugin does not load, as for `userReference` (0009 point 15) | To be built |
| A plugin calls another beyond what its user may do | Calls run for whoever caused them and the offering plugin checks as in its routes; untrusted plugins can't call | `shade/test/kernel/modules/calls.test.ts`: "runs a call of a plugin it requires, with checked input and answer, as the offering plugin for whoever caused it", "refuses a plugin that does not require the other, code that is no plugin's, an unknown call and an offering plugin that is off", "checks provides on its own: names, schemas and handlers; never in an untrusted plugin"; shade-plugin-payments `test/server/service.test.ts`: "keeps a plugin to its own payments: …" |
| A contributed panel or starter shows data its viewer may not see | The receiver checks each contribution with its schema and shows panels only where its own screen shows; the giver's module reads through its own routes and actions | To be built |

## What this is not
A sandbox. A trusted plugin runs in the API's process and can do anything it can ([0011](0011-trusted-and-untrusted-modules.md)).
The SDK and its contract keep honest code from reaching too far by accident and working across versions; they do not
stop code that sets out to do more. A plugin's admin code runs with the team member's session; the error boundary keeps
a failing part from breaking a screen, not a hostile one from doing what the team member may do.

## Revisit when
- SHADE reaches 1.0: the major-version rule of point 7 binds every removal; the release notes say so.
- 0.1.0 gets a release date: from then on renames go through deprecations (point 6).
- The first release is published ([0005](0005-releases-docs-and-the-native-flake.md)): compare with the last tag's
  contract, and move the official plugins to the published SDK.
- The SDK stops being made of core's files: drop the internal export and keep the core dependency for entry points only.
- A panel is wanted beside a required plugin's shared collection: allow it (point 12).
- An adapter must support two kit majors at once, or the Astro adapter a new Astro major without a kit release: widen
  the range rule, or give Astro its own line too (point 7).
- A plugin needs a type deprecation the API can see, or the Plugins screen should show deprecation warnings.
- Someone needs more than 24 dashboard cards, or rows of different heights side by side (point 22).
- A pair of plugins needs an answer from each other without one requiring the other.
- A client asks for contact fields shared by every plugin (a company, a postal address): that is a CRM, a plugin of its own.
- A contact needs to be found by something other than an email address or a confirmed phone number.
