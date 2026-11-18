# Starters

Template sites on SHADE: Shade Desk copies `starters/<name>/` into a new site's folder.

- **Minimal starters**, one per framework: a minimal site of pages written by hand on the read client, and the visual
  editor's routes (the pages made in SHADE, the Preview and the canvas) in files its README lists, to delete when the
  site doesn't use the website plugin.
- **Use-case starters**, in Astro only (the framework SHADE's own site uses): a real kind of site or tool, without the
  website plugin, each the first user of the batch that built it. The frameworks guide shows the same pieces in the other
  three.

| Folder | Framework | Package |
| --- | --- | --- |
| `astro/` | Astro 7, Node server | `@shadestack/astro` |
| `next/` | Next.js 16, App Router | `@shadestack/next` |
| `nuxt/` | Nuxt 4 | `@shadestack/nuxt` |
| `sveltekit/` | SvelteKit 3, Node server | `@shadestack/sveltekit` |

| Folder | Use case | Framework |
| --- | --- | --- |
| `content-site/` | A blog or news site in the site's languages: lists, article pages, search, a sitemap, the consent banner, rebuild on publish | Astro 7, Node server |
| `internal-tool/` | Not a website: a stock view for the team on the data API with a data token, behind a password; saves checked against what the page read | Astro 7, Node server |
| `lead-site/` | A landing page with a form of the forms plugin (its consent box and SHADE's spam check), sent to the forms inbox | Astro 7, Node server |

Each depends on SHADE's packages by `workspace:*`, so SHADE's checks build it: `pnpm test:starters` (every starter's
typecheck and its own tests, where it has them, and its build; `scripts/starters.mjs`), on every CI run. A copy outside this repository
depends on the published packages instead, or links them from a SHADE checkout.

The guide: shade-docs `content/4.developers/7.frameworks/index.md` (Sites in other frameworks).
