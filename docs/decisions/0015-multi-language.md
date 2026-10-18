# 0015 — Multi-language is part of the base

**Status: Accepted**

## Context
Translations change the tables of every collection. Adding them after clients have content would mean migrating
every client, so the model is decided before the visual editor and before launch.

## Decision
- **Languages are a site setting:** the default language and the list of other languages. Pages never choose
  their own languages.
- **Every page exists in every language.** Publishing publishes all languages together.
- **One structure, text per language.** Blocks, images and layout are shared; text is stored per language:
  headings, rich text, button labels, slugs, SEO fields, image alt text. Fields declare whether they are
  translatable.
- **Missing translations fall back** to the default language. The editor shows a warning per missing text;
  publishing is allowed with fallbacks.
- **Preparing a language:** a language can be added in settings as "not visible yet", translated, then made
  visible. A newly added language appears on every page at once, with fallback text until translated.
- **Editing:** a language switch in the editor selects the language being written. The visual editor shows the
  page in that language; a **text view** lists every text on the page with the default language alongside and
  missing translations marked.
- **Storage:** translatable collection fields move to a per-collection language table; block text is stored per
  language in the page's versions.
- **Addresses:** the default language without a prefix (`/about`), others with one (`/en/about`); translated
  slugs; `hreflang` links; a sitemap per language; a language switcher block.
- Data sources, item templates, plugin emails and AI tools follow the page's language.

## Consequences
- The generated tables change for every collection; done before launch, so no client data is migrated.
- Media alt text becomes per language.

## Implementation design (October 2026)
Decided while building it; the decision above stands.

**Languages in settings.** `languages: { default, others: [{ code, visible }] }` replaces the single `locale`.
Codes are a language with an optional region (`nl`, `en`, `de`, `nl-BE`); the code is also the URL prefix. The
default language is chosen when the site is set up: it cannot be changed once content exists (that would mean
swapping every stored text), so settings refuse it then.

**Which fields are translatable.** Each field type has a default (text, textarea, rich text and slug: yes; numbers,
dates, toggles, selects, relations, images, files and links: no), and a field can say `translatable: false` or
`true`. Groups and repeaters are structure: their members decide. Block props follow the same rule through the
block's field descriptors.

**Storage.**
- The default language stays in the existing columns. Sorting, filtering, unique constraints and foreign keys work
  as before, and a one-language site stores nothing extra.
- Every table with translatable columns (main, versions and repeater item tables) gets a `<table>_locales` table:
  `id`, `parent_id` (the row, cascading), `locale`, and one nullable column per translatable field, under the same
  name. One row per language that has any text; unique on (`parent_id`, `locale`). A translated slug is unique per
  language (unique on `locale`, slug).
- A blocks field keeps its tree, with the default language's text, in its jsonb column; the other languages' text is
  stored in the `_locales` column of the same name as `{ [blockId]: { [prop]: value } }`.
- Missing text is NULL and falls back to the default language.

**Reading and writing.**
- Entry reads take a `locale`; the answer is the entry in that language (fallbacks filled in) plus the paths that
  fell back, so the editor can warn.
- Writing in another language changes only translatable fields; the structure (repeater items, blocks, relations,
  images) is edited in the default language.
- Required fields are enforced for the default language only; other languages fall back.
- Publishing snapshots every language together (the `_locales` rows of the version).


### On the site (October 2026)
- **Paths.** The default language lives at `/<slug>`, and every visible other language at `/<code>/<slug>`. The
  home page is `/` and `/<code>`.
- **Slugs.** A page's slug in a language is its translated slug, or the default slug when it has none. When a
  fallback slug collides with another page's translated slug, the translated one wins, and the other page is left
  out of that language.
- **Hidden languages.** Pages in a hidden language are not public, but preview links can show them.
- **Search engines.** Every page carries `hreflang` alternates (with `x-default`) and `<html lang>`. The sitemap lists
  every language.
- **Alt text.** Media alt text comes in the page's language, falling back to the default.
