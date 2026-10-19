# 0062 — Styles are classes, variables and breakpoints, compiled once

**Status: Accepted, amended by [0065](0065-accessibility-checked-on-the-tree.md)** (October 2026). Step B3 of the website editor plan (`docs/website-editor-plan-2026-10-18.md`),
which the plan named as needing this decision. It builds on the node tree (0060) and replaces the theme's place in
layered design (0018).

**Amended by** [0065](0065-accessibility-checked-on-the-tree.md) (an instance's classes and local styles render on its component's top elements, as the checker reads them).

## Context
The editor plan's research found that what makes Oxygen 6, Bricks, Webflow and Webstudio feel developer-grade is real
CSS: styling that starts from classes, controls that map 1:1 to CSS properties, states, variables with light and dark
modes, a breakpoint cascade, and indicators that show where each value comes from. None of them offers container
queries, and the ones that let editors type CSS let them type anything a stylesheet can do: load other files, close
the `<style>` element, or (in old browsers) run script.

The tree (0060) already gives every element a list of class ids and every node an id, and keeps styles out of the
tree, keyed by class and node id. Node ids are unique within one tree only (its `duplicate-id` check). Today's theme
(0018) is a set of tokens turned into CSS variables that the 17 old blocks read, with the client's own CSS on top.

## Decision
1. **A new framework-free package, `@shadecms/styles`** (`packages/styles`), with no dependencies at all. It knows
   nothing of core, the database, a framework or the tree's code: it reads class ids and node ids as strings in the
   tree's patterns, so the renderers, the editor and core can all use it. Styles are kept apart from the tree, keyed
   by class id and node id, the way Webstudio keeps style sources apart from instances.
2. **The model** (`StyleSheet`, version 1):
   - **classes**: named, reusable, with an id (what elements carry) and a name (what the editor shows, never written
     to CSS). Their order in the list is their order in the cascade;
   - **local styles**: one node's own styles, **by tree id, then node id** (`local: { <tree id>: { <node id>: … } }`),
     after every class. The tree id is the id of the record the website plugin keeps a tree for (a page, a component,
     a template). Node ids are only unique within a tree, so keying by node id alone would let a copied page, an
     import, a fixture or a node given another page's id on purpose pick up that page's local styles; keyed by both,
     it can't;
   - **rules**: each class and local style holds rules for one context each: the base or a breakpoint, or a container
     query; no state or one of `hover`, `focus`, `focus-visible`, `active`, `disabled`; the element or one of
     `::before`, `::after`, `::placeholder`, `::marker`. **These are the only selectors**: no free CSS selectors;
   - **variables**: colour, size, font, radius, shadow and number, in collections with modes (`light`, `dark`; the
     first is the collection's default). A variable is the custom property `--<name>`; a value may refer to another
     variable of a type it takes, never in a loop;
   - **breakpoints** with a chosen base: desktop-first (`max-width`, widest first) or mobile-first (`min-width`,
     narrowest first);
   - **container queries** on a container class: a class marked as a container (`inline-size` or `size`) makes its
     elements query containers, and a container query is a width range of it;
   - **fluid values**: a size from a minimum to a maximum over a viewport range (the sheet's, 375–1440 by default),
     compiled to `clamp()`.
3. **No free text reaches CSS.** Every value is typed (`values.ts`): lengths with units, numbers, angles, times, hex
   colours, keywords, `var()` references, fluid sizes, font stacks, shadows, images, linear gradients, grid tracks
   and placements, ratios, and a pseudo-element's `content`. Each CSS property comes from an **allow-list**
   (`properties.ts`) that says which kinds, units, keywords, ranges and variable types it takes; only longhands are
   listed, so no two properties set the same thing. So:
   - no at-rule (`@import`, `@font-face`), custom property or vendor hack is a property;
   - no `url()` but a media library image (resolved when compiling and checked again) or a path on the site, with no
     dot segment, plain or percent-escaped (`%2e`, and no escaped `/` or `\` either);
   - no `expression()`, `behavior` or `-moz-binding`: there is no kind for them;
   - no escape or character that closes a string, a declaration, a block or the `<style>` element: keywords come
     from lists, font names are letters, digits, spaces, dashes and underscores (quoted by the compiler), and
     `content` (only on `::before` and `::after`) is written with every character but letters, digits and spaces
     as a hex escape;
   - values CSS would drop are refused too, so the origin rules never call a dropped value the winner: `fr` or a
     keyword repeated by `auto-fill`/`auto-fit` (which repeat fixed sizes only), `fr` as a `minmax()` minimum, `none`
     inside a list (`translate: none 3px`), a position with two keywords on one axis or a vertical one first
     (`top 10px`), and a `var()` whose variable comes to a value the property doesn't take in some mode (a size
     variable of `50%` in `border-top-width`, a negative one in `padding-top`, a weight of 700 in `opacity`).
   `validateStyles` is the gate before styles are stored; it collects the issues with their paths, at most 200 (then
   one saying how many more), repeating at most 40 characters of a key, so an answer is never much larger than the
   request.
4. **SHADE keeps two prefixes.** A class id may not start with `shade-` or `site-`, nor a variable name with `shade-`
   (in any case). Renderers, widgets and the editor (B4, C1) keep their own classes and custom properties under
   `shade-` (the consent banner's `shade-consent`, the blocks' `shade-hero`, a skip link, an editor overlay); the old
   site's header and footer use `site-header` and `site-footer` until C9 replaces them. So no style can hide or
   restyle them: a class `shade-consent` with `display: none` is refused. The tree may still name such classes (a
   renderer's own); styles just never define them.
5. **The compiler** (`compileStyles`) validates again and writes **one ordered, minified CSS file** at publish:
   the variables as custom properties, then every rule in cascade order, consecutive rules under the same query
   sharing one block. The same styles always give the same bytes, whatever order their keys came in (snapshot
   tests).
   - **It writes what was checked, never the caller's object.** `validateStyles` reads its input once into a plain
     JSON copy, checks that and gives it back; the compiler writes from it. A getter or a Proxy can't show the checks
     a safe keyword and the writer `red}*{display:none}`, and what isn't JSON (a BigInt, a throwing getter) is
     refused.
   - **Modes:** each collection's default mode on `:root`; the other modes' own values under
     `prefers-color-scheme` when no mode is picked; and under `[data-shade-mode=…]` every value that differs between
     a collection's modes, the default mode's included. So `data-shade-mode` works on `<html>` and on any element
     inside another mode (the editor previewing one section in light inside a dark page). A custom property holding
     `var()` is resolved on the element that declares it, so each mode's block also declares every variable that
     refers to one in that block, directly or through others (an alias `accent` of `brand`, a shadow in `brand`'s
     colour): declared only on `:root`, it would keep the root's mode inside the section.
   - **The last check** (`cssProblem`) on the output refuses anything the compiler should never write: a `<`, an
     at-rule but its `@media` and `@container` queries, `expression(`, a `url()` but a quoted safe address, a
     backslash but a hex escape, a `!` (so no `!important`), unbalanced braces, and any block outside the compiler's
     grammar: a head that isn't one of its selectors (`:root`, a mode's, a class or a node's local styles with a
     listed state in `:where()` and a listed pseudo-element) or queries, an at-rule inside another, a custom property
     outside the variables' blocks, a property off the allow-list. SHADE's prefixes hold there too: no class head
     under `shade-` or `site-` and no custom property under `shade-`, declared or read with `var()`, in any case. A
     failure there throws, as it can only be a bug.
6. **The cascade is the order** (`cascade.ts`). Every selector has the same specificity (one class or attribute; a
   state wrapped in `:where()`; a pseudo-element), so the order alone decides:
   1. states outermost: no state, then hover, focus, focus-visible, active, disabled (a hover colour set at the base
      still shows on a phone where the phone's own colour is set without a state, as specificity would have it);
   2. conditions: the base, the breakpoints in cascade order, then the container queries (after every breakpoint);
   3. sources: the classes in their listed order, then local styles.
   The order of the classes on an element doesn't matter, only the sheet's. **Local styles win over classes within
   the same state and condition only**: at the tablet breakpoint a class's tablet value wins over the node's own
   base value, as in Webstudio and in hand-written CSS with media queries; to win there, the editor sets the node's
   own value at the tablet. We keep this reading (rather than local styles winning at every breakpoint, which would
   need a second specificity level and break the "order is the cascade" rule) and the origin rules report it
   (`class`), so the indicator never hides it. To confirm with Dimitri before C3 builds the panel on it.
   **Several states hold at once**, as the browser matches them: `:focus-visible` only with `:focus`, and a pointer
   press (`:active`) with `:hover`; among the states that hold, the later one in the order wins.
7. **Where values come from** (`originOf`, `originsOf`): for an element (its classes, tree id and node id), a
   property and what the editor is editing (a class or the local styles, at a breakpoint or under a container query,
   in a state, on a pseudo-element), the winning value and how it relates to the edited rule: `here`, another
   `breakpoint`, a `container` query, another state or none (`state`), another `class`, the `local` styles, or
   `none` (with whether the property is inherited from an ancestor). The context says which states hold (`states`);
   without it, the edited state and what it implies (`IMPLIED_STATES`: editing `focus-visible` previews `focus` too,
   editing `active` previews `hover` too; a keyboard press is passed as `['focus', 'active']`). It also says when the
   edited rule sets the property but loses, lists every value that applies in order, and follows a variable to its
   value in every mode. It reads the cascade through the same functions the compiler writes with, and a test reads
   the compiled CSS the way a browser does to prove they agree for every element (local styles only, the same node
   id in another tree included), every set of states that can hold together, breakpoint, container width and
   property of a sample site, desktop-first and mobile-first.
8. **Rendering** (B4): an element's `class` attribute holds its class ids as they are (a selector escapes a leading
   digit, `\32 col`, and writes the id `-` as `\2d `, hex escapes only); a node with local styles gets `data-shade-style="<tree id>:<node id>"` (`localStyleKey`), which only
   renderers can write, since the tree refuses every `data-shade-*` attribute (0060). A page picks a mode with
   `data-shade-mode` on `<html>`, or on any element for the part inside it.
9. **The theme becomes the default variables** (`themeVariables`, `themeStyleSheet`): today's tokens (0018) are a
   collection `theme` with one mode, keeping every custom property's name and value (`--color-primary`,
   `--font-body`, `--text-lg`, `--space-4`, `--radius`, `--container`); the large text steps become fluid values whose
   `clamp()` is the one `themeToCssVariables` writes. A test compares the two for two themes and for every corner of
   the theme schema's ranges (type scale, spacing, radius, container width). What doesn't carry over is said by
   `themeWarnings`: font families the styles can't name (dropped from the stack, `sans-serif` when none is left) and
   the web fonts, whose `@font-face` rules stay the theme's (`fontFacesCss`).
10. **Accessibility helpers for B6** (`contrast.ts`): the contrast of two colours as WCAG 2.2 defines it, with
   see-through colours composited, resolving variables in every mode the site has, and the thresholds for text, large
   text, AAA and non-text parts.

## Earlier decisions and what changes
- **0018** (layered design, theme first): "theme first, client CSS on top" becomes "variables first, classes on top".
  The theme's tokens are the default variable collection, with the same custom properties, so the old blocks read
  the same values while both exist. The theme screen and its Custom CSS field are unchanged until the website plugin
  (platform step 7) and editor plan C3 replace them; the new editor itself gives no free CSS.
- **0060** (the node tree): no schema change. It said elements carry "style class ids (B3's)" and that styles live
  outside the tree, keyed by class and node id; this decision settles how they render: class ids as they are in
  `class`, local styles through `data-shade-style` with the tree's id and the node's, one of the `data-shade-*`
  attributes 0060 keeps for renderers. Its `styles` lock (C6) covers a node's `classes` and its local styles here.
- **0004** (static files only): the CSS is compiled once at publish into a static file; nothing is computed per
  request.
- **0019** (WCAG 2.1 AA): contrast is computed from the variables in every mode, for B6 to enforce on publish.
- **0027** (the consent banner): its classes are under the reserved `shade-` prefix, so no style can hide it.
- **0053** and **0054**: unchanged. Styles add no plugin ability, so nothing new appears on the consent screen; a
  failure of the compiler's last check is a bug, reported through the error log by whatever publishes (step 7).

## Consequences
- The editor's style panel (C3) builds on this model: one control per allowed property, the origin kinds as its
  indicators, the variables and modes as its pickers. Adding a property is adding it to the allow-list with its
  kinds, units and keywords, never loosening a check.
- Storing styles, running `validateStyles` on save and `compileStyles` on publish, resolving media for background
  images, and enforcing the `styles` lock are the website plugin's (platform step 7, C3, C6). Saving through core
  must run `validateStyles` as the API's gate, as `validateTree` is for trees, and store the copy it gives back.
- **Local styles and node ids** (step 7's acceptance list): saving a tree removes, in the same transaction, the local
  styles of its nodes that are gone (`styleReferences(…).orphanLocalStyles`), so a node given a removed node's id
  never brings back that node's styles; deleting a tree removes its local styles. Copying a page or component gives
  the copy its own tree id, so it starts without the original's local styles unless the copy also copies them under
  its id (the tree's `duplicateNode` gives new node ids within a tree). A node in a component's tree is styled the
  same in every instance, keyed by the component's tree id.
- Renderers and widgets (B4) name their own classes and custom properties under `shade-`. Widgets read the theme's
  variables (`--color-text`, `--color-background`) on purpose, to look like the site; a variable can make them hard
  to read, which B6's contrast check catches at publish.
- Renaming a variable changes the name every reference uses; the editor rewrites references when it renames
  (C3). Inheritance from ancestors is only flagged (`inherits`): which ancestor a value comes from is the editor's to
  find in the tree.
- Web fonts (`@font-face`) stay the theme's (`fontFacesCss`) until the website plugin owns fonts; the compiler writes
  no at-rule but `@media` and `@container`.
- The package's tests read core's theme and the tree by path, to compare the theme and to check both packages agree
  on class ids, node ids and the attributes only renderers write; the package itself imports nothing.

## Threat model
Attackers: an editor with fewer rights than the styles need, a compromised editor account, the AI tools writing what
a prompt injection asked for, anyone who can send crafted styles to the API, and in-process code that hands the
compiler a crafted object (the website plugin, AI tools, later C3 code).

| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| Closing the `<style>` element (`</style><script>`) from a value, a font name, `content` or a class name | No free text: keywords from lists, font names from a narrow pattern, `content` hex-escaped, names never written; the output check refuses any `<` | `validate.test.ts`: "refuses font names that would end the string …", "refuses labels with control characters, and keeps class names out of the CSS"; `compile.test.ts`: "keeps a pseudo-element's content a string that cannot close anything", `cssProblem` "refuses what the compiler never writes" |
| Ending a declaration or block to add their own rules (`red;}body{…}`) | Values are typed objects; a keyword must be the property's; units, colours and numbers have patterns and ranges; the output check refuses any block outside the compiler's grammar | `validate.test.ts`: "refuses keywords that are not the property's …", "refuses text where a value should be …", "refuses colours that are not hex", "refuses units …"; `properties.test.ts`: every property "refuses a kind it does not take, and an unknown keyword"; `compile.test.ts`: "refuses blocks outside the compiler's grammar …" |
| Showing the checks one value and the writer another (a getter or a Proxy that switches to `red}*{display:none}`) | `validateStyles` checks a plain JSON copy, read once, and the compiler writes only that copy; what isn't JSON is refused; the grammar check would refuse the injected block anyway | `compile.test.ts`: "writes from a plain copy: a getter cannot …", "… a Proxy cannot either", "gives back a copy, not the caller's object, and refuses what is not JSON" |
| Loading another stylesheet or font (`@import`, `@font-face`) | No property is an at-rule; the output check allows only the compiler's `@media` and `@container` queries | `validate.test.ts`: "refuses properties off the allow-list …"; `cssProblem` tests |
| Script through CSS (`expression()`, `behavior`, `-moz-binding`, `javascript:` in `url()`) | No kind for them; images only from the media library or the site; the resolved address checked again; the output check | `validate.test.ts`: "refuses images that are not the media library's or the site's …"; `properties.test.ts`: "leaves out an image whose media no longer resolves, or resolves to an unsafe address"; `compile.test.ts`: "resolves media images when compiling …" |
| Tracking visitors or leaking through background images on another host (`url(//evil…)`, `https://evil…`, `data:`), or climbing out of a folder (`/uploads/%2e%2e/api/x`) | Site paths only (not `//`, no dot segment, plain or percent-escaped, no escaped separator), or media library ids resolved by SHADE | the same tests, and "refuses percent-escaped dot segments and separators in image paths" |
| Free selectors that reach other parts of the page or the editor (`body`, `*`, `[data-shade-node]`, `:has()`) | Rules only name a state and a pseudo-element from lists; selectors are built from class ids and node ids in narrow patterns; the output check refuses any other head | `validate.test.ts`: "limits selectors to the states and pseudo-elements", "refuses ids that are not names …"; `compile.test.ts`: "gives every selector the same specificity …", "refuses blocks outside the compiler's grammar …" |
| Hiding or restyling SHADE's own parts through their classes or custom properties (a class `shade-consent` with `display: none` hiding the consent banner, a variable `--shade-…`) | Class ids under `shade-` or `site-` and variable names under `shade-` are refused, in any case; renderers, widgets and the editor keep to those prefixes | `validate.test.ts`: "keeps SHADE's own prefixes …"; `tree-contract.test.ts`: "except that styles keep SHADE's prefixes …" |
| Forging another node's local styles from the tree | Local styles use `data-shade-style`, which the tree refuses (every `data-shade-*`), so only renderers write it | `tree-contract.test.ts`: "on the attributes only renderers write …" (also `data-shade-mode`, `class` and `style`) |
| Borrowing another node's local styles by reusing its id (a copied or imported page, a node given another page's node id by someone locked out of styles) | Local styles are keyed by tree id and node id, and the selector holds both; saving a tree removes the local styles of its removed nodes (step 7) | `origin.test.ts`: "says local styles win over the class being edited" (the same node id in another tree gets none), the agreement test's element in another tree; `references.test.ts`: "keeps node ids apart per tree …"; `validate.test.ts`: "keys local styles by tree, then node" |
| Prototype pollution or lookups that find the prototype (`__proto__`, `constructor` as a property, class, tree or node id) | `__proto__` refused on the raw input and on the copy; names never an `Object.prototype` member; specs read by own key | `validate.test.ts`: "refuses __proto__ anywhere …", "refuses ids that are not names …"; `properties.test.ts`: "reads specs by own key only" |
| Denial of service: huge or deeply nested styles, variable loops, answers far larger than the request | Size and depth checked iteratively before parsing (and again on the copy); counts limited; loops refused, and resolving stops at a fixed depth; at most 200 issues, keys cut to 40 characters | `validate.test.ts`: "refuses input that is too deep or too large …", "refuses more than the limits allow", "… refer back to themselves", "lists at most MAX_ISSUES issues …" |
| Values that publish but mislead (the editor's indicator saying one thing, the page doing another) | Equal specificity everywhere, one order shared by the compiler and the origin rules, the states that hold together counted as the browser does, and values CSS would drop refused | `origin.test.ts`: "the origin rules agree with the compiled CSS", "counts the states that hold together …"; `validate.test.ts`: "values CSS would drop" |
| A bug in the writer publishing a broken stylesheet | `compileStyles` checks its own output against the compiler's grammar and throws instead of returning it | `compile.test.ts`: `cssProblem` tests |
| Making SHADE's widgets unreadable through the theme's variables they read (`--color-text` as the background) | Not prevented here: widgets read the theme's variables on purpose; B6's contrast check at publish catches unreadable colours | to come with B6 |

**Not covered here:** who may change which styles (the `styles` lock and the roles, C6), storing and publishing them
and removing orphaned local styles on save (platform step 7), and the client's Custom CSS field (0018), which stays
as it is until it is replaced.

## Revisit when
- A property or value is needed that the allow-list refuses: add it with its kinds, units and keywords, never as
  free text.
- Sites need more modes than light and dark (a high-contrast or brand mode): `MODES` grows, with its media query
  where one exists.
- A shorthand is wanted for smaller output: the origin rules must then account for it.
- Dimitri decides, before C3, that local styles should win over classes at every breakpoint (point 6), or that
  container queries should rank elsewhere: the cascade order changes in `cascade.ts` alone, and the agreement test
  keeps the compiler and the origin rules together.
