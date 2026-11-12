# 0015 — Styles and interactions are typed data, compiled once

**Status: Accepted** (21 October 2026; written 20 October 2026, names revised 21 October 2026). Consolidates the old records 0062 (styles and the
CSS compiler, with old 0065's amendment), old 0064 (the interactions runtime, with its settled questions), what still
holds of old 0018 (layered design) and old 0019's WCAG criteria for motion, and the website editor plan's steps B3 and
B5.

*Amended* on 11 November 2026 (UI review 6a, from the site design check: a sticky bar covered the targets of a page's anchors): the scrolling group gains `scroll-margin-top`/`-right`/`-bottom`/`-left`, lengths only (no percentages, no keywords; negative allowed, as CSS has them), on the element an anchor leads to.

*Amended* on 7 November 2026 (the website editor's engine moves out of core, step 7; Dimitri, 7 November 2026): `DEFAULT_THEME` leaves this package for the website plugin (its `shared/theme.ts`), so neither core nor the styles carry a theme of their own; the theme's CSS and variables (`themeToCss`, `themeVariables`…) stay here, for any theme given.

*Amended* on 7 November 2026 (the website editor's engine moves out of core, step 5; Dimitri, 7 November 2026): point 9's theme CSS (`themeToCssVariables`, `themeToCss`, `fontFacesCss`) moved from core into this package's `theme.ts`, with `DEFAULT_THEME`, the theme a new site starts with; the theme's schema is the website plugin's ([0013](0013-website-editing-is-an-official-plugin.md) point 5). The test comparing the variables with the theme's CSS is the package's own, and the packages' tests no longer read core's theme by path.

*Amended* on 7 November 2026 (Dimitri, 7 November 2026: more CSS properties, typed; no free CSS, point 3 stands): the allow-list gains `overflow-x` and `overflow-y`; `grid-template-areas` (a new kind, `areas`: rows of cells, each an area's name or empty, written `.`; names are lowercase letters, digits and dashes, never a CSS keyword such as `auto` or `span`, every row as long, and each name's cells one rectangle) and `grid-area` (`area`: one such name, or `auto`); a group of their own for columns, `column-count` (`auto`, 1–12), `column-width`, `column-rule-width`, `column-rule-style` and `column-rule-color` (the gap stays `column-gap`), and one for scrolling, `scroll-snap-type` (`none`, `x`, `y` or `both`, each alone or `mandatory` or `proximity`), `scroll-snap-align` and `scroll-padding-top`/`-right`/`-bottom`/`-left`; `text-shadow` (the `shadow` kind without spread or inset, a shadow variable's value held to that too); `transform-origin` (a position, as `object-position` takes it); `filter` and `backdrop-filter` (`filter`: 1–8 functions, `blur` with a length in px, rem or em, `brightness`, `contrast` and `saturate` with an amount 0–10 and `grayscale`, `invert`, `opacity` and `sepia` 0–1, where 1 is 100%, `hue-rotate` with an angle, `drop-shadow` with lengths and a colour or colour variable); `mix-blend-mode` (its sixteen keywords); and `clip-path` (`clip`: `inset()` with four sides and rounded corners, `circle()`, `ellipse()` with radii (a length, `closest-side` or `farthest-side`) and a centre, `polygon()` with 3–24 points, every length a length or a percentage). `text-wrap`, `text-underline-offset` and `text-decoration-thickness` were already on it. `transform` itself is not: `rotate`, `scale` and `translate` with `transform-origin` cover turning, growing and moving, and skew or perspective wait for a need. Two pairs now overlap, as CSS has them: `overflow` with `overflow-x`/`overflow-y`, and `grid-area` with `grid-column`/`grid-row`; the narrower comes later in the allow-list's order, so within one rule it wins. The output check's strings may hold a `.` (a grid's empty cell); nothing else changed in it. Looping keyframe animations are not added: the interactions (points 12–19) stay what runs motion, with point 15's limits: what starts by itself runs at most 5 seconds and nothing loops endlessly (WCAG 2.2.2).

*Amended* on 7 November 2026 (endless animations, Dimitri, 7 November 2026: a loading spinner, a marquee, a pulsing badge): a timing's `iterations` may be `'infinite'` (points 13, 15, 17). On `hover` the loop ends when the pointer and focus leave: the runtime cancels it, the element back to its styles, since an endless run has no end to play back from. On what starts by itself (`load`, `inView`, `action`) it is allowed only when **the same tree** has a pause control, the widget `shade:pause-motion` ([0017](0017-frontends-and-the-rendering-core.md)), standing where it always renders: at the top of the tree or inside plain elements, never in an If, an Each, an island, a component's slot, or a `details`, `dialog` or `hidden` element (`hasPauseControl`). The tree's own, not the page's trees together: interactions are validated a tree at a time when that tree is saved (point 15), and a header, footer or component a page shows with it changes on its own later, which would take the control away unchecked. The validator refuses an endless self-started interaction without one ("add "Pause animations" to this page (Add element → Interactive)"), and on `click` and `scrollProgress` always. The other steps of an endless timeline still end within 20 seconds, a repeat still takes at least 350 ms, and flashes are counted through the first minute (`ENDLESS_COUNTED_MS`), past every other step's end. An endless `action` can be played by a click in an island but never by its `load`, whose five seconds it would exceed. The runtime plays an endless self-started interaction only on a page that has a `shade-pause-motion` element (code `no-pause-control` otherwise), never under reduced motion whatever `reducedMotion` says (turning it on stops one, turning it off starts it as its trigger says), and has `pause(paused)`: pausing holds every endless animation (and those that start later) and finishes the others at their end state, so nothing is left half faded; resuming lets the held ones go on. `bootPageInteractions` follows the control's `shade:motion` event, and a runtime reads the visitor's kept choice (`shade-motion` in the browser's storage) when it starts, so the next page starts with its endless motion held and its other motion playing.

*Amended* on 29 October 2026 (editor plan C7, Dimitri, 29 October 2026: one step; a Motion tab on the element; presets with a from and a to state): interactions are built into the website editor and the site. The website plugin keeps a page's interactions by its id and a component's under `component-<name>` (`website_page_interactions`, `website_component_interactions`, migration 0004), each tree's checked with `validateTreeInteractions` against the tree and the site's styles when saved (`PUT /api/plugins/website/interactions/<tree id>`, `{ interactions, tree? }`: the editor sends its draft tree and saves them before the page, so an island may play one the same save adds). Saving them takes `website.styles.update` and a page's `website.pages.design` or a component's `website.components.manage` ([0022](0022-what-each-editor-role-may-change.md)). A page's save drops those naming nodes no version it shows has (as local styles, `shownNodeIds`); a component's update drops those naming nodes its tree lost; saving styles that remove a breakpoint or colour variable one uses is refused (`missingStyles`). Publishing a page keeps what `pageInteractions` makes of its interactions and its components' (`website_published_interactions`), which a published page carries as `interactions` (a preview's from the draft). The renderer marks their nodes (`resolvePage`'s `interactionNodes`; in edit mode every element), `@shadestack/astro`'s `ShadeTree` writes the JSON and starts the runtime after the islands mount, plays what an island's `playInteraction` asks for (with its tree and the element whose action ran) and starts again when an island replaces an animated element; a page without interactions loads no runtime. The editor's Motion tab adds one from a preset (fade in, slide up, slide in, grow, spin, blur in), edits its trigger, targets (picked in the structure panel), from and to states, timing, screens and reduced motion, and previews it on the canvas (the protocol's `play`). Timelines of several steps get no editor yet: the API and MCP make them. The Next, Nuxt and SvelteKit packages don't start the runtime yet, as they don't start islands.

*Amended* on 29 October 2026 (editor plan C6, Dimitri, 29 October 2026, [0022](0022-what-each-editor-role-may-change.md)): the `styles` lock covers a node's interactions too; there is no separate interactions lock. Styles and interactions are a designer's; the website plugin's styles save refuses a change to the own styles of a node with a `styles` lock for whoever isn't a designer.

*Amended* on 28 October 2026 (editor plan C5b, Dimitri, 28 October 2026): a starter component brings its elements' own styles, reading the theme's variables, and its variants' classes, named after it (`hero-split`) and added to the site's styles with it (a class the styles already have is kept as it is). Since an element's own styles beat its classes, what a variant changes is never in the outer element's own styles: the usual look is a default variant's class (`hero-centered`).

*Amended* on 28 October 2026 (editor plan C5a): a component's own nodes' local styles are kept under the tree id `component-<name>` (`TREE_ID` takes no `:`; component names have at most 54 characters so it fits), with the component, and removed with it. A variant adds its classes to the component's top elements.

*Amended* on 28 October 2026 (editor plan C3, the style panel): the website editor styles the selected element with
this model (Dimitri, 28 October 2026: two steps, the selected element first; the site's variables, breakpoints and
container queries get a screen of their own next). Styling a bare element sets its own (local) styles; picking one of
its classes styles every element with it; classes are made by typing a name (their id from it, never under `shade-` or
`site-`), renamed and taken off there. A change goes to the rule of the screen previewed (point 6's breakpoint), the
state and pseudo-element picked, or a container query; each allowed property has its control, and the dot beside it is
`originsOf`'s kind (point 7). The editor compiles the unsaved sheet with `compileStyles` and sends the canvas the CSS
([0021](0021-editing-over-the-real-frontend.md)); in edit mode every element carries its `data-shade-style` key so
unsaved local styles apply, and a published page names the nodes with local styles (`localStyles`) for the renderer
(point 8). A media library image's address in the styles may be http as well as https, as an image's in the tree
([0017](0017-frontends-and-the-rendering-core.md)): it comes from SHADE's configuration (`http://localhost:3000/uploads`
on a developer's machine); a `path` written in the styles stays a path on the site.

*Amended* on 28 October 2026 (editor plan C3c, Dimitri, 28 October 2026): the website plugin's Site styles screen
manages the starting point, breakpoints, container queries and variable collections. Removing what is still used is
refused, and the screen lists where it is used (validation refuses a sheet that names a breakpoint, container query or
variable it lacks anyway). The theme's collection is shown, changed on the Theme screen. Renaming a variable rewrites
every reference to it (Consequences). The starting point (`base`) switches only while no rule is set at a breakpoint;
saving refuses the switch otherwise, since it turns what every breakpoint means around.

## Context
The editor plan's research (`shade-workspace: plans/website-editor-plan-2026-10-18.md`) found that what makes Oxygen 6, Bricks, Webflow
and Webstudio feel developer-grade is real CSS: styling that starts from classes, controls that map 1:1 to CSS
properties, states, variables with light and dark modes, a breakpoint cascade, and indicators that show where each value
comes from. None of them offers container queries. The ones that let editors type CSS let them type anything a
stylesheet can do: load other files, close the `<style>` element, or (in old browsers) run script.

The same research found declarative interactions (a trigger, a target, a timeline) in Webflow (with GSAP) and Framer,
and none that respects reduced motion by default or keeps click effects reachable from the keyboard. Animation libraries
are large: GSAP alone is bigger than everything else a static SHADE page loads. Every browser SHADE supports has the Web
Animations API (`element.animate()`), individual transform properties (`translate`, `scale`, `rotate`) and
`IntersectionObserver`.

The node tree ([0014](0014-pages-are-a-typed-node-tree.md)) gives every element a list of class ids and every node an id
unique within its tree, and keeps styles and interactions outside the tree. Before this, the theme (old 0018) was a set
of tokens turned into CSS variables that the 17 old blocks read, with the client's own CSS on top.

What changed from the old records:
- Old 0018's "theme first, client CSS on top" became "variables first, classes on top" (old 0062). The theme's tokens
  are the default variables. The website plugin's Custom CSS field went with the blocks in editor plan C3
  ([0013](0013-website-editing-is-an-official-plugin.md)); the style panel takes its place.
- Old 0064's "Settled questions" were open until it was accepted; they are decided and stated as decisions here. Its
  "still open" note on running the workspace checks before merging was a step of that work, done, and is left out.
- Package names are `@shadestack/…` ([0020](0020-releases-licence-and-names.md)).
- The packages are built. Storing interactions in the website plugin, and the renderers writing and loading them, are
  not: they are marked "to be built" below. Storing styles is built
  ([0013](0013-website-editing-is-an-official-plugin.md)).
- **Names** (Dimitri, 21 October 2026; the glossary is shade-docs `content/3.developers/0.glossary.md`): a person who
  works in the admin is a team member (was "editor"; "the editor" here is the website editor). Where code still uses an
  old name it is renamed by the naming pull requests ([0004](0004-the-code-and-the-api.md) point 18).

## Decision
### Styles (`@shadestack/styles`)
1. **A framework-free package, `@shadestack/styles`** (`packages/styles`), with no dependencies at all. It knows nothing
   of core, the database, a framework or the tree's code: it reads class ids and node ids as strings in the tree's
   patterns, so renderers, the editor and core can all use it. Styles are kept apart from the tree, keyed by class id
   and node id, the way Webstudio keeps style sources apart from instances.
2. **The model** (`StyleSheet`, version 1):
   - **classes**: named, reusable, with an id (what elements carry) and a name (what the editor shows, never written to
     CSS). Their order in the list is their order in the cascade;
   - **local styles**: one node's own styles, **by tree id, then node id** (`local: { <tree id>: { <node id>: … } }`),
     after every class. The tree id is the id of the record the website plugin keeps a tree for (a page, a component, a
     template). Keyed by node id alone, a copied page, an import, a fixture or a node given another page's id on purpose
     would pick up that page's local styles; keyed by both, it can't;
   - **rules**: each class and local style holds rules for one context each: the base or a breakpoint, or a container
     query; no state or one of `hover`, `focus`, `focus-visible`, `active`, `disabled`; the element or one of
     `::before`, `::after`, `::placeholder`, `::marker`. **These are the only selectors**: no free CSS selectors;
   - **variables**: colour, size, font, radius, shadow and number, in collections with modes (`light`, `dark`; the first
     is the collection's default). A variable is the custom property `--<name>`; a value may refer to another variable
     of a type it takes, never in a loop;
   - **breakpoints** with a chosen base: desktop-first (`max-width`, widest first) or mobile-first (`min-width`,
     narrowest first). A new site starts mobile-first, with tablet from 768 and desktop from 992 (`emptyStyleSheet`,
     7 November 2026; before, desktop-first with 991 and 767); a stored sheet keeps its base;
   - **container queries** on a container class: a class marked as a container (`inline-size` or `size`) makes its
     elements query containers, and a container query is a width range of it;
   - **fluid values**: a size from a minimum to a maximum over a viewport range (the sheet's, 375–1440 by default),
     compiled to `clamp()`.
3. **No free text reaches CSS.** Every value is typed (`values.ts`): lengths with units, numbers, angles, times, hex
   colours, keywords, `var()` references, fluid sizes, font stacks, shadows, images, linear gradients, grid tracks and
   placements, ratios, and a pseudo-element's `content`. Each CSS property comes from an **allow-list**
   (`properties.ts`) that says which kinds, units, keywords, ranges and variable types it takes; only longhands are
   listed, so no two properties set the same thing. So:
   - no at-rule (`@import`, `@font-face`), custom property or vendor hack is a property;
   - no `url()` but a media library image (resolved when compiling and checked again) or a path on the site, with no dot
     segment, plain or percent-escaped (`%2e`), and no escaped `/` or `\` either;
   - no `expression()`, `behavior` or `-moz-binding`: there is no kind for them;
   - no escape or character that closes a string, a declaration, a block or the `<style>` element: keywords come from
     lists, font names are letters, digits, spaces, dashes and underscores (quoted by the compiler), and `content` (only
     on `::before` and `::after`) is written with every character but letters, digits and spaces as a hex escape;
   - values CSS would drop are refused too, so the origin rules never call a dropped value the winner: `fr` or a keyword
     repeated by `auto-fill`/`auto-fit`, `fr` as a `minmax()` minimum, `none` inside a list (`translate: none 3px`), a
     position with two keywords on one axis or a vertical one first (`top 10px`), and a `var()` whose variable comes to
     a value the property doesn't take in some mode (a size of `50%` in `border-top-width`, a negative one in
     `padding-top`, a weight of 700 in `opacity`).

   `validateStyles` is the gate before styles are stored. It reads its input once into a plain JSON copy, checks that
   and gives it back (what isn't JSON, a BigInt or a throwing getter, is refused). It collects the issues with their
   paths, at most 200 (then one saying how many more), repeating at most 40 characters of a key, so an answer is never
   much larger than the request.
4. **SHADE keeps two prefixes.** A class id may not start with `shade-` or `site-`, nor a variable name with `shade-`
   (in any case). Renderers, widgets and the editor keep their own classes and custom properties under `shade-` (the
   consent banner's `shade-consent`, the blocks' `shade-hero`, a skip link, an editor overlay); the old site's header
   and footer use `site-header` and `site-footer` until C9 replaces them. So no style can hide or restyle them: a class
   `shade-consent` with `display: none` is refused. The tree may still name such classes; styles never define them.
5. **The compiler** (`compileStyles`) validates again and writes **one ordered, minified CSS file** at publish: the
   variables as custom properties, then every rule in cascade order, consecutive rules under the same query sharing one
   block. The same styles always give the same bytes, whatever order their keys came in (snapshot tests).
   - **It writes what was checked, never the caller's object**, so a getter or a Proxy can't show the checks a safe
     keyword and the writer `red}*{display:none}`.
   - **Modes:** each collection's default mode on `:root`; the other modes' own values under `prefers-color-scheme` when
     no mode is picked; and under `[data-shade-mode=…]` every value that differs between a collection's modes, the
     default mode's included. So `data-shade-mode` works on `<html>` and on any element inside another mode (the editor
     previewing one section in light inside a dark page). Each mode's block also declares every variable that refers to
     one in that block, directly or through others (an alias `accent` of `brand`), since a custom property holding
     `var()` is resolved on the element that declares it.
   - **The last check** (`cssProblem`) on the output refuses anything the compiler should never write: a `<`, an at-rule
     but its `@media` and `@container` queries, `expression(`, a `url()` but a quoted safe address, a backslash but a
     hex escape, a `!` (so no `!important`), unbalanced braces, and any block outside the compiler's grammar (a head
     that isn't one of its selectors (`:root`, a mode's, a class or a node's local styles with a listed state in
     `:where()` and a listed pseudo-element) or queries, an at-rule inside another, a custom property outside the
     variables' blocks, a property off the allow-list). SHADE's prefixes hold there too: no class head under `shade-` or
     `site-` and no custom property under `shade-`, declared or read with `var()`. A failure there throws, as it can
     only be a bug; whatever publishes reports it to the error log ([0019](0019-errors-alerts-and-security-testing.md)).
6. **The cascade is the order** (`cascade.ts`). Every selector has the same specificity (one class or attribute; a state
   wrapped in `:where()`; a pseudo-element), so the order alone decides:
   1. states outermost: no state, then hover, focus, focus-visible, active, disabled (a hover colour set at the base
      still shows on a phone where the phone's own colour is set without a state, as specificity would have it);
   2. conditions: the base, the breakpoints in cascade order, then the container queries (after every breakpoint);
   3. sources: the classes in their listed order, then local styles.

   The order of the classes on an element doesn't matter, only the sheet's. **Local styles win over classes within the
   same state and condition only**: at the tablet breakpoint a class's tablet value wins over the node's own base value,
   as in Webstudio and in hand-written CSS with media queries; to win there, the editor sets the node's own value at the
   tablet. This keeps "order is the cascade" with one specificity level, and the origin rules report it (`class`), so
   the indicator never hides it. Dimitri confirmed this on 28 October 2026, before C3 builds the panel on it. **Several states
   hold at once**, as the browser matches them: `:focus-visible` only with `:focus`, and a pointer press (`:active`)
   with `:hover`; among the states that hold, the later one in the order wins.
7. **Where values come from** (`originOf`, `originsOf`): for an element (its classes, tree id and node id), a property
   and what the editor is editing (a class or the local styles, at a breakpoint or under a container query, in a state,
   on a pseudo-element), the winning value and how it relates to the edited rule: `here`, another `breakpoint`, a
   `container` query, another `state`, another `class`, the `local` styles, or `none` (with whether the property is
   inherited from an ancestor). The context says which states hold; without it, the edited state and what it implies
   (`IMPLIED_STATES`: editing `focus-visible` previews `focus` too, editing `active` previews `hover` too; a keyboard
   press is passed as `['focus', 'active']`). It also says when the edited rule sets the property but loses, lists every
   value that applies in order, and follows a variable to its value in every mode. It reads the cascade through the same
   functions the compiler writes with, and a test reads the compiled CSS the way a browser does to prove they agree for
   every element (the same node id in another tree included), set of states, breakpoint, container width and property of
   a sample site, desktop-first and mobile-first.
8. **Rendering**: an element's `class` attribute holds its class ids as they are (a selector escapes a leading digit,
   `\32 col`, and writes the id `-` as `\2d `, hex escapes only). A node with local styles gets
   `data-shade-style="<tree id>:<node id>"` (`localStyleKey`), which only renderers write, since the tree refuses every
   `data-shade-*` attribute. An instance's classes and local styles render on its component's top elements, as the
   accessibility checker reads them ([0016](0016-accessibility-blocks-only-wcag-failures.md)). A page picks a mode with
   `data-shade-mode` on `<html>`, or on any element for the part inside it. A component's nodes are styled the same in
   every instance, keyed by the component's tree id.
9. **The theme is the default variables** (`themeVariables`, `themeStyleSheet`): the theme's tokens are a collection
   `theme` with one mode, keeping every custom property's name and value (`--color-primary`, `--font-body`, `--text-lg`,
   `--space-4`, `--radius`, `--container`); the large text steps are fluid values whose `clamp()` is the one
   `themeToCssVariables` writes (this package's too, with `themeToCss` and `fontFacesCss`). A test compares the two
   for two themes and for every corner of the website plugin's theme schema's ranges. What doesn't carry over is said by `themeWarnings`: font families the styles can't name (dropped from the
   stack, `sans-serif` when none is left) and the web fonts, whose `@font-face` rules stay the theme's (`fontFacesCss`).
   Blocks never hard-code colours, fonts or spacing; they read the variables.
10. **Accessibility helpers** (`contrast.ts`): the contrast of two colours as WCAG 2.2 defines it, with see-through
    colours composited, resolving variables in every mode the site has, and the thresholds for text, large text, AAA and
    non-text parts. The checker uses them ([0016](0016-accessibility-blocks-only-wcag-failures.md)).
11. **Storing**: the website plugin stores the sheet, runs `validateStyles` on save and `compileStyles` on publish, and
    removes orphaned local styles ([0013](0013-website-editing-is-an-official-plugin.md)). The CSS is compiled once at
    publish into a static file; nothing is computed per request.

### Interactions (`@shadestack/interactions`)
12. **A framework-free package, `@shadestack/interactions`** (`packages/interactions`). It depends on `@shadestack/tree`
    and `@shadestack/styles` for validation (the tree's nodes and `InteractionId`, the styles' breakpoints, variables
    and value types); no outside dependency. Its runtime (`@shadestack/interactions/runtime`, `runtime.ts`) imports only
    `page-format.ts` (the page's JSON format), which imports nothing at all.
13. **The model** (`SiteInteractions`, version 1): interactions **by tree id** (`trees: { <tree id>: Interaction[] }`),
    each naming nodes of its own tree:
    - `id`, unique in its tree, and an optional `label` for the editor;
    - **`trigger`**: `load`; `hover` on a node (pointer over or focus inside, so the keyboard gets it too; leaving plays
      it back); `click` on a node (`toggle`: a second click plays it back); `inView` of a node from a `threshold`
      (`once`, default true; otherwise leaving plays it back); `scrollProgress` between a `start` and an `end` of the
      page's scroll or of a node's way through the viewport; and `action`, played only by an island's `playInteraction`;
    - **`targets`**: 1–16 element nodes of the same tree;
    - **`animation`**: `keyframes` with one timing, or a `timeline` of up to 16 steps, each with its own targets (among
      the interaction's), start (`at`), keyframes and timing. A keyframe animates opacity, the transform parts
      `translateX`, `translateY`, `scale` and `rotate`, `blur`, and `color` or `backgroundColor` through the styles'
      colour variables only. A timing has a duration, a delay, an easing from a fixed list (`EASINGS`: the CSS keywords
      and five cubic curves), 1–10 iterations or `infinite` (amendment of 7 November 2026) and a direction (`normal`,
      `alternate`);
    - **`scope`**: the base and the styles' breakpoints it plays at, each meaning the widths where it is the one that
      applies (desktop-first with 991 and 767: the base above 991, the 991 one above 767 up to 991, the 767 one up to
      767);
    - **`reducedMotion`**: under reduced motion nothing animates over time. `opacity` (the default) keeps opacity and
      colour changes, drops translate, scale, rotate and blur, and goes straight to the end state; `end` goes straight
      to the whole end state; `skip` plays nothing. There is no choice that ignores the visitor's setting. When reduced
      motion leaves keyframes out, the others keep their offsets.
14. **No free text.** Values are typed as the styles' (`LengthValue`, `AngleValue`, `TimeValue`, `NumberValue`,
    `VarValue`), each with the units and ranges its part takes. There is no CSS string anywhere: no free easing, no
    `cubic-bezier()`, no hex colour (a colour follows the site's modes), no property outside the keyframe's nine keys.
15. **`validateTreeInteractions(treeId, interactions, options)` is the gate**, run when a tree is saved, against the
    site's validated trees and styles, and it gives back the plain copy it checked. Interactions are validated a tree at
    a time, never a site's as one document.
    - The raw input's size and depth before anything reads it, no `__proto__`, a JSON copy read once, strict shapes; at
      most 5,000 trees, 64 interactions a tree, 16 targets, 16 steps, 8 keyframes; at most 200 issues listed; at most
      320,000 values (`MAX_VALUES`), which holds one tree at every limit.
    - Names: tree ids as the styles' `TREE_ID`, interaction ids as the tree's `InteractionId`, never
      `Object.prototype`'s members, unique.
    - References, deny by default: without the trees every interaction is refused, without the styles every scope and
      colour. Every trigger and target is an **element** of its tree. A click trigger is **already interactive**: a
      button, a summary, a link with an `href`, or an input of type button, submit, reset, checkbox or radio; never a
      `div`, and never something a `tabindex` makes focusable (WCAG 2.1.1). This is stricter than the tree's
      `EVENT_TAGS.click`, which takes any `input`. Colours are the styles' colour variables (never under `shade-`);
      breakpoints are the styles'.
    - **Time**: a timeline runs at most 20 seconds, and **at most five seconds when no visitor starts it** (`load`,
      `inView`, `action`; WCAG 2.2.2). A step that repeats takes at least 350 ms each time. A step repeats forever only
      on `hover` or, in a tree with a pause control, on what starts by itself (amendment of 7 November 2026).
    - **No flashing** (WCAG 2.3.1, `flashes.ts`): a flash is a pair of opposing changes, so no eight changes of what one
      node shows start within less than a second. What a node shows is counted together: its opacity, colour and
      background colour, and movement that hides it, which counts as opacity 0 (`HIDING`: a scale of 0.1 or less, a blur
      of 8px or 0.5rem or more, a translate on either axis of its own size, the screen's, or 1000px or more). A node
      also shows what its animated ancestors do within an interaction. A change is a stretch where a value only rises or
      only falls, or moves from one colour to another, or between shown and hidden; keyframes that keep going one way
      are one change; jumps count. Every step of a timeline adds its changes; movement that doesn't hide a node isn't
      counted. Changes that start within 8 ms of the first of a group (`FOLD_MS`) are one; two of one part of one node
      always count as two. Start times come from the step's start, the iteration and direction, the computed offsets
      (missing ones spread evenly, as CSS does) and the easing curve itself (which may crowd keyframes, and for the
      `-back` easings adds turns). Two interactions are counted apart, except a tree's `load` interactions, which start
      together and are counted together. For an interaction that follows the scroll, eight changes at all are too many.
      This refuses some sequences WCAG's luminance and area thresholds would pass, which the validator can't know.
16. **The page's JSON** (`page.ts`). `pageInteractions(interactions, treeIds, styles)` takes the interactions of the
    trees a page can render, fills in defaults, writes times in milliseconds and scopes as width bands, and gives **null
    for a page without interactions, which then loads no runtime**. `treeIds` is the static set: the page's own tree and
    every component tree it can render whatever its Ifs show, worked out at publish; never the trees one visitor's page
    showed, which would make the JSON and the cached HTML differ per visitor. The width bands are drawn with the very
    media queries the styles compile and their opposites, so the runtime and the styles agree at every width, fractional
    ones included. `serializePageInteractions` writes it with `<`, `>`, `&`, U+2028 and U+2029 escaped, for
    `<script type="application/json" id="shade-interactions">`. No code is generated. A renderer writes
    `data-shade-interaction="<tree id>:<node id>"` (`interactionAttribute`) on the nodes of `interactionNodes`; only
    renderers write it. A component's node is marked by the component's tree id, so it is marked in every instance.
17. **One small runtime**, plain TypeScript on the Web Animations API, no animation library:
    - it reads the JSON again (`readPageInteractions`): strict keys, every string from a list or a narrow pattern, every
      number finite and in range, keyframe offsets in order, at most five seconds for what starts by itself unless it
      repeats forever (played only with a pause control on the page, never under reduced motion); a stale or
      edited copy is refused before anything is bound;
    - it binds triggers to the marked elements when it starts, and finds a trigger's targets **nearest to the element
      that triggered** (the same card in a loop, the same instance of a component), else every one on the page;
    - a timeline's steps all end together (`endDelay`), so they play, reverse and follow the scroll as one; `fill:
      both`, so an `inView` entrance shows its first keyframe until seen (without JavaScript or `IntersectionObserver`
      the content just shows);
    - **`inView`** counts an element as seen at `threshold` of it, **or of the screen when it is taller than the
      screen**, so a tall section is never left hidden; while partly in view, the scroll (once per frame) looks again;
      an element with no height is in view while its top is on the screen;
    - **`prefers-reduced-motion` is read every time something plays**, and a run built before the visitor changed it is
      built again;
    - **runs never pile up**: a run built on elements another run animates takes only those elements from it; seeking
      never takes them back, while playing a run again (a hover, a click, coming into view) does; runs of elements gone
      from the page are dropped;
    - an interaction scoped to some widths plays only there (`matchMedia`) and is cancelled when the page leaves them;
    - **clicks**: it listens to `click` only, on elements that are already interactive, which browsers also click from
      Enter and Space; it never adds a `tabindex`, a role or a key handler, and reports a click trigger on anything
      else;
    - **`play(id, { tree, from })`** is what an island's `playInteraction` calls: it plays an `action` interaction from
      the element whose action ran and resolves when it finishes; it **rejects, never throws**, with an
      `InteractionError` (`unknown`, `ambiguous`, `not-playable`);
    - **`stop()`** removes every listener, observer, media query listener and frame and cancels every animation, leaving
      the elements as their styles say. A start that fails part way undoes what it bound, reports it (code `start`) and
      gives a runtime that does nothing; an animation the browser refuses is reported (code `animation`), never thrown
      from a listener;
    - what it can't do it reports through `reportError`, which the error log's `reportErrors` sees as a site error, with
      interaction ids and tag names only, never a visitor's data ([0019](0019-errors-alerts-and-security-testing.md)).
18. **`interactionLookup(site, treeId)`** is `validateTree`'s `interactions` option: `playInteraction` names only the
    tree's `action` interactions, each held to five seconds, with how long it runs (`{ duration }`). `validateTree`
    holds what one `load` plays to five seconds in all (`MAX_LOAD_INTERACTION_MS`); when the option says only true or
    false, a `load` plays one interaction at most (the option still takes a plain boolean, so earlier callers keep
    working). **`interactionReferences(site, treeId, tree)`** lists interactions that name nodes a saved tree no longer
    has.
19. **Built in C7** (see its amendment above) except where it says "to be built", by the website plugin and the renderers:
    - the website plugin stores interactions beside the trees and styles, runs `validateTreeInteractions` for the tree
      being saved and stores its copy; in the same transaction as a tree's save it removes or refuses what
      `interactionReferences` lists; deleting a tree removes its interactions; copying a page copies them under the
      copy's id; saving styles that remove a breakpoint or colour variable an interaction uses is refused (a page
      published meanwhile leaves out a breakpoint that is gone, `widthBands`);
    - the renderers call `pageInteractions` per page at publish, write the markers, start the runtime
      (`bootPageInteractions`) after their islands hydrate (Astro from the page's JSON script, Next, Nuxt and SvelteKit
      with the interactions as data), restart it when an island replaces marked elements, play an island's
      `playInteraction`, and their conformance suite checks the markers
      ([0017](0017-frontends-and-the-rendering-core.md)). Built in all four. Copying a page is to be built, and copies its
      interactions under the copy's id;
    - the interactions panel (C7, built: the Motion tab) in the editor. Who may change styles and interactions is
      [0022](0022-what-each-editor-role-may-change.md): a designer's, and the `styles` lock keeps a node's interactions too.

## Rejected alternatives
- **Free CSS or free selectors** (what Webflow's custom code and the WordPress builders allow): they let editors load
  files, close the `<style>` element and reach the editor's own markup. Every value is typed and selectors are built.
- **Local styles keyed by node id alone**: a copied or imported page, or a node given another page's id, would pick up
  that page's styles. Keyed by tree id, then node id.
- **Local styles winning at every breakpoint**: it needs a second specificity level and breaks "order is the cascade".
  Dimitri kept the order on 28 October 2026 (point 6).
- **An animation library such as GSAP**: larger than everything else a static page loads, for what the Web Animations
  API does. Adding one is asked first.
- **Free easings (`cubic-bezier()`)**: free numbers that can crowd keyframes past the flashing check; a fixed list is
  read as its curves.
- **An option to ignore reduced motion**: WCAG 2.3.3 (AAA) is taken as a rule.
- **Any interaction for `playInteraction` within five seconds**: one interaction, one way to start; only `action`
  interactions are played by islands.
- **`inView` as visitor-started**: an entrance no visitor started counts as self-starting, as `load` does, though a
  scroll brought it into view, so it keeps the strict five seconds.
- **Clicks on any input or a `div` with a `tabindex`**: only elements whose click the keyboard reaches.

## Threat model
Attackers: a team member with fewer rights than styles or interactions need, a compromised team member's account,
the AI tools writing what a prompt injection asked for, anyone who can send crafted styles or interactions to the API,
in-process code that hands the validators or the compiler a crafted object (the website plugin, AI tools, the editor's
code), and anything that changes the page's JSON on the way (a stale cache, a proxy).

| Threat | Defence | Proven by |
| --- | --- | --- |
| Closing the `<style>` element (`</style><script>`) from a value, a font name, `content` or a class name | No free text: keywords from lists, font names from a narrow pattern, `content` hex-escaped, names never written; the output check refuses any `<` | `packages/styles/test/validate.test.ts`: "refuses font names that would end the string …", "refuses labels with control characters, and keeps class names out of the CSS"; `packages/styles/test/compile.test.ts`: "keeps a pseudo-element's content a string that cannot close anything", "refuses what the compiler never writes" |
| Ending a declaration or block to add rules (`red;}body{…}`) | Values are typed objects; keywords must be the property's; units, colours and numbers have patterns and ranges; the output check refuses blocks outside the grammar | `packages/styles/test/validate.test.ts`: "refuses keywords that are not the property's …", "refuses text where a value should be …", "refuses colours that are not hex", "refuses units …"; `packages/styles/test/properties.test.ts`: "refuses a kind it does not take, and an unknown keyword"; `packages/styles/test/compile.test.ts`: "refuses blocks outside the compiler's grammar: injected selectors, queries and properties" |
| Showing the checks one value and the writer another (a getter or a Proxy) | `validateStyles` and `validateTreeInteractions` check a plain JSON copy, read once, and the writer uses only that copy; what isn't JSON is refused | `packages/styles/test/compile.test.ts`: "writes from a plain copy: a getter cannot show the checks one value and the writer another", "writes from a plain copy: a Proxy cannot either", "gives back a copy, not the caller's object, and refuses what is not JSON"; `packages/interactions/test/validate.test.ts`: "checks a plain copy …", "refuses what is not plain JSON …" |
| Loading another stylesheet or font (`@import`, `@font-face`) | No property is an at-rule; the output allows only `@media` and `@container` | `packages/styles/test/validate.test.ts`: "refuses properties off the allow-list …"; `packages/styles/test/compile.test.ts`: "refuses what the compiler never writes" |
| Script through CSS (`expression()`, `behavior`, `-moz-binding`, `javascript:` in `url()`) | No kind for them; images only from the media library or the site; the resolved address checked again; the output check | `packages/styles/test/validate.test.ts`: "refuses images that are not the media library's or the site's …"; `packages/styles/test/properties.test.ts`: "leaves out an image whose media no longer resolves, or resolves to an unsafe address"; `packages/styles/test/compile.test.ts`: "resolves media images when compiling, and warns about one that is gone" |
| Tracking visitors or leaking through background images on another host, or climbing out of a folder (`/uploads/%2e%2e/api/x`) | Site paths only (not `//`, no dot segment, plain or percent-escaped, no escaped separator), or media library ids resolved by SHADE | `packages/styles/test/validate.test.ts`: "refuses images that are not the media library's or the site's …", "refuses percent-escaped dot segments and separators in image paths" |
| Free selectors reaching other parts of the page or the editor (`body`, `*`, `[data-shade-node]`, `:has()`) | Rules name only a listed state and pseudo-element; selectors built from class ids and node ids in narrow patterns; the output check | `packages/styles/test/validate.test.ts`: "limits selectors to the states and pseudo-elements", "refuses ids that are not names …"; `packages/styles/test/compile.test.ts`: "gives every selector the same specificity: one class or attribute, a state in :where(), a pseudo-element" |
| Hiding or restyling SHADE's own parts (a class `shade-consent` with `display: none`, a variable `--shade-…`) | Class ids under `shade-` or `site-` and variable names under `shade-` refused, in any case | `packages/styles/test/validate.test.ts`: "keeps SHADE's own prefixes …"; `packages/styles/src/tree-contract.test.ts`: "except that styles keep SHADE's prefixes …" |
| Forging another node's local styles or interactions from the tree (`data-shade-style`, `data-shade-interaction`) | The tree refuses every `data-shade-*` attribute, so only renderers write them | `packages/styles/src/tree-contract.test.ts`: "on the attributes only renderers write …"; `packages/interactions/test/page.test.ts`: "on the attribute only renderers write …" |
| Borrowing another node's local styles or interactions by reusing its id (a copied or imported page) | Keyed by tree id and node id, and the selector or marker holds both; saving a tree removes the styles of its removed nodes (built) and removes or refuses interactions naming them (to be built) | `packages/styles/test/origin.test.ts`: "says local styles win over the class being edited"; `packages/styles/test/references.test.ts`: "keeps node ids apart per tree …"; `packages/styles/test/validate.test.ts`: "keys local styles by tree, then node"; `packages/interactions/test/page.test.ts`: "list what a saved tree no longer has …"; storing interactions: to be built |
| Prototype pollution or lookups that find the prototype (`__proto__`, `constructor` as an id) | `__proto__` refused on the raw input and the copy; names never `Object.prototype` members; specs and records read by own key | `packages/styles/test/validate.test.ts`: "refuses __proto__ anywhere …"; `packages/styles/test/properties.test.ts`: "reads specs by own key only"; `packages/interactions/test/validate.test.ts`: "refuses what is not plain JSON … or holds __proto__ …", "refuses ids that are not names …" |
| Denial of service: huge or nested input, variable loops, thousands of animations, scroll work on every pixel, runs rebuilding a shared target every frame, answers far larger than the request | Size and depth checked iteratively before parsing; counts limited when saved and when read in the page (512 interactions, 16 targets, 16 steps, 8 keyframes); loops refused; scroll work once per frame; one observer per interaction; at most 200 issues | `packages/styles/test/validate.test.ts`: "refuses input that is too deep or too large …", "refuses more than the limits allow", "… refer back to themselves", "lists at most MAX_ISSUES issues …"; `packages/interactions/test/validate.test.ts`: "refuses what is not plain JSON, too large, too deep …", "lists at most MAX_ISSUES issues …"; `packages/interactions/test/runtime.test.ts`: "refuses numbers that are not finite …", "follows the page's scroll … once per frame", "keeps one run on targets that repeated trigger elements share …", "lets runs that share only some targets keep the rest …", "keeps one run on targets that repeated inView elements share …" |
| Values that publish but mislead (the editor's indicator saying one thing, the page another) | Equal specificity, one order shared by the compiler and the origin rules, states that hold together counted as the browser does, values CSS would drop refused | `packages/styles/test/origin.test.ts`: "the origin rules agree with the compiled CSS", "counts the states that hold together …"; `packages/styles/test/validate.test.ts`: "values CSS would drop" |
| A bug in the writer publishing a broken stylesheet | `compileStyles` checks its own output against the grammar and throws | `packages/styles/test/compile.test.ts`: "refuses what the compiler never writes", "passes every head and property the compiler writes" |
| Making SHADE's widgets unreadable through the theme's variables they read (`--color-text` as the background) | Widgets read the theme's variables on purpose; the accessibility check's contrast in every mode catches it at publish | `packages/a11y/test/styling.test.ts`: "starts from the theme's text and background variables, in every mode" |
| Script or CSS through an interaction value (`'0;}body{…'` as an opacity, a `cubic-bezier()` or `url()` easing, a free colour) | Typed values with listed units and ranges; easings and directions from lists; colours by variable name; the runtime builds CSS only from numbers, listed units and a narrow name, and checks the JSON again | `packages/interactions/test/validate.test.ts`: "refuses CSS text where a typed value stands …", "takes easings and directions from their lists …"; `packages/interactions/test/runtime.test.ts`: "refuses strings that would leave their place …", "refuses numbers that are not finite …" |
| Closing the `<script type="application/json">` the page's JSON stands in | Nothing in the JSON is free text; `<`, `>`, `&`, U+2028 and U+2029 escaped | `packages/interactions/test/page.test.ts`: "serialise to JSON that cannot close the script element …"; `e2e/tests/interactions.spec.ts`: "writes JSON nothing in it can close, which parses back to what was written" |
| Reaching other elements through the runtime's selector (`page-1"],body,[x="` as an id) | Tree, node and interaction ids from one narrow pattern, checked when saved and in the browser | `packages/interactions/test/runtime.test.ts`: "refuses strings that would leave their place …"; `packages/interactions/test/page.test.ts`: "name the nodes a renderer marks …", "on what an interaction id is" |
| Running code from interactions (generated scripts, `eval`, markup) | No code generated; the runtime reads JSON, imports nothing, has no `eval`, `Function`, `innerHTML` or attribute writes | `packages/interactions/test/runtime.test.ts`: "the runtime file" tests |
| Making a `div` clickable, or a click effect the keyboard can't reach | Click triggers only on already interactive elements, checked on save and on the element; the runtime listens to `click` only and adds no `tabindex`, role or key handler | `packages/interactions/test/validate.test.ts`: "refuses a click on what a keyboard cannot click …"; `packages/interactions/test/runtime.test.ts`: "binds clicks only to elements that are already interactive …", "knows what is already interactive"; `e2e/tests/interactions.spec.ts`: "plays a click from the keyboard on a button, and never makes a div clickable" |
| Motion that harms visitors: ignoring reduced motion, endless loops, long self-starting animation | Reduced motion read on every play with no opt-out; 1–10 iterations, or endless only on hover (ended on leaving) or with a pause control in the tree and on the page, never under reduced motion; at most five seconds for what no visitor starts and twenty otherwise, checked when saved and in the page; repeats of at least 350 ms | `packages/interactions/test/validate.test.ts`: "stops what starts by itself within five seconds …"; `packages/interactions/test/runtime.test.ts`: "honours reduced motion …", "reads reduced motion every time something plays …", "refuses what starts by itself for longer than five seconds …"; `e2e/tests/interactions.spec.ts`: "drops movement under reduced motion, keeps opacity and goes straight to the end, and skips what says skip", "reads reduced motion again when the visitor changes it, also for an animation built before" |
| Flashing (WCAG 2.3.1), split over parts, nodes, steps, easings, the scroll or hiding movement | What a node shows counted together per change, with its ancestors' changes and hiding movement, through offsets, easing curves, iterations, direction and jumps: no eight changes within a second, none past seven for what follows the scroll | `packages/interactions/test/validate.test.ts`: "counts flashes per change of opacity or a colour …", "counts what a node shows together …", "reads the easings as their curves …" |
| Getting around the five seconds through `playInteraction` (an island's `load` starting a hover's twenty seconds, or chaining sixteen plays), or naming one that fails every time | `playInteraction` names only `action` interactions and `play()` rejects others; the plays of one `load` add up to five seconds at most | `packages/interactions/test/page.test.ts`: "on what playInteraction may name: action interactions only …", "on what load may play in all …"; `packages/tree/test/events.test.ts`: "keeps what load plays to five seconds in all …"; `packages/interactions/test/runtime.test.ts`: "plays by id for playInteraction …"; `e2e/tests/interactions.spec.ts`: "rejects playInteraction of what isn't an action interaction, never throwing" |
| Content left hidden for good (a high threshold on an element taller than the screen, a trigger with no height) | Seen at `threshold` of the element or of the screen, looked at again on scroll; a zero-height element is in view while its top is on screen | `packages/interactions/test/runtime.test.ts`: "shows a section taller than the screen …", "looks again on scroll …", "counts a zero-height trigger as in view …"; `e2e/tests/interactions.spec.ts`: "shows a section taller than the screen whose threshold is 1" |
| Leaving listeners, observers or animations behind | `stop()` removes all and cancels every animation; a failed start undoes what it bound; a refused animation is reported | `packages/interactions/test/runtime.test.ts`: "cleans up on stop …", "removes what it bound when starting fails part way …", "reports an animation the browser refuses …", "never piles animations up …"; `e2e/tests/interactions.spec.ts`: "stops: every animation cancelled, nothing answers any more" |
| A stale or edited JSON in the page (offsets out of order, longer self-starting motion) | The runtime checks it again and starts nothing, reporting it | `packages/interactions/test/runtime.test.ts`: "does nothing outside a browser, and nothing but report JSON it cannot read", "refuses keyframe offsets that go back …"; `e2e/tests/interactions.spec.ts`: "refuses keyframe offsets out of order before binding anything, which animate() would throw on" |
| A cached page that differs per visitor (an interaction JSON from one visitor's Ifs) | `pageInteractions` takes the static set of trees a page can render, worked out at publish | the contract on `pageInteractions`; the renderers' conformance check is to be built |

Not covered here: who may change styles and interactions ([0022](0022-what-each-editor-role-may-change.md)), and content a team member animates or styles out of sight
(it stays in the page for assistive technology). The accessibility checker can read the interactions to warn about
content that starts hidden (`opacity: 0` first) with `once: false` and no other way to reveal it
([0016](0016-accessibility-blocks-only-wcag-failures.md)); it doesn't yet (to be built).

## Consequences
- The style panel (C3) builds on this model: one control per allowed property, the origin kinds as its indicators, the
  variables and modes as its pickers. Adding a property is adding it to the allow-list with its kinds, units and
  keywords, never loosening a check.
- Copying a page or component gives the copy its own tree id, so it starts without the original's local styles and
  interactions unless the copy also copies them under its id.
- Renaming a variable changes the name every reference uses; the editor rewrites references when it renames (C3).
  Inheritance from ancestors is only flagged (`inherits`).
- Web fonts (`@font-face`) stay the theme's until the website plugin owns fonts; the compiler writes no at-rule but
  `@media` and `@container`.
- While an interaction holds its end (`fill: both`) its values win over the styles' for the properties it animates on
  its targets, as an inline animation does in CSS.
- A component's interaction that joins two of its root nodes reaches the matching nodes of every instance that shares
  their parent; a component that needs this wraps them in one element.
- Styles and interactions add no plugin capability, so nothing new appears on the consent screen
  ([0008](0008-one-capabilities-declaration.md)).
- The packages' tests read the tree by path, to check both packages agree on class ids, node ids and the attributes only
  renderers write; the packages import nothing of core.

## Revisit when
- A property, value or animated part is needed that the allow-lists refuse (a clip path, a width): add it typed, with
  its kinds, units and ranges, here and in the runtime's reader, never as free CSS.
- Sites need more modes than light and dark (high contrast, a brand mode): `MODES` grows, with its media query where one
  exists.
- A shorthand is wanted for smaller output: the origin rules must account for it.
- Local styles should win over classes at every breakpoint after all, or container queries should rank elsewhere: the order changes in `cascade.ts` alone, and the agreement test keeps compiler and origin rules
  together.
- Browsers' scroll-driven animations (`ScrollTimeline`, `ViewTimeline`) are everywhere SHADE supports: `scrollProgress`
  can hand them the work, with the same model.
- Islands re-render their marked elements often enough that restarting the runtime is awkward: bind clicks and hovers by
  delegation from the document.
- An animation library turns out to be worth its size: ask first.
