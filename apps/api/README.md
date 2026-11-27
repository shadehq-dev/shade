# API (`apps/api`)

Where the API's shape lives in the code and which tests cover it. Keep it true in the same pull request as the code it
describes. Decision 0003 points 10 to 16 say why the API is built this way; each feature's own routes are in that
feature's `README.md`.

## Layout (decision 0003 point 10)

```
apps/api/src/
  routes/api.ts        the team's API (session): one list of every URL → controller
  routes/content.ts    the content API for frontends' builds and previews (read token)
  routes/data.ts       data tokens' API
  routes/account.ts    the account API: accounts, payment webhooks, plugins' public and account routes
  routes/mcp.ts        MCP (mcp token)
  routes/web.ts        the admin's files, uploads, icons, security.txt, the OpenAPI document
  http/controllers/    thin handlers: parse input, call a service, return
  http/middleware/     session, tokens, same-origin, rate limits, idempotency, webhook signatures, feature switches
  bootstrap/           runtime, plugins, content model; assembles the routes per container role
  console/             commands (create-admin, plugin-keys, sign-plugin, maintenance, restore…)
  redis/, threads/     the drivers behind the kernel's ports that need an outside client or a worker thread
  sandbox/             untrusted plugins in workerd
  config.ts            the environment, checked with Zod
  server.ts            start: migrations, schedules, listen, graceful shutdown
```

`@hono/node-server` on Node; Node's own type stripping for the dev server, esbuild for the bundle, run without
`node_modules` apart from native packages (`sharp`) installed in the image.

## Route groups (decision 0003 point 11)

Middleware belongs to route groups, as in Laravel's `Route::middleware(...)->group(...)`: a route is protected by the
group it is in, never by an exception list (`except: [...]`). Public routes get rate limits, idempotency keys and
webhook signature checks as middleware (`http/middleware/`).

## The environment and the addresses (decision 0003 point 12)

- `config.ts` is the only place that reads the environment. `create-admin` reads `DATABASE_URL` through it
  (`readDatabaseUrl`). The sandbox passes the system's own variables (PATH and the like) to workerd; that is not
  configuration.
- `SHADE_API_URL`: where the API answers (payment webhooks, the content API, files, `security.txt`).
- `SHADE_ADMIN_URL`: where the team opens the admin, and where the links in the team's emails go (resetting a
  password, confirming an address: they open admin screens); defaults to `SHADE_API_URL`. Both without a path. On the
  service context: `ctx.apiUrl` and `ctx.adminUrl`.
- A frontend's own `SHADE_API_URL` names the same thing as that frontend reaches it (often an address inside the host's
  network); `SHADE_ACCOUNT_URL` (where visitors' browsers reach the account API) and `ACCOUNT_API_URL` (where the site's
  Caddy forwards them) stay the frontend's settings.
- Deployments set `SHADE_API_URL` (and `SHADE_ADMIN_URL` when the admin has its own subdomain, routed to the same
  containers); `.env.example`, `deploy/compose.yml` and the deployment guide say so.

## Serving the admin (decision 0003 point 13)

The admin (`apps/admin`, `nuxt generate`) is served by the API with the admin's security headers. With an admin address
of its own, the same containers serve the admin and the team's API there, and an admin screen opened at the API's
address is led there (308, path and query kept; `http/controllers/admin.ts`). In development the admin's dev server
forwards `/api` and `/uploads` to the API, and `pnpm dev` starts both. Route tests live in `apps/api/test`; the browser
tests run against the API serving the admin, as in production.

## Versions and the contract snapshot (decision 0003 point 15)

- **Paths**: the content API at `/api/v1/content/…` (with full-text search at `GET /api/v1/content/search`) and the
  account API at `/api/v1/account/…` (SHADE's own sign-in routes there, `session`, `sign-in` …, are in the document).
  The old unversioned paths answer 404, without aliases. The admin API (`/api/…`) is no contract.
- **The snapshot**: `api-contract.json`, at the root of the repository, is what clients of v1 rely on, taken from the
  OpenAPI document of core's routes (`/api/v1/content`, `/api/v1/account` and `/api/v1/data`): per operation its auth,
  parameters, request body and described answer, as JSON Schema without summaries, descriptions or tags, keys sorted so
  a diff reads well (`http/api-contract.ts`). Plugins' routes and the admin API are not in it.
- **What breaks**: a route or method removed; a required request field or parameter added, or an optional one made
  required; a request field removed or its type narrowed (another type, a tighter limit, a pattern or format added,
  fewer values); a response field removed, made optional or its type changed; an enum value removed; auth tightened,
  or a security scheme removed or changed. A breaking change fails with a message saying it comes as `/api/v2`; an
  additive change fails too, until `pnpm api:contract` (`console/api-contract.ts`) writes the snapshot. A change no
  rule names is recorded as additive.
- **Before the first release**: `pnpm api:contract --breaking "<release note>"` keeps the note under SHADE's version
  in the snapshot, and it goes into the changelog. From the first release (a version with a date in the SDK contract's
  `releases`) the script refuses `--breaking`, and `pnpm release:packages` checks that the snapshot matches the routes
  and compares it with the release tag's (`v<version>`), stopping on any breaking change.

## The OpenAPI document (decision 0003 point 16)

- Served at `/api/v1/openapi.json` by every container role, without a token. Each described route carries
  `doc({ summary, query, body })` with the Zod schemas its controller parses with, turned into JSON Schema by Zod
  (`z.toJSONSchema`). A `RouteGroup` records its described routes when given the `document` option (`http/router.ts`),
  and `http/openapi.ts` builds the document. The public and account routes of enabled trusted plugins are in it;
  untrusted plugins' routes stay out. Responses are described in words until their types become Zod schemas.
- **With a token** the content API takes (on the `public` container role a read token only), the document also gives
  the answers of the collection reads (`/api/v1/content/collections/{slug}` and `/{slug}/{idOrSlug}`): the published
  entry of each collection with a public API that token may read, from the schema its data is checked with
  (`publishedDataSchema`: only `publicApi.fields`; a relation an id or, with `depth`, the related entry, null when not
  published), told apart by `collection`, answered `private, no-store`; an invalid token is 401.
- **A frontend's types** are written from it by `shade-types`, the command of `@shadestack/client` (`--url`, `--token`
  or `SHADE_API_URL` and `SHADE_TOKEN`), as `ShadeCollections` for `createShadeClient<ShadeCollections>(…)`.

## Errors (decision 0003 point 19)

`http/errors.ts` maps a `ShadeError` to HTTP and sends `{ code, message, key?, params? }` (`ApiErrorBody`); each
VALIDATION issue may carry the same (the kernel's side: `shade/kernel/README.md`, "Error messages by key").

## Tests

- `apps/api/test/sweep/access.test.ts` (with `access-2.test.ts` to `access-4.test.ts`, the sweep in `access-sweep.ts`,
  the table in `access-table.ts`): every route as the table says, for every actor, and every route of the OpenAPI
  document among the routes it checks.
- `apps/api/test/http/api-contract.test.ts`, in the normal suite: builds today's document and fails while it differs
  from the snapshot.
- `apps/api/test/http/openapi.versioned.test.ts`: the v1 routes described from their schemas; the old paths are 404.
  `openapi.collections.test.ts`: the collection reads' answers given to a token.
- `apps/api/test/http/errors.test.ts`: an error's key and values beside its message.
