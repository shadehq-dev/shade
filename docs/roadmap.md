# Roadmap

The work left before the first client launches, in order. Each step is one PR (sometimes a few small ones)
that leaves typecheck, tests and the browser tests green. The direction is set by decisions 0009–0019.

The old per-phase checklists and scaffold prompts are kept in `docs/archive/` for history. Their open items
are listed below under the step that picks them up.

## Done
- Auth, roles, users and audit (hand-written; replaced by Better Auth in step 8).
- Collections engine: definitions, generated tables, validation, entry service, versions, references.
- Pages, navigation and footer as collections; the layout edited with the pages (0008).
- Theme and site settings services and screens.
- Media library: sharp, local storage, upload with variants, usage, focal point, picker.
- API (Hono) and the admin SPA; Docker images; CI.

## 1. Browser tests
Playwright smoke tests for the screens that exist, before any of them moves: login, pages list and create,
collection entry edit, media upload and detail, users tabs. CI runs them against a fresh database.

## 2. One `shade` package (0009)
Move `schema`, `collections`, `blocks`, `db`, `core`, `sdk`, `mcp`, `modules` and `config` into one package.
Pure move: imports change, behaviour does not.

## 3. Server-side feature folders (0009)
Group the server code by feature (`features/<name>/shared|server`), with one Drizzle config reading every
`*.sql.ts`. Proof that nothing changed: a regenerated migration comes out empty.

## 4. Admin and API in one Nuxt app (0010)
Hono runs inside Nitro; one app, one image, one dev server. Measure memory against 0005.

## 5. Admin and site parts in feature folders (0009, 0019)
- Admin screens and site components move into `features/<name>/admin|site`, loaded by the feature loader.
- Lint rules for the folder boundaries; every package is linted.
- Admin i18n set up while the screens move (Dutch and English); confirm the dependency first.
- Open from earlier phases: module sidebar badges.

## 6. Plugins as folders (0011)
Contact form and commerce become `plugins/<name>` with the same four parts.
- Open from earlier phases: the module loader (`validateModule`, `matchModuleRoute`, `loadModules`), the hook
  runner and the hook calls in the services, module jobs, and module migration folders in Docker.

## 7. Field types as folders (0009)
One folder per field type; the engine looks them up instead of switching over them.
- Open from earlier phases: `FieldDate`, `FieldRelation`, `FieldFile`, `FieldBlocks`, slug derivation.

## 8. Better Auth (0016)
Editors move to Better Auth; visitor accounts added as a separate instance. The current login rules carry over
as tests (timing-safe login, last-admin guard, fresh session after a password change).
- Open from earlier phases: login rate limiting (`rateLimit`, `idempotency`, `verifyWebhookSignature`).

## 9. Multi-language (0015)
Languages in site settings, translatable fields in per-collection language tables, block text per language,
fallback with warnings, the editor's language switch.

## 10. Plugin switch and settings (0011)
Client admins turn plugins on and off in the CMS, with the guided turn-off steps and plugin settings.

## 11. Publishing and the site
- Public read models (`getPublicSite`, `listPublicPages`, `getPublicPage`, `getPublicMedia`) with languages.
- Preview tokens and links; deploy trigger, deploy log and the deploy status in the admin.
- `themeToCssVariables`, block rendering (`Image`, rich text, buttons, the starter and layout blocks),
  header and footer, static media copied into the build.
- Theme page as a full-page editor with preview (0008, 0018).

## 12. Visual editor and data sources (0013)
- Tree operations, editor state (history, autosave, conflicts), preview bridge and live fragments, outline,
  block picker, inspector, toolbar.
- Data sources, the List block, bindings and item templates.
- Open from earlier phases: AI changes (list, diff, revert), API token screen, MCP server and tool handlers.

## 13. Foundation services and plugins (0012, 0014)
Payments, email, scheduling, accounts, search, forms, analytics and redirects in core; server islands for
personal parts; then the plugins on top (contact form, commerce with Mollie).
- Open from earlier phases: S3 storage (aws4fetch, only when a client needs it).

## Before launch
- One image for every client from a registry (0017): release pipeline, waves, backups before migrations.
- Follow `docs/deployment.md` on a test Coolify server.
- Accessibility checks in the browser tests (0019).
- Decide the license and ownership of SHADE's code.
