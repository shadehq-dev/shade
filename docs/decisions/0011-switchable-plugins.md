# 0011 — Plugins: one catalog, switched on and off by client admins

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
- **Lifecycle hooks:** `onEnable`, `onDisable`, and a separate `uninstall`.

## Turning a plugin off is a guided flow
1. **Impact report:** pages using its blocks, item pages that will disappear, open business the plugin reports
   (unpaid orders, upcoming bookings), plugins that require it, and the data that is kept, with counts.
2. **Plugin guards:** a plugin can block (bookings in the next 24 hours) or warn.
3. **Site choices:** hide its blocks (kept in pages, back when the plugin returns) or remove them (new page
   versions, restorable from history); redirects for its item pages.
4. **Optional export** of its data.
5. **Confirm** by typing the plugin's name when it holds data.
6. **Carry out:** everything of the plugin stops, redirects go live, the site rebuilds, an audit entry records
   the choices, other admins are notified.
7. **Afterwards:** "Off, data kept", with turn on again, export, or uninstall.

**Uninstall** is the only destructive step: it takes a database backup, deletes the plugin's data and settings,
and needs the name typed again. Privacy requests (export or delete a visitor's data) also reach plugins that are
off.

## Consequences
- Every client's build contains every plugin (more code, no runtime cost while off).
- Core gains a redirects feature (also useful for renamed pages and site migrations).
- What plugins import from `shade` is internal and can change freely, because only we write plugins. If outside
  developers ever write plugins, that surface becomes a versioned public contract.
