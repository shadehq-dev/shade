# Writing a module

A module adds a self-contained feature to a SHADE instance — tables, API routes, admin pages,
permissions, blocks, MCP tools and lifecycle hooks — without touching core. Modules live in `modules/*`
as workspace packages. The reference module is `modules/contact-form`.

## Layout

```
modules/contact-form/
  package.json          @shadecms/contact-form; exports "." (manifest) and "./astro" (site components)
  drizzle.config.ts     own migrations, own migrations table
  migrations/
  src/
    index.ts            defineModule({ … }) — the manifest (default export)
    actions.ts          action names + ActionRegistry augmentation
    schema.ts           Zod schemas for inputs and outputs
    db.ts               Drizzle tables, prefixed contact_form_
    service.ts          business logic (ServiceContext first, same rules as core)
    routes.ts           thin route handlers
    block.ts            block definition(s), types prefixed contact-form.
    mcp.ts              MCP tool(s), each marked safe-for-ai or admin-only
    notify.ts           side effects (email)
    admin/InboxPage.vue admin page (Nuxt UI components and CMS composables are auto-imported like in
                        apps/admin; do not import types from '@nuxt/ui' — the module does not depend on it)
    astro/              block components for the site
```

## The manifest

```ts
export default defineModule({
  name: 'contact-form',            // kebab-case; prefixes everything below
  version: '0.1.0',
  description: '…',
  db: { tables: { contactFormSubmissions }, migrationsFolder: 'migrations' },
  server: { routes },              // /api/modules/contact-form/… and /api/visitor/contact-form/… (public)
  admin: { pages: [{ path: '/modules/contact-form/inbox', file: 'src/admin/InboxPage.vue' }], sidebar: [...] },
  permissions: { actions: CONTACT_FORM_ACTIONS, grants: { editor: [...] } },
  blocks: { definitions: [contactFormBlock], astro: '@shadecms/contact-form/astro' },
  mcp: { tools: [listSubmissionsTool] },
  hooks: { onPublish: async (ctx, { page }) => { … } }
})
```

`defineModule` checks at compile time that action names start with the module name and are declared.

Paths in the manifest (`migrationsFolder`, admin page `file`) are relative to the module's folder
(`modules/<name>/`). Never build them from `import.meta.url`: the server is bundled, so it would point into the
bundle. The admin build resolves page files against `modules/`; the server resolves migrations against
`MODULES_DIR` (`/app/modules` in the image).

## Naming rules (enforced by `validateModule`)

| Thing | Rule | Example |
| --- | --- | --- |
| Module name | kebab-case, not a core namespace | `contact-form` |
| Tables | `<snake_name>_…` | `contact_form_submissions` |
| Actions | `<name>.<resource>.<verb>` | `contact-form.submissions.read` |
| Block types | `<name>.<block>` | `contact-form.form` |
| Routes | `/api/modules/<name>/` (session/token), `/api/visitor/<name>/` (public) | `/api/visitor/contact-form/submit` |
| Admin pages | under `/modules/<name>/` | `/modules/contact-form/inbox` |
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

At startup the loader calls `registerActions(name, actions, grants)`. Admins get every module action
automatically; other roles only what `grants` lists. Deny by default still holds: an action that was
declared but not registered is refused for everyone. Services check permissions exactly like core:
`assertCan(ctx.actor, 'contact-form.submissions.read')`.

## Routes

Route handlers receive a `ServiceContext` and a framework-agnostic `ModuleRequest`; they parse input
with a schema and call the service. `auth` is `session` (admin, default), `token` (read API token) or
`public` (anonymous visitors).

- `session`/`token` routes are served by the API's admin role at `/api/modules/<name>/…`.
- `public` routes are served by the public role at `/api/visitor/<name>/…`, with CORS for the site origin.
  Give them a `rateLimit`; use `idempotent: true` for anything that creates orders or payments and
  `webhook` for provider callbacks (signature verified over the raw body before the handler runs).

## Database

Tables go in `src/db.ts` with the module prefix. Generate migrations inside the module
(`pnpm --filter @shadecms/contact-form db:generate`); they are applied by the loader with a separate
migrations table (`__drizzle_migrations_contact_form`), so core and modules never conflict.
In development `pnpm db:migrate` applies core and module migrations; in production the admin role applies them
on start (`MIGRATE_ON_START=true`), core first. Modules load at start-up: a module that fails its checks stops
the server instead of half-loading.

## Blocks

Block definitions work like core blocks (`defineBlock`). The CMS registers them through the manifest;
the site renders them with the module's Astro components, registered in `apps/site/src/modules.ts`:

```ts
import { components as contactForm } from '@shadecms/contact-form/astro'
registerBlockComponents(contactForm)
```

Add the module package to `vite.ssr.noExternal` in `apps/site/astro.config.mjs` (it ships `.astro` source).

## MCP tools

Each tool is an `McpToolSpec` plus `exposure`:
- `safe-for-ai` — registered on the MCP server. Its action must be granted to the `ai` role and must not be
  a publishing, deleting, user, token, settings or theme action.
- `admin-only` — never exposed over MCP. Contact-form's tool is admin-only because submissions contain
  visitors' personal data.

## Hooks

`hooks` receive the caller's `ServiceContext` after a change commits: `onPageSave`, `onPublish`,
`onUnpublish`, `onPageDelete`, `onMediaUpload`. A failing hook is logged and never undoes the change.

## Collections from modules

A module can add content types with `collections` (slugs prefixed `<name>-`, e.g. `commerce-products`).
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

Modules never read the environment. The API reads module settings in `apps/admin/server/app/config.ts` and hands them
to the module at startup (e.g. `configureCommerce({ … })`).

## Enabling a module on an instance

1. Add the package to `apps/admin/package.json` (and `apps/site/package.json` if it has blocks).
2. List it in `packages/config/src/modules.ts`.
3. If it has blocks, register its components in `apps/site/src/modules.ts` and add it to `noExternal`.
4. Deploy. Migrations run on start; the sidebar entry appears for users with the required action.
