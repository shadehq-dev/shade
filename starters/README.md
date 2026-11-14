# Starters

Template sites on SHADE, one per framework: Shade Desk copies `starters/<framework>/` into a new site's folder. Each
is a minimal site of pages written by hand on the read client, and the visual editor's routes (the pages made in SHADE,
the Preview and the canvas) in files its README lists, to delete when the site doesn't use the website plugin.

| Folder | Framework | Package |
| --- | --- | --- |
| `astro/` | Astro 7, Node server | `@shadestack/astro` |
| `next/` | Next.js 16, App Router | `@shadestack/next` |
| `nuxt/` | Nuxt 4 | `@shadestack/nuxt` |
| `sveltekit/` | SvelteKit 3, Node server | `@shadestack/sveltekit` |

Each depends on SHADE's packages by `workspace:*`, so SHADE's checks build it: `pnpm test:starters` (every starter's
typecheck, where it has one, and its build; `scripts/starters.mjs`), on every CI run. A copy outside this repository
depends on the published packages instead, or links them from a SHADE checkout.

The guide: shade-docs `content/4.developers/7.frameworks/index.md` (Sites in other frameworks).
