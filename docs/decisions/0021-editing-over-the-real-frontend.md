# 0021 — Editing over the real frontend

**Status: Accepted** (27 October 2026). The website editor plan's step C1 (canvas and transport), reserved as old 0066
"Editing over the real frontend" and never written until now. Dimitri chose the approach on 27 October 2026: the edit
route renders with the new renderer before C9, its renders come from the frontend's own server, and the old blocks
render on it as code components, pulled forward from C5.

*Amended* on 11 November 2026 (UI review, Dimitri's choice of 11 November 2026): the canvas sends `contextmenu { id, x, y }` for a right-click on a node (and for the menu key or Shift+F10, at the element's corner), the node chosen as a click chooses it and the point in the canvas's viewport; the editor selects it and opens its element menu there, the same menu as the structure panel's. Shift and a right-click on no node keep the browser's own menu. Additive, so the protocol stays version 2; checked like every message (origin, window, schema).

*Amended* on 7 November 2026 (the website editor's engine moves out of core, step 7; Dimitri, 7 November 2026): the canvas protocol leaves core for the editor's side, `@shadestack/tree/canvas` (`packages/tree/src/canvas.ts`), its node ids the tree's own `NodeId`; core keeps preview tokens and links. `@shadestack/client/canvas` imports it from there (the tree is the client's optional peer), and the plugin SDK no longer gives its names. The tree already depends on zod, which the protocol's schemas use, so no package gained a dependency. Step 5's note below is superseded.

*Amended* on 7 November 2026 (the website editor's engine moves out of core, step 5; Dimitri, 7 November 2026): the canvas protocol stays core's (`shade/features/preview/shared/canvas.ts`), with its node ids written there as the tree's `NodeId` takes them (1 to 64 url-safe characters, no member of `Object.prototype`), so core's protocol needs no tree package; a test in `@shadestack/client` holds the two equal, and the tree's operations check every id again as the canvas applies them. The canvas (`@shadestack/client/canvas`) needs `@shadestack/tree` and `@shadestack/interactions`, the client's optional peers ([0017](0017-frontends-and-the-rendering-core.md)).

*Amended* on 30 October 2026 (docs cleanup, Dimitri, 30 October 2026): *Revisit when* no longer lists C3's `styles` message (done since C3b) and the starter components replacing the blocks' code components (done in C5b); code components' typed properties stay open.

*Amended* on 27 October 2026 (editor plan C2): the editor changes the tree. The structure panel adds, moves, copies, pastes, duplicates and removes blocks with undo and redo, each change sent to the canvas as a patch (point 2), and Save makes a new draft with the page's `baseVersionId`, refused when someone saved meanwhile. A plugin's compiled screen changes blocks through the admin host's `useBlockOperations`, on the admin's block registry; pasted blocks get new ids and are checked as any insert (`pasteBlockNodes`). Blocks only, until C4 and C5.

*Amended* on 28 October 2026 (editor plan C3, Dimitri, 28 October 2026): pages are built from HTML elements, not blocks. The structure panel works on elements and text with the tree's own operations (`insertNode`, `moveNode`, `duplicateNode`, `updateNode`), checked by its nesting rules; the element picker adds them (inside the selected element when it may hold them, else after it), and the settings panel changes an element's tag, its attributes as its tag allows them and a text's words, per language, each change an `update` patch. The canvas renders the page's tree without code components, and the live site, its preview and its 404 page render on the same renderer (point 9's C9 move, pulled forward for the pages): the canvas shows what the live site does.

*Amended* on 28 October 2026 (editor plan C3, the style panel, [0015](0015-styles-and-interactions.md)): the protocol
gains `styles`, the CSS the editor compiled from its unsaved styles, which the canvas puts in the page's
`<style data-shade-styles>` as text (never holding `<`); in edit mode every element carries its `data-shade-style` key,
so local styles apply before they are saved. One undo history holds the tree and the styles, and Save saves the page,
then the styles. The editor takes the whole window (Dimitri, 28 October 2026): a full-screen page without the admin's
sidebar, with its own header and a way back to the pages ([0009](0009-the-sdk-contract-and-where-plugins-appear.md)).

*Amended* on 29 October 2026 (editor plan C8): the protocol gains `marks`, nodes to outline besides the selection (at
most 200; what a version changed). The editor's History shows a version on the canvas instead of the draft, sent as
a `tree`, and nothing changes meanwhile.

*Amended* on 29 October 2026 (editor plan C7, [0015](0015-styles-and-interactions.md)): the protocol gains `play`, the
interactions the editor previews (`PageInteractions`, read again by the runtime; `null` stops them). The canvas plays
them on the elements edit mode marks, and stops them before the next render swaps the page.

*Amended* on 29 October 2026 (editor plan C9, Dimitri, 28 October 2026: "remove now, rebuild next" and the theme on the canvas): the preview bridge version 1 is removed, with the old visual editor's blocks. The canvas protocol (version 2) is the only one; the theme screen uses it too, with the `styles` message ([0013](0013-website-editing-is-an-official-plugin.md)). Code components are a frontend's own components by name; the old blocks no longer stand in as code components.

*Amended* on 30 October 2026 (the site's header and footer as trees): the editor opens a header or footer at `/plugins/website/parts/<id>/edit`; its canvas shows it alone on the page that hosts it (the token's subject `part:<id>`, `PublishedPage.part` its tree id), as a component's does. The page's own canvas shows the page without them. A header or footer has no animations yet.

*Amended* on 31 October 2026 (the account page as islands, layout plan step 2): the account pages are pages of the site built from the account starters; with the header and footer, every part of SHADE's site that was hand-written now renders on the new renderer, except the page shell, previews and the canvas, which stay code.

*Amended* on 7 November 2026 (the canvas without `'unsafe-inline'` styles, Dimitri, 7 November 2026; [0017](0017-frontends-and-the-rendering-core.md)): the canvas puts the editor's `styles` into a constructed style sheet (`CSSStyleSheet` with `replaceSync`, in `document.adoptedStyleSheets`) instead of the text of `<style data-shade-styles>`, and its outlines' CSS into another, so the preview's Content-Security-Policy needs no `'unsafe-inline'` styles. The first paint keeps the server's `<style data-shade-styles>` (allowed by its hash); the first `styles` message removes it once the adopted sheet holds the styles. An adopted sheet comes after the page's own, so the editor's styles and the Theme screen's unsaved tokens come after the saved theme.

## Context
The editor plan (`shade-workspace: plans/website-editor-plan-2026-10-18.md`) edits pages over the real frontend: the site's own code
renders the draft inside an iframe in the admin, with every element marked by its node, and the admin owns the tree and
sends it changes. Storyblok, Payload, Sanity and Builder.io work this way. A preview built in the admin instead would
show something other than the site, in another framework than the site's.

What was there before C1:
- The rendering core's edit mode marks every element with `data-shade-node` (and `data-shade-instance` inside a
  component), and nothing else changes ([0017](0017-frontends-and-the-rendering-core.md)).
- Preview tokens per plugin, the site's `/preview` route and a bridge (`postMessage`, version 1) for the old visual
  editor, which addressed blocks by id and sent the whole block tree on every change
  ([0013](0013-website-editing-is-an-official-plugin.md)). The old editor is gone; the theme and layout screens still
  use version 1.
- Pages are node trees, but every stored page is made of the old blocks: component nodes naming a block type
  ([0014](0014-pages-are-a-typed-node-tree.md)). The new renderer knew only the library's components, filled by C5's
  starter components, so it rendered those pages as nothing.
- The site and the content API still read the block view, until C9.

## Decision
1. **The canvas is the frontend's edit route.** A frontend that supports the editor has an edit route
   (`/preview/canvas?token=…` on SHADE's site) that reads the draft with a preview token (the website plugin's read
   model `/api/v1/content/website/canvas`: the page as `/preview` gives it, plus its stored node tree) and renders it
   with `@shadestack/render` in edit mode, inside the site's own layout. The website plugin links to it
   (`POST /api/plugins/website/pages/:id/canvas`, same rules as a preview link). The public pages stay on the old
   blocks until C9, so for now the canvas can differ from the live site in small ways; no client is live.
2. **The admin owns the tree; the frontend's server renders it.** The editor sends the whole draft once, then each
   change as tree operations (`insert`, `move`, `remove`, `update`; never one that makes new ids, so both sides end up
   with the same tree) on the revision the canvas has. The canvas applies them to its copy with `@shadestack/tree`'s
   operations, has its own server render the copy (`POST` to its render route, one at a time, the newest change
   winning), and swaps in the top-level nodes that changed. A patch on another revision, or one the tree's
   operations refuse, makes the canvas ask for the whole tree (`resync`). Rendering on the server keeps one way
   for every framework, with the same sanitising and data as the live site. What needs no render (the colour mode,
   a breakpoint's width) changes in the browser at once.
3. **The canvas protocol is version 2 of the preview bridge** (`@shadestack/tree/canvas`; core's, in the plugin SDK's
   shared entry, until 7 November 2026): `tree`, `patch`, `select`, `hover`, `scroll-to`, `mode` and `token` from the admin;
   `ready`, `select`, `hover`, `rendered`, `resync` and `error` from the canvas. Nodes are addressed by id, with the
   component instances around them. A click in the canvas selects the outermost component instance around the
   element, else its node; inside the canvas nothing navigates or submits. The origin rules are version 1's.
4. **Code components.** A frontend registers components in its own code by name (`codeComponents` for `resolvePage`,
   the components themselves for the package's `ShadeTree`). An instance naming one resolves to a `code` node: its
   properties now (a binding evaluated), its slots' content resolved like the rest, and in edit mode a `shade-code`
   wrapper with its markers (`display: contents`); the package renders the frontend's component there. Code
   components render on the server only: never in an island or a part that changes in the browser. A name both the
   library and the frontend give is refused. They take no classes. Their properties are plain data until C5 gives
   them typed properties ([0014](0014-pages-are-a-typed-node-tree.md)'s component interface). All four packages
   render them, held to the conformance suite's fixtures.
5. **The old blocks are code components until C9.** `@shadestack/astro`'s `blockCode` makes every block type SHADE's
   components know (and every block built from them) a code component that renders its block with `BlockRenderer`,
   with its child blocks and the page's data and forms. In edit mode the renderer marks the block, and `BlockRenderer`
   marks the blocks inside (`data-shade-node` instead of `data-block-id`). C9 replaces them with starter components.
   Since C9 (29 October 2026) the old blocks are gone, with `blockCode` and `BlockRenderer`.
6. **The editor in the admin** is the website plugin's page `/plugins/website/pages/:id/edit`, opened from a panel
   beside the page's form: the canvas at full width or at each of the site's breakpoints, the colour modes when the
   site's variables have a dark one, and a bar with the selected node and the nodes it stands in. In C1 it shows and
   selects; editing comes with C2.
7. **Any framework.** `@shadestack/client/canvas` holds the framework-free parts: `connectCanvas` for the browser,
   `readCanvasRequest` and `canvasHeaders` for the render route. SHADE's site is the first frontend with an edit
   route; another framework adds the same two routes with its own renderer.

## Rejected alternatives
- **Rendering the canvas in the browser.** Each framework's code components and data would have to run in the browser
  too, the sanitising and the data sources would run on a second path, and server islands could not render.
- **Keeping the canvas on the old block renderer until C5.** Cheaper now, but C2 to C4 would work on blocks and the move
  to the new renderer would come later anyway (Dimitri, 27 October 2026).
- **Sending the whole tree on every change.** Simple, but the cost grows with the page, and patches are what C2's
  undo, redo and later multiplayer work with. The whole tree is sent once and on `resync`.
- **Code components as library components with a `code` flag.** The library is data the plugin stores; code lives
  in the frontend's repository and goes through git and review (editor plan rule 1).

## Threat model
| Threat | Defence | Proven by |
| --- | --- | --- |
| Another site framing a draft, or sending the canvas messages | The edit route answers with `frame-ancestors` for the admin only; the canvas takes messages only from the admin's origin and `window.parent`, the admin only from the site's origin and the iframe | `plugins/website/e2e/site/canvas.spec.ts`: "is framed only by the admin, never cached, and renders only for its own page"; `packages/client/test/canvas.test.ts`: "is never cached or indexed, and only the admin may frame the edit route" |
| A message of another shape or version acted on | Every message parsed with its strict schema; ids and modes by their patterns | `canvas.test.ts`: "takes only messages of its own version and shape, from either side" |
| A patch putting something the tree forbids into the canvas | The tree's operations check every node they are given; the renderer reads the tree with its schema again on the server and checks what it renders as for any page | `canvas.test.ts`: "asks for the whole tree for a patch on another revision, before any tree, or one the tree's operations refuse"; the render's own tests ([0017](0017-frontends-and-the-rendering-core.md)) |
| Another page or site using the render route | Same host only, at most 2 MB, a token this plugin signed for that page | `canvas.test.ts`: "refuses another method, another origin, a body too large and one that isn't a draft"; `canvas.spec.ts`: "is framed only by the admin, never cached, and renders only for its own page" |
| A draft cached or indexed | `no-store` and `noindex` on the edit route and its renders | `canvas.spec.ts`: "is framed only by the admin, never cached, and renders only for its own page" |
| A code component sending the visitor's data or running in the browser | Code components only outside islands and live parts | `packages/render/test/resolve.test.ts`: "refuses one in an island or a loop that changes in the browser, since the frontend renders it on the server" |
| A renderer writing a code component's properties unescaped | Each package renders through its framework; the conformance suite holds all four to the same escaped output | `packages/render/src/conformance/fixtures.ts`: "code components", "code components in edit mode" |
| A link or form in the canvas taking the editor away or sending something | Clicks and submits are stopped inside the canvas | `canvas.spec.ts`: "outlines the node the editor selects, shows its colour mode, and selects on click without following links" |

## Consequences
- `@shadestack/render` gains the `code` node and `codeComponents`; the four packages gain `code` on `ShadeTree`, and
  `@shadestack/astro` `ShadeNodes`, `blockCode` and `resolvePage` from its tree entry.
- `@shadestack/client` gains `@shadestack/client/canvas` and depends on `@shadestack/tree`.
- The plugin SDK's shared entry gains the canvas protocol's names (0.1.0, decision 0009).
- The SDK client gains `canvas(token)`; the website plugin gains the read model `/canvas`, the canvas link and the
  editor page with its panel; SHADE's site gains `/preview/canvas` and `/preview/canvas/render`.
- Media added to a draft show on the canvas once the draft is saved (the read model resolves the saved version's).

## Revisit when
- A frontend's code components need typed properties, as the component library's have had since C5.
- A frontend in another framework wants the canvas: its package gets the routes' helpers next to `readCanvasRequest`.
