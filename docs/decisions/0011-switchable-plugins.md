# 0011 — Plugins: one catalog, switched on and off by client admins

**Status: Replaced in part by [0044](0044-installed-plugins.md) (the catalog)**

**Replaced in part by** [0044](0044-installed-plugins.md): every plugin is installed as a package and none ships in the image (points 1 and 9). The on/off switch, settings, requirements, the guided turn-off and uninstall stay.

**Since then** (18 October 2026): `shade/plugins/<name>/` → the plugin's own repository ([0044](0044-installed-plugins.md), point 10); `features/plugins` → `features/plugin-manager` ([0031](0031-plugin-sdk-and-one-shape.md), point 4); `loadPlugins(PLUGINS)` and the catalog → the installed packages ([0044](0044-installed-plugins.md)).

## Context
SHADE should give clients WordPress-like freedom: features they can turn on and off. Unlike WordPress, all
plugins are written by us. Before this decision, modules were enabled in code (four edits and a redeploy), each
was its own package, and a client could not switch anything.

## Decision
- **One catalog.** Every plugin lives in `shade/plugins/<name>/` (same four parts as a feature, see 0009,
  plus `plugin.ts`, its manifest) and ships in every build. Clients never get code of their own (0017).
- **Plugins add blocks and collections.** That is how they show things on the site and store data; everything
  else a client changes is settings and content.
- **On/off at runtime.** A `plugins` table holds each plugin's state and settings. Admins switch plugins on the
  Plugins page (`plugins.manage`). No rebuild of the image, no migration at switch time: every plugin's tables
  are created on start, empty while unused.
- **Off means unreachable, enforced on the server:** routes answer 404; jobs, hooks and AI tools stop; its
  permissions are refused; its admin pages, sidebar entries and blocks are hidden. The site rebuilds when a
  plugin with blocks or visitor routes is switched.
- **Settings in the CMS.** The manifest declares a settings schema; the admin generates the form with the
  standard field components. Secrets are encrypted in the database and never sent back to the browser. A plugin
  whose settings are incomplete shows "Needs setup" and cannot be switched on.
- **Dependencies.** A plugin declares what it needs (`requires: ['payments']`); it cannot be switched on before
  those are set up, and a plugin others depend on cannot be switched off first.
- **Lifecycle hooks:** `onEnable`, `onDisable`, and a separate `onUninstall` (after the backup, before the data
  goes; throwing stops the uninstall).

## Turning a plugin off is a guided flow
1. **Impact report:** pages using its blocks, item pages that will disappear, open business the plugin reports
   (unpaid orders, upcoming bookings), plugins that require it, and the data that is kept, with counts.
2. **Plugin guards:** a plugin can block (bookings in the next 24 hours) or warn.
3. **Site choices:** hide its blocks (kept in pages, back when the plugin returns) or remove them (new page
   versions, restorable from history); redirects for its item pages.
4. **Optional export** of its data.
5. **Confirm** by typing the plugin's name when it holds data.
6. **Carry out:** everything of the plugin stops, redirects go live, the site rebuilds, an audit entry records
   the choices, other admins are notified (by email, in their own language, when email is set up).
7. **Afterwards:** "Off, data kept", with turn on again, export, or uninstall.

**Uninstall** is the only destructive step: it takes a database backup, deletes the plugin's data and settings,
and needs the name typed again. Privacy requests (export or delete a visitor's data) also reach plugins that are
off (the *Personal data* screen, known issue 2.7).

## Consequences
- Every client's build contains every plugin (more code, no runtime cost while off).
- Core gains a redirects feature (also useful for renamed pages and site migrations).
- What plugins import from `shade` is internal and can change freely, because only we write plugins. If outside
  developers ever write plugins, that surface becomes a versioned public contract.

## Implementation design (October 2026)
- **Loading.** `loadPlugins(PLUGINS)` loads the whole catalog on start: migrations, permissions, blocks, routes,
  collections. A plugin joins the catalog only when it works; commerce waits for step 13.
- **The switch.** `platform/plugins/switch.ts` holds which plugins are on. It is browser-safe; the server sets it from
  the `plugins` table, and the admin sets it from `GET /api/plugin-catalog/enabled`. `can` refuses actions of plugins
  that are off, for admins too. Because of that, sidebar entries and plugin collections disappear without extra
  checks. The route dispatcher answers 404. The hook runner, job runner, MCP tool list and block list skip plugins
  that are off.
- **Several processes.** Each process re-reads the table every 5 seconds (the admin and public roles, replicas). The
  process that made a switch re-reads it at once.
- **No row means off.** Contact form, which was on by default before, is now off until an admin switches it on.
- **Settings.** Values are stored in `plugins.settings`. Secrets go in `plugins.secrets`, sealed with AES-256-GCM. The
  key comes from `APP_SECRET` via HKDF (`platform/vault.ts`, `ctx.vault`). A secret is sent once and never returned.
  Leaving it out keeps it, and `null` clears it.
- **Requirements.** Switching is serialised with an advisory lock, so a plugin and its requirement cannot be switched
  off together.
- **Turning off** (`features/plugins/server/turn-off.ts`):
  - The impact report finds entries using the plugin's blocks (a jsonpath search over block columns, working copy
    and published version), its collections' entries, the plugins that need it, row counts per table, and its
    `guards`. A guard that fails counts as blocking.
  - "Remove blocks" saves new working copies without them. Published versions keep them, hidden, until the next
    publish.
  - Typing the name is needed when the plugin holds data. The plain `PUT …/enabled {enabled: false}` takes the same
    path, with blocks kept.
  - Redirects for item pages (October 2026): the impact report counts the public item pages of its collections, in every language. `redirectItemsTo` makes each a temporary redirect (302) while the plugin is off, noted as the plugin's; switching it on again removes them.
  - Item pages of a switched-off plugin's collections leave the site: its templates are skipped, so the build never trips over a collection it may not read.
- **Uninstall.** The backup is a JSON copy of the plugin's settings (without secrets), tables and collection entries,
  in `plugin_backups` in the same database, not a full database backup. Admins can download or delete it. It may hold
  personal data, so the Plugins page asks to delete it when it is no longer needed. Uninstall then truncates the
  plugin's tables, deletes its collections' entries (versions and translations follow), and deletes its row; the
  tables stay, empty. The backup reads the collections without the plugin's own permissions, which are refused
  while it is off; the uninstall itself needs `plugins.manage`.
