# 0062 — Styles are classes, variables and breakpoints, compiled once

**Status: Proposed** (October 2026). Step B3 of the website editor plan (`docs/website-editor-plan-2026-10-18.md`),
which the plan named as needing this decision. It builds on the node tree (0060) and replaces the theme's place in
layered design (0018).

## Context
The editor plan's research found that what makes Oxygen 6, Bricks, Webflow and Webstudio feel developer-grade is real
CSS: styling that starts from classes, controls that map 1:1 to CSS properties, states, variables with light and dark
modes, a breakpoint cascade, and indicators that show where each value comes from. None of them offers container
queries, and the ones that let editors type CSS let them type anything a stylesheet can do: load other files, close
the `<style>` element, or (in old browsers) run script.

The tree (0060) already gives every element a list of class ids and every node an id, and keeps styles out of the
tree, keyed by class and node id. Today's theme (0018) is a set of tokens turned into CSS variables that the 17 old
blocks read, with the client's own CSS on top.

## Decision
1. **A new framework-free package, `@shadecms/styles`** (`packages/styles`), with no dependencies at all. It knows
   nothing of core, the database, a framework or the tree's code: it reads class ids and node ids as strings in the
   tree's patterns, so the renderers, the editor and core can all use it. Styles are kept apart from the tree, keyed
   by class id and node id, the way Webstudio keeps style sources apart from instances.
2. **The model** (`StyleSheet`, version 1):
   - **classes**: named, reusable, with an id (what elements carry) and a name (what the editor shows, never written
     to CSS). Their order in the list is their order in the cascade;
   - **local styles**: one node's own styles, by node id, after every class;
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
   - no `url()` but a media library image (resolved when compiling and checked again) or a path on the site;
   - no `expression()`, `behavior` or `-moz-binding`: there is no kind for them;
   - no escape or character that closes a string, a declaration, a block or the `<style>` element: keywords come
     from lists, font names are letters, digits, spaces, dashes and underscores (quoted by the compiler), and
     `content` (only on `::before` and `::after`) is written with every character but letters, digits and spaces
     as a hex escape.
   `validateStyles` is the gate before styles are stored; it collects every issue with its path.
4. **The compiler** (`compileStyles`) validates again and writes **one ordered, minified CSS file** at publish:
   the variables as custom properties (each collection's default mode on `:root`, the other modes under
   `prefers-color-scheme` when no mode is picked and under `[data-shade-mode=…]` when one is), then every rule in
   cascade order, consecutive rules under the same query sharing one block. The same styles always give the same
   bytes, whatever order their keys came in (snapshot tests). A last check (`cssProblem`) on the output refuses
   anything the compiler should never write; a failure there throws, as it can only be a bug.
5. **The cascade is the order** (`cascade.ts`). Every selector has the same specificity (one class or attribute; a
   state wrapped in `:where()`; a pseudo-element), so the order alone decides:
   1. states outermost: no state, then hover, focus, focus-visible, active, disabled (a hover colour set at the base
      still shows on a phone where the phone's own colour is set without a state, as specificity would have it);
   2. conditions: the base, the breakpoints in cascade order, then the container queries;
   3. sources: the classes in their listed order, then local styles.
   The order of the classes on an element doesn't matter, only the sheet's.
6. **Where values come from** (`originOf`, `originsOf`): for an element (its classes and node id), a property and
   what the editor is editing (a class or the local styles, at a breakpoint or under a container query, in a state,
   on a pseudo-element), the winning value and how it relates to the edited rule: `here`, another `breakpoint`, a
   `container` query, the stateless rule (`state`), another `class`, the `local` styles, or `none` (with whether the
   property is inherited from an ancestor). It also says when the edited rule sets the property but loses, lists
   every value that applies in order, and follows a variable to its value in every mode. It reads the cascade
   through the same functions the compiler writes with, and a test reads the compiled CSS the way a browser does to
   prove they agree for every element, context and property of a sample site, desktop-first and mobile-first.
7. **Rendering** (B4): an element's `class` attribute holds its class ids as they are (a selector escapes a leading
   digit); a node with local styles gets `data-shade-style="<node id>"`, which only renderers can write, since the
   tree refuses every `data-shade-*` attribute (0060). The page picks a mode with `data-shade-mode` on `<html>`.
8. **The theme becomes the default variables** (`themeVariables`, `themeStyleSheet`): today's tokens (0018) are a
   collection `theme` with one mode, keeping every custom property's name and value (`--color-primary`,
   `--font-body`, `--text-lg`, `--space-4`, `--radius`, `--container`); the large text steps become fluid values whose
   `clamp()` is the one `themeToCssVariables` writes. A test compares the two for two themes.
9. **Accessibility helpers for B6** (`contrast.ts`): the contrast of two colours as WCAG 2.2 defines it, with
   see-through colours composited, resolving variables in every mode the site has, and the thresholds for text, large
   text, AAA and non-text parts.

## Earlier decisions and what changes
- **0018** (layered design, theme first): "theme first, client CSS on top" becomes "variables first, classes on top".
  The theme's tokens are the default variable collection, with the same custom properties, so the old blocks read
  the same values while both exist. The theme screen and its Custom CSS field are unchanged until the website plugin
  (platform step 7) and editor plan C3 replace them; the new editor itself gives no free CSS.
- **0060** (the node tree): no schema change. It said elements carry "style class ids (B3's)" and that styles live
  outside the tree, keyed by class and node id; this decision settles how they render: class ids as they are in
  `class`, local styles through `data-shade-style`, one of the `data-shade-*` attributes 0060 keeps for renderers.
  Its `styles` lock (C6) covers a node's `classes` and its local styles here.
- **0004** (static files only): the CSS is compiled once at publish into a static file; nothing is computed per
  request.
- **0019** (WCAG 2.1 AA): contrast is computed from the variables in every mode, for B6 to enforce on publish.
- **0053** and **0054**: unchanged. Styles add no plugin ability, so nothing new appears on the consent screen; a
  failure of the compiler's last check is a bug, reported through the error log by whatever publishes (step 7).

## Consequences
- The editor's style panel (C3) builds on this model: one control per allowed property, the origin kinds as its
  indicators, the variables and modes as its pickers. Adding a property is adding it to the allow-list with its
  kinds, units and keywords, never loosening a check.
- Storing styles, running `validateStyles` on save and `compileStyles` on publish, resolving media for background
  images, and enforcing the `styles` lock are the website plugin's (platform step 7, C3, C6). Saving through core
  must run `validateStyles` as the API's gate, as `validateTree` is for trees.
- Local styles are keyed by node id across the site. Tree node ids are random (`createNodeId`), and a node in a
  component's tree is styled the same in every instance; whoever copies a page or component gives the copy new ids
  (the tree's `duplicateNode` does).
- Renaming a variable changes the name every reference uses; the editor rewrites references when it renames
  (C3). Inheritance from ancestors is only flagged (`inherits`): which ancestor a value comes from is the editor's to
  find in the tree.
- Web fonts (`@font-face`) stay the theme's (`fontFacesCss`) until the website plugin owns fonts; the compiler writes
  no at-rule but `@media` and `@container`.
- The package's tests read core's theme and the tree by path, to compare the theme and to check both packages agree
  on class ids, node ids and the attributes only renderers write; the package itself imports nothing.

## Threat model
Attackers: an editor with fewer rights than the styles need, a compromised editor account, the AI tools writing what
a prompt injection asked for, and anyone who can send crafted styles to the API.

| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| Closing the `<style>` element (`</style><script>`) from a value, a font name, `content` or a class name | No free text: keywords from lists, font names from a narrow pattern, `content` hex-escaped, names never written; the output check refuses any `<` | `validate.test.ts`: "refuses font names that would end the string …", "refuses labels with control characters, and keeps class names out of the CSS"; `compile.test.ts`: "keeps a pseudo-element's content a string that cannot close anything", `cssProblem` "refuses what the compiler never writes" |
| Ending a declaration or block to add their own rules (`red;}body{…}`) | Values are typed objects; a keyword must be the property's; units, colours and numbers have patterns and ranges | `validate.test.ts`: "refuses keywords that are not the property's …", "refuses text where a value should be …", "refuses colours that are not hex", "refuses units …"; `properties.test.ts`: every property "refuses a kind it does not take, and an unknown keyword" |
| Loading another stylesheet or font (`@import`, `@font-face`) | No property is an at-rule; the output check allows only `@media` and `@container` | `validate.test.ts`: "refuses properties off the allow-list …"; `cssProblem` test |
| Script through CSS (`expression()`, `behavior`, `-moz-binding`, `javascript:` in `url()`) | No kind for them; images only from the media library or the site; the resolved address checked again; the output check | `validate.test.ts`: "refuses images that are not the media library's or the site's …"; `properties.test.ts`: "leaves out an image whose media no longer resolves, or resolves to an unsafe address"; `compile.test.ts`: "resolves media images when compiling …" |
| Tracking visitors or leaking through background images on another host (`url(//evil…)`, `https://evil…`, `data:`) | Site paths only (not `//`, no `..`), or media library ids resolved by SHADE | the same tests |
| Free selectors that reach other parts of the page or the editor (`body`, `*`, `[data-shade-node]`, `:has()`) | Rules only name a state and a pseudo-element from lists; selectors are built from class ids and node ids in narrow patterns | `validate.test.ts`: "limits selectors to the states and pseudo-elements", "refuses ids that are not names …"; `compile.test.ts`: "gives every selector the same specificity …" |
| Forging another node's local styles from the tree | Local styles use `data-shade-style`, which the tree refuses (every `data-shade-*`), so only renderers write it | `tree-contract.test.ts`: "on the attributes only renderers write …" (also `data-shade-mode`, `class` and `style`); `origin.test.ts`: "says local styles win over the class being edited" (another node's never apply) |
| Prototype pollution or lookups that find the prototype (`__proto__`, `constructor` as a property, class or node id) | `__proto__` refused on the raw input; names never an `Object.prototype` member; specs read by own key | `validate.test.ts`: "refuses __proto__ anywhere …", "refuses ids that are not names …"; `properties.test.ts`: "reads specs by own key only" |
| Denial of service: huge or deeply nested styles, variable loops | Size and depth checked iteratively before parsing; counts limited; loops refused, and resolving stops at a fixed depth | `validate.test.ts`: "refuses input that is too deep or too large …", "refuses more than the limits allow", "… refer back to themselves" |
| Values that publish but mislead (the editor's indicator saying one thing, the page doing another) | Equal specificity everywhere, one order shared by the compiler and the origin rules | `origin.test.ts`: "the origin rules agree with the compiled CSS" |
| A bug in the writer publishing a broken stylesheet | `compileStyles` checks its own output and throws instead of returning it | `compile.test.ts`: `cssProblem` tests |

**Not covered here:** who may change which styles (the `styles` lock and the roles, C6), storing and publishing them
(platform step 7), and the client's Custom CSS field (0018), which stays as it is until it is replaced.

## Revisit when
- A property or value is needed that the allow-list refuses: add it with its kinds, units and keywords, never as
  free text.
- Sites need more modes than light and dark (a high-contrast or brand mode): `MODES` grows, with its media query
  where one exists.
- A shorthand is wanted for smaller output: the origin rules must then account for it.
