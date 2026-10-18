# 0034 — Uploaded plugins: the sandbox, the file and the consent

**Status: Accepted, amended by [0040](0040-uploaded-plugins-limits-signatures-blocks.md), [0044](0044-installed-plugins.md)**

**Amended by** [0040](0040-uploaded-plugins-limits-signatures-blocks.md) (a process per plugin with resource caps, signatures, blocks and admin pages) and [0044](0044-installed-plugins.md) (point 3: the sandbox is for unsigned plugins and unknown keys; a plugin signed by a trusted key runs with full access).

**Since then** (18 October 2026): `/api/visitor/<name>/…` → `/api/v1/visitor/<name>/…` ([0039](0039-versioned-api.md)).

Builds on [0031](0031-plugin-sdk-and-one-shape.md), point 2: built-in plugins stay *native*; plugins an admin
uploads are *sandboxed*, after Cloudflare's EmDash, unsigned uploads allowed behind a consent screen. Dimitri approved
`workerd` as a dependency (October 2026).

## Context
A native plugin runs inside the API with full access. An uploaded plugin must not: nobody reviewed it, and the
instance holds the client's content, visitors' personal data and secrets. A spike (October 2026) confirmed that
`workerd`, Cloudflare's open-source Workers runtime, runs on a self-hosted server as a child process: a plugin in it
has no `process`, no file system and no environment, and every outgoing request can be forced through SHADE.

## Decision

### The plugin file
One JSON file, `<name>.shade-plugin.json` (no archive format, no extra dependency):
- `format: 1`, `name` (kebab-case, the same rules as native plugins and not a native plugin's name), `version`,
  `description`, `author`.
- `capabilities`: what it asks for, from a fixed list (below).
- `network.hosts`: the exact host names it may call (with `network:request`).
- `settings`: fields in SHADE's own settings format, and which are `secrets`, so the admin fills them in on the Plugins
  screen like a built-in plugin's settings.
- `routes`: `{ method, path, auth: 'public' | 'session', rateLimit }`. Public routes are served by the public role
  under `/api/visitor/<name>/…` and must have a rate limit; session routes under `/api/plugins/<name>/…`.
- `hooks`: core events it wants to hear: `onEntryPublish`, `onEntryUnpublish`, `onPublish`, `onUnpublish`.
- `code`: one ES module with `export default { fetch(request, env) }`, the Workers format. It may import `shade`,
  a small module SHADE adds (`connect(env)`), to call SHADE.

### Capabilities
- *(always)* **Its own storage**: a key-value store of its own (`storage.get/set/delete/list`), in Postgres.
- *(always)* **Its own settings**, secrets included, as the admin set them.
- **`content:read`**: published pages, and published entries of collections with a public API, through the same
  read services as the site build. Nothing that is not public.
- **`email:send`**: an email to the instance's admins (a notification), through the email service. Never to other
  addresses, so an uploaded plugin cannot send spam or phish in the client's name.
- **`network:request`**: `fetch` to the listed hosts, over https only.

What a plugin may not do at all (later decisions may add some): write content, read drafts, users, form submissions,
orders or any personal data, add blocks or admin pages, run jobs.

### The runtime
- **`workerd` as a child process of the API** (each role that serves plugin routes runs one), started only while at
  least one uploaded plugin is on. Each plugin is its own worker, on its own port on 127.0.0.1.
- **Its only way out is a gate**: each plugin gets a second, SHADE-written worker as both its `SHADE` binding and its
  `globalOutbound`. The gate adds the plugin's identity, a random token per start that the plugin never sees, and
  sends everything to the API's **bridge**, a small HTTP server on 127.0.0.1:
  - `/rpc`: the calls above, each checked against the capabilities the admin approved;
  - `/egress`: the plugin's `fetch`, allowed only to its approved hosts, over https, with a time and size limit.
- **Calls into the plugin** (its routes, its hooks) go to its port, with a 10-second time limit. A route gets the
  request, its parameters and, for session routes, the editor's id and role.
- **Limits**: 10 seconds per call, 1 MB per bridge call, a rate limit per plugin on the bridge. `workerd` on Node has
  no CPU or memory caps (known limit, as in EmDash): a bad plugin cannot read data it was not given, but can use the
  server's resources; turning it off stops it.

### Upload and consent
- **Off by default**: the Plugins screen has an "Allow uploaded plugins" switch for admins, with a warning. Without
  it, uploads are refused.
- **Upload → consent → install**: the admin picks the file; SHADE checks it and shows what it asks for (capabilities
  and hosts in plain words, Dutch and English); the admin confirms by typing the plugin's name. It is installed
  switched off, like a new built-in plugin, and the admin switches it on.
- **Updates** upload a new version of the same name; asking for more than before needs the consent again.
- **Removing** deletes the plugin, its storage and its settings, after a typed confirmation (an export of its storage
  is offered first).
- Every step is in the audit log.

### In the API
Uploaded plugins join the plugin catalog at runtime: the Plugins screen lists them (marked *Uploaded*), the plugin
switch and the settings work as for built-in plugins, and the plugin dispatcher passes their routes to the sandbox.
Installing, switching or removing one reloads the sandbox in that process; other processes see the change within a
few seconds, like the plugin switch.

## Later (not in this decision)
- Signatures (0031, option B) as an extra trust mark.
- Blocks built from existing blocks, admin pages described with field definitions, writing content, jobs.
- CPU and memory caps (a cgroup per sandbox, or a separate container).

## Consequences
- New dependency `workerd` (Apache-2.0) in `apps/api`, with a native binary per platform. It needs glibc: the image
  moves from Alpine to Debian slim.
- New tables: the uploaded plugins and their storage.
- The developer docs get a page on writing an uploaded plugin; the guide explains uploading and the consent.
