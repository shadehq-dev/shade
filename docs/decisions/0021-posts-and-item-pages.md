# 0021 — Posts, and how item pages work

**Status: Accepted, amended by [0059](0059-website-editing-is-an-official-plugin.md)**

**Amended by** [0059](0059-website-editing-is-an-official-plugin.md): posts and item pages are the website plugin's (`website-posts`, item templates on its pages); core keeps item paths through the paths registry, for any collection with item pages.

## Context
Item templates (0013) need a public collection whose items get their own page. The only one planned was
commerce's products, and commerce waits for payments. Most client sites need news or a blog anyway, so
Dimitri chose a built-in posts collection to build item pages on (October 2026).

## Decision
- **A built-in `posts` collection**: title, slug, date, summary, image, text, and SEO (title, description,
  hidden from search engines). Every instance has it; a site without news simply leaves it empty.
- **Collections opt in with `itemPages: true`** (needs a slug field and `publicApi`). Plugins do the same for
  theirs (products).
- **The template is a page.** A page becomes the template for a collection in its page settings. It is a template
  for one collection, with an *address for the items*, translated like a slug: `nieuws` gives
  `/nieuws/<item slug>`, and in English `/en/news/<item slug>`.
  - One template per collection.
  - The template page itself is not on the site, so a normal page can live at `/nieuws` (the news overview).
  - A page at the same path as an item wins.
- **Blocks on a template show the item's fields** through bindings, as inside a List. Blocks inside a List on
  the template keep their bindings to the List's own items.
- **Rendered by the CMS, not the site.** The public read model builds an item page from the template with the item's values filled in.
  - It lists item pages with the pages, so the site's routes, sitemap and search need nothing new.
  - Its SEO comes from the item: its SEO group if it has one, otherwise its title, first long text (description) and first image.
- Items from a collection with a template carry their page's `path` in data sources, so Cards link to them.

## Consequences
- Products (commerce) get pages the same way once the plugin joins the catalog.
- When an item's slug or its template's address changes, the old address redirects (0012, moved addresses).
- The template's preview shows the newest published item.
