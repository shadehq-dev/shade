# 0056 — Where plugins appear in the admin

**Status: Accepted** (October 2026). Step 4 of the platform plan (`docs/platform-plan-2026-10-18.md`), agreed with
Dimitri on 18 October 2026. Amends [0044](0044-installed-plugins.md), [0048](0048-layers-and-front-doors.md) and
[0054](0054-error-log-and-security-alerts.md).

## Context
Plugins added pages and sidebar entries to the admin (0044, point 6), and nothing else: not on the dashboard, not in
the entry editor, not in Settings. Their sidebar entries always sat in one "Extensions" group. The dashboard showed
pages only, although most clients get systems, not websites. A plugin that wanted to show a count on the dashboard,
add facts beside an order's or a post's editor, or give its configuration a screen of its own had nowhere to put it,
and a plugin page that needed a form copied SHADE's field editors or wrote its own.

The admin part of the manifest was also the kernel's (`platform/plugins/define.ts`) and barely checked: the loader
looked at the paths of pages and sidebar entries, and ignored any other key in it.

## Decision
1. **New places in the manifest's `admin` part** (`features/plugin-manager/shared/admin-parts.ts`), each a `.vue` file
   compiled like a page (`shade-plugin build`, into the package's `admin-dist/`):
   - `widgets`: cards on the dashboard, `{ id, label, file, requires, size }`; `size` is `small` (a third of a wide
     dashboard, the default), `medium` (two thirds) or `large` (the whole width);
   - `panels`: a panel beside the entry editor of the named collections, `{ id, label, file, requires, collections }`.
     It gets the entry to read (`PluginPanelProps`: `entry`, read-only all the way down, and `collection`); whatever it
     changes goes through the API with the editor's own rights, and it emits `changed` so the editor loads the entry
     again (unless the editor has unsaved changes: their save then meets the usual conflict). Core's collections and
     the plugin's own, never another plugin's (as for `uses`, until platform step 5), and never the pages, which the
     visual editor edits;
   - `settings`: a section of the Settings screen, `{ id, label, file }`, as a tab of its own. It gets the plugin's
     name (`PluginSettingsProps`);
   - `sidebar.group`: the plugin's own named sidebar group, `sidebar: { group: { label, icon }, entries: [...] }`,
     placed after core's groups (and after "Extensions"), instead of "Extensions". A plain list of entries stays in
     "Extensions".

   `label` is a translation key of the plugin's admin texts, or plain text, as for sidebar entries.
2. **Who sees what.** Nothing of a plugin shows while it is off. Widgets and panels show to editors who may perform
   their `requires`, which is required (nothing shows to everyone by default): one of the plugin's own actions, a core
   action, or an action of core's collections or the plugin's own. **Settings sections are plugin configuration and
   show to admins only (`plugins.manage`), whatever the plugin's own actions** (Dimitri's rule: only admins do
   anything plugin-related); they have no `requires`, and one that has it is refused. The API sends settings sections
   only to admins (`pluginPackagesAdmin`); an editor's admin, a custom role's that may read Settings included, never
   gets them. Hiding is a convenience: what a part reads and changes goes through the API with the editor's rights.
   So **every route a settings section calls to read or change the plugin's configuration checks `plugins.manage`
   itself**: the plugin's own session routes start with `assertPluginAdmin(ctx)` (new in the SDK), or the section
   saves through core's `PUT /api/plugins/catalog/<name>/settings`, which checks it. A plugin's own actions are no
   such check: they can be granted to editors and to custom roles, `plugins.manage` never. slot-probe's section does
   both, and its browser test calls the route as an editor and as a custom role holding the plugin's action: 403.
3. **Checked like every part of the manifest: a slot** (`features/plugin-manager/server/plugin-slot.ts`, decision
   0048). `admin` leaves the kernel's parts (`KERNEL_PARTS`) and becomes the plugin manager's slot, which declares it
   on `ShadePlugin` and checks it with a strict schema (`PluginAdminPart`): a key SHADE doesn't know is refused at
   every level (`admin.widget`, a widget's `requries`), never ignored. It also checks: ids kebab-case and unique per
   kind; files `.vue` inside the plugin's folder (no `..`, no absolute path); `requires` known (a plugin's undeclared
   or another plugin's action is refused, and so is one of an unknown collection), for sidebar entries too; panels'
   collections; pages and sidebar entries under `/plugins/<name>/`, and a badge a path of the plugin's routes, none
   with a `.` or `..` segment, `//`, a backslash or `%` (which a browser would resolve elsewhere:
   `/plugins/x/../../users`; `adminPathProblem`); `locales` a folder inside the plugin's (it is read at build time).
   Every problem is listed at once and the load registers nothing. Nothing is registered on the server: the admin reads the parts, development plugins' at build
   time (`modules/shade-plugins.ts`, `#build/shade-dev-plugin-parts.mjs`), installed packages' from the API
   (`/api/plugins/packages/admin`, with each part's compiled module).
4. **Contained failures.** Each widget, panel and settings section is mounted inside an error boundary of its own
   (`PluginPart`, in a `Suspense` of its own so a slow part never holds up the screen). When its component fails to
   load, or throws while it sets up, renders, or runs a hook, watcher or event handler, a notice takes its place and
   the screen goes on. The admin reports it once per part and message to `POST /api/errors/plugin-parts`
   (`reportPluginPartError`, `features/errors/server/errors.ts`): the error log stores it as `source: 'plugin:<name>'`,
   with the plugin, the part as its scope (`widget broken`) and the admin's path without its query string. Who was
   signed in is not kept. Any signed-in editor may report a part that an installed plugin with full access has, while
   it is on (`pluginHasAdminPart`); anything else is NOT_FOUND. The route takes 16 KB at most, 30 reports per account
   in ten minutes, passes the session routes' origin check, and past 50 new groups of such errors in an hour the
   others are counted in one overflow group, as site errors are (0054). Errors a plugin's code raises outside Vue (a
   timer, a promise nobody waits for) are not Vue's to catch.

   A report's text is whatever the editor's browser sends, so it is treated as 0054 treats a site's errors:
   - the group is marked `reported: 'browser'` (a new column of `error_log`, migration 0005, which marks the site
     errors stored before too; the Errors screen says "Reported by: a browser"), and the `new-error` alert never
     quotes it: it counts the new groups of plugins' admin parts ("N new errors reported from editors' browsers, see
     Errors") as it counts site errors, and quotes server-side errors only, the plugin's own among them;
   - its fingerprint includes the part (`ErrorReport.group`, `admin-part widget broken`), so a report never lands in a
     group the plugin's server code made (`forms.onSubmission`): it cannot overwrite that group's sample (its stack,
     its path) or reopen it once resolved. The count of the hour's new groups, and a known group's shortcut past it,
     only look at groups browsers reported;
   - an `onErrorReported` forwarder gets `group.reported` and treats a browser's text as such.
5. **Core's screens get the places:** a widget area on the dashboard (`PluginWidgets`, after the pages), a panel area
   beside the entry editor (`PluginPanels`; the editor widens to hold it), and tabs on Settings: the site's own
   settings stay together on the first tab, "Site", and each plugin section is a tab after it (`?tab=<plugin>-<id>`).
   Without plugin sections there are no tabs, so the screen and the plugins' own browser tests are as before. (The
   plan said Settings "becomes tabs"; Dimitri ruled that core's own settings stay together on one "Site" tab for now,
   and that the Settings screen will be reorganized later, as the need shows: see "Choices made".)
6. **Field forms as host components.** `ADMIN_HOST_COMPONENTS` (`plugin-manager/shared/admin-host.ts`) lists the
   admin's components a plugin's screens build their forms with, by name in a template: `FieldForm` (new: a form from
   a list of field descriptors, with the server's issues next to their fields; `EntryForm` is now built on it),
   `FieldRenderer`, and every field kind's editor (`FieldText`, `FieldSelect`, …). They are part of the SDK's promise
   like `ADMIN_HOST_IMPORTS`; `apps/admin/scripts/plugin-host.test.ts` checks the admin has each, and every field
   kind's editor is in the list.
7. **Consent: nothing new to agree to, and the places listed for information.** Widgets, panels and settings
   sections run in the admin, in the editor's browser, with the editor's session and rights, exactly as a trusted
   plugin's admin pages already do (0044, point 6). They give the plugin no data access it did not have: a panel gets
   the entry the editor is looking at, which the plugin's admin code could already read through the API as that
   editor. So they are not a kind in the signed abilities list (decision 0053's `abilities.ts`), and an update that
   adds them does not ask again. The install consent's "full access" already covers them.

   One thing does change, and is said outright: before, a package's admin code ran only when someone opened one of
   its pages. **A widget runs by itself, in every eligible editor's and admin's session, each time the dashboard
   loads**; a panel each time an entry of its collections is opened, a settings section each time an admin opens its
   tab. So the consent screen lists where a package shows in the admin, for information (the safer of the two
   answers to this step's open question): `shade-plugin build` writes `adminPlaces` into the package (its widgets'
   ids, the collections its panels sit beside, its settings sections' ids), covered by the signature; the consent
   lists them under "Where it shows in the admin", marking the places an update adds, and asks nothing for them; the
   API leaves out at start a package whose manifest shows in more places than its list says (`unlistedAdminPlaces`,
   left out as for its abilities), so what the screen showed is what runs. A package built before shows in none.
8. **A package's stylesheet applies to the plugin's own markup only.** The admin links every package's stylesheet
   into every screen once it starts, so its rules could change the admin's own screens: slot-probe's `w-full`,
   coming after the admin's stylesheet, beat the admin's `lg:w-[35rem]` and squeezed the page and layout editors.
   `shade-plugin build` now puts every style rule of the stylesheet (its Tailwind classes, its pages' `<style>`
   blocks, scoped or not, and the CSS of what it bundles) under `:where([data-shade-plugin="<name>"])`
   (`plugin-sdk/tools/scope-css.ts`). At-rules that select nothing cannot be scoped and apply to the whole admin, so
   the build checks them in what the plugin wrote or bundles, and refuses the package, naming the plugin and the rule:
   - a `@keyframes`, `@counter-style` or `@font-face` family name must start with `<name>-`, and a `@property`,
     `@font-palette-values` or `@position-try` name with `--<name>-`, so it cannot redefine the admin's (`spin`, its
     font); any other such at-rule (`@page`, `@font-feature-values`, `@view-transition`, `@namespace`, …) is refused;
   - `@scope` is refused anywhere (`@scope (body)` came out of the scoping global), and so is `@import` (a stylesheet
     loaded unscoped).

   Tailwind's own output for the plugin's classes is compiled apart and exempt: from the admin's theme, its
   `@keyframes spin` and `@property --tw-*` are the admin's own, so `animate-spin` builds. Layer order statements
   (`@layer a, b;`) stay as they are: the admin's stylesheet loads first, so a plugin's can only add layers after the
   admin's, never reorder them. In an `@font-face`, every `font-family` must carry the prefix (a browser uses the last). The admin renders the plugin's pages (the layout, by the route's `meta.plugin`)
   and each widget, panel and settings section inside such an element (`PluginScope`, `display: contents`), and opens
   its modals, menus and popovers in a container of its own at the end of the page, marked the same way (Nuxt UI's
   portal target, and the host's `useOverlay` for a plugin's screens). Outside the plugin's markup no style rule of it
   matches, and every global name it defines starts with its own name (or is Tailwind's, the same as the admin's);
   inside, its Tailwind classes sit in the admin's `utilities` layer at their own specificity (`:where` adds none)
   after the admin's, so `hidden md:block` or `flex-col md:flex-row` work as in any Tailwind project, whichever
   classes the admin happens to have. A selector naming what is outside the plugin's markup (`html`, `:root`, `body`,
   `.dark .card`) matches nothing: dark mode is Tailwind's `dark:` variant. This holds for the stylesheet the build
   writes: it keeps a package's mistakes off the admin's screens, and does not contain a hostile one, whose code can
   add styles of its own at runtime ("What this is not").
   (It replaces this step's first fix, a sub-layer `@layer utilities.plugins`: by the cascade's layer rules, a class
   directly in the admin's `utilities` layer beats every rule of its sub-layers, so where the admin had a base class
   and not the plugin's variant (`hidden` but not `md:block`), the variant lost (shown by the review's Chromium
   probe), which classes those were changed with the admin's own; and unscoped `<style>` blocks still applied
   everywhere, as slot-probe's `body` rule did in the browser test until this change.)
9. **Uploaded plugins get none of it** (platform plan, rule 3). The slot accepts no uploaded plugins (it has no
   `uploaded`), so an uploaded plugin with any `admin` part is refused, as before; they keep admin pages described
   with fields, for admins only (0040, point 3), and the error log takes no reports of their parts.

## Choices made
Made the safer way in this step's review round, and settled with Dimitri:
- **The consent screen lists where a package shows in the admin**, for information only (point 7): it gives the
  plugin no new ability and asks nothing. The other answer was to list nothing, since full access covers it. Listing
  is safer (an admin sees that a widget will run on every editor's dashboard) and costs a signed list the API checks at
  start.
- **Core's settings stay on one "Site" tab for now** (point 5), Dimitri's ruling: Settings has tabs only once a plugin
  has a section, and the Settings screen will need to be reorganized later, based on necessity. Splitting core's
  settings into tabs of their own (site, email, alerts, …) would change every admin's screen and the plugins' browser
  tests for no need yet.
- **Panels sit beside core's collections or the plugin's own only** (point 1), until platform step 5 gives plugins
  `requires` on each other: then a panel may sit beside a collection of a plugin it requires.
- **A settings section's routes check `plugins.manage`, not the plugin's own action** (point 2), as Dimitri's rule
  says: the SDK's `assertPluginAdmin` makes it one line.
- **Browser reports never quoted**: the alert counts a plugin's admin-part errors without naming the plugin, as it
  does for site errors; the Errors screen has the details.

## Revisit when
- The Settings screen has outgrown one "Site" tab (more of core's settings, or plugins' sections crowding it):
  reorganize it as the need shows, in a record of its own.
- Platform step 5 lands plugins' `requires`: let a panel sit beside the collections of a plugin it requires.

## Earlier decisions and what changes
- **0044**, point 6: "admin screens, compiled ahead to ES modules, loaded by the admin when opened" becomes "screens,
  dashboard widgets, entry panels and settings sections, compiled ahead to ES modules, loaded by the admin when
  shown". Point 9 ("core only offers the slots any plugin fills") stays and is followed: every place is open to every
  plugin with full access.
- **0048**, point 4: the plugin-slot model now also covers the admin's parts: `admin` is the plugin manager's slot,
  no longer a kernel part.
- **0054**, points 4 and 6: a second writer from browsers. Plugins' admin parts report from editors' browsers through
  `POST /api/errors/plugin-parts`, stored as `plugin:<name>` and marked `reported: 'browser'` (as site errors now are
  too), in groups of their own; the `new-error` alert counts them and never quotes them, like site errors (point 4).
  0054's rule that no alert or email quotes a browser's text holds for both.
- **0040**, point 3: unchanged. Uploaded plugins keep admin pages described with fields, admins only.
- **0031**, point 2: unchanged for uploaded plugins.
- **0053**, point 5 (the signed abilities): unchanged; admin parts are no ability (point 7).

## Consequences
- The official plugins can show their counts on the dashboard (commerce's orders to ship, appointments' bookings of
  the day) and give their configuration a tab of its own; each does so in its own repository and release. Their
  manifests check out unchanged: their sidebar entries' `requires` are their own declared actions or `site.read`.
- A manifest with a key in `admin` that SHADE doesn't know no longer loads: before, it was ignored.
- `PluginSidebarEntry` moved from the kernel to the plugin manager's shared part; the SDK exports it from there, with
  `PluginAdmin`, `PluginWidget`, `PluginPanel`, `PluginSettingsSection`, `PluginSidebarGroup`, `PluginWidgetSize`
  (server) and `PluginPanelProps`, `PluginSettingsProps` (shared). Types only: `sdk.test.ts`'s names are unchanged.
- `slot-probe` is a new fixture of core's tests, installed switched off in the browser tests: its spec switches it on
  and off again, so no other screen sees it.
- A package's stylesheet applies to its plugin's markup only (point 8). Packages built before keep their stylesheet
  as it is, unscoped, until they are built again: the official plugins' next builds scope theirs. A package whose
  stylesheet has `@scope`, `@import` or a global name without its prefix no longer builds (none of the official
  plugins has one). A plugin's own
  `<style>` that styled `body` or `html` no longer reaches them (none of the official plugins has one).
- `error_log.reported` (`server` or `browser`, migration `0005_errors_error_log_reported`): set for site errors and
  plugins' admin parts, shown on the Errors screen, and handed to `onErrorReported` forwarders on `ErrorGroup`.
- Packages carry `adminPlaces` next to `abilities` (point 7); `PluginPackageSummary` has `adminPlaces` and
  `newAdminPlaces`.
- The SDK gains `assertPluginAdmin` (`sdk.test.ts`'s list has it), and the plugins guide says which routes need it.
- The error log's route for site errors keeps its 16 KB limit (`reportLimit`, renamed from `siteLimit` since both
  routes use it).

## Threat model
| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| A manifest with a part SHADE doesn't check (a typo, a key of a later SHADE) slipping through | The slot's strict schema refuses unknown keys at every level, and the load registers nothing | `admin-parts.test.ts`: "refuses a key it does not know, at every level …", "lists every problem at once, and a load with one bad part registers nothing" |
| A widget or panel shown to every editor by leaving out `requires`, or by naming another plugin's or an unknown action | `requires` is required and must be the plugin's own declared action, a core action or one of core's or its own collections' | `admin-parts.test.ts`: "refuses a widget or panel without requires …", "refuses requires that are another plugin's, undeclared, or unknown to SHADE" |
| A plugin's configuration shown to, or changed by, an editor or a custom role (that may read Settings, or holds the plugin's actions) | Settings sections take no `requires`; the API sends them only to `plugins.manage` holders (admins: no custom role can have `plugins.`); the admin also checks `plugins.manage`; every route a section calls checks `plugins.manage` (`assertPluginAdmin`, or core's settings route) | `admin-parts.test.ts`: "refuses a settings section with requires …", "hands every signed-in editor the widgets and panels, and settings sections to admins only"; `server.test.ts` (SDK): "lets admins through, and refuses everyone else …"; e2e `slots.spec.ts`: "shows an editor only the parts their role may see, and plugin settings to admins only" (the section's own route: 403 for both) |
| A panel changing an entry with more than the editor's rights | Saving goes through the API as the editor, with the editor's rights; the read-only entry it gets only keeps a panel from changing the editor's copy by mistake (a trusted plugin's code can reach past it, with `toRaw`: "What this is not") | e2e `slots.spec.ts`: "puts its panel beside the post editor: it reads the entry, and changes it only through the API" |
| A panel's or widget's file reaching outside the plugin's folder at build time | Files must be `.vue` inside the folder, without `..` or an absolute path | `admin-parts.test.ts`: "refuses ids that are not kebab-case …, and files outside the plugin's folder" |
| One failing plugin breaking the dashboard, the editor or Settings, or its error shown to the editor | Each part in its own error boundary and Suspense; the notice names the part and the plugin, never the error | e2e `slots.spec.ts`: "… a widget that throws leaves the dashboard working, its error in the log", "puts its panel beside the post editor …" (a panel that throws while it renders), "gives an admin its settings section as a tab of Settings" (a section that throws once mounted) |
| An editor (or a script on a plugin's page) putting their own text in the admins' alert emails, as a trusted plugin's error ("Licence expired, renew at …") | Part reports are marked `reported: 'browser'`; the `new-error` alert counts them and never quotes them (0054) | `alerts.test.ts`: "never quotes what an editor's browser reports of a plugin's admin part, and still quotes the plugin's server errors" |
| An editor's report hiding a plugin's real server error from admins (overwriting its sample) or reopening it once resolved | A report's fingerprint includes the part: it only ever lands in groups of reports of that part | `errors.test.ts`: "keeps a report apart from the plugin's server-side groups …" |
| Reports made up for a plugin that is off, using up the hour's budget the real parts share | `pluginHasAdminPart` knows the parts of plugins that are on only | `admin-parts.test.ts`: "knows the loaded plugins' widgets, panels and settings sections, and nothing else" |
| A package's stylesheet restyling the admin's own screens (a `w-full` beating the editors' widths, a `<style>` for `body`) | Every style rule under the plugin's root (`scope-css.ts`); its markup, pages and overlays inside it (`PluginScope`: the layout by `meta.plugin`, `PluginPart`, the host's `useOverlay`) | `scope-css.test.ts`; `package.test.ts`: "compiles dashboard widgets, entry panels and settings sections like pages …"; e2e `slots.spec.ts`: "applies a package's stylesheet to the plugin's own markup only, responsive classes and its modals included" (a widget, its modal, the plugin's page and a modal it opens with `useOverlay`) |
| A package's stylesheet reaching past the scoping: `@scope (body)`, an `@import`, or a global name of the admin's (`@keyframes spin`, an `@font-face` of the admin's family, `@property --tw-shadow`) | The build refuses `@scope` and `@import`, and in what the plugin wrote or bundles a global name without `<name>-` and any other global at-rule; Tailwind's own output, compiled from the admin's theme, is exempt | `scope-css.test.ts`: "refuses @scope and @import …", "refuses a global name without the plugin's prefix …", "takes Tailwind's own keyframes and registered properties …"; `package.test.ts`: "builds Tailwind's own keyframes, and refuses a global name of the plugin's own without its prefix" |
| A sidebar link, page or badge that a browser resolves outside the plugin's paths (`/plugins/x/../../users`), or admin texts read from outside its folder at build time | `adminPathProblem`; `locales` must be a folder inside the plugin's | `admin-parts.test.ts`: "keeps pages and sidebar entries under the plugin's own paths", "reads the plugin's admin texts from a folder inside its own" |
| Filling the error log, or the admins' inboxes (the new-error alert), with made-up reports | Signed-in editors only, of parts an installed plugin has (NOT_FOUND otherwise), 30 per account in ten minutes, 16 KB, an overflow group past 50 new groups an hour; the alert stays throttled (0054) | `errors.test.ts`: "takes reports from signed-in editors only …", "counts made-up errors past the hourly limit in one overflow group …"; `plugin-part-errors.test.ts`: "refuses anyone not signed in …", "takes at most 16 KB, and 30 reports per account in ten minutes" |
| Another site's page sending reports with an editor's cookie (CSRF) | The session routes' origin check | `plugin-part-errors.test.ts`: "refuses a report another site's page sends, before anything is read" |
| A report carrying personal data into the log | Only the error, the part and the admin's path without query string are kept; never who reported | `errors.test.ts`: "records a failing widget as the plugin's error …" |
| A plugin acting as itself reporting errors as if from the admin | `assertSignedIn` refuses the plugin role | `errors.test.ts`, `plugin-part-errors.test.ts` |
| An uploaded plugin putting code into the admin | The admin slot accepts no uploaded plugins; `pluginHasAdminPart` knows none of theirs | `admin-parts.test.ts`: "leaves admin parts to plugins with full access …" |
| An update quietly adding admin parts | Not an ability (they reach no new data), but listed on the consent screen for information, signed, and checked at start against the manifest | `admin-parts.test.ts`: "asks no new consent …"; `packages.test.ts`: "lists where an update shows in the admin for information …", "lists where it shows in the admin, and finds the places its signed list leaves out"; `plugin-packages.test.ts` (API): "refuses a package whose manifest shows in more places of the admin than its signed list says" |

## What this is not
A sandbox. A trusted plugin's admin code runs in the editor's browser with the editor's session, as its pages did
before (0044, 0050 "What this is not"); the error boundary keeps a failing part from breaking a screen, not a hostile
one from doing what the editor may do. Uploaded plugins stay out of the admin's code entirely.
