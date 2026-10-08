# Phase 07 — Extension modules: todo

Implemented already: `ActionRegistry` (declaration merging) with `registerActions`/`listActions`/
`resetPermissions` and tests, the module contract (`ShadeModule`, `defineModule`, `defineShadeConfig`),
`noopHooks` and `ServiceContext.hooks`, the CMS Nuxt module (admin pages, sidebar, client permissions,
typechecking module pages), the module route dispatcher, `registerBlockComponents`, and the complete
contact-form structure.

## 1. Loader — `packages/modules/src/loader.ts`
Turn the `it.todo` cases in `packages/modules/src/loader.test.ts` into tests as you go.
- [ ] `validateModule`
- [ ] `matchModuleRoute`
- [ ] `loadModules` (migrations with a per-module table, permissions, blocks, routes, MCP tools, hooks)
- [ ] `packages/core/src/hooks.ts` — `createHookRunner`
- [ ] Call `ctx.hooks.run(...)` from the core services where their JSDoc says so (pages, media)
- [ ] `packages/mcp/src/server.ts` — honour `options.tools` (reject forbidden actions / duplicates)

## 2. CMS
- [ ] `apps/api/src/routes/modules.ts` — apply per-route rate limiting / idempotency (CORS is done in phase 08)
- [ ] `apps/cms/app/layouts/default.vue` — module sidebar badges

## 3. Contact form — `modules/contact-form`
- [ ] Review `src/db.ts`, then `pnpm --filter @shadecms/contact-form db:generate`
- [ ] `src/service.ts` — `submit` (honeypot, timing, rate limit, ip hash), `listSubmissions`, `markRead`, `countUnread`
- [ ] `src/notify.ts` — `sendNotificationEmail` (**ask before adding an SMTP dependency**, e.g. nodemailer)
- [ ] `src/mcp.ts` — handler
- [ ] `src/admin/InboxPage.vue` — list, detail, mark read/unread
- [ ] `src/astro/Form.astro` — progressive enhancement, honeypot, status messages, CMS URL

## 4. Deployment
- [ ] Module migrations in Docker: `migrationsFolder` is computed from `import.meta.url`, which points into
      `dist/` after esbuild bundles the manifest. The API image already copies `modules/<name>/migrations` to
      `/app/modules/<name>/migrations`; resolve module folders from a known base (e.g. a `MODULE_MIGRATIONS_DIR`
      config value + module name) instead of `import.meta.url`.

## Notes
- `ServiceContext` gained `hooks` (CLAUDE.md and docs/architecture.md are updated). CLI scripts and tests
  pass `noopHooks`.
