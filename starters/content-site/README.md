# SHADE starter: content site (Astro)

A blog or news site on SHADE in the site's languages: lists of articles, article pages, search, a sitemap, the
consent banner, previews of drafts, and a publish that shows at once. Every page is written by hand on the read client
(`@shadestack/client`) in Astro; the website plugin is not used. Shade Desk copies it into a new site's folder; you
can copy it by hand too. The minimal starters, one per framework, are in `../astro`, `../next`, `../nuxt` and
`../sveltekit`; the guide for every framework: [Sites in other frameworks](https://docs.shadehq.dev/developers/frameworks).

## Run it

1. Copy `.env.example` to `.env`. Set `SHADE_API_URL` to SHADE's address and `SHADE_API_TOKEN` to a read token
   (SHADE's admin: *Settings → API tokens*, scope `read`), and `SHADE_REBUILD_TOKEN` to a long random text.
2. `pnpm install`, then `pnpm dev`, and open <http://localhost:4321>.

`pnpm build` writes a Node server to `dist/` (`node dist/server/entry.mjs`). Pages render per request, so the build
needs no SHADE. Set `SITE_URL` for the build, or the build asks SHADE for its Site URL setting. `pnpm test` runs the
starter's own tests (`node --test`).

Inside SHADE's repository the starter uses SHADE's packages from the repository (`workspace:*`). Outside it, depend
on the published versions (`@shadestack/astro` and the others in `package.json`) or link them from a SHADE checkout.

## The articles collection

The site reads one collection, `articles` (`ARTICLES` in `src/lib/content.ts`), with its *Public API* on. Collections
come with a plugin: put this one in the client's own plugin ([Writing a client
plugin](https://docs.shadehq.dev/developers/client-plugin)), or change `ARTICLES` and the `Article` fields to the
collection the site has. Text, slugs and rich text are kept per language and count in search by default; the date's
index serves the newest-first sort.

```ts
import { defineCollection } from '@shadestack/plugin-sdk/shared'

export const articles = defineCollection({
  slug: 'articles',
  labels: { singular: 'Article', plural: 'Articles' },
  titleField: 'title',
  slugField: 'slug',
  fields: [
    { kind: 'text', name: 'title', label: 'Title', required: true },
    { kind: 'slug', name: 'slug', label: 'Slug', required: true, unique: true, from: 'title' },
    { kind: 'date', name: 'date', label: 'Date', index: true },
    { kind: 'textarea', name: 'excerpt', label: 'Excerpt' },
    { kind: 'image', name: 'image', label: 'Image' },
    { kind: 'richtext', name: 'body', label: 'Text' }
  ],
  publicApi: {}
})
```

## What it has

| Address | File | What it shows |
| --- | --- | --- |
| `/` | `src/pages/index.astro` | On to the default language |
| `/<lang>/` | `src/pages/[lang]/index.astro` | The articles, newest first, ten to a page (`?page=2`) |
| `/<lang>/articles/<slug>` | `src/pages/[lang]/articles/[slug].astro` | An article: title, date, image and text, with links to it in its other languages |
| `/<lang>/search?q=…` | `src/pages/[lang]/search.astro` | SHADE's full-text search in the articles, the matching words marked |
| `/sitemap.xml` | `src/pages/sitemap.xml.ts` | Each language's list and every article in each language, with `hreflang` alternates |
| `/preview?token=…` | `src/pages/preview.astro` | A draft or an open release, from SHADE's Preview button or a share link |
| `/robots.txt` | `src/pages/robots.txt.ts` | The sitemap's address |
| `POST /shade-rebuild?token=…` | `src/pages/shade-rebuild.ts` | SHADE's build hook: forgets the kept reads after a publish |

- **Languages**: every page is under its language (`/en/…`, `/nl/…`), for the site's visible languages (Settings →
  Languages); any other answers 404. An article's slug may differ per language. The site's own words (`Search`,
  `Older`…) are in `src/lib/words.ts`, Dutch and English.
- **Rich text** is rendered by SHADE's renderer (`src/lib/richtext.ts`, `ShadeNodes`): paragraphs, headings, lists,
  quotes, bold, italic, code and links on the allow-list, never HTML from SHADE.
- **The consent banner** shows while a switched-on plugin asks for consent (analytics, say), with *Privacy settings*
  in the footer to change the choice (`src/layouts/Layout.astro`, `@shadestack/astro/site`). Add the site under
  **Settings → Other frontends** so its visitors' choices that need proof, and forms, reach SHADE.
- **Rebuild on publish**: reads are kept for five minutes (`src/lib/cache.ts`; not under `astro dev`); a publish clears them. In SHADE's
  admin, **Settings → Other frontends**, add the site with the webhook `https://<site>/shade-rebuild?token=<SHADE_REBUILD_TOKEN>`
  (https only). A publish in a collection with a public API calls it, after SHADE's quiet period of 30 seconds.
- **Preview of drafts and releases**: set the site's *Preview address* to `/preview` under SHADE's **Settings → Other
  frontends**; the Preview button on articles and releases, and share links, then open `/preview?token=…`. It shows
  the draft as its page would (`src/components/Article.astro`), or a release's articles, under a banner saying it is
  not published. The token is in the address: the page is never cached or indexed and sends no referrer
  (`previewHeaders()`, and the robots and referrer meta tags), shows no consent banner, and `robots.txt` leaves
  `/preview` out. A link that expired or was revoked shows SHADE's expiry message.

## Tests

`test/lib/`: the kept reads (`cache.ts`), the search highlights (`search.ts`) and the sitemap's addresses
(`sitemap.ts`). SHADE's own checks run them and build the starter (`pnpm test:starters`).
