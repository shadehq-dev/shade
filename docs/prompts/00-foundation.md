# Phase 00: Foundation

Read CLAUDE.md first. We're starting from an empty repo. Follow the scaffolding working mode.

## Monorepo
- pnpm workspaces (apps/*, packages/*, modules/*), shared tsconfig base (strict, noUncheckedIndexedAccess), Vitest at the root
- apps/cms from the official Nuxt UI dashboard template (check the Nuxt UI docs for the current create command). Remove demo pages and data; keep the layout and components.
- apps/site: Astro with static output and the node adapter (for the preview route later)
- Empty packages with exports wired: schema, blocks, db, core, sdk, mcp
- docker-compose.yml with Postgres only; .env.example documenting every variable
- Root scripts: dev, build, typecheck, test, db:generate, db:migrate

## Shared foundations (implement these — they're glue, not logic)
- packages/schema: `Id`, `Slug` (lowercase segments with dashes/slashes, "" = home), `ListQuery`, `Paginated<T>`, `ApiErrorBody`
- packages/core: `ShadeError` + helpers (notFound, forbidden, unauthorized, conflict, validation), `fromZodError`, `parseInput(schema, input)`
- packages/core: `ServiceContext` and `DeployTrigger` interfaces, `StorageDriver` interface
- packages/db: `createDb(url)`, `Database`, `Tx`, `DbOrTx` types, drizzle.config.ts
- apps/cms server/utils: `useDb()`, `defineShadeHandler(handler)` that builds the context and maps ShadeError to HTTP status codes, `param(event, name)`

## Docs
- docs/architecture.md: package responsibilities, the dependency graph and its rules, and the request flow (Vue page → route → core service → db)

## Done when
- `pnpm install && pnpm dev` runs both apps with Postgres
- `pnpm typecheck` passes across the repo
- docs/todo/00-foundation.md exists (probably short)
