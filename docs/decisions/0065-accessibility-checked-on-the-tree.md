# 0065 — Accessibility is checked on the tree and blocks publishing

**Status: Accepted, amended by [0072](0072-accessibility-blocks-only-wcag-failures.md)** (October 2026). Step B6 of the website editor plan (`docs/website-editor-plan-2026-10-18.md`),
which named this decision. It builds on the node tree (0060), its expressions (0061) and the styles (0062), and is how
WCAG 2.1 AA (0019) is enforced when a page is published (editor plan, security rule 5).

**Amended by** [0072](0072-accessibility-blocks-only-wcag-failures.md) (only WCAG 2.1 AA failures and what the checker can't read block publishing: `heading-one`, `heading-order`, `nav-label`, `main-one`, `nesting`, `summary-first`, `legend-first`, `caption-first`, `contrast-unresolved` and `focus-style` become warnings, and page colours that don't resolve in every mode a `contrast-unresolved` warning instead of an `input` error; `focus-removed`, `control-keyboard` and the other WCAG rules stay errors).

## Context
The research behind the editor plan found that none of the builders checks the accessibility of the sites built with
it properly: Webflow's audit covers four checks and skips components, and Figma Sites' semantic HTML was its main
launch complaint. Builders that let a designer style hover rarely ask for focus, and colour pickers with light and dark
modes make it easy to choose a text colour that reads well in one mode only.

SHADE's new editor has what such a check needs before anything is rendered: a typed tree (0060) whose tags and
attributes come from allow-lists, components that are data (a tree per component, editor plan C5), conditions and
loops as nodes, text per language (0015), and styles kept as typed values with variables per mode, read through one
cascade (0062). 0060 already refuses what the HTML content rules forbid (a link in a link, a list item outside a list)
when a tree is saved, against the component interfaces of that day; it left the order of first children (a summary
first in its details) to this step. 0062 left one threat open: widgets read the theme's variables on purpose, so a
variable can make them unreadable, "which B6's contrast check catches at publish".

## Decision
1. **A new framework-free package, `@shadecms/a11y`** (`packages/a11y`). It depends on `@shadecms/tree` and
   `@shadecms/styles` (workspace packages) and nothing else; no new dependency. It knows nothing of core, the database
   or a framework, so the editor (to show issues as an editor works) and the publish service (to decide) both use it.
2. **One function, `checkAccessibility(input)`, gives `{ errors, warnings }`.** Its input is the page as it will be
   published: the page's tree (`{ id, tree }`, the id its local styles are keyed by), the layout around it (parts before
   and after the page, and whether the layout wraps the page in `<main>`, decision 0008), the component library by name,
   the site's styles, the site's languages and the page's own colours. A library entry is **exactly one of** a library
   component (`tree`, with its tree id and its property defaults) or a **code component** (`code: true`, which the
   frontend's registry says; it is reviewed in its frontend's repository, and the checker lets it through as content it
   can't read, with a `code-component-unchecked` warning on each). An entry with neither, or both, is refused
   (`component-missing`): a record that lost its tree never passes unseen. **Errors block publishing** (`canPublish`:
   no errors); warnings are shown and don't. Every issue has its rule, severity and a message in plain English that
   says how to fix it, and points at the node it concerns in the tree that holds it (`treeId`, `nodeId`, and
   `component` when that tree is a component's), with the component instances the page reaches it through
   (`instances`, outermost first), so the editor can select the instance on the page and the node inside the
   component. A contrast or focus issue also has its mode, breakpoint or container query, state, and (contrast) the
   ratio and the ratio needed; an issue in one language's page only, the language. The same issue is listed once with
   how often it occurs (`occurrences`), in document order, at most 200 errors and 200 warnings (`maxIssues`), the last
   saying how many more there were.
3. **It checks the rendered page** (`render.ts`), which reaches where Webflow stops:
   - **inside components:** an instance is replaced by its component's tree, the instance's slot content stands where
     the component's slots are (or their fallback), a binding that reads `props.<name>` gets the instance's literal (or
     the component's default, or what the outer instance gave, through any number of components), and the instance's
     classes and local styles go on the component's top elements. Slot content stays the outer tree's node. A property
     the instance leaves unset, with no default, is **known to be unset** (it renders nothing), not unknown: a button
     that shows `props.label` is empty where the label is left out, and an image whose `alt` is bound to an unset
     property has no alt. A property set to one the instance around leaves unset takes the inner component's default
     when it has one (as components take their default for an undefined value). An attribute that comes to nothing
     (null or unset) is left out, as renderers leave it out. An instance of a **component variant** is refused
     (`component-variant`) until C5 defines what a variant changes and gives the checker its tree;
   - **through every branch:** an If keeps both branches and an Each its items and its `empty` branch, each with the
     choice that leads there, so every branch is checked and the rules know what can be on the page together
     (`exclusive`: the two branches of one If, or a list's items and its `empty` branch, never meet, unless that If is
     inside a list, where each item takes its own branch) and what repeats (inside an Each's items). An If whose
     condition is known (a literal, or a property the instance sets) keeps only the branch it shows. Two Ifs are never
     taken to exclude each other, even when their conditions look opposite: content that shows in one place or another
     goes in one If and its Else;
   - a binding the checker can't resolve (an entry's field, the visitor, a longer path such as `props.link.href`) is
     taken to show something;
   - **bounded:** at most 50,000 rendered nodes and four times as many steps, where every node read is a step, also
     one that renders nothing of its own (an instance, a slot, an If whose condition is known), so a library built to
     multiply is refused (`too-large`) quickly even when its innermost component renders nothing; 16 nested components;
     512 levels.
4. **The rules**, each in `RULES` with its severity (`rules.ts`); the line between them: an **error** is a WCAG 2.1 AA
   failure the checker can see, a rule the editor plan names, or something the checker can't read; a **warning** is a
   heuristic, content it can't see into, or a best practice WCAG doesn't require.

   | Rule | Severity | What it asks |
   | --- | --- | --- |
   | `heading-order` | error | Levels go down one at a time, in document order across components and in every branch (a walk with the levels the previous heading may have had; an Each's items repeated until nothing changes). The first heading may have any level. |
   | `heading-one` | error | One `h1` on the page, its layout and components counted; none that repeats with a list. |
   | `heading-missing` | warning | The page has an `h1` (in every branch). |
   | `heading-empty` | error | Headings have text in every language and branch. |
   | `image-alt` | error | An image has alt text, or is marked decorative with an empty alt (`alt=""`, HTML's way). No `alt` at all, or one bound to an unset property, is never taken for decorative. |
   | `image-alt-language`, `image-alt-text` | warning | An image decorative in one language and described in another; an alt text that names the file (`IMG_2041.jpg`, `image`). |
   | `link-name`, `button-name`, `link-empty`, `button-empty` | error | Links (`a` with `href`), buttons, summaries, input buttons and an `a` that answers a click have an accessible name (text, an image's alt, `aria-label`, `aria-labelledby`, `title`; a submit or reset button has the browser's), per language and in every branch; an empty one says so. An `aria-labelledby` id finds the first element with that id that can be on the page with it, as `getElementById` does. |
   | `control-keyboard` | error | What answers a click or a key (decision 0061's events) is a button, or a link with an `href`: an `a` without one is not keyboard-focusable and not announced as a control (WCAG 2.1.1, 4.1.2). |
   | `form-label` | error | Inputs, selects and text areas have a label: around them, pointing at their id, or `aria-label`/`aria-labelledby`/`title`. A placeholder is not one. |
   | `aria-hidden-focus` | error | Nothing hidden with `aria-hidden` takes focus. |
   | `nesting` | error | The tree's own nesting rules (`placementProblem`, 0060), applied again to the rendered page: no interactive element inside another, no link in a link, no heading in a heading, also when a component changed after the page was saved or a slot is filled. |
   | `summary-first`, `legend-first`, `caption-first` | error | A details element's summary, a fieldset's legend and a table's caption come first in every branch, once. |
   | `details-summary`, `fieldset-legend` | warning | A details element has a summary; a fieldset a legend. |
   | `duplicate-id` | error | Ids are unique on the rendered page: across the layout, the page and components (one used twice repeats its ids), and the items of a list. |
   | `id-reference` | error | `aria-labelledby`, `aria-describedby`, a label's `for`, a cell's `headers` and an input's `list` name ids on the page, and an element with that id that can show with it (not only on the other side of an If, or in a list's empty branch). |
   | `main-one`, `main-missing` | error, warning | At most one `main`, the layout's counted; a missing one is a warning. |
   | `nav-label`, `nav-label-unique` | error, warning | With more than one `nav` on the page, each has a label, and different ones. |
   | `contrast` | error | Text (and the text of an input button or a filled-in field) contrasts with its background (4.5:1, large text 3:1) in every mode, at the base, every breakpoint and container query, on hover and on keyboard focus; over a gradient at its worst point; over a background image, against the colour below the image (below). |
   | `contrast-unresolved` | error | Text colours and backgrounds resolve in every mode (it fails closed). |
   | `contrast-unknown` | warning | Text over a background image, whose colour below the image passes: check the image by hand. |
   | `focus-style` | error | An interactive element whose styles change on hover, or that holds an element whose styles change on hover, changes visibly on focus or focus-visible too, wherever the hover style holds and in every mode. |
   | `focus-removed` | error | No style takes the focus outline away (`outline-style: none`, an `outline-width` of 0, a transparent `outline-color`, in any mode or through a variable) without a focus style that shows something else, at any breakpoint. |
   | `lang-fallback`, `lang-mismatch` | warning | A text (or alt, label, title, placeholder) that falls back to the default language on another language's page is marked with that language; a `lang` mark doesn't contradict a text translated per language. |
   | `media-captions`, `embed-unchecked`, `code-component-unchecked` | warning | A video has a captions track; raw HTML and code components are checked by hand (in the frontend's repository). |
   | `input`, `too-large`, `component-missing`, `component-cycle`, `component-variant`, `internal` | error | The checker fails closed (point 6). |
5. **Contrast comes from the styles** (`styling.ts`), computed as the browser would through 0062's own cascade
   (`cascadeOrder`, `ruleApplies`): for each text, the colour set nearest above it, its background (the first opaque one
   going up, see-through ones composited over it, the page's background below them all; `currentcolor` as a background
   is the text's own colour), and its size and weight (the browser's heading sizes and bold where the styles set none; a
   fluid size counts as its smallest, a size the checker can't turn into pixels as normal text, the stricter case).
   Colours are resolved per mode with 0062's contrast helpers. A **gradient** is read as the colours it shows on its
   box: its stops placed as CSS places them, and points along each stretch between two (eight, or four where a stop is
   see-through); a stop with no width shows nothing. They are composited over what is below; the worst counts
   (the colour closest to the text's may lie between two stops). The work is bounded before it is done: when a layer's
   colours times the colours below it come to more than 256, the background is unresolved (an error) without compositing
   any, and compositing stops at 256 distinct colours. Text over a **background image** is checked against the colour
   below the image (what shows while it loads, or when it doesn't), which must pass like any other, with a warning to
   check the image by hand. A container query's styles apply only to elements inside a container of its class. The
   page's own colours are the theme's `color-text` and `color-background` variables when the styles have them, else
   black on white, or what the caller passes (a hex colour or a colour variable that resolves in every mode). Each
   element is computed once per condition and state and inherits from its parent's result, rules are indexed by class
   and local style, and texts with the same nearest element share its result, so the check is linear in the page.
   Keyboard focus on an element can't change anything outside it: only the focused element is computed again, and what
   is inside it only when its focus changes something that inherits. Disabled controls and hidden text are exempt.
   **Focus** compares each focusable element with and without focus, per condition and mode: a focus style counts only
   for what it changes and shows (a colour that differs by at least 16 of 255 in a channel, an outline with a style, a
   width and a colour, a shadow with a colour and a size, a border with a style, an underline that comes or goes, a
   gradient that shows a colour that wasn't behind), so a transparent outline, a colour set to the one it has, a
   see-through gradient, or a text decoration set to its default (`solid`, `auto`) shows nothing. Declarations are
   compared as values, whatever the order of their keys.
6. **It fails closed.** Whatever it can't read is an error, so it blocks publishing instead of passing unchecked: a
   page or component tree that isn't a node tree (read through `migrateTree` and the tree's strict schema, into a copy),
   a tag or attribute off the tree's allow-lists (a tree that never passed `validateTree`), styles that don't pass
   `validateStyles` (whose copy it reads), page colours that don't resolve in every mode, languages that aren't
   language codes, a component the library doesn't have (read by own key only), an entry that is neither a tree nor
   marked as a code component, one that contains itself, an instance of a variant, a colour it can't resolve, and a
   page past the limits (point 3). An exception inside a rule becomes an `internal` error; the function never throws
   for what it is given.
7. **The publish service decides.** The editor runs the checker as an editor works; the publish service (platform step
   7, editor plan C8) runs it on the server on every publish, with the stored trees, styles and library it is about to
   publish, and publishes only when `errors` is empty. A report sent by the editor is never trusted. **Off the request
   path, with a time budget:** the check is synchronous and bounded (point 3), and its worst cases within the limits
   take under a second in the package's tests (a library built to multiply, 20,000 references to one id, 45,000 texts
   under 8 breakpoints, 32 container queries and 2,000 classes). Still, the publish service runs it in a worker thread
   (`node:worker_threads`, no dependency) with a 30-second budget, and a run past it fails closed (the page is not
   published, and the editor is told why); the editor runs it in a Web Worker, after typing stops, never on the main
   thread. The publish service also runs `validateTree` on the page against the current library's interfaces, which
   checks attribute values the checker doesn't repeat.

## Earlier decisions and what changes
- **0060** (the node tree): no schema change. Its nesting rules stay the tree's and are applied again on the rendered
  page (`nesting`), since a page is validated against the component interfaces of the day it was saved; the order of
  first children it left (a summary, legend or caption first) is checked here. Ids it keeps unique per tree are checked
  across the rendered page. "Decorative" needs no new field: an empty `alt`, as in HTML. The checker repeats the tag
  and attribute allow-lists, so a tree that skipped `validateTree` fails. Component variants (`ComponentNode.variant`)
  are refused until C5 gives the checker a variant's tree.
- **0061** (expressions and events): unchanged. The checker evaluates nothing; it resolves a binding only when it is a
  literal or a chain of `props.<name>` (set, defaulted or unset), and takes every other binding to show something. An
  `a` without an `href` that answers `click` or `keydown`, which the events allow, is refused here (`control-keyboard`).
- **0062** (styles): unchanged. Its threat model's last row, "B6's contrast check catches unreadable colours", is now
  this step's. Its consequence for renderers gains one line for B4: an instance's classes and local styles render on its
  component's top elements, as the checker reads them.
- **0019** (WCAG 2.1 AA): enforced on publish by this check, for what the tree and styles show.
- **0008** (the layout): the layout's parts are checked with the page (`layout.before`, `layout.after`, `layout.main`).
- **0015** (multi-language): every name, label and alt text is checked in each language, as each language's page shows
  it (falling back to the default language's text).
- **0054** (the error log): unchanged. An `internal` error is a bug; the publish service reports it through
  `reportErrors` as it reports any other failure, with the message and never the page's content.
- **0053** (visitor routes): unchanged; the checker adds no plugin ability.

## Consequences
- The website plugin (platform step 7) and C8 call `checkAccessibility` on every publish, in a worker thread with a
  time budget, and refuse to publish with errors; the editor shows the issues on their nodes (selecting `instances[0]`
  on the page when the node is inside a component). C5 gives the checker the library: each component's tree with its
  tree id and property defaults, and the frontend's code components marked `code: true` (from its registry, never
  inferred from a missing tree); C5 also decides how a variant is given to the checker.
- **The renderers' contract** (B4) is pinned as fixtures, `packages/a11y/src/fixtures/renderer-contract.json`
  (exported as `@shadecms/a11y/renderer-contract.json`): an instance's classes on every top element of its component
  (after the element's own, an inner instance's before an outer one's), slot content without them and a slot's fallback
  with them, the island's wrapper without classes, an attribute bound to an unset property left out (so such an `alt`
  is no alt; an empty one stays), a text bound to one rendering nothing, a property set to an unset one taking the
  component's default, a known If showing one branch, and the layout's `<main>` around the page. The checker's
  `contract.test.ts` renders them with its own expansion; B4's conformance suite runs the same file against every
  renderer, so the two can't drift apart. Whether a renderer marks fallback text with `lang` itself (which would make
  `lang-fallback` moot) is B4's to settle.
- Content the checker can't see is the frontend's or the editor's: code components (reviewed in git, a warning on
  each), raw HTML embeds (a warning on each), and what a binding gives (B4 may check names and alt texts again when it
  renders).
- Adding a rule is adding it to `RULES` with its severity and a test; changing a severity is one line there.

## Threat model
Attackers: an editor who wants a page published that the checker should stop (to save time, or because a client asked),
a compromised editor account, the AI tools writing what a prompt injection asked for, anyone who can call the publish
API directly, and in-process code that hands the checker a crafted tree, library or styles.

| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| Publishing without the check, or with the editor's own report (calling the publish API, an AI tool) | Only the publish service's run on the server decides, on the stored trees it publishes; errors block, warnings never do | `check.test.ts`: "gives { errors, warnings }, and only errors block publishing"; the publish service's tests (platform step 7, C8) |
| Hiding a problem inside a component (where Webflow's audit stops), or in a component inside a component | Instances are expanded with their slots, properties and classes; issues point at the node and the instance path | `components.test.ts`: "gives the instance path from the page down to the node", "follows a property through two components…"; each rule's "inside a component" tests |
| Leaving a component's property empty, so a button, link, heading or alt bound to it renders nothing | An unset property with no default is known to be unset, and an attribute bound to it is left out | `components.test.ts`: "checks a property neither set nor defaulted as empty…", "follows an unset property through a component that passes it on"; `contract.test.ts` |
| Hiding a problem in a branch the editor doesn't show (the Else of a condition true while editing, a list's empty branch) | Every branch is checked; only a condition known when published prunes one | `components.test.ts`: "checks content in a branch an editor can't see…", "checks a list's empty branch and its items"; `headings.test.ts`: "checks every branch of an If…" |
| Passing the one-h1, one-main or unique-id rules with copies that "never show together" (two Ifs with opposite conditions, an If inside a list) | Only the two branches of one If (or a list's items and its empty branch) exclude each other, and not inside a list, where each item takes its own branch | `headings.test.ts`: "allows an h1 in each branch of one If, but not in two Ifs…", "refuses an h1 that repeats with a list's items, even inside a branch of an If in the list"; `components.test.ts`: "tells branches that never show together…" |
| Naming a label or a field with an id that is only in the other branch of an If, so the reference is never met on the page | An id reference finds only an element that can show with it (past 256 elements with one id, the first); one with none is an `id-reference` error, and gives no name | `structure.test.ts`: "refuses a reference whose only targets are in a branch that never shows with it" |
| Getting a page through by giving the checker what it can't read (a tree that isn't one, a `<script>` or `onclick` that skipped `validateTree`, styles that don't validate, page colours that don't resolve, a missing or unreadable component, an entry without a tree, a variant) | It fails closed: each is an error that blocks publishing | `check.test.ts`: "refuses what isn't a tree…", "refuses a tree that never passed validateTree…", "refuses styles that don't validate…", "refuses page colours that aren't colours it can resolve…", "refuses an instance of a component the library doesn't have…", "refuses a component whose tree can't be read", "refuses an instance of a component variant…"; `content.test.ts`: "refuses a library entry without a tree that isn't marked as a code component…" |
| Changing a component after the pages that use it were saved, so a link ends up in a link or a heading in a heading | The tree's nesting rules run again on the rendered page | `structure.test.ts`: "refuses a link in a link when a component inside a link now renders one", "refuses a link the page put in a slot of a component that is now a button", "refuses a heading in a heading…" |
| A control a keyboard can't reach: an `a` without an `href` that answers a click | `control-keyboard`, and it is named as a button | `content.test.ts`: "refuses an <a> without an href that answers a click or a key…", "names such an <a> as a button" |
| Prototype pollution or a lookup that finds the prototype (`__proto__` in a tree, a library whose entries are inherited) | `__proto__` refused before parsing; the library read by own key only; names never `Object.prototype` members (the tree's) | `check.test.ts`: "refuses a tree holding __proto__…", "… A library's inherited keys are never read" |
| A getter or a Proxy that throws, or shows the checker something else than the renderer | The checker reads copies (`migrateTree`'s clone and the schema's parse, `validateStyles`' copy, the colours' JSON copy); a throwing getter is an input error; the publish service checks and renders the same stored JSON | `check.test.ts`: "refuses … a getter that throws" |
| Making the check slow by size: a component that uses itself, a library built to multiply (thirty instances of thirty of …, down to a component that renders nothing: an empty tree, an If known to be false or empty, an empty slot), deep nesting, thousands of uses of one id, many breakpoints and container queries, deep trees of focusable elements, see-through gradients over see-through gradients | Every node read is a step, at most four per allowed rendered node, refused past it (`too-large`); nested components and depth bounded; pairs compared at most 256 times; an id reference finds one element; labels read at most 256 per id; headings walked once per list and level; styles computed once per element, rules indexed by class, texts sharing their element's result; container queries only inside their containers; a focus variant recomputes only the focused element (and what is inside it, when it changes); gradients bounded before compositing. The publish service runs it in a worker with a time budget | `check.test.ts`: "refuses, quickly, a library that multiplies components rendering nothing…", "refuses, quickly, a library built to multiply…", "refuses a component that contains itself…", "refuses components nested deeper than the limit", "resolves twenty thousand references to one id in linear time…", "reads fifteen thousand labels pointing at one id…"; `styling.test.ts`: "checks 45,000 texts with 8 breakpoints, 32 container queries and 2000 classes…", "checks 480 nested focusable elements…", "refuses see-through gradients over see-through gradients without compositing them all" |
| A crash in the checker that a caller takes for "no errors" | An exception becomes an `internal` error; the function never throws for its input | `check.test.ts`: "turns an exception inside the check into an error, never an empty report" |
| Burying errors in a flood of issues, or a huge answer | At most `maxIssues` of each severity, the last saying how many more; errors past the cap still block | `check.test.ts`: "lists at most maxIssues of each, and still blocks publishing past them" |
| Markup or a huge text in a message, carried into the editor or the AI's context | Messages quote an editor's text on one line, cut at 40 characters; they are plain text, which the editor renders as text | `check.test.ts`: "quotes an editor's text on one line and cut short, as plain text" |
| Unreadable text through variables: a colour that reads in light mode only, the theme's `--color-text` made the background (0062's open row) | Contrast in every mode, at every breakpoint, on hover and focus, from the page's theme colours down | `styling.test.ts`: "refuses text that fails in dark mode only…", "starts from the theme's text and background variables, in every mode", "checks every breakpoint", "checks hover and keyboard focus…" |
| Turning a contrast error into a warning: a one-colour gradient, a `currentcolor` background, a background image without a colour below it, see-through layers the checker can't count | Gradients are read as their colours; `currentcolor` is the text's colour; text over an image is checked against the colour below it; what can't be computed is an error | `styling.test.ts`: "reads a gradient as its colours…", "takes the worst point of a gradient…", "reads a currentcolor background as the text's own colour", "checks text on a background image against the colour below the image…", "reads a see-through gradient… and refuses what it can't compute" |
| Hiding focusable content from screen readers (`aria-hidden` on a menu), or taking the focus outline away | `aria-hidden-focus`, `focus-removed`, `focus-style` | `content.test.ts`: "refuses focusable content hidden from screen readers"; `styling.test.ts`: "refuses taking the focus outline away…", "refuses a hover style without a focus style" |
| A focus style that shows nothing (a transparent outline, a colour set to the one it has or barely different, a border without a style, a shadow without colour, transparent in dark mode only, a see-through gradient or one of the colour behind, a gradient whose extra stop has no width, `text-decoration-style: solid`, `text-decoration-thickness: auto`, a value with its keys reordered), or a hover style on a link's child | Focus is compared with the element without it, per condition and mode, and only what shows counts: declarations as values, against their defaults, a gradient by the colours it shows on the box (its stops placed as CSS places them, a stop with no width showing nothing); a hover style inside a link asks the link for a focus style | `styling.test.ts`: "doesn't count a transparent outline, a colour set to the one it has…", "doesn't count a see-through gradient", "doesn't count a gradient whose last stop has no width", "doesn't count text-decoration-style: solid, the default", "doesn't count text-decoration-thickness: auto, the default", "doesn't count a border without a style…", "resolves variables per mode…", "refuses a hover style on something inside a link…", "checks focus at every breakpoint where the hover style holds" |
| Lowering a rule to a warning in one place only | Severities live in one table, and every issue carries its rule's | `check.test.ts`: "gives every issue its rule's severity…" |

**Not covered here:** what a binding gives when the page renders (taken to show something; B4 may check names and alt
texts again), raw HTML embeds and code components (a warning, and git review), the text over a background image itself
and content positioned over other content, non-text contrast (WCAG 1.4.11: borders of fields, focus indicators), a
placeholder's contrast (`::placeholder` styles, and the browser's own placeholder colour, which the checker can't
know), text a visitor types into an empty field, `opacity`, motion (B5's reduced motion), and who may publish (C6).

## Choices made
These needed a product choice; each took the safer side, and each is one line to change in `rules.ts` or one place in
the code:
- **A focus style wherever a hover style exists is an error**, as the editor plan lists it, though WCAG 2.4.7 passes
  with the browser's own focus ring when nothing removes it. **A hover style on an element inside a link or button
  counts as the link's** (the card pattern): the link needs a focus style, since the styles can't style its child on
  focus.
- **A focus style counts only for what it changes and shows**, compared with the element without focus; a colour
  change counts from 16 of 255 in one channel (about 6 %), so a colour nudged to look the same doesn't pass.
- **One `h1` and labelled navigations are errors**, as the plan lists them; a missing `h1` or `main` is a warning (the
  layout or the site may hold it, and WCAG doesn't require either).
- **Text over a background image needs a colour below the image that passes**, an error otherwise: it is what shows
  while the image loads, or when it doesn't. The text over the image itself is a warning, checked by hand.
- **A colour the checker can't resolve is an error**, not a warning (it was `contrast-unknown`); so are page colours
  it can't resolve in every mode.
- **A property an instance leaves unset, with no default, renders nothing**, so what is bound to it is checked as
  empty; a property set to an unset one takes the inner component's default.
- **Code components are named by the library (`code: true`)**, never inferred from a missing tree, and each one is a
  warning on the page.
- **An instance of a component variant is an error** until C5 gives the checker the variant's tree.
- **Nesting is checked again on the rendered page, as an error**, and an `a` that answers a click without an `href` is
  an error.
- **The publish service runs the check in a worker with a 30-second budget**, and a run past it doesn't publish.
- **Text that falls back to the default language is a warning**, so a site can publish before every text is translated;
  B4 may mark it with `lang` itself.
- **Two Ifs never exclude each other**, even with opposite conditions; the message says to use one If and its Else.
- **A binding the checker can't resolve shows something**, rather than blocking every page bound to its entry.
- **An instance's classes go on its component's top elements**, and a component's tree id defaults to its name (dots as
  dashes); B4 and C5 follow them (`renderer-contract.json`).

## Revisit when
- A rule is needed that the tree or the styles can't show today (non-text contrast, a placeholder's contrast, motion):
  add it to `RULES` with its severity and a test.
- C5 defines component variants: give the checker a variant's tree (or its classes) and check it like any instance.
- Dimitri decides a severity differently (above): one line in `rules.ts`.
- Conditions become comparable (an If's condition and another's are known opposites): `exclusive` can take them, so
  fewer pages need an Else.
