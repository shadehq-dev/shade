# 0045 — The docs in their own repository

**Status: Accepted** (October 2026). Follows [0044](0044-installed-plugins.md), point 10.

## Context
- The docs site (`apps/docs`, Docus) publishes the Markdown in `docs/` at `shade-docs.rg-digital.dev`, behind
  Cloudflare Access. It uses no package of the workspace: its only dependencies are Docus, Nuxt Content and Nuxt.
- `docs/` holds two kinds of pages: the published ones (getting started, guide, developers, project) and the
  unpublished ones (`decisions/`, `archive/`), which are for whoever works on SHADE's code.
- Under 0044 the official plugins move to repositories of their own, but their guide pages (appointments, the shop,
  the website) and their developer pages stay one site with core's. Docs inside `shade` would have to describe code
  that is no longer there, and `shade` may not name a plugin (0044, point 9).
- The docs site is built but not yet set up on Cloudflare Pages (roadmap, *Before launch*).

## Decision
1. **A `shade-docs` repository** (private) holds the docs site and every published page, for core and the official
   plugins alike: the Docus app at its root, the Markdown in `content/` with today's folders (`1.getting-started`,
   `2.guide`, `3.developers`, `4.project`, `index.md`). It is moved out of `shade` with its history.
2. **The roadmap and the known issues move with it.** They are published pages (the *Project* tab) and nine pages
   link to the roadmap. Ticking a roadmap step off is part of that step's docs PR.
3. **The decision records stay in `shade`** (`docs/decisions/`), with `docs/archive/`: they are not published, they
   explain the code next to them, and they are read before changing it.
4. **Docs and code change together through paired PRs**, as 0044 point 10 does for plugins: a change to what users
   can do, or to a feature's code or tests, opens a PR in `shade-docs` with the one in `shade` (or a plugin's
   repository), each linking the other, merged together.
5. **One checkout for both.** `shade-docs` is a submodule of `shade-workspace` (at `docs/`) once that exists (roadmap
   15, step 4). Until then it is cloned next to the `shade` checkout (`../shade-docs`).
6. **Code points to a page by repository and path**, `shade-docs: content/3.developers/2.collections.md`, instead of
   `docs/3.developers/2.collections.md`, which no longer exists in `shade`.
7. **A client's own plugins** document themselves in the client's repository; `shade-docs` is for SHADE and the
   official plugins.

## The split, step by step
Done before the site is set up on Cloudflare, so that is done once, on the new repository.
1. **Make `shade-docs` with history:** `git filter-repo` on a fresh clone of `shade`, keeping `apps/docs/` (moved to
   the root) and `docs/` without `decisions/` and `archive/` (moved to `content/`).
2. **Make it stand alone:**
   - `package.json` gains `packageManager` (the same pnpm as `shade`), `vitest` for `markdown.test.ts`, and the
     scripts `dev`, `generate`, `test`; its own `pnpm-lock.yaml`, `.gitignore`, `tsconfig.json` without the
     workspace's base.
   - `content.config.ts` reads `content/` (`resolve(import.meta.dirname, 'content')`); `decisions/**` and
     `archive/**` leave its exclude list. `markdown.ts` keeps dropping links to unpublished pages, now any link
     that leaves `content/`.
   - A README: what it is, running it locally, the paired-PR rule.
   - `content/3.developers/4.docs-site.md` rewritten for the new repository (its paths, build settings and the
     paired PRs).
3. **Remove it from `shade`** (one PR, merged together with the first state of `shade-docs`):
   - `apps/docs/` and the published folders of `docs/` go; `docs/decisions/` and `docs/archive/` stay.
   - `vitest.config.ts` drops `apps/docs/**/*.test.ts`; `pnpm-lock.yaml` drops the docs app.
   - About 44 code comments that name `docs/1…4.*` pages point to `shade-docs` (point 6).
   - `README.md` and `CLAUDE.md`: where the docs are, the paired-PR rule, where the roadmap is ticked off, and that
     the docs checkout is `../shade-docs` until the workspace exists.
4. **Cloudflare Pages and Access**, as the docs-site page describes, on `shadecms/shade-docs`: build command
   `pnpm generate`, output `.output/public`, root directory empty, no build watch paths needed.
5. **Plugin pages follow their plugins' moves:** when a plugin leaves `shade` (roadmap 15, steps 4–6), the PR in
   `shade-docs` that goes with it changes its *Code* and *Tests* sections to the plugin's repository.

## Consequences
- Every feature change is two PRs instead of one. Reviewing them together is the price of one site over many
  repositories.
- `shade` itself has no published docs; its README points to the site and to `shade-docs`.
- What a leaving client gets (0043, point 6) includes the docs as well: an export of the site, or access to
  `shade-docs`.

## Revisit when
- Paired PRs are often merged apart, leaving the docs behind the code.
- The plugin SDK settles and plugins are released on their own (0044, point 10); then each plugin's developer pages
  may move into its own repository, with `shade-docs` pulling them in.
