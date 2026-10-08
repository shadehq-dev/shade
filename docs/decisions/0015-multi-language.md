# 0015 — Multi-language is part of the base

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
