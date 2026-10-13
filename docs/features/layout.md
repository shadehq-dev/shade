# Header and footer

Every page of the website is framed by the same header (site name, menu, language switch) and footer (link
columns, social links, copyright). SHADE calls these two parts the site *layout*. Their content is stored as two
built-in single entries, **Navigation** and **Footer**, so they get the same drafts, publishing, history and
translations as any other content. Decision [0008](../decisions/0008-layout-in-visual-builder.md) says they are
meant to be edited around the page in the visual editor; today they are edited with the generic entry editor.

## What users can do

Editors and admins:

- Build the header menu: up to 12 menu items, each with a label and a link, and up to 20 dropdown items under
  each menu item (one level deep).
- Add one optional call-to-action button at the end of the header (label and link).
- Build the footer: up to 6 link columns (an optional title and up to 20 links each), up to 10 social links
  (platform and URL) and a copyright line in which `{year}` becomes the current year.
- Point any link at a page of the site (optionally with an anchor such as `#pricing`) or at a URL (`https://…`,
  `/path`, `#…`, `mailto:` or `tel:`), and choose whether it opens in a new tab.
- Save drafts, publish, unpublish, look at the history and restore older versions, like any entry
  (see [versions.md](versions.md)).
- Translate the labels, column titles and copyright into the site's other languages (see
  [languages.md](languages.md)).

Visitors:

- See the header and footer on every page, in the language of the page, with a menu that collapses behind a
  button on phones.
- Switch to the same page in another language from the header.

AI assistants (MCP) can read the published header and footer for context, but cannot change them.

## Who may do it

Navigation and footer use the generic collection permissions `collections.navigation.<verb>` and
`collections.footer.<verb>` (`shade/platform/permissions.ts`, `registerCollectionActions`). Neither collection
sets `access`, so editors get every verb.

| Action | Permission | Roles |
| --- | --- | --- |
| Open and read the entry in the admin | `collections.navigation.read` / `collections.footer.read` | admin, editor |
| Save a draft | `collections.navigation.update` / `collections.footer.update` | admin, editor |
| Publish, unpublish | `collections.navigation.publish` / `collections.footer.publish` | admin, editor |
| Delete | `collections.*.delete` is granted, but a single entry can never be deleted | nobody |
| Read the published layout (site build, preview, MCP `get_layout`) | `pages.read` | admin, editor, ai, read-scope API tokens |

The `ai` role gets no `collections.navigation.*` or `collections.footer.*` grants, and neither collection has an
`ai` option, so AI clients cannot read or draft these entries through the collection tools; they only see the
published layout through `get_layout`.

## In the admin

There is no sidebar entry: both collections are marked `admin.hidden` (group "Layout"), so they do not appear in
the sidebar's collection list or the command palette. They are reached by URL:

- `/collections/navigation` and `/collections/footer` redirect to `/collections/navigation/singleton` and
  `/collections/footer/singleton`.

The screen is the generic entry editor (`shade/features/entries/admin/pages/collections/[slug]/[id].vue`), titled
**Navigation** or **Footer**:

- **Navigation** form: **Menu items** (a repeater; each item has **Label**, **Link** and **Dropdown items**,
  itself a repeater of **Label** + **Link**) and the **Call-to-action button** group (**Label**, **Link**).
- **Footer** form: **Columns** (**Title**, **Links**), **Social links** (**Platform**: Facebook, Instagram,
  LinkedIn, X, YouTube, TikTok, GitHub or Mastodon; **URL**) and **Copyright**, with the help text
  "{year} is replaced with the current year."
- The link field has two tabs, **Page** (a searchable page picker plus "Anchor (optional), e.g. pricing") and
  **URL**, a switch **Open in a new tab**, and **Apply** / **Clear link**.
- Header buttons: **Save draft** (also Ctrl/Cmd+S), **Publish**, a status badge (**Draft**, **Published**,
  **Unpublished changes** or **Unsaved**), and a **⋮** menu with **History** and **Unpublish**. There is no back
  button and no **Delete**.
- With more than one site language, a **Language** select edits another language (`?language=en`). Text not yet
  translated shows the default language's text with a warning ("1 text is not translated into English yet").
  Links, URLs and platforms are the same in every language and are locked while translating.
- A save that collides with someone else's save shows the usual conflict dialog with a reload option.

**Live preview** (decision 0008). On screens from `lg` up, the editor has a resizable **Preview** pane beside it
(`LayoutPreview.vue`): the home page in the language being edited, with the *unsaved* header or footer swapped in
300 ms after each change. The admin sends bridge message `layout` (`{ navigation }` or `{ footer }`); the site's
preview script POSTs it with its preview token to `/preview/layout` (`apps/site/src/pages/preview/layout.astro`),
which checks the body against `NavigationContent` / `FooterContent`, renders `Header` and `Footer` with it and
answers the HTML; the script replaces `header.site-header` / `footer.site-footer`. Links resolve against every
published page in that language. The preview link is renewed a minute before it expires. Without a home page it
says so. Layout changes are saved and published on their own, not with a page.

The page editor does not edit the layout: its preview (`/preview`) renders the *published* header and footer
around the draft page, and the live fragment that updates while typing replaces only `<main>`.

Deleting a page that the navigation or footer links to (in its working copy or published version) is refused;
the message names "Navigation" or "Footer" (`findReferrers` in `shade/features/entries/server/refs.ts`). The
pages list's bulk delete says such pages are skipped.

## On the website

`apps/site/src/layouts/Base.astro` puts `Header` and `Footer` (`shade/features/layout/site/`) around every page,
including the 404, account and preview pages. Both get the site data for the page's language from
`GET /api/public/site`.

**Header** (`Header.astro`):

- The site name (from settings) on the left, linking to the home page of the current language (`/` or `/en`).
- The menu (`<nav aria-label="Main">`). A menu item with dropdown items becomes a `<details>` element: its label
  opens the dropdown, and the dropdown lists the item's own link first, then its children. This works with the
  keyboard and without JavaScript.
- The link of the current page gets `aria-current="page"` and is shown bold in the primary colour.
- The call-to-action button follows the menu, styled with the theme's primary colour.
- With more than one visible language, a language switch shows each code (`NL`, `EN`); each links to the current
  page in that language, or to that language's home page when the page has no version there. The language name
  is the link's tooltip.
- Links to pages that are not published, or not public in this language, are left out (a menu item and its
  dropdown together; a dropdown item on its own; the call-to-action too).
- Phones (below 768 px): a **Menu** button (☰) toggles the menu, which opens as a panel under the bar with the
  items stacked; `aria-expanded` follows. The button needs a few lines of script; without script it stays hidden
  and the menu is always shown. From 768 px the button is hidden, the menu is a row and dropdowns float below
  their item.

**Footer** (`Footer.astro`):

- Link columns in a grid that wraps (`auto-fit`, at least 10rem per column), each with its title as a heading.
  Unresolvable links are left out; a column with no links left is not shown.
- Social links in a wrapping row. Each opens in a new tab (`rel="noopener noreferrer me"`). Platforms with a
  Lucide icon (decision [0020](../decisions/0020-email-icons-search.md)) show the icon, inlined as SVG at build
  time and named for screen readers; X uses Lucide's `twitter` icon. TikTok and Mastodon have no Lucide icon and
  show their name as text.
- The copyright line, with every `{year}` replaced by the year at build time.

Both style themselves only with theme CSS variables. Header and footer are not indexed by site search (only
`<main>` is).

## Rules and limits

- Counts: 12 menu items, 20 dropdown items per item, 6 footer columns, 20 links per column, 10 social links.
- Lengths: labels and column titles 60 characters, copyright 200.
- Menu labels and links are required; the call-to-action is optional, and is only shown when it has both a
  label and a link. Column titles are optional.
- Only one level of dropdowns.
- A URL link must start with `http://`, `https://`, `/`, `#`, `mailto:` or `tel:` (max 2000 characters); a
  social link must be a valid URL. An unknown social platform is refused (`VALIDATION`).
- Saving checks that linked pages exist ("The linked page no longer exists"); a page cannot be deleted while the
  navigation or footer links to it, in its working copy or its published version (older history does not count).
- Only the **published** version reaches the site. Never published (or unpublished) means the site shows an
  empty menu and an empty footer, not an error. Publishing or unpublishing requests a site rebuild ("The site will
  rebuild."), since both collections have `publicApi`.
- Languages: labels, column titles and the copyright are translated per language; the structure (which items,
  their order, links, social links) is shared. Translated text is matched to items by id, so reordering keeps
  translations; untranslated text falls back to the default language.
- The header's accessible names follow the page's language (*Menu*, *Hoofdmenu* / *Main*, *Taal* / *Language*).
- **Previews.** The page editor's preview shows the published layout; a draft layout is previewed in the layout
  editor, on the home page in the language being edited (`POST /api/layout/preview`), shown from the `lg` breakpoint
  up.
- **The year.** `{year}` in the copyright is the build's year, and a small script sets the visitor's current year,
  so a site not rebuilt since New Year stays right (without JavaScript the build year shows).
- **Icons.** TikTok and Mastodon show their name instead of an icon (Lucide has none, as decision 0020 expects); X
  uses Lucide's `twitter` bird.
- **Dropdowns** are `<details>` elements: the parent's label opens the dropdown (with the keyboard too, without
  JavaScript) rather than following its link, so the parent's own link is the dropdown's first entry.

## For developers

- Content model: `shade/features/entries/shared/builtin/layout.ts` (`navigationCollection`, `footerCollection`;
  singletons, `publicApi: {}`, `admin.hidden`). Stored like every collection (tables, versions, `_locales`
  translation tables); see [../collections.md](../collections.md).
- Public shape: `shade/features/layout/shared/layout.ts` (`LayoutPart`, `NavigationContent`, `FooterContent`,
  `LayoutSchemas`), exported from `@shadecms/shade/schema`. Links use `LinkValue`
  (`shade/features/entries/shared/values.ts`).
- Read service: `getPublishedLayout(ctx, part, locale?)` in `shade/features/layout/server/layout.ts`
  (permission `pages.read`). Returns schema defaults when unpublished; `toContent` maps the stored shape to the
  public one (empty CTA `{ label: null, link: null }` → `null`; empty copyright `null` → `''`).
- Site data: `getPublicSite` in `shade/features/publishing/server/public.ts` bundles settings, theme, navigation,
  footer and `links` (page id → path in that language, only for pages public there). Route
  `GET /api/public/site?locale=` (`apps/admin/server/app/routes/admin/read-api.ts`); SDK `shade.site(locale)`;
  the site caches it per language in `apps/site/src/lib/shade.ts` (`getSiteData`).
- Rendering: `Header.astro`, `Footer.astro`, exported from `@shadecms/shade/site`; links through `resolveLink`
  (`shade/blocks/render.ts`), icons through `shade/blocks/astro/parts/Icon.astro`.
- Editing API: the generic collection routes (`apps/admin/server/app/routes/admin/collections.ts`):
  `GET /api/collections/:slug/singleton`, `PUT /api/collections/:slug/1`, `POST …/1/publish`,
  `POST …/1/unpublish`, `GET …/1/versions`, `POST …/1/versions/:versionId/restore`. The published stored shape is
  also readable at `GET /api/public/collections/navigation/1` (and `footer`).
- MCP: `get_layout` in `shade/features/ai/server/mcp/tools.ts`.

## Tests

- `shade/features/entries/server/collections.test.ts` (Postgres): the navigation singleton is created on first
  save with nested repeaters and links; reordering keeps item ids; snapshots keep the old order; id `2` is
  `NOT_FOUND`, delete is `VALIDATION`; a page linked from the navigation cannot be deleted (`CONFLICT` naming
  "Navigation"); an unknown footer platform is refused.
- `shade/features/entries/server/translations.test.ts`: navigation labels translated per item survive
  reordering and removal of items.
- `shade/features/pages/server/pages.test.ts`: `getPublishedLayout` returns defaults until published, then the
  public shape (including `cta: null`); an unknown part is `VALIDATION`; deleting a linked page is refused.
- `shade/features/publishing/server/public.test.ts`: `getPublicSite` returns the navigation in the requested
  language and page paths in `links`.
- `shade/features/ai/server/mcp/tools.test.ts`: `get_layout` returns navigation and footer; collection `ai`
  options block reads and writes (tested with modified navigation/footer configs).
- `apps/admin/server/app/content.test.ts`: admins may publish the footer, editors may update the navigation.
- `e2e/tests/entries.spec.ts`: opens `/collections/footer`, edits the copyright, saves a draft, publishes,
  reloads.
- `e2e/tests/languages.spec.ts`: translates the footer copyright into a hidden English language and checks the
  Dutch text is untouched.
- `e2e/site-tests/site.spec.ts`: menu link and `{year}` copyright on the built site, GitHub icon link named
  "GitHub", English menu labels and paths under `/en`, the phone menu opening.
- `e2e/site-tests/a11y.spec.ts`: the opened phone menu meets WCAG 2.1 AA.
- `e2e/site-tests/site.spec.ts`: "shows the current year in the footer, also when the site was built last year"
  (the browser's clock set to 2031).
- `shade/features/pages/server/pages.test.ts`: a navigation with dropdown items and a button is published in the
  public shape, so the collection definitions still match `NavigationContent` / `FooterContent`.

**By design** ([decision 0008](../decisions/0008-layout-in-visual-builder.md), "Revisit when"): one menu and one
footer per site.

## Open points

None known.
