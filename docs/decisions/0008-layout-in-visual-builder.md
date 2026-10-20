# 0008 — No separate Globals: the layout is edited in the visual builder

**Status: Accepted, amended by [0059](0059-website-editing-is-an-official-plugin.md)**

**Amended by** [0059](0059-website-editing-is-an-official-plugin.md): the header and footer are the website plugin's navigation and footer entries, edited as entries until the new editor (editor plan) edits them; the layout's live preview editor went with the old visual editor.

## Decision
There is no "Globals" concept in the admin any more. The header navigation and the footer are the site
*layout*: the built-in singleton collections `navigation` and `footer`, edited around the page in the visual
builder (stage 3) and saved through the collection service with `collections.navigation.*` /
`collections.footer.*`. The theme follows the same direction: it becomes a full-page editor in the visual
builder with its own preview controls.

What was removed: the `/globals` screens, `/api/globals/*`, the globals service and the `globals.*` actions.
What stays: the tables, their version history, and the public shapes `NavigationContent` / `FooterContent`
(read with `getPublishedLayout`, permission `pages.read`).

## Reasons
- Editors see the header and footer on every page; editing them in place is clearer than a separate form.
- A second save/publish flow (with its own API shape and permissions) duplicated what the collection service
  already does for every singleton.

## Consequences
- Until the visual builder exists, the layout can be edited with the generic entry editor at
  `/collections/navigation/singleton` and `/collections/footer/singleton`.
- The AI role cannot edit the layout (it never could publish it; now it cannot draft it either).
- The stricter public-schema check that the globals service ran before publishing is gone; the collection
  definitions must keep matching `NavigationContent` / `FooterContent`.
- Open for stage 3: whether layout changes publish together with the page being edited or separately.

## Update (October 2026): live preview
The header and footer editors (`/collections/navigation/singleton`, `/collections/footer/singleton`) now sit next to
a live preview of the site's home page in the language being edited. Every change (debounced 300 ms) is sent over
the preview bridge (message `layout`); the site renders the unsaved header or footer on the server
(`POST /preview/layout`, same signed preview token as `/preview`) and swaps it in. This settles the open point:
**layout changes are saved and published on their own**, with the editor's own *Save draft* / *Publish*, not with a
page. The form stays the generic entry editor; editing by clicking in the preview was not built, since the form
already shows every field and the preview shows the result at once.

## Revisit when
- A site needs layout content that varies per page section (e.g. several menus): then it becomes regular
  collections or blocks, not more singletons.
