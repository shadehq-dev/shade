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
     `playInteraction`, which plays nothing else (point 7);
   - **`targets`**: 1–16 element nodes of the same tree;
   - **`animation`**: `keyframes` with one timing, or a `timeline` of up to 16 steps, each with its own targets (among
     the interaction's), start (`at`), keyframes and timing. A keyframe animates opacity, the transform parts
     `translateX`, `translateY`, `scale` and `rotate`, `blur`, and `color` or `backgroundColor` through the styles'
     colour variables only; a timing has a duration, a delay, an easing from a fixed list (`EASINGS`: the CSS
     keywords and five cubic curves), 1–10 iterations and a direction (`normal`, `alternate`);
   - **`scope`**: the base and the styles' breakpoints it plays at, each meaning the widths where it is the one that
     applies (desktop-first with 991 and 767: the base above 991, the 991 one above 767 up to 991, the 767 one up to
     767);
   - **`reducedMotion`**: under reduced motion nothing animates over time. `opacity` (the default) keeps the opacity
     and colour changes, drops translate, scale, rotate and blur, and goes straight to the end state; `end` goes
     straight to the whole end state, movement's included; `skip` plays nothing. There is no choice that ignores the
     visitor's setting.
3. **No free text.** Values are typed as the styles' (`LengthValue`, `AngleValue`, `TimeValue`, `NumberValue`,
   `VarValue`), each with the units and ranges its part takes; fractions and counts are plain numbers. There is no
   CSS string anywhere: no free easing, no `cubic-bezier()`, no hex colour (a colour follows the site's modes), no
   property outside the keyframe's nine keys.
4. **`validateInteractions` is the gate before interactions are stored**, run against the site's validated trees
   (`trees: (treeId) => NodeTree`) and styles (`styles`), and it gives back the plain copy it checked:
   - the raw input's size and depth before anything reads it, no `__proto__`; a JSON copy read once (a getter or a
     Proxy can't show the checks one value and the page another); strict shapes; at most 5,000 trees, 64
     interactions a tree, 16 targets, 16 steps, 8 keyframes; at most 200 issues listed. The value limit
     (`MAX_VALUES`, 320,000) holds one tree at every one of those limits (about 284,000 values), not a whole site:
     **interactions are validated a tree at a time** (`validateTreeInteractions(treeId, interactions, options)`),
     when that tree is saved, never a site's as one document;
   - names: tree ids as the styles' `TREE_ID`, interaction ids as the tree's `InteractionId`, never
     `Object.prototype`'s members, unique;
   - references, deny by default: without the trees every interaction is refused, without the styles every scope and
     colour. Every trigger and target is an **element** of its tree (a text, an If or a component instance has no
     element of its own); a click trigger is **already interactive**: a button, a summary, a link with an `href`, or
     an input of type button, submit, reset, checkbox or radio, never a `div` and never something a `tabindex` makes
     focusable; colours are the styles' colour variables (never under `shade-`); breakpoints are the styles';
   - **time**: a timeline runs at most 20 seconds, and **at most five seconds when no visitor starts it** (`load`,
     `inView`, `action`, which an island may run on load: WCAG 2.2.2); a step that repeats takes at least 350 ms each
     time, whatever it animates; there is no endless loop;
   - **no flashing** (WCAG 2.3.1, `flashes.ts`): nothing a node shows flashes more than three times in any second. A
     flash is a pair of opposing changes, so the rule the validator enforces is: **no eight changes of what one node
     shows start within less than a second.** What a node shows is counted together: its opacity, its colour and
     background colour, and movement that hides it, which counts as opacity 0 does (`HIDING`: a scale of 0.1 or
     less, a blur of 8px or 0.5rem or more, a translate on either axis of its own size, the screen's or 1000px or
     more). Within an interaction a node also shows what its animated ancestors do (a card's fade fades its image),
     so their changes join its own. A change is a stretch where a value only rises or only falls (an opacity) or
     moves from one colour to another, or between shown and hidden; keyframes that keep going one way are one change,
     a value that turns back starts a new one, and jumps count (two keyframes at one offset, a repeat starting over,
     the element's own value giving way to the first keyframe at the start). Changes of different parts or nodes
     that start within 8 ms of the first of a group (`FOLD_MS`) are seen as one; two of one part of one node always
     count as two. When each change starts is worked out from the step's start, the iteration and direction, the
     computed offsets (missing ones spread evenly, as CSS does) and the easing curve itself, which may crowd
     keyframes together and, for the `-back` easings, adds turns of its own. Every step that animates a node adds its
     changes (even where a later step's animation would cover an earlier one's); two interactions are counted apart,
     each playing from its own trigger, except those a tree plays on `load`, which start together and are counted
     together (their delays kept); movement that doesn't hide a node isn't counted (translation counts as hiding
     from 100%, 100vw or 100vh, or 1000px / 62.5rem; a smaller back and forth isn't counted). An interaction that follows
     the scroll has no time of its own, so there eight changes at all are too many.
5. **The page's JSON** (`page.ts`). `pageInteractions(interactions, treeIds, styles)` takes the interactions of the
   trees a page can render, fills in defaults, writes times in milliseconds and scopes as width bands, and gives
   **null for a page without interactions, which then loads no runtime**. **`treeIds` is the static set**: the page's
   own tree and every component tree it can render whatever its Ifs show, worked out at publish (0004). Never the
   trees one visitor's page showed, which would make the JSON, and the cached HTML, differ per visitor. The width
   bands are drawn with the very media queries the styles compile (`(max-width:991px)` desktop-first,
   `(min-width:768px)` mobile-first) and their opposites (`{ above: 767, atMost: 991 }`), so the runtime and the
   styles agree at every width, fractional ones at a browser zoom included, and no width falls between two bands.
   `serializePageInteractions` writes it as JSON with `<`, `>`, `&`, U+2028 and U+2029 escaped, for
   `<script type="application/json" id="shade-interactions">`. No code is generated. A renderer writes
   `data-shade-interaction="<tree id>:<node id>"` (`interactionAttribute`) on the nodes of `interactionNodes`; the
   tree refuses every `data-shade-*` attribute, so only renderers write it.
6. **One small runtime** (`runtime.ts`: about 170 lines of types and lists, 230 of JSON check, offsets and bands,
   and 580 that play, comments included), plain TypeScript on the Web Animations API, no animation library:
   - it reads the JSON again (`readPageInteractions`): strict keys, every string from a list or a narrow pattern,
     every number finite and in range, keyframe offsets in order (`animate()` throws on ones that go back), and at
     most five seconds for what starts by itself; keyframes are built from those parts only (`var(--brand)`,
     `0px 24px`), so a stale or edited copy in the page can't become anything else, and is refused before anything
     is bound;
   - it binds triggers to the marked elements when it starts, and finds a trigger's targets **nearest to the element
     that triggered** (the same card in a loop, the same instance of a component), else every one on the page;
   - a timeline's steps are animations that all end together (`endDelay`), so they play, reverse and follow the
     scroll as one; `fill: both`, so an `inView` entrance shows its first keyframe until it is seen (without
     JavaScript, or without `IntersectionObserver`, the content just shows);
   - **`inView`** counts an element as seen when `threshold` of it is in view, **or `threshold` of the screen when it
     is taller than the screen**, whose share of it could never reach a high threshold: a tall section is never
     left hidden. The observer reports crossing 0 and the threshold; while an element is partly in view, the scroll
     (once per frame) looks at it again. An element with no height is wholly in view while its top is on the screen
     (edges included), as the observer counts it, and not at all otherwise;
   - **`prefers-reduced-motion` is read every time something plays**: a run built before the visitor changed the
     setting (a second hover, a toggle's second click, an entrance prepared paused, every scroll seek) is built again.
     When reduced motion leaves keyframes out, the others keep their offsets;
   - **runs never pile up**: when a run is built on elements another run of the interaction animates (repeated
     trigger elements whose nearest targets are the page's one title, a play whose targets are the page's), the
     other gives up those elements only and keeps the rest and its place. Seeking never takes them back, so two
     scroll-linked cards never rebuild a shared title on every frame; playing a run again (a hover, a click, coming
     into view) does. The runs of elements gone from the page are dropped once nothing they animate is left;
   - an interaction scoped to some widths plays only there (`matchMedia`), and its animations are cancelled when the
     page leaves them;
   - **clicks**: it listens to `click` only, on elements that are already interactive (`takesClicks`), which browsers
     also click from Enter and Space; it never adds a `tabindex`, a role or a key handler, and reports a click
     trigger on anything else instead of binding it;
   - **`play(id, { tree, from })`** is what an island's `playInteraction` calls: it plays an `action` interaction
     from the start, from the element whose action ran (`from`), and resolves when the animations finish. It
     **rejects, never throws**, with an `InteractionError` for an id the page doesn't have (`unknown`), one two trees
     have without `tree` (`ambiguous`), and one that isn't an `action` interaction (`not-playable`), so
     `play(id).catch(report)` stops the action chain and reports, as 0061 requires;
   - **`stop()`** removes every listener, observer, media query listener and animation frame and cancels every
     animation, leaving the elements as their styles say. **Starting that fails part way** (an observer that can't
     be made, say) removes what it bound, cancels what it played, reports it (`start`) and gives a runtime that does
     nothing; **an animation the browser refuses** (`animate()` throwing) is reported (`animation`), never thrown
     out of an event listener, and the rest keeps working;
   - what it can't do it reports through `reportError`, which the error log's `reportErrors` (0054) sees.
7. **`interactionLookup(site, treeId)`** is `validateTree`'s `interactions` option for a tree: **`playInteraction`
   names only the tree's `action` interactions**, the ones `play()` plays, each held to the five seconds of what
   starts by itself. A hover, click or in-view interaction starts only as its trigger says, so an island's `load`
   can't start twenty seconds of a hover's motion, and a scroll interaction, which can't be played, is never named
   by an action that would fail each time it runs. For each it gives how long it runs (`{ duration }`), and
   **`validateTree` holds what one `load` plays to five seconds in all** (`MAX_LOAD_INTERACTION_MS` in
   `@shadecms/tree`): its `playInteraction` actions run one after the other, so their times add up, and a load
   chain of sixteen five-second plays is refused. When the `interactions` option says only true or false (no
   times), a `load` plays one interaction at most; the option still takes a plain boolean, so earlier callers keep
   working. **`interactionReferences(site, treeId, tree)`** lists the
   interactions that name nodes a saved tree no longer has.

## Earlier decisions and what changes
- **0060** (the node tree): no schema change. It said interactions stay outside the tree, keyed by node id; this
  decision keys them by tree id first, as 0062 did for local styles, and adds `data-shade-interaction` to the
  `data-shade-*` attributes only renderers write. The `interactions` option of `validateTree` is per tree
  (`interactionLookup`). Its locks have no part for interactions; who may change them is C6's (see Consequences).
- **0061** (expressions, island actions): `playInteraction` names an `action` interaction of the island's tree
  (and no other kind), and B4's islands runtime calls `play(id, { tree, from })`, whose errors are rejections it
  reports. `load` may run `playInteraction` (`LOAD_ACTIONS`), so an interaction with the `action` trigger is held to
  the five seconds of what starts by itself, and the plays of one `load` to five seconds in all (`validateTree`, a
  backwards-compatible change to `@shadecms/tree`: the `interactions` option may give `{ duration }` instead of
  true). A click trigger is stricter than the tree's `EVENT_TAGS.click`, which
  takes any `input`: here only button-like inputs, whose click the keyboard reaches.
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
- **0004** (static files): the JSON is written at publish with the page, from the static set of trees the page can
  render; nothing is computed per request or per visitor.
- **The editor plan** ("Reduced motion drops movement and keeps opacity"): it keeps colours too, since a colour
  change is not movement, goes straight to the end state instead of fading, and an interaction may choose `end` or
  `skip` instead. An `action` trigger is added for
  interactions only an island plays.

## Consequences
- **The renderers (B4)** call `pageInteractions` per page at publish, with every tree the page can render (never
  the trees one visitor's Ifs showed), and load nothing when it gives null; write
  `data-shade-interaction` on the nodes of `interactionNodes` (for a component, its tree id: a node of a component is
  marked in every instance); write the JSON with `serializePageInteractions`; and start the runtime
  (`startPageInteractions()`) after their islands have hydrated. The runtime binds the elements present when it starts:
  an island that replaces its marked elements restarts it (`stop()`, then start again). Their islands' runtime calls
  `play(id, { tree, from })` for `playInteraction`, and their conformance suite checks the markers.
- **Platform step 7** stores interactions beside the trees and styles, runs `validateTreeInteractions` for the tree
  being saved, with the trees and the styles (and stores the copy it gives back), and, in the same transaction as a
  tree's save, removes or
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
| Closing the `<script type="application/json">` the page's JSON stands in (`</script><script>…`) | Nothing in the JSON is free text; `serializePageInteractions` escapes `<`, `>`, `&`, U+2028 and U+2029 all the same | `page.test.ts`: "serialise to JSON that cannot close the script element …"; `e2e/tests/interactions.spec.ts`: "writes JSON nothing in it can close …" (the real serialiser, a real parser) |
| Reaching other elements through the runtime's selector (`page-1"],body,[x="` as a tree or node id) | Tree, node and interaction ids from one narrow pattern, checked when saved and in the browser; the styles', the tree's and the runtime's patterns agree | `runtime.test.ts`: "refuses strings that would leave their place …"; `page.test.ts`: "name the nodes a renderer marks …", "on what an interaction id is" |
| Running code: generated scripts, `eval`, `new Function`, markup | No code is generated; the runtime reads JSON, imports nothing and has no `eval`, `Function`, `innerHTML` or attribute writes | `runtime.test.ts`: "the runtime file" tests |
| Making a `div` clickable, or a click effect the keyboard can't reach | Click triggers only on elements that are already interactive, checked against the tree on save and on the element in the page; the runtime only listens to `click`, never adds a `tabindex`, role or key handler | `validate.test.ts`: "refuses a click on what a keyboard cannot click …"; `runtime.test.ts`: "binds clicks only to elements that are already interactive …", "knows what is already interactive"; `e2e/tests/interactions.spec.ts`: "plays a click from the keyboard on a button, and never makes a div clickable" |
| Motion that harms visitors: ignoring reduced motion, endless loops, long self-starting animation | Reduced motion read on every play, also for animations built before the visitor changed it, with no opt-out; 1–10 iterations; at most five seconds for what no visitor starts, twenty otherwise, checked when saved and again in the page; repeats of at least 350 ms | `validate.test.ts`: "stops what starts by itself within five seconds …", "takes easings …"; `runtime.test.ts`: "honours reduced motion …", "reads reduced motion every time something plays …", "refuses what starts by itself for longer than five seconds …"; `e2e/tests/interactions.spec.ts`: "drops movement under reduced motion …", "reads reduced motion again when the visitor changes it …" |
| Flashing (WCAG 2.3.1) inside one repeat (eight alternating keyframes in 350 ms, ten times), across a timeline's steps (sixteen back-to-back 50 ms steps), in one quick run, through an easing that crowds keyframes or overshoots, or through the scroll; split over parts that each stay under the count (six opacity keyframes in a second plus a background step), over a node and its ancestor, or through movement that hides (scale 0 and 1 over eight keyframes in 350 ms, ten times) | What a node shows counted together, per change, with its animated ancestors' changes and hiding movement as opacity 0, changes within 8 ms seen as one, through the computed offsets, the easing curve, iterations, direction and jumps, across every step: no eight changes within a second, none at all past seven for what follows the scroll | `validate.test.ts`: "counts flashes per change of opacity or a colour …", "counts what a node shows together …", "reads the easings as their curves …" |
| Getting around the five seconds through `playInteraction` (an island's `load` starting a hover's twenty seconds, or chaining sixteen five-second plays), or naming an interaction that fails every time | `playInteraction` names only `action` interactions (`interactionLookup`), and `play()` rejects every other kind; the plays of one `load` add up to five seconds at most, one play when their times aren't known | `page.test.ts`: "on what playInteraction may name: action interactions only …", "on what load may play in all …"; `events.test.ts` (tree): "keeps what load plays to five seconds in all …"; `runtime.test.ts`: "plays by id for playInteraction …"; `e2e/tests/interactions.spec.ts`: "rejects playInteraction of what isn't an action interaction …" |
| Content left hidden for good: an entrance with a high threshold on an element taller than the screen, or played back as soon as the page scrolls because its trigger has no height | Seen at `threshold` of the element or of the screen, whichever is smaller, looked at again on scroll; an element with no height is in view while its top is on the screen | `runtime.test.ts`: "shows a section taller than the screen …", "looks again on scroll …", "counts a zero-height trigger as in view …"; `e2e/tests/interactions.spec.ts`: "shows a section taller than the screen whose threshold is 1" |
| Forging the markers from the tree (an editor setting `data-shade-interaction` to borrow another node's interactions) | The tree refuses every `data-shade-*` attribute, so only renderers write it | `page.test.ts`: "on the attribute only renderers write …" |
| Borrowing another page's interactions by reusing its node ids (a copied or imported page, a node given another page's id) | Interactions are keyed by tree id and marked `<tree id>:<node id>`; saving a tree removes or refuses what names its removed nodes (`interactionReferences`, step 7) | `page.test.ts`: "list what a saved tree no longer has …", "on what playInteraction may name …" (another tree's interaction is not this tree's) |
| Prototype pollution or lookups that find the prototype (`__proto__`, `constructor` as a tree or interaction id) | `__proto__` refused on the raw input and the copy; names never `Object.prototype`'s members; records read by own key | `validate.test.ts`: "refuses what is not plain JSON … or holds __proto__ …", "refuses ids that are not names …" |
| Showing the checks one value and the page another (a getter or Proxy) | One JSON copy, read once, is checked and given back; what isn't JSON is refused | `validate.test.ts`: "checks a plain copy …", "refuses what is not plain JSON …" |
| Denial of service: huge or deep input, thousands of animations, scroll handlers on every pixel, runs of repeated trigger elements rebuilding a shared target on every scroll frame | Size and depth checked iteratively before parsing; counts limited when saved and when read in the page (512 interactions, 16 targets, 16 steps, 8 keyframes); scroll work once per animation frame; one observer per interaction; a run gives up only the elements another takes, and seeking never takes them back | `validate.test.ts`: "refuses what is not plain JSON, too large, too deep …", "lists at most MAX_ISSUES issues …"; `runtime.test.ts`: "refuses numbers that are not finite …" (513 interactions), "follows the page's scroll … once per frame", "keeps one run on targets that repeated trigger elements share …", "lets runs that share only some targets keep the rest …", "keeps one run on targets that repeated inView elements share …" |
| Leaving listeners, observers or animations behind (a page swapped by client-side navigation, a start that fails part way, plays from many elements) | `stop()` removes every listener, observer, media listener and frame and cancels every animation; a failed start undoes what it bound and gives an inert runtime; an animation the browser refuses is reported, not thrown from a listener; a run built on elements another animates takes them from it, and the runs of elements gone from the page are dropped | `runtime.test.ts`: "cleans up on stop …", "removes what it bound when starting fails part way …", "reports an animation the browser refuses …", "never piles animations up …"; `e2e/tests/interactions.spec.ts`: "stops …" |
| A stale or edited JSON in the page (keyframe offsets out of order, which make `animate()` throw, or longer self-starting motion) | The runtime checks it again and starts nothing, reporting it, when it isn't what `page.ts` writes: offsets in order, five seconds for what starts by itself | `runtime.test.ts`: "does nothing outside a browser, and nothing but report JSON it cannot read", "refuses keyframe offsets that go back …"; `e2e/tests/interactions.spec.ts`: "refuses keyframe offsets out of order before binding anything …" |
| A cached page that differs per visitor (an interaction JSON from one visitor's Ifs) | `pageInteractions` takes the static set of trees a page can render, worked out at publish | B4's conformance suite (the renderers); this package documents the contract on `pageInteractions` |

**Not covered here:** who may change interactions (C6), storing them and removing broken references on save
(platform step 7), what a renderer marks and loads (B4's conformance suite), and content an editor animates out of
sight: an interaction can fade a node to nothing as styles can hide it, and both leave it in the page for assistive
technology; B6 may warn about it. This step adds no HTML embed and no sanitiser, and the runtime writes no markup,
so there is no embed to sanitise here.

## Settled questions
These depart from the plan's wording. The integrator settled each on the safe side (October 2026); they stand unless
Dimitri decides otherwise before this moves from Proposed to Accepted.
1. **The `action` trigger stays**, though the plan doesn't name it: interactions only an island plays, and the only
   ones `playInteraction` may name. The alternative (any interaction within five seconds) was not taken: one
   interaction, one way to start.
2. **Reduced motion keeps colour and opacity changes, drops movement, and goes straight to the end state** (the plan
   says opacity): nothing animates over time under reduced motion. An interaction may choose `end` (the whole end
   state at once) or `skip` instead of the default.
3. **`inView` keeps the strict five seconds**: an entrance no visitor started counts as self-starting, as `load`
   does, though a visitor's scroll brought it into view.
4. **Clicks only on elements that are already interactive** (button, summary, link with an address, button-like
   input), stricter than the tree's `EVENT_TAGS.click`, which takes any `input`.
5. **The flashing rule** of point 4: no more than three flashes in any one-second period (WCAG 2.3.1), read as no
   eight changes of what one node shows within a second, its opacity, colours and hiding movement counted together
   with its animated ancestors', changes within 8 ms folded into one, and a tree's `load` interactions counted
   together since they start together. It refuses some sequences that would pass
   WCAG's luminance and area thresholds, which the validator can't know.

Still open: **the SHADE workspace checks** (its typecheck and tests, and the site's `test:e2e`), which CLAUDE.md asks
for when `e2e/` changes, run before this is merged.

## Revisit when
- A part is needed that keyframes don't take (a clip path, a width): add it with its typed value and range here and
  in the runtime's reader, never as free CSS.
- Browsers' scroll-driven animations (`ScrollTimeline`, `ViewTimeline`) are everywhere SHADE supports: the runtime's
  `scrollProgress` can hand them the work instead of a scroll listener, with the same model.
- Islands re-render their marked elements often enough that restarting the runtime is awkward: bind clicks and hovers
  by delegation from the document instead.
- An animation library turns out to be worth its size: ask first (editor plan B5).
