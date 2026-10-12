# Languages

SHADE has two separate kinds of language. **Content languages** are the languages of the client's website: a site
has one default language and any number of other languages, every page exists in all of them, and editors
translate the text while the layout stays the same (decision [0015](../decisions/0015-multi-language.md)). **Admin
languages** are the languages of the CMS screens themselves: Dutch and English, chosen by each editor
(decision [0019](../decisions/0019-dutch-and-european-market.md)). The two are independent: a Dutch-speaking editor
can work in a Dutch admin on a site whose content is in Dutch, English and German.

Most of this page is about content languages. The admin languages are covered in their own section at the end.

## What users can do

Admins (site settings):

- Choose the site's **default language** when the site is set up. It is the language of the addresses without a
  prefix (`/about`). It is fixed once there is content.
- Add **other languages** (up to 20), each by code: `nl`, `en`, `de`, or with a region, `nl-BE`.
- Keep a new language **Being prepared** (hidden): editors can translate, visitors do not see it. Switch it to
  **Visible** to put it on the website.
- Remove a language.

Editors:

- Switch the page editor or the entry editor to another language and write the text in that language.
- See which text is not translated yet: a warning with the count, and a "Not translated yet" hint per field.
- Translate block text, the page's title, slug, SEO title and meta description, and the translatable fields of any
  collection entry (posts, navigation, footer, forms, plugin collections).
- Write image alt text per language in the media library.
- Preview a draft in any language, including one that is being prepared.
- Open the version history in the language being edited; restoring a version restores every language.

Visitors:

- Read every page in each visible language at its own address (`/en/about-us`).
- Switch language in the site header, landing on the same page in the other language.
- See the default language's text wherever a text is not translated yet.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| Change the site's languages (Settings) | `settings.update` | admin |
| Read the site's languages (`GET /api/languages`, language switches) | `pages.read` | admin, editor, ai |
| Read an entry or page in another language | `collections.<slug>.read` | admin; editor unless the collection limits it |
| Save the text of another language | `collections.<slug>.update` (pages: `collections.pages.update`) | admin; editor unless the collection limits it |
| Publish (all languages together) | `pages.publish` / `collections.<slug>.publish` | admin, editor |
| Alt text per language | `media.update` | admin, editor, ai (ai: alt text only) |
| Preview link in a language | `pages.read` | admin, editor, ai |
| Admin language (user menu) | none (personal, stored in a cookie) | everyone signed in |

AI users get no `collections.*` permissions by default. Their access goes through MCP, and the MCP tools have no
language parameter (see Open points).

## In the admin

**Settings → Languages** (`/settings`, sidebar **Settings**, admin only). The card explains: "Every page exists in
every language. Text that is not translated yet shows in the default language."

- **Default language**: a code field with the language's name next to it. Help text: "The language of the website
  without a prefix (/about). Fixed once there is content."
- **Other languages**: one row per language with a **Language code** field, a switch labelled **Visible** or
  **Being prepared**, and a **Remove language** button. **Add language** adds a row that starts hidden. With no
  other languages the card says "Only the default language."
- Language names ("Nederlands", "English (United Kingdom)") come from the browser, in the admin's own language.
- Saving reloads the language list used by every language switch in the admin.

**Page editor** (`/pages/<id>`). When the site has more than one language, the toolbar shows a **Language**
select; hidden languages are labelled "English (hidden)". Switching saves pending changes first. In another
language:

- The block outline is fixed: no adding, moving, duplicating or removing blocks, no changing a block's **Style**,
  and no data-source settings. Trying a structural change shows the toast "Same in every language: Blocks are
  added, moved and removed in the default language; here you translate their text."
- The block inspector shows only the block's fields. Fields that hold text are editable; others are locked with
  the help "The same in every language. Change it in Dutch." Field binding (item templates) is not offered.
- A warning lists how many texts are untranslated ("3 texts are not translated into English yet"), and each
  untranslated field shows "Not translated yet: shows the Dutch text".
- Page settings become **Page title and SEO in English**: title, slug (shown with its `/en/` prefix), SEO title and
  meta description. "Empty fields show the Dutch text."
- Autosave stores that language's text through `PUT /api/collections/pages/<id>` with `locale`.
- The live preview and the **Preview** link show the draft in that language.
- The version history loads versions in that language.

**Entry editor** (`/collections/<slug>/<id>`). For saved entries of collections with translatable fields, on a site
with other languages, a **Language** select appears in the header. The chosen language is in the URL
(`?language=en`); switching with unsaved changes asks for confirmation first. The same warnings and locks apply:
repeater items and blocks can't be added, moved or removed, and non-text fields are locked. **Save draft** saves
only that language's text. The list screens always show the default language.

**Media detail** (media library). For images, one extra field per other language (hidden ones too): "Alt text
(English)", with the help "Empty: the Dutch alt text is used." Documents (PDFs) have no alt text.

## On the website

- **Addresses.** The default language lives at `/<slug>` (home page `/`), each visible other language at
  `/<code>/<slug>` (home page `/<code>`). Item pages (posts) follow the same rule: `/en/<item address>/<slug>`.
- **Slugs.** A page's slug in a language is its translated slug, or the default slug when there is none. If a
  fallback slug collides with another page's translated slug in that language, the translated one wins and the
  other page is left out of that language.
- **Text.** Untranslated text, block props and alt text show the default language.
- **Links.** Page links in content, navigation and footer point to the page's path in the current language. A link
  to a page that is not public in that language is left out, and the site hides it.
- **Header.** When the site has more than one visible language, the header shows a language switch with each
  language's own name ("English", "Deutsch"). Each item links to the current page in that language, or to that
  language's home page if the page is not public there.
- **Language switcher.** Besides the header's switch, the *Language switcher* block puts one anywhere on a page
  (the page's alternates, each language named in its own language).
- **Search engines.** `<html lang>` is the page's language. Pages with more than one language carry
  `<link rel="alternate" hreflang>` for each visible language plus `x-default` (the default language's path).
  `sitemap.xml` is an index of one sitemap per visible language (`sitemap-nl.xml`, `sitemap-en.xml`); each lists
  that language's indexable pages with `hreflang` alternates to their translations and `x-default`.
- **Search.** Pagefind groups pages by `<html lang>`, so the Search block only searches the visitor's language.
- **Data blocks and forms** are read in the page's language: item text, item paths and form labels.
- **Hidden languages** are not built and not served by the public API. Preview links can still show them, with
  `noindex` and no alternates.
- **Renamed translated slugs** get automatic redirects in their language (`/en/about-us` → `/en/about`), see
  [redirects.md](redirects.md).

## Rules and limits

- **Codes**: `^[a-z]{2,3}(-[A-Z]{2})?$`. Each language at most once, including the default. At most 20 other
  languages. The code is also the URL prefix.
- **Default language**: settings refuse to change it (CONFLICT) once any collection has an entry, because every
  stored text is in it. Adding, hiding and removing other languages is always allowed.
- **Which fields are translatable.** Each field type has a default: text, textarea, rich text, slug and blocks are
  translatable. Number, date, toggle, select, relation, image, file, link, url and email are not. A field can
  override this with `translatable: true/false`. Groups and repeaters are structure: their members decide. Pages
  mark `templateFor` as not translatable. Buttons keep their label in a text field (translatable) and their target
  in a link field (shared).
- **Block text.** A block's translatable props are its top-level text fields and the text members of its repeater
  props (FAQ questions and answers, Features items). Every repeater item has an id (`withItemIds` in
  `shade/blocks/tree/utils.ts`, given when an item is added, and on save to older content), and its translation is
  matched by that id: reordering the items in the default language keeps their translations, removing one removes
  its translation.
- **Structure is the default language's.** Saving another language changes only translatable text. Repeater
  items are matched by id: reordering in the default language keeps their translations, removing an item removes
  them. Translations of blocks or items that no longer exist are dropped.
- **Untouched fallbacks are not copied.** The editor sends only text that was translated or changed, so text
  showing the default language keeps falling back instead of being saved as a copy. An empty value means "fall
  back".
- **Required fields** apply to the default language only. Field rules (max length, slug format) apply to every
  language.
- **Unique fields**: a translated slug is unique per language. A clash gives CONFLICT "Another page already uses
  this slug".
- **"Missing"** means a translatable text that has a value in the default language but none in this one. Empty
  default text is not missing.
- **Versions.** Every save, in any language, makes a snapshot holding every language's text. Saving another
  language is noted "Translated (en)" and audited as "Saved the en text of …". Publishing publishes all languages
  together, and a restore brings back every language of that version.
- **Unknown or hidden codes.** Admin reads and saves refuse a code that is not one of the site's languages
  (VALIDATION). The public API answers NOT_FOUND for hidden or unknown languages.
- **Alt text**: max 300 characters per language. An empty value removes that language's alt text. Unknown codes
  are refused. Changing alt text in any language rebuilds the site when the image is used by published content.
- **Settings changes** to languages trigger a site rebuild, like other settings changes.

## For developers

- **Settings**: `shade/features/settings/shared/settings.ts` (`LanguageCode`, `Languages`, `languageCodes`),
  `shade/features/settings/server/settings.ts` (`updateSettings` guard, `readLanguages`, `getLanguages`; an older
  single `locale` setting is read as the default language). Admin: `settings/admin/pages/settings.vue`,
  `settings/admin/composables/useLanguages.ts` (shared state, `nameOf` via `Intl.DisplayNames`).
- **Translatability**: `translatable` on field types (`shade/fields/<kind>/shared.ts`) and on fields
  (`shade/fields/base.ts`); `isTranslatable`, `hasTranslatable`, `holdsTranslatable` in `shade/fields/shared.ts`.
- **Storage**: every table with translatable columns (main, versions, repeater item tables) has a
  `<table>_locales` table (`parent_id`, `locale`, one nullable column per translatable field), generated in
  `shade/features/entries/server/collections.generated.sql.ts` (for example `pages_locales`,
  `pages_versions_locales`, `navigation_items_locales`). Block text of other languages is stored in the blocks
  column of the `_locales` row as `{ [blockId]: { prop: value } }`, a repeater prop as a list of
  `{ id, …members }`. Media: `media_locales` in
  `shade/features/media/server/media.sql.ts`.
- **Reading and writing**: `shade/features/entries/server/translations.ts` (`loadTranslations`,
  `writeTranslations`, `applyTranslation` with the `missing` paths, `translationSchema`, `cleanTranslation`).
  `shade/features/entries/server/collections.ts`: `languageOf`, `saveLanguage`, snapshots with every language
  (`insertSnapshot`), `translatePublished`, translated slug lookup in `getPublicEntry`.
- **Editor side**: `shade/features/entries/shared/translation.ts` (`toTranslation`: what the editor sends);
  `shade/features/pages/admin/composables/useEditor.ts` (`language`, `missing`, `setLanguage`, `structureLocked`,
  `saveLanguage`); `entries/admin/pages/collections/[slug]/[id].vue`; `apps/admin/app/components/field/FieldRenderer.vue`
  (locks and hints); `shade/fields/repeater/admin` and `shade/fields/blocks/admin` (fixed items).
- **Public side**: `shade/features/publishing/server/public.ts` (`pathIndex`, `pathIn`, `publicLocale`,
  `publicLanguage`, alternates in `resolvePage`, alt text in `mediaById`, preview with hidden languages),
  `shade/features/publishing/server/items.ts` (`pathOf`, item addresses per language). Layout in a language:
  `getPublishedLayout` in `shade/features/layout/server/layout.ts`. Site: `apps/site/src/pages/[...slug].astro`,
  `apps/site/src/layouts/Base.astro` (`lang`, `hreflang`), `shade/features/layout/site/Header.astro` (switch),
  `apps/site/src/pages/sitemap.xml.ts`, `apps/site/src/lib/shade.ts`.
- **API** (`locale` query or body field, max 10 characters):
  - `GET /api/languages`
  - `GET /api/collections/:slug/:id?locale=`, `GET /api/collections/:slug/singleton?locale=`,
    `PUT /api/collections/:slug/:id` with `locale` in the body, `GET /api/collections/:slug/:id/versions/:versionId?locale=`
  - `GET /api/pages/:id/versions/:versionId?locale=`, `POST /api/pages/:id/preview` with `locale`
  - Read API: `GET /api/public/site`, `/pages/by-slug`, `/media`, `/data/:name`, `/collections/:slug`,
    `/collections/:slug/:idOrSlug`, each with `?locale=`. `GET /api/public/pages` returns one summary per page
    per visible language (`locale`, `slug`, `path`).
  - The SDK (`shade/sdk/index.ts`) passes `locale` on `site`, `page`, `media`, `data` and collection reads.
- **Hooks**: `onEntrySave` also runs after a language save, with the entry in that language.

## Admin languages (Dutch and English)

The admin interface is available in English and Dutch (decision 0019). This is unrelated to the site's content
languages.

- Built on `@nuxtjs/i18n` (`apps/admin/nuxt.config.ts`): strategy `no_prefix`, locales `en` (en-GB) and `nl`
  (nl-NL), default `en`.
- **Choosing**: `apps/admin/app/plugins/admin-locale.ts` uses the editor's saved choice (cookie
  `shade_admin_locale`, one year), else the first browser language the admin has, else English.
- **Switching**: the user menu has **Language** with **English** and **Nederlands**. The choice is per browser, not
  stored on the user account.
- Nuxt UI's own texts (`app.vue`) and browser-side Zod validation messages (`plugins/zod-locale.ts`) follow the
  admin language, and so do dates and language names.
- Texts live in translation keys: the shell's in `apps/admin/i18n/locales/{en,nl}.json`, each feature's in
  `shade/features/<name>/admin/locales`, each plugin's through its manifest. `apps/admin/scripts/locales.test.ts`
  checks that every key exists in both languages.
- Messages that come from the API (validation and conflict errors) are in English, whatever the admin language.

## Tests

- `shade/features/settings/server/languages.test.ts` (Postgres): starts Dutch-only and every role can read the
  languages; adding languages, hidden until visible, each once, bad codes refused; an old `locale` setting is
  read; the default language is fixed once there is content.
- `shade/features/entries/server/translations.test.ts` (Postgres): reading in a language with fallbacks and
  `missing`; translated slugs unique per language; only translatable text accepted; block text per block
  following the default tree (and page versions in a language); repeater translations follow their items on
  reorder and disappear with them; snapshots hold every language and restores bring them back.
- `shade/features/entries/shared/translation.test.ts` (unit): `toTranslation` sends translatable text only,
  leaves untouched fallbacks out, and skips unsaved repeater items.
- `shade/features/publishing/server/public.test.ts`: pages in every visible language with translated slugs; a
  page resolved in a language (text, SEO, alt, links, alternates); site data and media per language without hidden
  languages; public entries by translated slug; previews of hidden languages.
- `shade/features/media/server/media.test.ts`: alt text per language (remove with empty, ai allowed, unknown
  codes refused). `shade/features/redirects/server/paths.test.ts`: redirects for a changed translated slug.
  `shade/features/publishing/server/items.test.ts` and `shade/features/data/server/sources.test.ts`: item pages
  and data source items in every language.
- `e2e/tests/languages.spec.ts` (Playwright): adding a language that is being prepared in Settings; translating
  the footer in the entry editor; translating a hero in the page editor with a fixed structure.
- `e2e/site-tests/site.spec.ts`: the built site serves `/en` with English text, alt text, links, fallbacks,
  `hreflang` and a sitemap with every language; search per language.
- `e2e/tests/i18n.spec.ts`: the admin follows the browser's language (Dutch) and switches to English from the
  user menu, kept after reload. `apps/admin/scripts/locales.test.ts`: locale files complete and matching.

### Text view

While another language is edited in the page editor, the inspector has a **Text view** button
(`shade/features/pages/admin/components/EditorTextView.vue`, decision 0015). It opens every text of the page in one
list: the page's title and SEO text, then each block's text fields and the texts of its repeater items, in page
order. The default language's text is on the left and the translation on the right, and texts not translated yet
are marked, with a count at the top. Edits go through the editor like any other, so they autosave and can be undone.

## Open points

- **Older content gets item ids on its next save.** FAQ and Features items saved before item ids existed have none
  until the page is saved in the default language (opening it in the editor and changing anything is enough);
  until then their text cannot be translated.
- **Translated item address has no screen.** `itemPath` (the address of an item template's items) is translatable
  and the site uses the translated value, but the page settings in another language only offer title, slug, SEO
  title and meta description.
- **SEO fields have no "not translated" hint** in the page settings in another language. Title and slug do, and the
  SEO texts are counted in the warning.
- **Per language now** (known issue 3.7): *Settings* has a card per other language for its site name, SEO title
  template and default description (`translations`, empty fields use the default language's; `settingsIn`). The
  404 and account pages are built per visible language (`/en/404.html`, `/en/account`), and visitor emails follow
  the language of the page the visitor came from. Not per language: the default social image.
- **Filtering, sorting and search** in the admin lists and the public collections API use the default language's
  columns. The `missingAlt` media filter checks only the default alt text.
- **Removing a language** does not delete its stored text. It is unverified whether re-adding the language
  brings that text back.
- **Some text fields are not really text.** A Features item's `icon` field is a text field, so it is translatable
  by default.
- The AI translates pages with `get_page` (with `locale`) and `translate_block`; its collection tools have no
  language yet. Plugin emails per language were not checked.
- The text view covers text and long-text fields and repeater item texts; rich text is translated in the
  inspector, block by block.
