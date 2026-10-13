# The website

The website is what a client's visitors see: an Astro app (`apps/site`) that turns the published content of the
CMS into plain HTML files, images and a search index. Visitors only ever get static files from the site's own
domain (decision [0004](../decisions/0004-static-site-and-media.md)). A small Node server sits next to the files
for the few things that cannot be static: draft previews for editors and personal blocks for signed-in visitors
(decision [0014](../decisions/0014-personal-pages-astro.md)). Client sites never use Nuxt UI; every component
styles itself with the theme's CSS variables only.

## What users can do

Visitors:

- Read every published page in every visible language: `/about` in the default language, `/en/about` in others
  (see [languages.md](languages.md)), including item pages such as `/nieuws/<slug>` built from a template (see
  [data-sources.md](data-sources.md)).
- Get sent on from old addresses through redirect pages (see [redirects.md](redirects.md)).
- Use the header menu (with dropdowns and a phone menu) and the language switch, and the footer links (see
  [layout.md](layout.md)).
- Search the site's pages in their language with the **Search** block.
- Send forms, book appointments, use the cart, and sign in on `/account` (forms and plugins, see
  [visitors.md](visitors.md)); see a personal greeting in the **Account** block.
- Download PDFs from the site itself (the **Download** block).
- See a not-found page for unknown addresses, which editors can write themselves.

Editors and admins (indirectly, through the CMS):

- Decide what the site shows by publishing pages, layout, theme and settings; a publish triggers a rebuild (see
  [publishing.md](publishing.md)).
- Set each page's SEO: **SEO title**, **Meta description**, **Social image**, **Hide from search engines**,
  **Canonical URL** (the page's **SEO** group, see [pages.md](pages.md)), and the site-wide **Default SEO**
  (title template, description, social image; see [theme.md](theme.md)).
- Write the not-found page as a normal page with the slug `404`.
- Look at drafts in `/preview`, inside the visual editor or from a preview link.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| Build the site (read API `/api/public/*`) | a `read`-scope API token; the services check `pages.read`, `media.read`, `theme.read` | the token's user: admin, editor or ai (all have these) |
| Open a draft in `/preview` | a signed preview link (10 minutes), made with `pages.read` (`theme.read` too for the theme preview) | admin, editor, ai |
| Trigger a rebuild of the runner (`POST :8081/rebuild`) | `SITE_REBUILD_TOKEN` (the CMS's deploy webhook) | the CMS; see [publishing.md](publishing.md) |
| Visit pages, search, download | none | everyone |

Creating the read token is an admin task (`tokens.manage`).

## In the admin

Nothing of its own: the site is configured through other screens.

- Pages, blocks and each page's **SEO** group: [pages.md](pages.md).
- Site name, site URL, **Default SEO** and the theme: [theme.md](theme.md).
- Navigation and footer: [layout.md](layout.md).
- Deploys and previews: [publishing.md](publishing.md).

## On the website

### How pages are built

- At build time `apps/site/src/lib/shade.ts` creates an sdk client (`createShadeClient` from `shade/sdk`) with
  `SHADE_API_URL` and `SHADE_API_TOKEN`. The sdk calls the read API (`/api/public/site`, `/pages`,
  `/pages/by-slug`, `/redirects`, `/media`, `/data/:name`, `/collections/:slug[/:idOrSlug]`, `/preview`).
- `src/pages/[...slug].astro` asks for every published page in every visible language (`shade.pages()`) and every
  redirect, and prerenders one HTML file per page. A redirect becomes a redirect page at its old path, unless a
  page lives there. The page with slug `404` is skipped (it is the not-found page).
- For each page it fetches the page (`shade.page(slug, locale)`), the site data in that language (settings,
  theme, navigation, footer, links; fetched once per language; a hidden language falls back to the default's),
  the items of every data block (List, Cards and plugin data blocks) and the published forms of every Form block.
- A data source that is gone (404, e.g. a switched-off plugin) shows no items; any other API error fails the
  build. A form that is not published is left out and its block renders nothing.
- `BlockRenderer` maps each block type to its Astro component and renders children recursively. Unknown block
  types render nothing on the live site and a dashed "Unknown block type" box in the preview.
- The public read models (`PublicPage`, `PublicSiteData`) come from `shade/features/publishing/server/public.ts`:
  translated text, SEO with defaults applied, media inlined, page links as paths, and `alternates` (the page's
  path in every visible language).

### Blocks

Each core block (`shade/blocks/astro/blocks/*`; the editor side is in [pages.md](pages.md)):

| Block | On the site |
| --- | --- |
| Hero | `<h1>` headline with eyebrow, subheadline and two buttons; variants centered, split (image beside), background (image behind a scrim). Image loads eagerly with high priority. |
| Text (`rich-text`) | Rich text in a narrow, normal or wide column; variant plain or boxed. |
| Call to action | Headline, body, two buttons; variants banner (primary colour), card, inline. |
| Features | Items with optional Lucide icon, title (optionally linked) and description; grid, cards or list; 2–4 columns on large screens. |
| FAQ | Questions with rich-text answers: accordion (`<details>`), list (`<dl>`) or two columns; optional `FAQPage` JSON-LD. |
| Form | A published form from the form builder, posted by a small script; see [visitors.md](visitors.md). |
| Section | Wrapper with background (surface, primary or image with focal point and scrim), padding, width and an optional anchor `id`. |
| Columns / Column | 2–4 equal columns that stack below a chosen breakpoint, optionally reversed. |
| Grid | Children in 1 → 2 → 2/3/4/6 columns (phones, tablets, large screens); variant plain or cards. |
| List | Its child blocks repeated for every item of a data source ([data-sources.md](data-sources.md)); empty text when none.  *Always up to date* loads the items on each visit (decision 0014). |
| Cards | Items of a data source as cards with the chosen fields; the first text field is the heading, linked to the item's page.  *Always up to date* loads the items on each visit (decision 0014). |
| Download | A PDF from the media library with title, description, "PDF" and size, linked with `download`. |
| Search | Pagefind's search box and results (below). |
| Account | Personal block: greeting with the visitor's name, or an invitation to sign in; links to `/account`. |
| Language switcher | The current page in each visible language, each named in its own language ("Nederlands", "English"), the current one marked; an optional label; variants inline or list. Nothing on a one-language site (decision 0015). |
| Spacer | Empty space (xs–xl) or a divider line; `aria-hidden`. |

Shared parts (`shade/blocks/astro/parts/`): `Button` (theme-styled link; renders nothing without a label or a
resolvable link), `Icon` (Lucide SVG inlined at build time, decision
[0020](../decisions/0020-email-icons-search.md)), `RichTextContent`/`RichTextNodes` (rich text, below).

Page links that point at an unpublished page (or one not public in that language) resolve to nothing: buttons
disappear, features titles lose their link, menu and footer items are hidden.

**Plugin blocks** (booking, shop blocks) are registered by `apps/site/src/plugins.ts` and render
through the same `BlockRenderer`. Blocks of switched-off plugins never reach a page, because the API only serves
enabled plugins' blocks.

### Rich text

Rich text is rendered from the editor's JSON without `set:html`, through a whitelist: paragraph, heading (levels
2–4, clamped), bullet list, ordered list, list item, blockquote, hard break and text; marks bold, italic,
underline, code and link. Link hrefs must be `http(s)://`, `mailto:`, `tel:`, a relative path (`/…`, not `//…`)
or `#…`; others render as plain text. New-tab links get `rel="noopener noreferrer"`. Unknown nodes are dropped.

### Theme, header and footer

- `Base.astro` puts the theme as one inline `:root{…}` rule (`themeToCss`): colours, fonts, type scale, spacing,
  `--radius`, `--container`. `src/styles/base.css` and every block use only these variables (see
  [theme.md](theme.md)). The theme's web fonts come first, as `@font-face` rules (`fontFacesCss`); the build
  copies their files into `/media/` like images.
- Header and footer come from `shade/features/layout/site` (see [layout.md](layout.md)). The footer's `{year}` is
  the year of the build in the HTML, and a small script puts in the visitor's current year.
- The words the site's frame says itself are in the page's language, Dutch or English
  (`shade/features/layout/site/words.ts`): the skip link (*Naar de inhoud* / *Skip to content*, the first thing
  Tab reaches; it moves focus to `<main id="content">`) and the header's accessible names (*Menu*, *Hoofdmenu* /
  *Main*, *Taal* / *Language*).

### Images and media

- `Image.astro` (`shade/features/media/site`) renders a `<picture>` with AVIF and WebP sources of every variant
  (`url widthw`) and a `sizes` attribute per block, the original as fallback `<img>` with `width`/`height` and
  the alt text in the page's language. `fit="cover"` crops around the focal point. Lazy by default; the hero
  image is eager with `fetchpriority="high"`. See [media.md](media.md).
- After the build, the `staticMedia` integration (`src/integrations/static-media.ts`) scans every `.html`,
  `.xml`, `.json`, `.css` and `.txt` file for URLs under the media base (`SHADE_MEDIA_BASE_URL`, default
  `<SHADE_API_URL>/uploads`), downloads each file once into `/media/<key>` (6 at a time, 2 retries) and rewrites
  the references to `/media/<key>`. A missing file (404) fails the build. Files already there with the same size
  are skipped. PDFs of the Download block are copied the same way. Drafts in `/preview` keep CMS URLs.

### Search

- After the build, the `searchIndex` integration (`src/integrations/search-index.ts`) runs Pagefind over the
  output and writes the index to `/pagefind`. No server or database is involved at runtime (decision
  [0020](../decisions/0020-email-icons-search.md)).
- Only `<main>` is indexed: the layout marks it `data-pagefind-body`, but not on noindex pages, so header,
  footer, the not-found page, `/account` and pages with **Hide from search engines** are not searchable.
- Pagefind groups pages by `<html lang>`, so each language searches its own pages; its interface texts follow
  the page language too.
- The Search block loads `/pagefind/pagefind-ui.js` and its CSS in the browser and mounts a box per block, styled
  with Pagefind's variables mapped to the theme. Options: **Headline** and **Placeholder**. In the editor's preview
  it shows "Search works on the published site." / "Zoeken werkt op de gepubliceerde site." instead: the index
  belongs to the build, and a block swapped in by the live preview would never load it.
- Search also works on the `preview` target and the runner's Node server: Astro's standalone server serves
  `dist/client`, where the index is written (the browser tests search on that same server).

### SEO, sitemap and robots

- `<title>` is the site's title template with `%s` replaced by the page's SEO title or its title. Meta
  description: the page's, else the default. Canonical: the page's **Canonical URL**, else site URL + path.
- Open Graph: `og:type` website, `og:site_name`, `og:title`, `og:description`, `og:url` (the canonical),
  `og:image` and `og:image:alt` from the social image (page's, else default), and `twitter:card`
  (`summary_large_image` with an image, `summary` without).
- `hreflang` links for every language the page exists in, plus `x-default` (the default language), only when
  there is more than one.
- `<meta name="robots" content="noindex, nofollow">` for pages with **Hide from search engines**, previews, the
  not-found page and `/account`. Item pages take SEO from the item (its own SEO group, else its title, first long
  text and first image).
- `/sitemap.xml`: a sitemap index of one sitemap per visible language (`/sitemap-<code>.xml`, decision 0015), each
  with that language's published pages and item pages, `<lastmod>`, and `hreflang` alternates (`xhtml:link`) to
  their translations and `x-default`; never noindex pages or the not-found page. Built by `src/lib/sitemap.ts`. `/robots.txt`: allows everything except `/preview` and points to the sitemap. Both
  use the site URL from the settings.

### Not-found page

`src/pages/404.astro` and `src/pages/[lang]/404.astro` (component `src/components/NotFoundPage.astro`) render the
not-found page in each visible language: the published page whose default-language slug is `404`, found by its id
(so a translated slug counts too), always noindex. Without one they show a short "Page not found" message in the
page's language. Caddy serves `/<language>/404.html` for a missing path under a language when the build has one,
else `404.html`, with status 404. The not-found page is never an ordinary page or in the sitemap, in any language.

### Accessibility

Visitor pages target WCAG 2.1 AA (decision [0019](../decisions/0019-dutch-and-european-market.md)). Visible in
the components:

- `<html lang>` per page; `hreflang` and `lang` on language links; `aria-current="page"` on the current menu item.
- Menu dropdowns and FAQ accordions are native `<details>`, usable by keyboard and without script; the phone menu
  button has `aria-expanded` and `aria-controls`, and without script the menu simply shows.
- `:focus-visible` outlines everywhere; `prefers-reduced-motion` turns off transitions.
- Form fields all have labels; help text is linked with `aria-describedby`; results are announced in an
  `aria-live` status; the honeypot is `aria-hidden` and out of the tab order.
- Icons are `aria-hidden` unless they carry a label (social links are named by platform); images need alt text
  (publishing checks it, see [media.md](media.md)).

### What visitors' browsers load

Pages are HTML and CSS. Script runs only where needed:

- the header's phone-menu toggle (a few lines);
- the Form block's submit script, the `/account` page's script, and plugin scripts (booking,
  product grid, add to cart, cart with `localStorage`, order status), only on pages with those blocks;
- the Search block's Pagefind UI, loaded from `/pagefind` on pages with a Search block;
- the analytics beacon, when analytics is on (not in previews); see the analytics page;
- personal blocks: Astro's server-island loader fetches them from `/_server-islands/*`; meanwhile an empty
  placeholder shows (see [visitors.md](visitors.md));
- the preview bridge (`src/scripts/preview-bridge.ts`), only on `/preview`, and only active inside an iframe.

Visitors' browsers post to the address in the `shade-visitor-api` meta tag (`SHADE_VISITOR_URL`, default
`SHADE_API_URL`) under `/api/visitor/*`.

### Preview

`/preview?token=…` and `POST /preview/fragment` are the only server-rendered routes (`prerender = false`). They
send `cache-control: no-store`, `x-robots-tag: noindex, nofollow`; `/preview` may only be framed by the CMS
(`frame-ancestors`), and the fragment refuses other origins. In the preview every block is wrapped in a
`data-block-id` element for the editor bridge, and personal blocks render at once as for a signed-out visitor.
See [publishing.md](publishing.md) and [pages.md](pages.md).

### Docker targets

`apps/site/Dockerfile` builds three targets (details in [../deployment.md](../deployment.md)):

- `static`: Caddy serving the built files on :8080 (`Caddyfile`). Assets and `/media/*` are cached for a year,
  HTML must revalidate; `/preview*` answers 404; `/_server-islands/*` is proxied to the site's Node server
  (`SITE_SERVER_URL`) and `/api/visitor/*` to the API's public role (`VISITOR_API_URL`).
- `preview`: the site's Node server (`dist/server/entry.mjs`) on :4321, for `/preview` and server islands.
- `runner`: one image for every client (decision [0017](../decisions/0017-one-image-every-client.md)).
  `runner/runner.mjs` builds the site from the client's CMS on start and on every `POST :8081/rebuild`, into a
  new `builds/build-<time>` folder, switches the `current` link in one step, restarts the Node server and keeps
  the newest two builds (`SITE_KEEP_BUILDS`). After a restart, the previous build's Node server starts at once
  (with Caddy), so `/preview` and islands work while the new build runs. Builds run one at a time; requests during a build cause one more.
  `GET :8081/health` reports the last build. Caddy (`Caddyfile.runner`) serves `current/client` and proxies
  `/preview*` and islands to the Node server in the same container.

## Rules and limits

- **The site's address** comes from `SITE_URL` (Astro's `site`, for asset and island URLs) and the Site URL setting
  (canonical links, sitemap, robots, `hreflang`). The build logs a warning when they differ ("SITE_URL (…) differs
  from the Site URL in the CMS settings (…)"); make them the same.

- Only published content is built. A change shows on the live site after the next build (see
  [publishing.md](publishing.md)); HTML is served with `must-revalidate` so it shows at once after that.
- The build fails on: an API error other than 404 for pages, site data, data sources or forms; a missing media
  file; a Pagefind error.
- Personal blocks need the Node server; without one (a pure `static` deployment) they keep their placeholder.
  `ASTRO_KEY` must be the same for every build and the running server.
- The live site never shows unknown block types; the preview does, as a placeholder.
- Rich text links with other schemes (e.g. `javascript:`) render as plain text.
- The not-found page and the account page exist in every visible language; their built-in texts follow the page's
  language (Dutch, else English). The Form block's built-in texts follow the page language
  (Dutch, else English).
- The read token is a secret: the Docker `static` build mounts it as a BuildKit secret so it is not stored in an
  image layer.

## For developers

- **App**: `apps/site` — `astro.config.mjs` (static output, Node adapter in standalone mode, `site` from
  `SITE_URL`, `SITE_OUT_DIR` for the runner, env schema `SHADE_API_URL`, `SHADE_API_TOKEN`, `SHADE_VISITOR_URL`;
  `@shadecms/shade` compiled by Vite).
- **Pages**: `src/pages/[...slug].astro`, `404.astro`, `account.astro`, `preview.astro`,
  `preview/fragment.astro`, `sitemap.xml.ts`, `sitemap-[lang].xml.ts`, `robots.txt.ts`. **Layout**: `src/layouts/Base.astro`.
- **Helpers**: `src/lib/shade.ts` (`shade` client, `getSiteData`, `resolveData`, `resolveForms`,
  `renderContext`); `src/plugins.ts` (plugin block components and definitions from `shade/plugins/site.ts`).
- **Integrations**: `src/integrations/static-media.ts` (`staticMedia`, `copyMediaIntoBuild`),
  `src/integrations/search-index.ts` (`searchIndex`, dependency `pagefind`).
- **Blocks**: `shade/blocks/astro/` — `BlockRenderer.astro`, `PersonalBlock.astro` (server island),
  `components.ts` (`blockComponents`, `registerBlockComponents`), `blocks/*`, `parts/*`. Render helpers
  (`resolveLink`, `resolveImage`, `bindItem`, `bindTemplate`, `displayValue`, `itemContext`, `RenderContext`) in
  `shade/blocks/render.ts`; theme variables in `shade/blocks/theme.ts`.
- **Site parts of features**: `shade/exports/site.ts` (`Header`, `Footer`, `Image`).
- **sdk**: `shade/sdk/index.ts` (`createShadeClient`, `ShadeApiError`).
- **Read API**: `apps/admin/server/app/routes/admin/read-api.ts`, mounted at `/api/public` behind
  `withToken('read')`; services in `shade/features/publishing/server/public.ts` (`getPublicSite`,
  `listPublicPages`, `getPublicPage`, `getPreviewPage`).
- **Deployment**: `Dockerfile`, `Caddyfile`, `Caddyfile.runner`, `runner/runner.mjs`; see
  [../deployment.md](../deployment.md) and [../architecture.md](../architecture.md).

## Tests

- `apps/site/src/integrations/static-media.test.ts`: copies each referenced file once and rewrites references;
  fails the build when a file is missing.
- `apps/site/runner/runner.test.ts`: one build at a time and one more for any number of requests during a build;
  a failed build is recorded and the next one still runs; only the right rebuild token is accepted; the Astro
  CLI is found; the previous build's server is found after a restart.
- `apps/site/src/lib/site-url.test.ts`: the build warns when `SITE_URL` and the Site URL setting differ.
- `shade/sdk/index.test.ts`: bearer token and query, `ShadeApiError`, empty media lists, collection pagination.
- `shade/blocks/theme.test.ts`: every theme variable is emitted as one rule.
- `shade/features/publishing/server/public.test.ts` (Postgres): pages in every language, SEO, media alt, links,
  alternates, site data without secrets or hidden languages, previews.
- `e2e/site-tests/site.spec.ts` (Playwright, `pnpm test:site`; `e2e/site-server.ts` seeds a database, starts the
  API, runs `astro build` and `astro preview`): every block on the home page in Dutch (theme variable, copied
  responsive image, unsafe rich-text link, FAQ JSON-LD, list, header, footer, icons); languages, `hreflang`,
  sitemap; phone menu; theme preview through the bridge; contact form (a form-builder form), booking, account page, form builder form,
  analytics beacon without cookies, shop checkout; PDF download from `/media`; search per language; cards; item
  pages; redirects; the editable 404 page (status 404, noindex, not in the sitemap); live preview of unsaved
  changes.
- `e2e/site-tests/a11y.spec.ts`: axe WCAG 2.1 A/AA checks on every kind of page and on the opened phone menu.
- `e2e/site-tests/caddy.spec.ts`: the Docker images and their Caddy configurations. With `SITE_IMAGES=1` (CI sets
  it), `e2e/site-images.ts` runs `docker build` of the `static` and `runner` targets against a second test CMS (same
  database, reachable from containers as `host.docker.internal`) and starts both. For each image: the security
  headers and no `Server` header; HTML revalidated and `/_astro` and `/media` cached for a year; pages without
  `.html`; old addresses answered with a real 301; `redirects.caddy` not served; not-found pages per language with
  status 404; `/api/visitor/*` passed to the CMS. `/preview` is 404 on the static image and goes to the Node server
  on the runner. Without `SITE_IMAGES` the spec is skipped. Locally it needs Docker:
  `SITE_IMAGES=1 pnpm --filter @shadecms/e2e test:site`. Only the `shade-e2e-site-*` containers are removed
  afterwards; the images stay, as a build cache.

## Open points

None known.
