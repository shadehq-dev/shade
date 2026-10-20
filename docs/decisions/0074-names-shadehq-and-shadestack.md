# 0074 — SHADE's names: shadehq.dev, @shadestack, shadehq-dev

**Status: Accepted** (20 October 2026). Dimitri decided on 20 October 2026 ("Naming is final"): the domain, the npm
scope and the GitHub organisation below replace the `cms` names from before SHADE stopped being a CMS. Amends
[0024](0024-rename-to-shade.md) (its package scope and repository names).

## Context
SHADE runs underneath client systems; it is no longer a CMS, and its user-facing texts already say so. The names
still said `cms`: the npm scope `@shadecms`, the GitHub organisation `shadecms`, the frontend option `cmsOrigin` and
example hosts like `cms.example.com`. Nothing is published to npm and no instance is live, so the rename is a clean
break, as 0024's was: no aliases, no fallbacks.

## Decision
1. **Domain:** `shadehq.dev`. The site at `www.shadehq.dev`, the docs at `docs.shadehq.dev` (until now
   `shade-docs.rg-digital.dev`), and SHADE's own instance at `admin.shadehq.dev`. An instance is reached at an
   `admin.` host in every example (`admin.example.com`), not `cms.`.
2. **npm scope:** `@shadestack` replaces `@shadecms`. The core package is `@shadestack/core` (not `@shadestack/shade`,
   which says the name twice); its entry points `./core` and `./core/permissions` become `@shadestack/core/services`
   and `@shadestack/core/permissions`, so no import reads `core/core`. The other packages keep their names under the
   new scope (`@shadestack/plugin-sdk`, `@shadestack/tree`, `@shadestack/astro`, …).
3. **GitHub organisation:** `shadehq-dev` (renamed from `shadecms` by Dimitri). Every link, submodule URL, CI checkout
   and the security reporting address point there; the published packages' `repository`, `bugs` and `homepage`
   fields name their repository and `https://docs.shadehq.dev`.
4. **The frontend option** `cmsOrigin` (the admin's origin a preview accepts messages from and may be framed by) is
   `adminOrigin`, and the site's `data-cms-origin` is `data-admin-origin`.
5. **Not renamed:** environment variables (none named `cms`), Docker images (`shade`, `shade-site`, `shade-preview`,
   `shade-site-runner`), database names (`shade`, `shade_e2e_*`, `shade_test_*`), the plugins' package names
   (`shade-plugin-*`), and history: accepted decision records, `docs/archive` and the dated plans keep the names they
   were written with.

## Consequences
- Every checkout runs `pnpm install` once: the workspace links change name.
- A plugin package built before the rename imports `@shadecms/plugin-sdk`, which no longer resolves: rebuild and sign it
  again. Signing keys don't change.
- Branches started before the rename get the same mechanical rename before they merge.
- Words in names follow the wording rule: no category word for SHADE, and no name that repeats a word.

## Revisit when
- The domain or scope has to change again (a trademark conflict, for example): the same mechanical rename, while
  nothing is published; after that, with deprecated aliases.
