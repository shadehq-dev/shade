# 0056 — Where plugins appear in the admin

**Status: Proposed** (October 2026). Step 4 of the platform plan (`docs/platform-plan-2026-10-18.md`), agreed with
Dimitri on 18 October 2026. Amends [0044](0044-installed-plugins.md) and [0048](0048-layers-and-front-doors.md).
Becomes Accepted when the step lands.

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
3. **Checked like every part of the manifest: a slot** (`features/plugin-manager/server/plugin-slot.ts`, decision
   0048). `admin` leaves the kernel's parts (`KERNEL_PARTS`) and becomes the plugin manager's slot, which declares it
   on `ShadePlugin` and checks it with a strict schema (`PluginAdminPart`): a key SHADE doesn't know is refused at
   every level (`admin.widget`, a widget's `requries`), never ignored. It also checks: ids kebab-case and unique per
   kind; files `.vue` inside the plugin's folder (no `..`, no absolute path); `requires` known (a plugin's undeclared
   or another plugin's action is refused, and so is one of an unknown collection), for sidebar entries too; panels'
   collections; pages and sidebar entries under `/plugins/<name>/`. Every problem is listed at once and the load
   registers nothing. Nothing is registered on the server: the admin reads the parts, development plugins' at build
   time (`modules/shade-plugins.ts`, `#build/shade-dev-plugin-parts.mjs`), installed packages' from the API
   (`/api/plugins/packages/admin`, with each part's compiled module).
4. **Contained failures.** Each widget, panel and settings section is mounted inside an error boundary of its own
   (`PluginPart`, in a `Suspense` of its own so a slow part never holds up the screen). When its component fails to
   load, or throws while it sets up, renders, or runs a hook, watcher or event handler, a notice takes its place and
   the screen goes on. The admin reports it once per part and message to `POST /api/errors/plugin-parts`
   (`reportPluginPartError`, `features/errors/server/errors.ts`): the error log stores it as `source: 'plugin:<name>'`,
   with the plugin, the part as its scope (`widget broken`) and the admin's path without its query string. Who was
   signed in is not kept. Any signed-in editor may report a part an installed plugin with full access has
   (`pluginHasAdminPart`); anything else is NOT_FOUND. The route takes 16 KB at most, 30 reports per account in ten
   minutes, passes the session routes' origin check, and past 50 new groups of such errors in an hour the others are
   counted in one overflow group, as site errors are (0054). Errors a plugin's code raises outside Vue (a timer, a
   promise nobody waits for) are not Vue's to catch.
5. **Core's screens get the places:** a widget area on the dashboard (`PluginWidgets`, after the pages), a panel area
   beside the entry editor (`PluginPanels`; the editor widens to hold it), and tabs on Settings: the site's own
   settings stay together on the first tab, "Site", and each plugin section is a tab after it (`?tab=<plugin>-<id>`).
   Without plugin sections there are no tabs, so the screen and the plugins' own browser tests are as before.
6. **Field forms as host components.** `ADMIN_HOST_COMPONENTS` (`plugin-manager/shared/admin-host.ts`) lists the
   admin's components a plugin's screens build their forms with, by name in a template: `FieldForm` (new: a form from
   a list of field descriptors, with the server's issues next to their fields; `EntryForm` is now built on it),
   `FieldRenderer`, and every field kind's editor (`FieldText`, `FieldSelect`, …). They are part of the SDK's promise
   like `ADMIN_HOST_IMPORTS`; `apps/admin/scripts/plugin-host.test.ts` checks the admin has each, and every field
   kind's editor is in the list.
7. **Consent: nothing new to sign.** Widgets, panels and settings sections run in the admin, in the editor's browser,
   with the editor's session and rights, exactly as a trusted plugin's admin pages already do (0044, point 6). They
   give the plugin no data access it did not have: a panel gets the entry the editor is looking at, which the
   plugin's admin code could already read through the API as that editor. So they are not a kind in the signed
   abilities list (decision 0053's `abilities.ts`), and an update that adds them does not ask again. The install
   consent's "full access" already covers them.
8. **Uploaded plugins get none of it** (platform plan, rule 3). The slot accepts no uploaded plugins (it has no
   `uploaded`), so an uploaded plugin with any `admin` part is refused, as before; they keep admin pages described
   with fields, for admins only (0040, point 3), and the error log takes no reports of their parts.

## Earlier decisions and what changes
- **0044**, point 6: "admin screens, compiled ahead to ES modules, loaded by the admin when opened" becomes "screens,
  dashboard widgets, entry panels and settings sections, compiled ahead to ES modules, loaded by the admin when
  shown". Point 9 ("core only offers the slots any plugin fills") stays and is followed: every place is open to every
  plugin with full access.
- **0048**, point 4: the plugin-slot model now also covers the admin's parts: `admin` is the plugin manager's slot,
  no longer a kernel part.
- **0054**: unchanged in its rules; `plugin:<name>` now also names a plugin's admin part that failed in an editor's
  browser, and the API gains one route that writes the log, for signed-in editors.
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
- A package's stylesheet is compiled into a sub-layer of the admin's utilities, `@layer utilities.plugins`
  (`plugin-sdk/tools/admin.ts`). It is linked into every screen once the admin starts, and its classes came after the
  admin's: a package's `w-full` overrode the admin's `lg:w-[35rem]` and squeezed the page and layout editors (found by
  this step's browser tests, with slot-probe installed). Now the admin's own utilities win at the same specificity; a
  class the admin doesn't have still applies to the plugin's markup, and a plugin's responsive override of a class the
  admin has goes in its own `<style>`. Packages built before keep their stylesheet as it is until they are built again.
- The error log's route for site errors keeps its 16 KB limit (`reportLimit`, renamed from `siteLimit` since both
  routes use it).

## Threat model
| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| A manifest with a part SHADE doesn't check (a typo, a key of a later SHADE) slipping through | The slot's strict schema refuses unknown keys at every level, and the load registers nothing | `admin-parts.test.ts`: "refuses a key it does not know, at every level …", "lists every problem at once, and a load with one bad part registers nothing" |
| A widget or panel shown to every editor by leaving out `requires`, or by naming another plugin's or an unknown action | `requires` is required and must be the plugin's own declared action, a core action or one of core's or its own collections' | `admin-parts.test.ts`: "refuses a widget or panel without requires …", "refuses requires that are another plugin's, undeclared, or unknown to SHADE" |
| A plugin's configuration shown to an editor or a custom role (that may read Settings, or holds the plugin's actions) | Settings sections take no `requires`; the API sends them only to `plugins.manage` holders (admins: no custom role can have `plugins.`); the admin also checks `plugins.manage`; core's settings route answers 403 | `admin-parts.test.ts`: "refuses a settings section with requires …", "hands every signed-in editor the widgets and panels, and settings sections to admins only"; e2e `slots.spec.ts`: "shows an editor only the parts their role may see, and plugin settings to admins only" |
| A panel changing the entry behind the editor's back, or with more than the editor's rights | The panel gets a read-only entry; changes go through the API, as the editor | e2e `slots.spec.ts`: "puts its panel beside the post editor: it reads the entry, and changes it only through the API" |
| A panel's or widget's file reaching outside the plugin's folder at build time | Files must be `.vue` inside the folder, without `..` or an absolute path | `admin-parts.test.ts`: "refuses ids that are not kebab-case …, and files outside the plugin's folder" |
| One failing plugin breaking the dashboard, the editor or Settings | Each part in its own error boundary and Suspense | e2e `slots.spec.ts`: "… a widget that throws leaves the dashboard working, its error in the log" |
| Filling the error log, or the admins' inboxes (the new-error alert), with made-up reports | Signed-in editors only, of parts an installed plugin has (NOT_FOUND otherwise), 30 per account in ten minutes, 16 KB, an overflow group past 50 new groups an hour; the alert stays throttled (0054) | `errors.test.ts`: "takes reports from signed-in editors only …", "counts made-up errors past the hourly limit in one overflow group …"; `plugin-part-errors.test.ts`: "refuses anyone not signed in …", "takes at most 16 KB, and 30 reports per account in ten minutes" |
| Another site's page sending reports with an editor's cookie (CSRF) | The session routes' origin check | `plugin-part-errors.test.ts`: "refuses a report another site's page sends, before anything is read" |
| A report carrying personal data into the log | Only the error, the part and the admin's path without query string are kept; never who reported | `errors.test.ts`: "records a failing widget as the plugin's error …" |
| A plugin acting as itself reporting errors as if from the admin | `assertSignedIn` refuses the plugin role | `errors.test.ts`, `plugin-part-errors.test.ts` |
| An uploaded plugin putting code into the admin | The admin slot accepts no uploaded plugins; `pluginHasAdminPart` knows none of theirs | `admin-parts.test.ts`: "leaves admin parts to plugins with full access …" |
| An update quietly adding admin parts | Not an ability: they run with the editor's own rights in the admin, as the plugin's pages already do, so they reach no new data | `admin-parts.test.ts`: "asks no new consent …"; `package.test.ts`: "compiles dashboard widgets, entry panels and settings sections like pages …" |

## What this is not
A sandbox. A trusted plugin's admin code runs in the editor's browser with the editor's session, as its pages did
before (0044, 0050 "What this is not"); the error boundary keeps a failing part from breaking a screen, not a hostile
one from doing what the editor may do. Uploaded plugins stay out of the admin's code entirely.
