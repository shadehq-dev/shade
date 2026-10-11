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
- Browser tests: Playwright in `e2e/` (login, pages, footer entry, media, users), run in CI on a fresh database.
- One `shade` package for the shared code (0009, first step).
- Server code grouped by feature (`shade/platform`, `shade/features/<name>/shared|server`), one Drizzle config over every `*.sql.ts`.
- Admin screens and API in one Nuxt app, `apps/admin` (0010); memory measured (+7 MB idle, +12 MB under load).
- Admin screens in feature folders (`features/<name>/admin`), mounted by the feature loader; lint for every package with the folder rules, in CI.
- Admin in Dutch and English (`@nuxtjs/i18n`, 0019): texts per feature and plugin, language switch in the user menu, browser language on the first visit.
- Plugin loader: validation, per-plugin migrations, permissions, blocks, routes, MCP tools, hooks and jobs; plugins load at start-up.
- Plugins in `shade/plugins/<name>/` (shared/server/admin/site + `plugin.ts`), one catalog; `packages/config` removed (0017).
- Editors sign in with Better Auth (0016): sessions and passwords on SHADE's tables; roles, audit and API tokens stay SHADE's.
- Content in every language: `_locales` tables, entries read and saved per language with fallbacks, block text per
  language, snapshots and restores with every language; repeater items keep their ids.
- Languages in site settings (0015): default and others, hidden while prepared; `translatable` on fields.
- Public read models in every visible language (`getPublicSite`, `listPublicPages`, `getPublicPage`,
  `getPublicMedia`): `/<code>/<slug>` paths, translated slugs, hreflang alternates, alt text per language; signed
  preview links (hidden languages too). The site builds every language. Public collection entries in a language.
- The site renders: theme variables, every block, responsive images, rich text, header (menu, dropdowns,
  language switch) and footer; media copied into the build. Browser tests of the built site (`pnpm test:site`).
- Block tree operations (insert, move, remove, duplicate, update with the nesting rules) and the page editor's
  state: undo/redo with coalesced typing, autosave with conflict detection, shortcuts.
- MCP: the server and every tool handler (pages, blocks, media, layout, collections with their `ai` option;
  drafts only); AI changes to review, compare block by block and revert; the API token screen; the blocks field
  editor (`FieldBlocks`) for collection entries.
- The contact form plugin: the form on the site (Dutch and English, honeypot, rate limit), the inbox with unread
  badge, email notifications to the recipients set in the plugin; plugins can require a service (`services`).
- Email (0012, 0020): SMTP or Brevo, chosen and set up on the Email screen, with a test email and a log.
- Icons on the site (0020): Lucide, inlined at build time, in the features block and the footer's social links.
- Redirects (0012): a Redirects screen, renamed pages redirect their old path, no chains, static redirect pages.
- The page editor in every language: a language switch, block text and the page's title, slug and SEO per
  language, structure fixed outside the default language, warnings for untranslated text, previews per language.
- Data sources (decision 0013): one per public collection, plugin sources, resolved by the site per page; the
  List block repeats its blocks per item, with props bound to item fields.
- The visual editor: outline with drag and drop, block picker filtered by the nesting rules, inspector, toolbar
  with the conflict dialog, publish and preview; the live preview follows unsaved changes (server-rendered
  fragments over the bridge) and clicks in it select blocks.
- The not-found page is editable: a published page with the slug `404`.
- Site components in feature folders: header and footer in `features/layout/site`, the responsive image in
  `features/media/site`, exported as `@shadecms/shade/site`.
- The theme page as a full-page editor: tokens beside the site's home page in /preview, which follows every
  unsaved change through the bridge's `theme` message.
- Deploys: the webhook trigger (debounced bursts, capped wait, one call at a time), the deploy log and the status
  with "Deploy now" in the admin sidebar.
- The entry editor in every language: a language switch, warnings for text that is not translated yet, fields that
  are the same in every language locked; media alt text per language.
- Two-factor (authenticator app, backup codes) and passkeys for editors; admins can reset two-factor.
- Request protection: Postgres-backed rate limits (sign-in, MCP, plugin routes), idempotency keys, webhook signatures.
- Field types as folders (`shade/fields/<kind>/`): the engine looks them up instead of switching over kinds.
- Plugins switched on and off by admins (0011): the whole catalog loads, the `plugins` table and the plugin switch
  decide; settings with encrypted secrets, requirements, sidebar badges and translated labels.
- The guided turn-off: impact report, plugin guards, hide or remove its blocks, export, typed confirmation;
  "Off, data kept"; uninstall with a backup.
- S3 storage (October 2026, 0022): the S3 driver works with any S3-compatible bucket through the official
  AWS SDK (`@aws-sdk/client-s3`); tested against an in-memory S3 and a real RustFS server.
- Documents (October 2026): the media library keeps PDFs (recognised by their content, no variants or alt
  text), the file field picks them, and the Download block links them; the site copies them into its build.
- Version comparison (October 2026): opening an older version in the history shows what changed since, field by
  field for entries and block by block for pages, in the language being edited. The AI change review uses the
  same block comparison.
- Docs site and feature reference (October 2026): `docs/` published with Docus at shade-docs.rg-digital.dev
  (Cloudflare Pages behind Access, still to be set up there); `docs/features/` describes every feature from the
  code, with the open points each one found. The admin and docs use Nuxt UI's Mono theme.

## 14. Editorial workflow
Compared with Strapi in October 2026; Dimitri chose these, in this order. Each gets a decision record.
1. Scheduled publish and unpublish per page or entry ("publish on 1 December at 09:00"), followed by a rebuild.
2. Custom roles: roles stored in the database, chosen per action on a Roles screen (e.g. "Blog editor: only
   posts"). Admin stays fixed; the ai role keeps its hard limits.
3. Review workflows for editors: a role that writes but cannot publish, "submit for review", approve or send back
   with a comment, in the same comparison as the AI change review (which becomes one case of it).
4. Releases: changes across several pages that go live together, at a set time or with one click.

## Before launch
- One image for every client from a registry (0017): release pipeline, waves, backups before migrations.
- Follow `docs/deployment.md` on a test Coolify server. Rehearsed locally in Docker (October 2026), with the same
  images, settings and a fresh database. It works from the first admin to publish → webhook → rebuild, and the
  rehearsal fixed `create-admin`'s path, the runner's builds volume (root-owned) and migration notices in the logs.
  Still to do on Coolify itself: its volumes, domains and path-based routing for `/api/visitor/*`.
- Decide the license and ownership of SHADE's code (options and a proposal in 0023; Dimitri decides).
- Decide how clients personalise plugins and collections beyond what the plugins offer (revisits 0017; Dimitri
  decides).
- Discuss other databases than Postgres, once the editorial workflow has landed.
