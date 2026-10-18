# 0064 — Interactions are data, run by one small runtime

**Status: Proposed** (October 2026). Step B5 of the website editor plan (`docs/website-editor-plan-2026-10-18.md`),
which the plan named as needing this decision. It builds on the node tree (0060), the expressions' island actions
(0061, `playInteraction`) and the styles' breakpoints and variables (0062).

## Context
The editor plan's research found declarative interactions (a trigger, a target, a timeline) in Webflow (with GSAP)
and Framer, and none that respects reduced motion by default or keeps click effects reachable from the keyboard.
Builders that let editors write animation code or CSS hand them everything a script or a stylesheet can do, and
animation libraries are large: GSAP alone is bigger than everything else a static SHADE page loads.

The tree (0060) keeps interactions outside the tree, as it keeps styles, and its island actions (0061) already have
`playInteraction`, which names an interaction by id (`InteractionId`) and is refused unless `validateTree` is told
which interactions exist (`interactions`). Node ids are unique within one tree only, so the styles key local styles by
tree id and node id (0062); the same holds here. Every browser SHADE supports has the Web Animations API
(`element.animate()`), individual transform properties (`translate`, `scale`, `rotate`) and `IntersectionObserver`.

## Decision
1. **A new framework-free package, `@shadecms/interactions`** (`packages/interactions`). It depends on `@shadecms/tree`
   and `@shadecms/styles` (workspace packages, no new dependency) for validation: the tree's nodes and
   `InteractionId`, the styles' breakpoints, variables and value types. Its runtime (`@shadecms/interactions/runtime`,
   `runtime.ts`) imports nothing at all.
2. **The model** (`SiteInteractions`, version 1): interactions **by tree id** (`trees: { <tree id>: Interaction[] }`),
   each naming nodes of its own tree:
   - `id`, unique in its tree (the tree's `InteractionId`), and an optional `label` for the editor;
   - **`trigger`**: `load`; `hover` on a node (pointer over or focus inside, so the keyboard gets it too; leaving plays
     it back); `click` on a node (`toggle`: a second click plays it back); `inView` of a node from a `threshold`
     (`once`, default true; otherwise leaving plays it back); `scrollProgress` between a `start` and an `end` of the
     page's scroll or of a node's way through the viewport; and `action`, played only by an island's
     `playInteraction`;
   - **`targets`**: 1–16 element nodes of the same tree;
   - **`animation`**: `keyframes` with one timing, or a `timeline` of up to 16 steps, each with its own targets (among
     the interaction's), start (`at`), keyframes and timing. A keyframe animates opacity, the transform parts
     `translateX`, `translateY`, `scale` and `rotate`, `blur`, and `color` or `backgroundColor` through the styles'
     colour variables only; a timing has a duration, a delay, an easing from a fixed list (`EASINGS`: the CSS
     keywords and five cubic curves), 1–10 iterations and a direction (`normal`, `alternate`);
   - **`scope`**: the base and the styles' breakpoints it plays at, each meaning the widths where it is the one that
     applies (desktop-first with 991 and 767: the base from 992, the 991 one 768–991, the 767 one up to 767);
   - **`reducedMotion`**: `opacity` (the default: drop translate, scale, rotate and blur, keep opacity and colours),
     `end` (show the end at once) or `skip` (play nothing). There is no choice that ignores the visitor's setting.
3. **No free text.** Values are typed as the styles' (`LengthValue`, `AngleValue`, `TimeValue`, `NumberValue`,
   `VarValue`), each with the units and ranges its part takes; fractions and counts are plain numbers. There is no
   CSS string anywhere: no free easing, no `cubic-bezier()`, no hex colour (a colour follows the site's modes), no
   property outside the keyframe's nine keys.
4. **`validateInteractions` is the gate before interactions are stored**, run against the site's validated trees
   (`trees: (treeId) => NodeTree`) and styles (`styles`), and it gives back the plain copy it checked:
   - the raw input's size and depth before anything reads it, no `__proto__`; a JSON copy read once (a getter or a
     Proxy can't show the checks one value and the page another); strict shapes; at most 5,000 trees, 64
     interactions a tree, 16 targets, 16 steps, 8 keyframes; at most 200 issues listed;
   - names: tree ids as the styles' `TREE_ID`, interaction ids as the tree's `InteractionId`, never
     `Object.prototype`'s members, unique;
   - references, deny by default: without the trees every interaction is refused, without the styles every scope and
     colour. Every trigger and target is an **element** of its tree (a text, an If or a component instance has no
     element of its own); a click trigger is **already interactive**: a button, a summary, a link with an `href`, or
     an input of type button, submit, reset, checkbox or radio, never a `div` and never something a `tabindex` makes
     focusable; colours are the styles' colour variables (never under `shade-`); breakpoints are the styles';
   - **time**: a timeline runs at most 20 seconds, and **at most five seconds when no visitor starts it** (`load`,
     `inView`, `action`, which an island may run on load: WCAG 2.2.2); a step that repeats takes at least 350 ms each
     time (no more than three flashes a second, WCAG 2.3.1); there is no endless loop.
5. **The page's JSON** (`page.ts`). `pageInteractions(interactions, treeIds, styles)` takes the interactions of the
   trees a page renders (its own and its components'), fills in defaults, writes times in milliseconds and scopes as
   width bands, and gives **null for a page without interactions, which then loads no runtime**.
   `serializePageInteractions` writes it as JSON with `<`, `>`, `&`, U+2028 and U+2029 escaped, for
   `<script type="application/json" id="shade-interactions">`. No code is generated. A renderer writes
   `data-shade-interaction="<tree id>:<node id>"` (`interactionAttribute`) on the nodes of `interactionNodes`; the
   tree refuses every `data-shade-*` attribute, so only renderers write it.
6. **One small runtime** (`runtime.ts`: about 150 lines of types and lists, 180 of JSON check and 450 that play,
   comments included), plain TypeScript on the Web Animations API, no animation library:
   - it reads the JSON again (`readPageInteractions`): strict keys, every string from a list or a narrow pattern,
     every number finite and in range; keyframes are built from those parts only (`var(--brand)`, `0px 24px`), so a
     stale or edited copy in the page can't become anything else;
   - it binds triggers to the marked elements when it starts, and finds a trigger's targets **nearest to the element
     that triggered** (the same card in a loop, the same instance of a component), else every one on the page;
   - a timeline's steps are animations that all end together (`endDelay`), so they play, reverse and follow the
     scroll as one; `fill: both`, so an `inView` entrance shows its first keyframe until it is seen (without
     JavaScript, or without `IntersectionObserver`, the content just shows);
   - `prefers-reduced-motion` is read every time something plays;
   - an interaction scoped to some widths plays only there (`matchMedia`), and its animations are cancelled when the
     page leaves them;
   - **clicks**: it listens to `click` only, on elements that are already interactive (`takesClicks`), which browsers
     also click from Enter and Space; it never adds a `tabindex`, a role or a key handler, and reports a click
     trigger on anything else instead of binding it;
   - **`play(id, { tree, from })`** is what an island's `playInteraction` calls: it plays from the start, from the
     element whose action ran (`from`), and resolves when the animations finish. It throws an `InteractionError`
     for an id the page doesn't have, one two trees have without `tree`, and one that follows the scroll;
   - **`stop()`** removes every listener, observer, media query listener and animation frame and cancels every
     animation, leaving the elements as their styles say;
   - what it can't do it reports through `reportError`, which the error log's `reportErrors` (0054) sees.
7. **`interactionLookup(site, treeId)`** is `validateTree`'s `interactions` option for a tree, and
   **`interactionReferences(site, treeId, tree)`** lists the interactions that name nodes a saved tree no longer has.

## Earlier decisions and what changes
- **0060** (the node tree): no schema change. It said interactions stay outside the tree, keyed by node id; this
  decision keys them by tree id first, as 0062 did for local styles, and adds `data-shade-interaction` to the
  `data-shade-*` attributes only renderers write. The `interactions` option of `validateTree` is per tree
  (`interactionLookup`). Its locks have no part for interactions; who may change them is C6's (see Consequences).
- **0061** (expressions, island actions): `playInteraction` names an interaction of the island's tree, and B4's
  islands runtime calls `play(id, { tree, from })`. `load` may run `playInteraction` (`LOAD_ACTIONS`), so an
  interaction with the `action` trigger is held to the five seconds of what starts by itself. A click trigger is
  stricter than the tree's `EVENT_TAGS.click`, which takes any `input`: here only button-like inputs, whose click
  the keyboard reaches.
- **0062** (styles): breakpoints and colour variables come from the styles; variables under `shade-` stay SHADE's.
  An interaction animates the individual `translate`, `scale` and `rotate` properties, `filter`, `opacity`, `color`
  and `background-color`; while it holds its end (`fill: both`) its values win over the styles' for those
  properties on its targets, as an inline animation does in CSS.
- **0019** (WCAG 2.1 AA): click interactions only on what the keyboard reaches (2.1.1), hover also on focus, motion
  that starts by itself within five seconds (2.2.2), no flashing (2.3.1), and reduced motion honoured with no way
  to turn it off (2.3.3, AAA, taken as a rule).
- **0054** (the error log): unchanged. The runtime reports through `reportError`, which `reportErrors` sends as a site
  error; its messages hold interaction ids and tag names only, never a visitor's data.
- **0053** (visitor routes): unchanged; interactions call no route and add no plugin ability.
- **0004** (static files): the JSON is written at publish with the page; nothing is computed per request.
- **The editor plan** ("Reduced motion drops movement and keeps opacity"): it keeps colours too, since a colour
  change is not movement, and an interaction may choose `end` or `skip` instead. An `action` trigger is added for
  interactions only an island plays.

## Consequences
- **The renderers (B4)** call `pageInteractions` per page and load nothing when it gives null; write
  `data-shade-interaction` on the nodes of `interactionNodes` (for a component, its tree id: a node of a component is
  marked in every instance); write the JSON with `serializePageInteractions`; and start the runtime
  (`startPageInteractions()`) after their islands have hydrated. The runtime binds the elements present when it starts:
  an island that replaces its marked elements restarts it (`stop()`, then start again). Their islands' runtime calls
  `play(id, { tree, from })` for `playInteraction`, and their conformance suite checks the markers.
- **Platform step 7** stores interactions beside the trees and styles, runs `validateInteractions` with the trees and
  the styles on save (and stores the copy it gives back), and, in the same transaction as a tree's save, removes or
  refuses the interactions `interactionReferences` lists, so a node given a removed node's id never picks up its
  interactions; deleting a tree removes its interactions, copying a page copies them under the copy's id. Saving
  styles that remove a breakpoint or a colour variable an interaction uses is refused there too (validating the
  interactions again); a page published meanwhile leaves out a breakpoint that is gone (`widthBands`).
- **The editor's interactions panel (C7)** builds on this model: the trigger and its node, the targets, a keyframe
  editor per part with the styles' units, the easing list, the breakpoints and the reduced-motion choice, with the
  issues' paths to point at the field.
- **Roles (C6)**: 0060's locks have no part for interactions. Until C6 decides, interactions are a designer's, like
  styles; whether the `styles` lock covers a node's interactions or a new lock is needed (a tree schema change) is
  C6's question.
- **Accessibility (B6)** can read the interactions to warn about content that starts hidden (`opacity: 0` first) with
  `once: false` and no other way to reveal it.
- A component's interaction that joins two of its root nodes reaches the matching nodes of every instance that shares
  their parent; a component that needs this wraps them in one element.

## Threat model
Attackers: an editor with fewer rights than interactions need, a compromised editor account, the AI tools writing what
a prompt injection asked for, anyone who can send crafted interactions to the API, in-process code that hands the
validator a crafted object, and anything that changes the page's JSON on the way (a stale cache, a proxy).

| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| Script or CSS through a value (`'0;}body{…'` as an opacity, `px;color:red` as a unit, a `cubic-bezier()` or `url()` easing, a hex or free colour) | No free text: values are typed objects with listed units and ranges, easings and directions from lists, colours the styles' colour variables by name; the runtime builds CSS only from numbers, listed units and a name from a narrow pattern, and checks the JSON again in the browser | `validate.test.ts`: "refuses CSS text where a typed value stands …", "takes easings and directions from their lists …"; `runtime.test.ts`: "refuses strings that would leave their place …", "refuses numbers that are not finite …" |
| Closing the `<script type="application/json">` the page's JSON stands in (`</script><script>…`) | Nothing in the JSON is free text; `serializePageInteractions` escapes `<`, `>`, `&`, U+2028 and U+2029 all the same | `page.test.ts`: "serialise to JSON that cannot close the script element …" |
| Reaching other elements through the runtime's selector (`page-1"],body,[x="` as a tree or node id) | Tree, node and interaction ids from one narrow pattern, checked when saved and in the browser; the styles', the tree's and the runtime's patterns agree | `runtime.test.ts`: "refuses strings that would leave their place …"; `page.test.ts`: "name the nodes a renderer marks …", "on what an interaction id is" |
| Running code: generated scripts, `eval`, `new Function`, markup | No code is generated; the runtime reads JSON, imports nothing and has no `eval`, `Function`, `innerHTML` or attribute writes | `runtime.test.ts`: "the runtime file" tests |
| Making a `div` clickable, or a click effect the keyboard can't reach | Click triggers only on elements that are already interactive, checked against the tree on save and on the element in the page; the runtime only listens to `click`, never adds a `tabindex`, role or key handler | `validate.test.ts`: "refuses a click on what a keyboard cannot click …"; `runtime.test.ts`: "binds clicks only to elements that are already interactive …", "knows what is already interactive"; `e2e/tests/interactions.spec.ts`: "plays a click from the keyboard on a button, and never makes a div clickable" |
| Motion that harms visitors: ignoring reduced motion, endless loops, long self-starting animation, flashing | Reduced motion read on every play with no opt-out; 1–10 iterations; at most five seconds for what no visitor starts, twenty otherwise; repeats of at least 350 ms | `validate.test.ts`: "stops what starts by itself within five seconds …", "takes easings …"; `runtime.test.ts`: "honours reduced motion …"; `e2e/tests/interactions.spec.ts`: "drops movement under reduced motion …" |
| Forging the markers from the tree (an editor setting `data-shade-interaction` to borrow another node's interactions) | The tree refuses every `data-shade-*` attribute, so only renderers write it | `page.test.ts`: "on the attribute only renderers write …" |
| Borrowing another page's interactions by reusing its node ids (a copied or imported page, a node given another page's id) | Interactions are keyed by tree id and marked `<tree id>:<node id>`; saving a tree removes or refuses what names its removed nodes (`interactionReferences`, step 7) | `page.test.ts`: "list what a saved tree no longer has …", "on what playInteraction may name …" (another tree's interaction is not this tree's) |
| Prototype pollution or lookups that find the prototype (`__proto__`, `constructor` as a tree or interaction id) | `__proto__` refused on the raw input and the copy; names never `Object.prototype`'s members; records read by own key | `validate.test.ts`: "refuses what is not plain JSON … or holds __proto__ …", "refuses ids that are not names …" |
| Showing the checks one value and the page another (a getter or Proxy) | One JSON copy, read once, is checked and given back; what isn't JSON is refused | `validate.test.ts`: "checks a plain copy …", "refuses what is not plain JSON …" |
| Denial of service: huge or deep input, thousands of animations, scroll handlers on every pixel | Size and depth checked iteratively before parsing; counts limited when saved and when read in the page (512 interactions, 16 targets, 16 steps, 8 keyframes); scroll work once per animation frame; one observer per interaction | `validate.test.ts`: "refuses what is not plain JSON, too large, too deep …", "lists at most MAX_ISSUES issues …"; `runtime.test.ts`: "refuses numbers that are not finite …" (513 interactions), "follows the page's scroll … once per frame" |
| Leaving listeners, observers or animations behind (a page swapped by client-side navigation) | `stop()` removes every listener, observer, media listener and frame and cancels every animation | `runtime.test.ts`: "cleans up on stop …"; `e2e/tests/interactions.spec.ts`: "stops …" |
| A stale or edited JSON in the page | The runtime checks it again and starts nothing, reporting it, when it isn't what `page.ts` writes | `runtime.test.ts`: "does nothing outside a browser, and nothing but report JSON it cannot read" |

**Not covered here:** who may change interactions (C6), storing them and removing broken references on save
(platform step 7), what a renderer marks and loads (B4's conformance suite), and content an editor animates out of
sight: an interaction can fade a node to nothing as styles can hide it, and both leave it in the page for assistive
technology; B6 may warn about it.

## Revisit when
- A part is needed that keyframes don't take (a clip path, a width): add it with its typed value and range here and
  in the runtime's reader, never as free CSS.
- Browsers' scroll-driven animations (`ScrollTimeline`, `ViewTimeline`) are everywhere SHADE supports: the runtime's
  `scrollProgress` can hand them the work instead of a scroll listener, with the same model.
- Islands re-render their marked elements often enough that restarting the runtime is awkward: bind clicks and hovers
  by delegation from the document instead.
- An animation library turns out to be worth its size: ask first (editor plan B5).
