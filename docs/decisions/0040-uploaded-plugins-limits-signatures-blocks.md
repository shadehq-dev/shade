# 0040 — Uploaded plugins: resource caps, signatures, blocks and admin pages

**Status: Accepted, amended by [0044](0044-installed-plugins.md)**

**Amended by** [0044](0044-installed-plugins.md) (section 2: a plugin signed by a trusted key runs with full access, no longer in the sandbox).

The three points 0034 left for later, which Dimitri chose to build in October 2026. Each is its own PR.

## 1. CPU and memory caps
0034 accepted that a plugin in `workerd` on Node can use the server's resources without limit. Now:
- **One `workerd` process per plugin** instead of one for all, so each plugin is measured and stopped on its own.
  The gate, the bridge and the consent stay as they are.
- **Memory**: the process's V8 heap is capped through workerd's own `v8Flags` (`--max-old-space-size`,
  `SANDBOX_MEMORY_MB`, 128 by default). A plugin that needs more runs out of memory in its own process only.
- **CPU and memory over time**: a watchdog in the API reads each process's CPU time and resident memory every few
  seconds (Linux `/proc`, where the image runs). Over its cap (`SANDBOX_CPU_PERCENT` of one core averaged over a
  minute, 50 by default; or resident memory over twice the heap cap) the process is stopped and **the plugin is
  switched off**, with the reason on the Plugins screen ("Stopped: it used too much CPU") and in the audit log
  (`plugins.limit`). The admin switches it on again when it is fixed.
- On other systems (development on Windows or macOS) the heap cap applies; the watchdog does not run.
- Real cgroups or a container per plugin need privileges a Coolify container does not have; not now.

## 2. Signatures
Option B of 0031, next to the unsigned uploads already allowed:
- An instance **trusts the keys in its own configuration**: `SHADE_TRUSTED_PLUGIN_KEYS`, a list of
  `name=<Ed25519 public key>` (for example RG Digital's). No registry, no external service, no licence.
- A plugin file may carry `signature: { key, value }`: an Ed25519 signature of the file without its `signature`,
  as canonical JSON (keys sorted), checked with Node's own crypto (no dependency).
- **Signed with a trusted key**: it installs even when *Allow uploaded plugins* is off, and the consent screen says
  who signed it. The consent itself is still asked: a signature says who made it, not what it may do.
- **A wrong signature** (the file changed after signing) is refused. **An unknown key** counts as unsigned, and the
  consent screen says so.
- An update of a signed plugin that is unsigned, or signed by another key, is treated as unsigned and warned about.
- Signing tools in the API's console: `plugin-keys` (makes a key pair) and `sign-plugin <file> <private key>`.

## 3. Blocks and admin pages
What 0031 sketched: no uploaded code reaches visitors or runs in the admin.
- **Blocks built from existing blocks.** A plugin file may define `blocks`: a name, label, icon, its fields (SHADE's
  block field format: text, textarea, richtext, image, link, select, toggle, number) and a **template**, a tree of
  built-in blocks whose text props may contain `{{field}}`. The block is registered as `<plugin>.<name>` while the
  plugin is on; editors place it like any block and fill in its fields. The site expands it into the template's
  blocks, with the values filled in, when it renders. The templates come with the site's data, so the site renders
  it without plugin code, and a site built in another framework can do the same.
- **Admin pages described with field definitions.** A plugin file may define `adminPages`: a slug, a title (Dutch
  and English), an icon and fields (SHADE's field format, as in its settings). SHADE renders the page as a form in
  the admin, under the plugin's own sidebar group, and stores what is saved in the plugin's own storage under the
  page's slug, where the plugin's code reads it. Only admins see these pages for now.
- The consent screen lists the blocks and admin pages a plugin adds, in plain words; new ones in an update count as
  asking for more. (They are listed from the file itself rather than as capabilities.)

## Consequences
- The sandbox host spawns a process per plugin; new settings `SANDBOX_MEMORY_MB`, `SANDBOX_CPU_PERCENT`,
  `SHADE_TRUSTED_PLUGIN_KEYS` in `apps/api/src/config.ts`.
- The plugin file format stays `format: 1`: the new fields are optional.
- Block templates join the public site data; the block registry gains blocks at runtime, loaded like custom roles.
