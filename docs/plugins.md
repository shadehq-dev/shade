# Writing a plugin

A plugin adds a self-contained feature to SHADE — tables, API routes, admin pages, permissions, blocks,
collections, MCP tools, lifecycle hooks and jobs — without touching core (decision 0011). Every plugin lives in
`shade/plugins/<name>/`, ships in every build and is listed in `shade/plugins/catalog.ts`. The reference plugin
is `shade/plugins/appointments`.

## Layout

The same parts as a core feature (decision 0009), plus the manifest and the plugin's own migrations:

```
shade/plugins/appointments/
  plugin.ts             definePlugin({ … }) — the manifest (default export)
  plugin.test.ts        the manifest passes validatePlugin
  drizzle.config.ts     own migrations, own history table (run by shade/scripts/plugins-db.mjs)
  migrations/
  shared/               browser-safe: action names (+ ActionRegistry augmentation), Zod schemas, block definitions
  server/               appointments.sql.ts (tables, prefixed appointments_), service, routes, email
  admin/                AppointmentsPage.vue, locales/{en,nl}.json (Nuxt UI components and admin composables are
                        auto-imported, like in apps/admin)
  site/                 Astro components for its blocks, collected in shade/plugins/site.ts
```

Lint applies the feature rules: `shared/`, `admin/` and `site/` never import server code. Core never imports a
plugin; plugins build on core.

## The manifest

```ts
export default definePlugin({
  name: 'appointments',            // kebab-case; prefixes everything below
  version: '0.1.0',
  description: '…',
  db: { tables: { appointmentsBookings }, migrationsFolder: 'migrations' },
  server: { routes },              // /api/plugins/appointments/… and /api/visitor/appointments/… (public)
  admin: { pages: [{ path: '/plugins/appointments/appointments', file: 'admin/AppointmentsPage.vue' }], sidebar: [...] },
  permissions: { actions: APPOINTMENTS_ACTIONS, grants: { editor: [...] } },
  blocks: { definitions: [bookingBlock] },
  guards: async (ctx) => [...],     // block or warn before it is switched off
  retention: [...], personalData: [...]
})
```

`definePlugin` checks at compile time that action names start with the plugin name and are declared.

Paths in the manifest (`migrationsFolder`, admin page `file`) are relative to the plugin's folder
(`plugins/<name>/`). Never build them from `import.meta.url`: the server is bundled, so it would point into the
bundle. The admin build resolves page files against `plugins/`; the server resolves migrations against
`PLUGINS_DIR` (`/app/plugins` in the image).

## Naming rules (enforced by `validatePlugin`)

| Thing | Rule | Example |
| --- | --- | --- |
| Plugin name | kebab-case, not a core namespace | `appointments` |
| Tables | `<snake_name>_…` | `appointments_bookings` |
| Actions | `<name>.<verb>` or `<name>.<resource>.<verb>` | `appointments.read`, `commerce.orders.manage` |
| Block types | `<name>.<block>` | `appointments.booking` |
| Routes | `/api/plugins/<name>/` (session/token), `/api/visitor/<name>/` (public) | `/api/visitor/appointments/book` |
| Admin pages | under `/plugins/<name>/` | `/plugins/appointments/appointments` |
| MCP tools | `<snake_name>_…` | `shop_list_products` (made up: no catalog plugin has one) |

## Permissions

Actions are type-safe through declaration merging. Declare them once, next to the runtime list:

```ts
export const APPOINTMENTS_ACTIONS = ['appointments.read', 'appointments.manage'] as const

declare module '@shadecms/shade/schema' {
  interface ActionRegistry {
    'appointments.read': true
    'appointments.manage': true
  }
}
```

At startup the loader calls `registerActions(name, actions, grants)`. Admins get every plugin action
automatically; other roles only what `grants` lists. Deny by default still holds: an action that was
declared but not registered is refused for everyone. Services check permissions exactly like core:
`assertCan(ctx.actor, 'appointments.read')`.

## Routes

Route handlers receive a `ServiceContext` and a framework-agnostic `PluginRequest`; they parse input
with a schema and call the service. `auth` is `session` (admin, default), `token` (read API token; it may only do read actions) or
`public` (anonymous visitors).

- `session`/`token` routes are served by the API's admin role at `/api/plugins/<name>/…`.
- `public` routes are served by the public role at `/api/visitor/<name>/…`, with CORS for the site origin.
  Give them a `rateLimit`; use `idempotent: true` for anything that creates orders or payments and
  `webhook` for provider callbacks (signature verified over the raw body before the handler runs).

## Database

Tables go in `server/<name>.sql.ts` with the plugin prefix. `pnpm db:generate` writes core migrations, then
each plugin's into its own `migrations/`; they are applied with a separate history table
(`__drizzle_migrations_contact_form`), so core and plugins never conflict.
In development `pnpm db:migrate` applies core and plugin migrations; in production the admin role applies them
on start (`MIGRATE_ON_START=true`), core first. Plugins load at start-up: a plugin that fails its checks stops
the server instead of half-loading.

## Blocks

Block definitions work like core blocks (`defineBlock`) and live in `shared/`. The API registers them through the
manifest; the site renders them with the plugin's Astro components from `site/`, which `shade/plugins/site.ts`
collects for `apps/site/src/plugins.ts`. Add a new plugin's components to `site.ts`.

## MCP tools

Each tool is an `McpToolSpec` plus `exposure`:
- `safe-for-ai` — registered on the MCP server. Its action must be granted to the `ai` role and must not be
  a publishing, deleting, user, token, settings or theme action.
- `admin-only` — never exposed over MCP. Commerce's order tool is admin-only because orders contain customers'
  personal data.

## Hooks

`hooks` receive the caller's `ServiceContext` after a change commits: `onPageSave`, `onPublish`,
`onUnpublish`, `onPageDelete`, `onMediaUpload`. A failing hook is logged and never undoes the change.

## Collections from plugins

A plugin can add content types with `collections` (slugs prefixed `<name>-`, e.g. `commerce-products`).
They get generated tables, versions, permissions and admin screens like any collection
([docs/collections.md](collections.md)). Keep transactional records (orders, submissions, stock) in
hand-written `db.tables` instead: they are not content, are never versioned and never published.

## Background jobs

`jobs: [{ name, intervalMs, run }]` run periodically on the API's admin role (never on the public role),
one run at a time, with a system context. Commerce uses one to release expired stock reservations.

## Retention

A plugin that keeps personal data declares how long (decision 0026): `retention: [{ key, label, help?,
defaultDays, minDays, purge(db, before, now) }]`. Each kind appears in **Settings → Data retention** (key prefixed
with the plugin name, label an admin translation key), and the core's hourly job calls `purge` with the cut-off,
also while the plugin is off. See [features/retention.md](features/retention.md).

## Consent

A plugin whose site parts need the visitor's consent (an embedded map, a video, a pixel) declares categories:
`consent: { categories: [{ key, label: { nl, en }, description: { nl, en } }] }`. Core shows the banner while the
plugin is on; the plugin's script checks `window.shadeConsent?.has('<plugin>.<key>')` and listens for
`shade:consent` before loading anything (decision 0027, [features/consent.md](features/consent.md)).

`shade/plugins/test-consent` declares one category and nothing else, for SHADE's own browser tests. It is in
`TEST_PLUGINS`, not `PLUGINS`: the CMS loads it only when started with `SHADE_TEST_PLUGINS=true`, which the site
tests (`e2e/site-server.ts`) do. A client's instance never loads it.

## Outside hosts

The admin and the site only load from SHADE's own origins (Content-Security-Policy). A plugin that embeds something
from elsewhere declares the hosts, by kind: `contentSecurity: { site: { frame: ['https://maps.example.com'] },
admin: { img: ['https://tiles.example.com'] } }` (kinds `img`, `media`, `frame`, `connect`, `script`, `style`,
`font`; `https://` host names only, `*.` for subdomains). The site allows them while the plugin is on; see
[features/protection.md](features/protection.md).

## Personal data

A plugin that keeps data about people declares where (decision 0019): `personalData: [{ key, label, find(ctx, email),
erase?(ctx, email) | keepReason }]`. Admins then see, export and delete it per email address on the *Personal
data* screen, also while the plugin is off ([features/privacy.md](features/privacy.md)).

## Uninstall hook

`onUninstall(ctx)` runs when an admin uninstalls the plugin, after the backup and before its data and settings are
removed, in the same transaction (`ctx.db`). Use it for what core doesn't know about, such as a webhook registered
at an outside service. If it throws, the uninstall stops and nothing is removed (decision 0011).

## Raw bodies and webhooks

Routes that need the unparsed body (form-encoded webhooks, signature checks) set `rawBody: true` or `webhook`;
the handler then gets `request.rawBody`. Never trust a webhook body: re-fetch the resource from the provider.

## Settings

Plugins never read the environment. A plugin declares `settings: { fields, secrets }` in its manifest; admins fill
them in on the Plugins page, which renders the fields with the standard field components. Labels and help may be
translation keys from the plugin's admin texts.
- Required settings that are empty make the plugin "Needs setup": it cannot be switched on, and a plugin that is on
  cannot lose a required setting.
- `secrets` names text settings that hold secrets (API keys, webhook signing secrets). They are encrypted in the
  database with a key derived from `APP_SECRET` and never sent to the browser. Changing `APP_SECRET` makes them
  unreadable: enter them again.
- Server code reads the values with `getPluginSettings(ctx, '<name>')` (secrets decrypted). A `webhook` route's
  `secret` names one of the secret settings; while it is empty every call is refused.

## Services

A plugin that needs a foundation service (decision 0012) names it: `services: ['email']`. Until that service is
set up, the plugin shows "Needs setup" on the Plugins page, with a link to the service's screen, and cannot be
switched on. Appointments is the example: it sends its confirmations with `sendEmail`.

**Payments** (`services: ['payments']`). A plugin starts a hosted checkout and sends the visitor to `checkoutUrl`:

```ts
const { paymentId, checkoutUrl } = await createCheckout(ctx, {
  source: 'commerce', reference: order.id, amountCents: 2550, description: 'Bestelling 1001',
  redirectUrl: `${siteUrl}/bestelling/${order.id}`, locale: 'nl', idempotencyKey
})
```

The provider's webhook updates the payment, and the plugin hears every change in its manifest's
`payments: { onStatus: async (ctx, payment) => … }`. Throwing there makes the provider retry later. Refunds go
through `refundPayment(ctx, paymentId, { amountCents })`, after the plugin's own permission check.

## Turning a plugin on and off

Every plugin in `shade/plugins/catalog.ts` loads on start: its migrations run, its permissions, blocks, routes,
admin pages and collections are registered. The `plugins` table says which are on; admins switch them on the
Plugins page (`plugins.manage`). A plugin that is off is unreachable, enforced on the server:
- its actions are refused by `can`/`assertCan`, for admins too, so its sidebar entries and collections disappear;
- its routes answer 404; its hooks, jobs and MCP tools stop; its blocks are left out of the block list.

Each process re-reads the switch every 5 seconds, so a switch made in another process is followed. `requires`
names plugins that must be on first (and cannot be switched off before this one). `onEnable` and `onDisable` run
after a switch. Sidebar labels are translation keys (`appointments.sidebar`); `badge` names a route returning
`{ count }`, shown next to the entry.
