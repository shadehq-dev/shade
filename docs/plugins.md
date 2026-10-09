# Writing a plugin

A plugin adds a self-contained feature to SHADE — tables, API routes, admin pages, permissions, blocks,
collections, MCP tools, lifecycle hooks and jobs — without touching core (decision 0011). Every plugin lives in
`shade/plugins/<name>/`, ships in every build and is listed in `shade/plugins/catalog.ts`. The reference plugin
is `shade/plugins/contact-form`.

## Layout

The same parts as a core feature (decision 0009), plus the manifest and the plugin's own migrations:

```
shade/plugins/contact-form/
  plugin.ts             definePlugin({ … }) — the manifest (default export)
  plugin.test.ts        the manifest passes validatePlugin
  drizzle.config.ts     own migrations, own history table (run by shade/scripts/plugins-db.mjs)
  migrations/
  shared/               browser-safe: action names (+ ActionRegistry augmentation), Zod schemas, block definitions
  server/               contact-form.sql.ts (tables, prefixed contact_form_), service, routes, MCP tools, email
  admin/                InboxPage.vue, locales/{en,nl}.json (Nuxt UI components and admin composables are
                        auto-imported, like in apps/admin)
  site/                 Astro components for its blocks, collected in shade/plugins/site.ts
```

Lint applies the feature rules: `shared/`, `admin/` and `site/` never import server code. Core never imports a
plugin; plugins build on core.

## The manifest

```ts
export default definePlugin({
  name: 'contact-form',            // kebab-case; prefixes everything below
  version: '0.1.0',
  description: '…',
  db: { tables: { contactFormSubmissions }, migrationsFolder: 'migrations' },
  server: { routes },              // /api/plugins/contact-form/… and /api/visitor/contact-form/… (public)
  admin: { pages: [{ path: '/plugins/contact-form/inbox', file: 'src/admin/InboxPage.vue' }], sidebar: [...] },
  permissions: { actions: CONTACT_FORM_ACTIONS, grants: { editor: [...] } },
  blocks: { definitions: [contactFormBlock] },
  mcp: { tools: [listSubmissionsTool] },
  hooks: { onPublish: async (ctx, { page }) => { … } }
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
| Plugin name | kebab-case, not a core namespace | `contact-form` |
| Tables | `<snake_name>_…` | `contact_form_submissions` |
| Actions | `<name>.<resource>.<verb>` | `contact-form.submissions.read` |
| Block types | `<name>.<block>` | `contact-form.form` |
| Routes | `/api/plugins/<name>/` (session/token), `/api/visitor/<name>/` (public) | `/api/visitor/contact-form/submit` |
| Admin pages | under `/plugins/<name>/` | `/plugins/contact-form/inbox` |
| MCP tools | `<snake_name>_…` | `contact_form_list_submissions` |

## Permissions

Actions are type-safe through declaration merging. Declare them once, next to the runtime list:

```ts
export const CONTACT_FORM_ACTIONS = ['contact-form.submissions.read', 'contact-form.submissions.manage'] as const

declare module '@shadecms/shade/schema' {
  interface ActionRegistry {
    'contact-form.submissions.read': true
    'contact-form.submissions.manage': true
  }
}
```

At startup the loader calls `registerActions(name, actions, grants)`. Admins get every plugin action
automatically; other roles only what `grants` lists. Deny by default still holds: an action that was
declared but not registered is refused for everyone. Services check permissions exactly like core:
`assertCan(ctx.actor, 'contact-form.submissions.read')`.

## Routes

Route handlers receive a `ServiceContext` and a framework-agnostic `PluginRequest`; they parse input
with a schema and call the service. `auth` is `session` (admin, default), `token` (read API token) or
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
- `admin-only` — never exposed over MCP. Contact-form's tool is admin-only because submissions contain
  visitors' personal data.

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

## Raw bodies and webhooks

Routes that need the unparsed body (form-encoded webhooks, signature checks) set `rawBody: true` or `webhook`;
the handler then gets `request.rawBody`. Never trust a webhook body: re-fetch the resource from the provider.

## Configuration

Plugins never read the environment. The API reads plugin settings in `apps/admin/server/app/config.ts` and hands them
to the plugin at startup (e.g. `configureCommerce({ … })`).

## Turning a plugin on

Until admins switch plugins in the CMS (roadmap step 10), `ENABLED_PLUGINS` in `shade/plugins/catalog.ts`
decides. Only enabled plugins are loaded: their routes, permissions, blocks, collections, admin pages and sidebar
entries exist; the others ship but stay unreachable. Migrations run on start; the sidebar entry appears for users
with the required action.
