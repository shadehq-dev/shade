# Phase 07: Extension modules

Read CLAUDE.md and docs/ first. Scaffolding mode.

## Module contract
Define a `ShadeModule` manifest type and a `defineModule()` helper:
- name, version, description
- db: Drizzle tables (prefixed with the module name) and migrations folder
- server: route handlers mounted under /api/modules/<name>/
- admin: pages and a sidebar entry
- permissions: extra actions and default role grants
- blocks (optional): block definitions to register
- mcp (optional): tools, each marked safe-for-ai or admin-only
- hooks (optional): onPageSave, onPublish, ...

## Loader
- `loadModules(config)` stub with JSDoc: discover enabled modules, run migrations, mount routes, register blocks, permissions and MCP tools
- Extend `Action` and `ROLE_PERMISSIONS` so modules can add actions in a type-safe way — propose the approach first

## Reference module: modules/contact-form
Complete structure, logic stubbed: form block definition + Astro shell, submissions table, service stubs (submit, list, markRead), admin inbox page shell, email notification stub, read-only MCP tool definition.

## Docs
- docs/modules.md: how to write a module, using contact-form as the example

## Done when
- Typechecks; `docs/todo/07-modules.md` exists
