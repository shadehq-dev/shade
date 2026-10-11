# Plugins

Plugins are optional features, such as a contact form, appointment booking or a shop, that an admin switches on
and off on the **Plugins** screen without a new deploy. Every SHADE instance ships the same catalog of plugins
(decision [0011](../decisions/0011-switchable-plugins.md)); a `plugins` table records which ones are on and holds
their settings. Switching one off stops it everywhere but keeps its data, so switching it on again brings
everything back. Only an explicit **Uninstall** deletes data, and it keeps a backup first.

This page covers switching plugins on and off from the client admin's point of view. How to write a plugin is in
the developer guide, [Plugins](../plugins.md).

## What users can do

Admins:

- See every plugin of the catalog with its version, description and status.
- Fill in a plugin's **Settings**, including secret settings such as API keys, which are stored encrypted and never
  shown again.
- Switch a plugin on, once its settings are complete, the services it needs are set up, and the plugins it needs
  are on.
- Switch a plugin off through a guided dialog: see what it affects, decide what happens to its blocks and item
  pages, export its data, and confirm by typing its name.
- Export the data of a plugin that is off.
- **Uninstall** a plugin that is off: its data and settings are deleted after a backup is made.
- Download or delete those backups.

Editors and AI users cannot see or change plugins. Once a plugin is on, editors use what it adds (its blocks,
admin pages and collections) as far as the plugin's own permissions allow.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| See the Plugins screen and the catalog | `plugins.read` | admin |
| Switch on or off, change settings, impact report, export, uninstall, list/download/delete backups | `plugins.manage` | admin |
| Know which plugins are on (the admin hides the rest) | signed in | admin, editor, ai |
| Use a plugin's own features | the plugin's actions (e.g. `contact-form.submissions.read`) | admin; editors per the plugin's grants |

- `plugins.read` and `plugins.manage` are never available over MCP (they are in `MCP_FORBIDDEN_ACTIONS`).
- While a plugin is off, **its actions are refused for everyone, admins included**.

## In the admin

### The Plugins screen

Sidebar entry **Plugins** (admin group), route `/plugins`. A short intro ("Plugins add features to the site and
the admin. Switching one off stops it everywhere; its data is kept.") and one card per plugin, showing:

- The title and description (translated in Dutch and English by the plugin) and the version.
- A status badge, the first that applies:

  | Badge | Meaning |
  | --- | --- |
  | **On** | The plugin is running. |
  | **Off, data kept** | Off, and its tables or collections still hold rows. |
  | **Needs setup** | Off, and a required setting is empty or a service it needs is not set up. |
  | **Off** | Off, nothing stored. |

- **Set up first:** with links to the services that are missing (for example **Email**, linking to `/email`).
- **Needs: …** (plugins it requires) and **Needed by: …** (plugins that are on and require it).
- Buttons: **Settings** (when the plugin has settings), and for a plugin that is off and holds data, **Export data**
  and **Uninstall**.
- A switch, **"<name> on"**. It is disabled while the plugin needs setup (to switch on) or while another plugin
  that is on needs it (to switch off).

Below the cards, a **Backups** section lists the backups made by uninstalls ("<name>: <n> records, <date>") with
**Download backup** and delete buttons. Its help text warns that backups may hold personal data and should be
deleted when no longer needed. Deleting asks for confirmation ("The backup is deleted for good.").

After a switch, the admin re-reads which plugins are on, so the sidebar entries, collections and blocks of the
plugin appear or disappear at once.

### Settings

**Settings** opens a slide-over, **"<name> settings"**, with a form generated from the plugin's settings fields
using the standard field components (see [Field types](fields.md)).

- Secret settings are password inputs. When one is stored, the field shows dots and the help "Saved. Type a new
  value to replace it."; typing replaces it, **Remove** clears it ("Will be removed when you save."), leaving it
  empty keeps it. The stored value is never sent to the browser.
- Settings may be incomplete while the plugin is off (it then shows **Needs setup**). While it is on, a required
  setting cannot be emptied.

### Switching on

Flipping the switch on calls the server directly. It is refused when:

- a service in the plugin's `services` (email, payments; see [Email](email.md), [Payments](payments.md)) is not set
  up;
- a required setting is empty;
- a plugin in its `requires` is not on.

On success the toast says "<name> is on", the plugin's `onEnable` runs, redirects made when it was last switched off
are removed, and the site rebuilds if the plugin shows anything on the site.

### Switching off: the guided turn-off

Flipping the switch off opens the dialog **"Switch <name> off?"** ("Its pages, blocks, routes and AI tools stop right
away and the site rebuilds. Its data is kept…"). Step by step:

1. **Impact report.** The server collects what the plugin affects:
   - pages and entries that use its blocks, each linked, marked **live** when the published version has them;
   - its collections and their entry counts ("Its items disappear from the site");
   - plugins that are on and need it ("Switch these off first: …");
   - row counts per table ("Its data is kept", "<n> records stay in the database");
   - the plugin's own **guards**: open business it reports. A `block` guard is shown in red and stops the turn-off;
     a `warn` guard is shown as a warning. A guard that fails to run counts as blocking.
2. **Blocks** (when pages use them), "Its blocks in these pages":
   - **Keep them, hidden** (default): they stay in the pages and come back when the plugin is switched on again.
   - **Remove them**: new working copies are saved without them (note "Removed the <name> plugin's blocks"),
     restorable from the history ([Versions](versions.md)). Published versions keep them, hidden, until the entry is
     published again.
3. **Redirects for item pages** (when its collections have public item pages, e.g. products): "Send visitors of
   its <n> pages there instead", prefilled with `/`. Each item page, in every language, becomes a temporary (302)
   redirect to that path while the plugin is off; empty means no redirects. See [Redirects](redirects.md).
4. **Export** (when it holds data): **Export data** downloads a JSON file; the audit entry records that it was
   used.
5. **Typed confirmation** (when it holds data): "Type <name> to confirm", with the plugin's technical name
   (e.g. `contact-form`).
6. **Switch off.** Disabled while the report is loading, something blocks, or the name is not typed. The plugin
   stops, redirects are created, the site rebuilds, and an audit entry records the choices.
7. **Afterwards** the card shows **Off, data kept** with **Export data**, **Uninstall** and the switch to turn it on
   again.

### Uninstall

**Uninstall** (only for a plugin that is off and holds data) opens **"Uninstall <name>?"**: "Its data and settings
are deleted. A backup of the data is kept first…". The plugin's name must be typed. Then:

- a backup is stored in `plugin_backups`: its settings without secrets, every row of its tables and every entry of
  its collections, as JSON;
- its tables are emptied (they stay, so switching it on later starts fresh), its collections' entries are deleted
  with their versions and translations, and its settings and secrets are deleted.

Backups stay until an admin deletes them. They may contain personal data (form messages, bookings, orders).

## On the website

What a plugin shows on the site depends on the plugin; see the catalog below. Switching affects the site as
follows:

- **Off:** its visitor routes (`/api/visitor/<name>/…`) answer 404; its data sources disappear, so a data block
  using them shows no items; its collections' item pages are left out of the build (and redirected if chosen);
  payment webhooks for its payments are ignored.
- The site rebuilds after a switch when the plugin has blocks, collections or visitor routes.
- Blocks of a plugin that is off are meant to be hidden; see Open points.

### The catalog

`shade/plugins/catalog.ts` lists three plugins, all loaded on every instance:

| Plugin (name) | What it brings | Needs | Page |
| --- | --- | --- | --- |
| Contact form (`contact-form`) | A contact form block and an **Inbox** for the messages, with email notifications to the recipients set in its settings. | email; setting **recipients** required | [Contact form](contact-form.md) |
| Appointments (`appointments`) | Visitors book a free time on the site; opening hours and bookings in the admin. Guard: blocks switching off with appointments in the next 24 hours, warns about later ones. | email | [Appointments](appointments.md) |
| Shop (`commerce`) | Products and categories (collections, with product item pages), a cart and hosted checkout, **Orders** and stock, a background job releasing expired stock reservations. Guard: warns about unpaid and unshipped orders. | payments, email | [Shop](shop.md) |

None of the three uses `requires` or secret settings today; both mechanisms are covered by tests with fixture
plugins.

## Rules and limits

- **No row means off.** A plugin without a row in `plugins` is off with no settings; every plugin starts off.
- **What "off" means** (enforced on the server by the plugin switch, `shade/platform/plugins/switch.ts`):
  - its routes under `/api/plugins/<name>` and `/api/visitor/<name>` answer 404, like unknown routes;
  - its background jobs skip their ticks, its hooks are skipped, its MCP tools are left out of the tool list;
  - its permissions are refused (`can` returns false), for admins too;
  - its sidebar entries, collections and blocks disappear from the admin and the block picker (they follow from the
    refused permissions and the block list);
  - its data sources answer NOT_FOUND; its collections have no item pages; payment status changes are not passed
    to it.
- **Requirements.** A plugin cannot be switched on before the plugins it `requires` are on, nor off while a plugin
  that is on requires it. Switches and settings changes are serialised with a Postgres advisory lock, so two
  admins cannot switch a plugin and its requirement off at the same time.
- **Completeness.** "Needs setup" means a required setting is empty (a stored secret counts as filled) or a service
  is missing. Saving settings validates values against the plugin's fields; while the plugin is on, the result
  must stay complete (VALIDATION otherwise).
- **Secrets** are sealed with the vault (AES-256-GCM, key derived from `APP_SECRET`) and stored apart from the
  other settings. The API never returns them; the audit entry `plugins.settings` names the changed settings, never
  their values. Export and backups leave secrets out.
- **Typed confirmation** is required to switch off when the plugin holds data. The plain API call
  `PUT /api/plugin-catalog/<name>/enabled {enabled: false}` takes the same path with blocks kept hidden, so it is
  refused (VALIDATION) for a plugin that holds data.
- **Redirects** from a turn-off are temporary (302), marked as the plugin's (`source: plugin`), and removed when the
  plugin is switched on again. A redirect from a path to itself is skipped. The target must be a site path
  starting with `/` (max 500 characters).
- **Uninstall** is refused (CONFLICT) while the plugin is on and (VALIDATION) unless the name is typed.
- **Errors in `onEnable`/`onDisable`** are logged; the switch still happens.
- **Across languages:** the impact report counts item pages in every language, and each gets its own redirect.
- **Several processes.** Each server process (admin and public roles, replicas) re-reads the `plugins` table every
  5 seconds; the process that made the switch updates at once. A switch can take up to 5 seconds to reach the
  others.

## For developers

How to write a plugin (manifest, routes, settings, guards, migrations) is in [Plugins](../plugins.md); the
architecture is in [Architecture](../architecture.md). Map of the switching side:

- **Service:** `shade/features/plugins/server/plugins.ts`: `listPlugins`, `listEnabledPlugins`, `setPluginEnabled`,
  `switchPlugin`, `updatePluginSettings`, `getPluginSettings` (decrypted, server only, no permission check),
  `refreshPluginSwitch`.
- **Turn-off and uninstall:** `shade/features/plugins/server/turn-off.ts`: `getPluginImpact`, `turnOffPlugin`,
  `exportPluginData`, `uninstallPlugin`, `listPluginBackups`, `getPluginBackup`, `deletePluginBackup`.
- **Shared types and inputs:** `shade/features/plugins/shared/plugins.ts` (`PluginInfo`, `PluginImpact`,
  `TurnOffPluginInput`, `UpdatePluginSettingsInput`, `UninstallPluginInput`).
- **Tables:** `shade/features/plugins/server/plugins.sql.ts`: `plugins` (name, enabled, settings, secrets) and
  `plugin_backups` (plugin, version, rows, data).
- **Admin:** `shade/features/plugins/admin/pages/plugins.vue`; components `PluginSettingsSlideover.vue`,
  `PluginTurnOffModal.vue`, `PluginUninstallModal.vue`; composable `usePluginSwitch.ts` (loads
  `/api/plugin-catalog/enabled` into the shared switch; `useCan` re-checks when it changes).
- **Platform:** `shade/platform/plugins/define.ts` (the manifest type, `definePlugin`), `loader.ts`
  (`validatePlugin`, `loadPlugins`, `startPluginJobs`, `activeMcpTools`, `matchPluginRoute`), `switch.ts`
  (`setPluginSwitch`, `isPluginOn`, `pluginOf`, `isAvailable`).
- **Catalog:** `shade/plugins/catalog.ts` (server) and `shade/plugins/site.ts` (the Astro components and block
  definitions the site registers).
- **Startup:** `apps/admin/server/app/runtime.ts` loads the whole catalog once (`loadPlugins(PLUGINS)`): validation,
  per-plugin migrations (admin role only, with `MIGRATE_ON_START`; each plugin has its own history table
  `__drizzle_migrations_<name>`), permissions, blocks, data sources, payment handlers, routes, MCP tools, hooks and
  jobs. Loading is all-or-nothing. It then reads the switch and re-reads it every 5 seconds
  (`PLUGIN_SWITCH_REFRESH_MS`). Jobs run on the admin role only.
- **Admin build:** `apps/admin/modules/shade-plugins.ts` mounts every plugin's admin pages and locales and passes
  sidebar entries, plugin names, collections and permissions to the SPA as public runtime config.
- **API routes** (`apps/admin/server/app/routes/admin/plugin-catalog.ts`, under `/api/plugin-catalog`):

  | Method and path | Does |
  | --- | --- |
  | `GET /` | The catalog with state |
  | `GET /enabled` | Names of plugins that are on (any signed-in user) |
  | `PUT /:name/enabled` | Switch on or off (off = turn-off with blocks hidden) |
  | `PUT /:name/settings` | Save settings |
  | `GET /:name/impact` | The impact report |
  | `POST /:name/turn-off` | The guided turn-off |
  | `GET /:name/export` | Download the data as JSON (`no-store`) |
  | `POST /:name/uninstall` | Uninstall with a backup |
  | `GET /backups`, `GET /backups/:id`, `DELETE /backups/:id` | List, download, delete backups |

  The plugins' own routes are dispatched by `apps/admin/server/app/routes/plugins.ts` under `/api/plugins/<name>/*`
  (session or token) and `/api/visitor/<name>/*` (public).
- **Audit actions:** `plugins.enable`, `plugins.disable` (with the turn-off choices), `plugins.settings`,
  `plugins.export`, `plugins.uninstall` (with the backup id), `plugins.backup.download`, `plugins.backup.delete`,
  and `redirects.manage` for the item-page redirects. See [Audit log](audit.md).

## Tests

- `shade/features/plugins/server/plugins.test.ts` (Postgres): the catalog listing with "needs setup"; secrets
  encrypted and never returned, kept when left out; switching in the order requirements allow (CONFLICT
  otherwise), required settings locked while on, audit entries; editors refused, unknown names NOT_FOUND.
- `shade/platform/plugins/loader.test.ts`: manifest validation (names, prefixes, MCP tool safety, routes,
  collections), duplicate names, registration of actions and blocks, safe-for-ai tools only, job names,
  all-or-nothing loading, refusing a plugin without migrations, route matching, the hook runner, and jobs
  (intervals, no overlap, the cross-process lock, error reporting).
- `shade/plugins/contact-form/server/turn-off.test.ts` (Postgres): the impact report; the typed confirmation and
  removing blocks; hidden blocks kept in pages by default; export, then uninstall with a backup; a blocking guard.
- `shade/plugins/commerce/server/turn-off.test.ts` (Postgres): item-page redirects while off, removed when back on;
  uninstall with its collections, backed up first.
- `e2e/tests/plugins.spec.ts` (Playwright): switching the contact form on (sidebar **Inbox** appears, its route
  answers 200) and off through the dialog (impact report, **Switch off** disabled until the name is typed,
  **Off, data kept**, the route answers 404 again).

## Open points

- **Bug: "hidden" blocks still show on the site.** Decision 0011 and comments in `apps/site/src/plugins.ts` and
  `shade/plugins/site.ts` say blocks of a plugin that is off never reach a page because "the API only serves the
  enabled plugins' blocks". No code does that: `isAvailable` is only checked for the editor's block list, MCP,
  data sources, item pages and permissions, not in `shade/features/publishing/server/public.ts`. The site
  registers every plugin's components and `BlockRenderer.astro` renders any registered type. So a kept ("hidden")
  block in a published page still renders on the rebuilt site, posting to a route that now answers 404. Verified
  in the code, not yet in a browser; no test covers it.
- **Plugin admin pages while off.** Their sidebar entries disappear, but the pages stay mounted in the SPA; opening
  the URL directly loads the page, whose API calls are refused. Not hidden as such.
- **Not implemented from decision 0011:** notifying other admins after a turn-off (step 6); a separate `uninstall`
  lifecycle hook (only `onEnable`/`onDisable` exist); "privacy requests also reach plugins that are off" was not
  verified here.
- **Redirects are not atomic with the switch.** The plugin is switched off first, then the redirects are written
  in a separate transaction; if that fails, the plugin is off without redirects.
- **Redirect target prefilled.** The turn-off dialog prefills `/`, so item pages are redirected unless the admin
  clears the field.
- **Raw names in two places.** "Switch these off first: …" in the turn-off dialog and "Type <name> to confirm" use
  the technical name (`contact-form`), not the translated title.
- **Status precedence.** A plugin that holds data and also needs setup shows **Off, data kept**; only the
  **Set up first** line hints at why the switch is disabled (and nothing does when a required setting is empty).
- **Requirements and secrets unused by the catalog.** No catalog plugin declares `requires` or secret settings yet;
  these paths are covered only by fixture plugins in tests.
- **Plugin model.** How clients get plugins is being discussed (for example plugins installed separately per
  client, with code clients can change), revisiting 0011 and [0017](../decisions/0017-one-image-every-client.md);
  see the [roadmap](../roadmap.md) ("Decide how clients personalise plugins and collections").
