# 0008 — No separate Globals: the layout is edited in the visual builder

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

## Revisit when
- A site needs layout content that varies per page section (e.g. several menus): then it becomes regular
  collections or blocks, not more singletons.
