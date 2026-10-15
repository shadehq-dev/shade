# 0044 — Installed plugins: signed with full access, or sandboxed

**Status: Proposed** (October 2026). Builds on [0043](0043-headless-core-hosted.md). Replaces the catalog of
[0011](0011-switchable-plugins.md) and amends [0031](0031-plugin-sdk-and-one-shape.md),
[0034](0034-uploaded-plugins.md) and [0040](0040-uploaded-plugins-limits-signatures-blocks.md).

## Context
- Today there are two kinds of plugins. Catalog plugins (`shade/plugins/`) ship in every image and run inside the
  API with full access (0011). Uploaded plugins run in a workerd sandbox with a few capabilities: reading content,
  sending email, calling allowed hosts, a key-value store, blocks and simple admin pages (0034, 0040).
- 0040 added signatures: a plugin signed with a key in `SHADE_TRUSTED_PLUGIN_KEYS` installs without the upload switch,
  but still runs in the sandbox.
- With a bare core (0043), the official plugins and the plugins made for one client must be installed per instance,
  and a client must own the code made for them. Neither fits a catalog in the image. A sandbox is too narrow for a
  real custom tool, which needs its own tables, screens and full use of core's services.

## Decision
1. **Every plugin is installed, none is built in.** A plugin is a package (one file) installed on an instance in the
   admin, or by RG Digital for a hosted client. The official plugins become packages like any other.
2. **Signed by a trusted key: full access.** The plugin runs inside the API, with the same access as a catalog plugin
   today: its own tables and migrations, routes, jobs, hooks, admin screens, blocks, collections, MCP tools, and core's
   services (users, permissions, email, payments, scheduling, visitors). The consent screen says plainly that it can
   read and change everything.
3. **Unsigned, or signed by an unknown key: sandboxed**, exactly as 0034 and 0040 describe, when the admin allows
   uploads. Nothing changes for them.
4. **Trust is a key, per instance.** `SHADE_TRUSTED_PLUGIN_KEYS` lists who may install code with full access. RG
   Digital's key is in it on hosted instances. A client who leaves adds their own key and signs their own plugins
   from then on (0043, point 6).
5. **A stable plugin SDK.** Installed plugins are built apart from SHADE, so they may only use the published SDK
   (`@shadecms/plugin-sdk`, grown from `shade/plugin-sdk/`): the service context, `definePlugin`, permissions, hooks,
   jobs, routes, collections, blocks and core's services. Each plugin declares the SHADE versions it works with
   (`shade: "^1.4"`); SHADE refuses to install one it doesn't match. Shared libraries (Vue, Nuxt UI, Zod, the database
   client) come from SHADE, never bundled by the plugin.
6. **What a package holds, and where each part goes:**
   - server code, one bundled ES module, loaded by the API;
   - SQL migrations, applied on install and update (only adding, as in 0017; removing a plugin keeps its tables until
     the admin deletes its data, as switching off does today);
   - admin screens, compiled ahead to ES modules, loaded by the admin when opened, using the admin's own Vue and
     Nuxt UI;
   - Astro components for its blocks, fetched by the site runner before each build (website plugin, 0043).
7. **Updates per plugin.** A new version of a plugin can be installed on the instances that use it, without a new
   SHADE image, in the same waves as SHADE's updates.
8. **The signing key is guarded.** RG Digital's private key is never in a repository or on a server; signing happens on
   one machine (or in a CI job with the key as a secret). A leaked key is removed from `SHADE_TRUSTED_PLUGIN_KEYS` on
   every instance and a new one made.

## Consequences
- Loading admin screens at runtime is the largest piece of work: today the admin is built with every screen in it.
- The plugin SDK becomes a promise: a breaking change in it is a major version of SHADE.
- `shade/plugins/catalog.ts` and the catalog switch go away once appointments and commerce are packages. The plugin
  switch (on/off) stays for installed plugins.
- Tests of a plugin run against the SDK and a test database, as today (`shade/plugin-sdk/testing`).
- Signing tools exist already (`plugin-keys`, `sign-plugin`); packaging (bundle, compile screens, sign) becomes one
  command.

## Revisit when
- A plugin needs a part this model can't load at runtime.
- Clients want to install plugins from third parties; then a review step or a marketplace, not just a key.
