# 0021 — Editing over the real frontend

**Status: Accepted** (27 October 2026). Built, except the canvas routes' helpers for frameworks other than Astro
(point 7). The website editor plan's step C1 (canvas and transport), reserved as old 0066 "Editing over the real
frontend".

## Context
The editor plan (`shade-workspace: plans/website-editor-plan-2026-10-18.md`) edits pages over the real frontend: the
site's own code renders the draft inside an iframe in the admin, with every element marked by its node, and the admin
owns the tree and sends it changes. Storyblok, Payload, Sanity and Builder.io work this way. A preview built in the
admin instead would show something other than the site, in another framework than the site's.

What was there before C1:
- The rendering core's edit mode marks every element with `data-shade-node` (and `data-shade-instance` inside a
  component), and nothing else changes ([0017](0017-frontends-and-the-rendering-core.md)).
- Preview tokens per plugin, the site's `/preview` route and a bridge (`postMessage`, version 1) for the old visual
  editor, which addressed blocks by id and sent the whole block tree on every change
  ([0013](0013-website-editing-is-an-official-plugin.md)).
- Pages were node trees, but every stored page was made of the old blocks: component nodes naming a block type
  ([0014](0014-pages-are-a-typed-node-tree.md)). The new renderer knew only the library's components, so it rendered
  those pages as nothing. The site and the content API still read the block view.

Dimitri chose the approach on 27 October 2026: the edit route renders with the new renderer before the rest of the site
moved to it, its renders come from the frontend's own server, and the old blocks rendered on it as code components
until they were gone. Since C9 (29 October 2026) the blocks, the old visual editor and bridge version 1 are gone, and
the live site, its preview and the canvas render on the same renderer. Since 31 October 2026 every part of SHADE's site
that was hand-written (the header, the footer, the account pages) renders on it too, except the page shell, previews and
the canvas, which stay code.

## Decision
1. **The canvas is the frontend's edit route.** A frontend that supports the editor has an edit route
   (`/preview/canvas?token=…` on SHADE's site) that reads the draft with a preview token (the website plugin's read
   model `/api/v1/content/website/canvas`: the page as `/preview` gives it, plus its stored node tree) and renders it
   with `@shadestack/render` in edit mode, inside the site's own layout. The live site renders on the same renderer, so
   the canvas shows what the live site does. The website plugin links to it (`POST /api/plugins/website/pages/:id/canvas`,
   and for a component or a header or footer `/components/:name/canvas` and `/parts/:id/canvas`; same rules as a
   preview link). A page's canvas shows the page without its header and footer. A component's, or a header's or
   footer's, shows it alone on the page that hosts it (the token's subject `part:<id>`, `PublishedPage.part` its tree
   id).
2. **The admin owns the tree; the frontend's server renders it.** The editor sends the whole draft once, then each
   change as tree operations (`insert`, `move`, `remove`, `update`; never one that makes new ids, so both sides end up
   with the same tree) on the revision the canvas has. The canvas applies them to its copy with `@shadestack/tree`'s
   operations, has its own server render the copy (`POST` to its render route, one at a time, the newest change
   winning), and swaps in the top-level nodes that changed. A patch on another revision, or one the tree's operations
   refuse, makes the canvas ask for the whole tree (`resync`). Rendering on the server keeps one way for every
   framework, with the same sanitising and data as the live site. What needs no render (the colour mode, a
   breakpoint's width) changes in the browser at once.
3. **The canvas protocol is version 2 of the preview bridge**, the editor's side of the code: `@shadestack/tree/canvas`
   (`packages/tree/src/canvas.ts`), its node ids the tree's own `NodeId`. Core keeps only preview tokens and links;
   `@shadestack/client/canvas` imports the protocol from the tree (the client's optional peer), and the plugin SDK gives
   none of its names. Version 1 went with the old visual editor; version 2 is the only one, and the Theme screen uses
   it too ([0013](0013-website-editing-is-an-official-plugin.md) point 5).
   - From the admin: `tree`, `patch`, `select`, `hover`, `scroll-to`, `mode`, `token`, `styles` (the CSS the editor
     compiled from its unsaved styles, never holding `<`), `play` (the interactions the editor previews,
     `PageInteractions`, read again by the runtime; `null` stops them) and `marks` (nodes to outline besides the
     selection, at most 200: what a version changed).
   - From the canvas: `ready`, `select`, `hover`, `contextmenu`, `rendered`, `resync` and `error`.
   - Nodes are addressed by id, with the component instances around them. A click in the canvas selects the outermost
     component instance around the element, else its node; inside the canvas nothing navigates or submits. A
     right-click on a node (or the menu key or Shift+F10, at the element's corner) sends `contextmenu { id, x, y }`,
     the node chosen as a click chooses it and the point in the canvas's viewport; the editor selects it and opens its
     element menu there, the same menu as the structure panel's. Shift and a right-click on no node keep the browser's
     own menu.
   - The origin rules, on both sides: an explicit `targetOrigin`, never `'*'`; a message is taken only from the
     expected origin and window (the canvas: `window.parent`; the admin: the iframe's `contentWindow`); every message
     is parsed with its strict schema and dropped when it fails; outside an iframe the canvas stays inert. A message
     added within version 2 is additive and checked like every other.
   - The canvas puts the editor's `styles` into a constructed style sheet (`CSSStyleSheet` with `replaceSync`, in
     `document.adoptedStyleSheets`), and its outlines' CSS into another, so the preview's Content-Security-Policy needs
     no `'unsafe-inline'` styles ([0017](0017-frontends-and-the-rendering-core.md)). The first paint keeps the server's
     `<style data-shade-styles>` (allowed by its hash); the first `styles` message removes it once the adopted sheet
     holds the styles. An adopted sheet comes after the page's own, so the editor's styles and the Theme screen's
     unsaved tokens come after the saved theme. In edit mode every element carries its `data-shade-style` key, so
     local styles apply before they are saved.
   - The canvas plays `play`'s interactions on the elements edit mode marks, and stops them before the next render
     swaps the page.
4. **Code components.** A frontend registers components in its own code by name (`codeComponents` for `resolvePage`,
   the components themselves for the package's `ShadeTree`). An instance naming one resolves to a `code` node: its
   properties now (a binding evaluated), its slots' content resolved like the rest, and in edit mode a `shade-code`
   wrapper with its markers (`display: contents`); the package renders the frontend's component there. Code components
   render on the server only: never in an island or a part that changes in the browser. A name both the library and the
   frontend give is refused. They take no classes. Their properties are plain data
   ([0014](0014-pages-are-a-typed-node-tree.md)'s component interface). All four packages render them, held to the
   conformance suite's fixtures.
5. **No stand-ins for the old blocks.** Until C9 the old blocks rendered on the canvas as code components
   (`@shadestack/astro`'s `blockCode` and `BlockRenderer`). C9 (29 October 2026) removed them, and starter components
   took their place; code components are only a frontend's own components.
6. **The editor in the admin** is the website plugin's full-screen page: `/plugins/website/pages/:id/edit` for a page,
   `/plugins/website/components/:name/edit` for a component and `/plugins/website/parts/:id/edit` for a header or
   footer, opened from a panel beside the page's form. It takes the whole window (Dimitri, 28 October 2026), without the
   admin's sidebar, with its own header and a way back ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).
   - The canvas at full width or at each of the site's breakpoints, the colour modes when the site's variables have a
     dark one, and a bar with the selected node and the nodes it stands in.
   - The structure panel works on elements and text with the tree's own operations (`insertNode`, `moveNode`,
     `duplicateNode`, `updateNode`), checked by its nesting rules: it adds, moves, copies, pastes, duplicates and
     removes nodes, each change sent to the canvas as a patch (point 2). Pasted nodes get new ids and are checked as
     any insert. The element picker adds elements (inside the selected element when it may hold them, else after it).
     The settings panel changes an element's tag, its attributes as its tag allows them and a text's words, per
     language, each change an `update` patch.
   - One undo history holds the tree and the styles. Save makes a new draft with the page's `baseVersionId`, refused
     when someone saved meanwhile, then saves the styles.
   - The editor's History shows a version on the canvas instead of the draft, sent as a `tree`, outlining what it
     changed (`marks`); nothing changes meanwhile.
7. **Any framework.** `@shadestack/client/canvas` (`packages/client/src/canvas.ts`) holds the framework-free parts:
   `connectCanvas` for the browser, `readCanvasRequest` and `canvasHeaders` for the render route. SHADE's Astro site is
   the only frontend with the canvas routes (`site/src/pages/preview/canvas.astro` and `canvas/render.astro`). (to be
   built) The Next, Nuxt and SvelteKit packages give no canvas routes yet: another framework adds the same two routes
   with its own renderer, and its package gets the routes' helpers next to `readCanvasRequest`.

## Rejected alternatives
- **Rendering the canvas in the browser.** Each framework's code components and data would have to run in the browser
  too, the sanitising and the data sources would run on a second path, and server islands could not render.
- **Keeping the canvas on the old block renderer until C5.** Cheaper then, but C2 to C4 would have worked on blocks and
  the move to the new renderer would have come later anyway (Dimitri, 27 October 2026).
- **Sending the whole tree on every change.** Simple, but the cost grows with the page, and patches are what undo, redo
  and later multiplayer work with. The whole tree is sent once and on `resync`.
- **Code components as library components with a `code` flag.** The library is data the plugin stores; code lives in
  the frontend's repository and goes through git and review (editor plan rule 1).
- **The canvas protocol in core** (the step 5 plan of 7 November 2026, `shade/features/preview/shared/canvas.ts`, its
  node ids copied from the tree's): core would keep a part of the editor. It moved to `@shadestack/tree` instead, which
  already depends on zod, so no package gained a dependency.

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Another site framing a draft, or sending the canvas messages | The edit route answers with `frame-ancestors` for the admin only; the canvas takes messages only from the admin's origin and `window.parent`, the admin only from the site's origin and the iframe | `plugins/website/e2e/site/canvas.spec.ts`: "is framed only by the admin, never cached, and renders only for its own page"; `packages/client/test/canvas.test.ts`: "is never cached or indexed, and only the admin may frame the edit route" |
| A message of another shape or version acted on | Every message parsed with its strict schema; ids and modes by their patterns | `packages/client/test/canvas.test.ts`: "takes only messages of its own version and shape, from either side" |
| A patch putting something the tree forbids into the canvas | The tree's operations check every node they are given; the renderer reads the tree with its schema again on the server and checks what it renders as for any page | `packages/client/test/canvas.test.ts`: "asks for the whole tree for a patch on another revision, before any tree, or one the tree's operations refuse"; the render's own tests ([0017](0017-frontends-and-the-rendering-core.md)) |
| Another page or site using the render route | Same host only, at most 2 MB, a token this plugin signed for that page | `packages/client/test/canvas.test.ts`: "refuses another method, another origin, a body too large and one that isn't a draft"; `plugins/website/e2e/site/canvas.spec.ts`: "is framed only by the admin, never cached, and renders only for its own page" |
| A draft cached or indexed | `no-store` and `noindex` on the edit route and its renders | `plugins/website/e2e/site/canvas.spec.ts`: "is framed only by the admin, never cached, and renders only for its own page" |
| A code component sending the visitor's data or running in the browser | Code components only outside islands and live parts | `packages/render/test/resolve.test.ts`: "refuses one in an island or a loop that changes in the browser, since the frontend renders it on the server" |
| A renderer writing a code component's properties unescaped | Each package renders through its framework; the conformance suite holds all four to the same escaped output | `packages/render/src/conformance/fixtures.ts`: "code components", "code components in edit mode" |
| A link or form in the canvas taking the editor away or sending something | Clicks and submits are stopped inside the canvas | `plugins/website/e2e/site/canvas.spec.ts`: "outlines the node the editor selects, shows its colour mode, and selects on click without following links" |
| The editor's unsaved styles needing `'unsafe-inline'` in the preview's policy | The canvas adopts constructed style sheets; the server's first `<style>` is allowed by its hash | `plugins/website/e2e/site/canvas.spec.ts`: "shows the styles the editor and the theme screen send, in place of what the last publish compiled, without inline styles or eval" |

## Consequences
- `@shadestack/render` has the `code` node and `codeComponents`; the four packages have `code` on `ShadeTree`, and
  `@shadestack/astro` `ShadeNodes` and `resolvePage` from its tree entry.
- `@shadestack/client` has `@shadestack/client/canvas`, with `@shadestack/tree` and `@shadestack/interactions` as
  optional peers ([0017](0017-frontends-and-the-rendering-core.md)).
- The site client has `canvas(token)`; the website plugin has the read model `/canvas`, the canvas links and the
  editor pages with their panel; SHADE's site has `/preview/canvas` and `/preview/canvas/render`.
- Media added to a draft show on the canvas once the draft is saved (the read model resolves the saved version's).

## Revisit when
- A frontend's code components need typed properties, as the component library's have had since C5.
- A frontend in another framework wants the canvas (point 7).

## History
- 27 October 2026: accepted and built (C1).
- 27 October 2026: the editor changes the tree: the structure panel, patches to the canvas, undo and redo, and Save
  with `baseVersionId` (C2, on blocks then).
- 28 October 2026: pages are built from HTML elements, not blocks; the element picker and the settings panel; the live
  site, its preview and its 404 page render on the new renderer (C3).
- 28 October 2026: the `styles` message and the full-screen editor (C3, the style panel).
- 29 October 2026: the `marks` message and versions on the canvas (C8); the `play` message (C7).
- 29 October 2026: bridge version 1, the old visual editor and the old blocks as code components removed (C9, point 5);
  the Theme screen uses the canvas.
- 30 October 2026: headers and footers open in the editor and show alone on their canvas; *Revisit when* no longer
  lists the `styles` message and the starter components, both done.
- 31 October 2026: the account pages render on the new renderer.
- 7 November 2026: the canvas adopts constructed style sheets, so the preview needs no `'unsafe-inline'` styles.
- 7 November 2026 (the website editor's engine moves out of core, step 7): the canvas protocol moved to
  `@shadestack/tree/canvas`; step 5's plan to keep it in core was dropped.
- 11 November 2026: the `contextmenu` message (UI review).
- 13 November 2026: statuses and paths checked against the code.
