# 0065 — Accessibility is checked on the tree and blocks publishing

**Status: Proposed** (October 2026). Step B6 of the website editor plan (`docs/website-editor-plan-2026-10-18.md`),
which named this decision. It builds on the node tree (0060), its expressions (0061) and the styles (0062), and is how
WCAG 2.1 AA (0019) is enforced when a page is published (editor plan, security rule 5).

## Context
The research behind the editor plan found that none of the builders checks the accessibility of the sites built with
it properly: Webflow's audit covers four checks and skips components, and Figma Sites' semantic HTML was its main
launch complaint. Builders that let a designer style hover rarely ask for focus, and colour pickers with light and dark
modes make it easy to choose a text colour that reads well in one mode only.

SHADE's new editor has what such a check needs before anything is rendered: a typed tree (0060) whose tags and
attributes come from allow-lists, components that are data (a tree per component, editor plan C5), conditions and
loops as nodes, text per language (0015), and styles kept as typed values with variables per mode, read through one
cascade (0062). 0060 already refuses what the HTML content rules forbid (a link in a link, a list item outside a list),
so the checker doesn't repeat that; it left the order of first children (a summary first in its details) to this step.
0062 left one threat open: widgets read the theme's variables on purpose, so a variable can make them unreadable, "which
B6's contrast check catches at publish".

## Decision
1. **A new framework-free package, `@shadecms/a11y`** (`packages/a11y`). It depends on `@shadecms/tree` and
   `@shadecms/styles` (workspace packages) and nothing else; no new dependency. It knows nothing of core, the database
   or a framework, so the editor (to show issues as an editor works) and the publish service (to decide) both use it.
2. **One function, `checkAccessibility(input)`, gives `{ errors, warnings }`.** Its input is the page as it will be
   published: the page's tree (`{ id, tree }`, the id its local styles are keyed by), the layout around it (parts before
   and after the page, and whether the layout wraps the page in `<main>`, decision 0008), the component library by name
   (each component's tree, its tree id and its property defaults; an entry without a tree is a code component, reviewed
   in its frontend's repository, which the checker lets through as content it can't read), the site's styles, the
   site's languages and the page's own colours. **Errors block publishing** (`canPublish`: no errors); warnings are shown
   and don't. Every issue has its rule, severity and a message in plain English that says how to fix it, and points at
   the node it concerns in the tree that holds it (`treeId`, `nodeId`, and `component` when that tree is a
   component's), with the component instances the page reaches it through (`instances`, outermost first), so the
   editor can select the instance on the page and the node inside the component. A contrast issue also has its mode,
   breakpoint or container query, state, ratio and the ratio needed; an issue in one language's page only, the
   language. The same issue is listed once with how often it occurs (`occurrences`), in document order, at most 200
   errors and 200 warnings (`maxIssues`), the last saying how many more there were.
3. **It checks the rendered page** (`render.ts`), which reaches where Webflow stops:
   - **inside components:** an instance is replaced by its component's tree, the instance's slot content stands where
     the component's slots are (or their fallback), a binding that reads `props.<name>` gets the instance's literal (or
     the component's default, or what the outer instance gave, through any number of components), and the instance's
     classes and local styles go on the component's top elements. Slot content stays the outer tree's node;
   - **through every branch:** an If keeps both branches and an Each its items and its `empty` branch, each with the
     choice that leads there, so every branch is checked and the rules know what can be on the page together
     (`exclusive`: the two branches of one If, or a list's items and its `empty` branch, never meet, unless that If is
     inside a list, where each item takes its own branch) and what repeats (inside an Each's items). An If whose
     condition is known (a literal, or a property the instance sets) keeps only the branch it shows. Two Ifs are never
     taken to exclude each other, even when their conditions look opposite: content that shows in one place or another
     goes in one If and its Else;
   - a binding the checker can't resolve (an entry's field, the visitor) is taken to show something.
4. **The rules**, each in `RULES` with its severity (`rules.ts`); the line between them: an **error** is a WCAG 2.1 AA
   failure the checker can see, a rule the editor plan names, or something the checker can't read; a **warning** is a
   heuristic, content it can't see into, or a best practice WCAG doesn't require.

   | Rule | Severity | What it asks |
   | --- | --- | --- |
   | `heading-order` | error | Levels go down one at a time, in document order across components and in every branch (a walk with the levels the previous heading may have had; an Each's items repeated until nothing changes). The first heading may have any level. |
   | `heading-one` | error | One `h1` on the page, its layout and components counted; none that repeats with a list. |
   | `heading-missing` | warning | The page has an `h1` (in every branch). |
   | `heading-empty` | error | Headings have text in every language and branch. |
   | `image-alt` | error | An image has alt text, or is marked decorative with an empty alt (`alt=""`, HTML's way). No `alt` at all is never taken for decorative. |
   | `image-alt-language`, `image-alt-text` | warning | An image decorative in one language and described in another; an alt text that names the file (`IMG_2041.jpg`, `image`). |
   | `link-name`, `button-name`, `link-empty`, `button-empty` | error | Links (`a` with `href`), buttons, summaries and input buttons have an accessible name (text, an image's alt, `aria-label`, `aria-labelledby`, `title`; a submit or reset button has the browser's), per language and in every branch; an empty one says so. |
   | `form-label` | error | Inputs, selects and text areas have a label: around them, pointing at their id, or `aria-label`/`aria-labelledby`/`title`. A placeholder is not one. |
   | `aria-hidden-focus` | error | Nothing hidden with `aria-hidden` takes focus. |
   | `summary-first`, `legend-first`, `caption-first` | error | A details element's summary, a fieldset's legend and a table's caption come first in every branch, once. |
   | `details-summary`, `fieldset-legend` | warning | A details element has a summary; a fieldset a legend. |
   | `duplicate-id` | error | Ids are unique on the rendered page: across the layout, the page and components (one used twice repeats its ids), and the items of a list. |
   | `id-reference` | error | `aria-labelledby`, `aria-describedby`, a label's `for`, a cell's `headers` and an input's `list` name ids on the page. |
   | `main-one`, `main-missing` | error, warning | At most one `main`, the layout's counted; a missing one is a warning. |
   | `nav-label`, `nav-label-unique` | error, warning | With more than one `nav` on the page, each has a label, and different ones. |
   | `contrast` | error | Text contrasts with its background (4.5:1, large text 3:1) in every mode, at the base, every breakpoint and container query, on hover and on keyboard focus (below). |
   | `contrast-unknown` | warning | Text on a background image, or with a colour that can't be resolved. |
   | `focus-style` | error | An interactive element whose styles change on hover changes visibly on focus or focus-visible too. |
   | `focus-removed` | error | No style takes the focus outline away (`outline-style: none`, `outline-width: 0`) without a focus style that shows something else, at any breakpoint. |
   | `lang-fallback`, `lang-mismatch` | warning | A text (or alt, label, title, placeholder) that falls back to the default language on another language's page is marked with that language; a `lang` mark doesn't contradict a text translated per language. |
   | `media-captions`, `embed-unchecked` | warning | A video has a captions track; raw HTML is checked by hand. |
   | `input`, `too-large`, `component-missing`, `component-cycle`, `internal` | error | The checker fails closed (point 6). |
5. **Contrast comes from the styles** (`styling.ts`), computed as the browser would through 0062's own cascade
   (`cascadeOrder`, `ruleApplies`): for each text, the colour set nearest above it, its background (the first opaque one
   going up, see-through ones composited over it, the page's background below them all), and its size and weight (the
   browser's heading sizes and bold where the styles set none; a fluid size counts as its smallest, a size the checker
   can't turn into pixels as normal text, the stricter case). Colours are resolved per mode with 0062's contrast
   helpers. The page's own colours are the theme's `color-text` and `color-background` variables when the styles have
   them, else black on white, or what the caller passes. Each element is computed once per condition and state and
   inherits from its parent's result, so the check is linear in the page. Disabled controls and hidden text are exempt.
6. **It fails closed.** Whatever it can't read is an error, so it blocks publishing instead of passing unchecked: a
   page or component tree that isn't a node tree (read through `migrateTree` and the tree's strict schema, into a copy),
   a tag or attribute off the tree's allow-lists (a tree that never passed `validateTree`), styles that don't pass
   `validateStyles` (whose copy it reads), languages that aren't language codes, a component the library doesn't have
   (read by own key only), one that contains itself, and a page past the limits (50,000 rendered nodes, every branch and
   instance counted; 16 nested components; 512 levels). An exception inside a rule becomes an `internal` error; the
   function never throws for what it is given.
7. **The publish service decides.** The editor runs the checker as an editor works; the publish service (platform step
   7, editor plan C8) runs it on the server on every publish, with the stored trees, styles and library it is about to
   publish, and publishes only when `errors` is empty. A report sent by the editor is never trusted.

## Earlier decisions and what changes
- **0060** (the node tree): no schema change. Its nesting rules stay the tree's and aren't repeated; the order of first
  children it left (a summary, legend or caption first) is checked here. Ids it keeps unique per tree are checked
  across the rendered page. "Decorative" needs no new field: an empty `alt`, as in HTML. The checker repeats only the
  tag and attribute allow-lists, so a tree that skipped `validateTree` fails.
- **0061** (expressions): unchanged. The checker evaluates nothing; it resolves a binding only when it is a literal or a
  chain of `props.<name>` an instance sets, and takes every other binding to show something.
- **0062** (styles): unchanged. Its threat model's last row, "B6's contrast check catches unreadable colours", is now
  this step's. Its consequence for renderers gains one line for B4: an instance's classes and local styles render on its
  component's top element, as the checker reads them.
- **0019** (WCAG 2.1 AA): enforced on publish by this check, for what the tree and styles show.
- **0008** (the layout): the layout's parts are checked with the page (`layout.before`, `layout.after`, `layout.main`).
- **0015** (multi-language): every name, label and alt text is checked in each language, as each language's page shows
  it (falling back to the default language's text).
- **0054** (the error log): unchanged. An `internal` error is a bug; the publish service reports it through
  `reportErrors` as it reports any other failure, with the message and never the page's content.
- **0053** (visitor routes): unchanged; the checker adds no plugin ability.

## Consequences
- The website plugin (platform step 7) and C8 call `checkAccessibility` on every publish and refuse to publish with
  errors; the editor shows the issues on their nodes (selecting `instances[0]` on the page when the node is inside a
  component). C5 gives the checker the library's component trees with their tree ids and defaults.
- The renderers (B4) render an instance's classes on its component's top element, the island wrapper as an element, and
  the layout's `<main>` around the page when `layout.main` says so, as the checker assumes. Whether a renderer marks
  fallback text with `lang` itself (which would make `lang-fallback` moot) is B4's to settle.
- Content the checker can't see is the frontend's or the editor's: code components (reviewed in git), raw HTML embeds
  (a warning on each), and what a binding gives (B4 may check names and alt texts again when it renders).
- Adding a rule is adding it to `RULES` with its severity and a test; changing a severity is one line there.

## Threat model
Attackers: an editor who wants a page published that the checker should stop (to save time, or because a client asked),
a compromised editor account, the AI tools writing what a prompt injection asked for, anyone who can call the publish
API directly, and in-process code that hands the checker a crafted tree, library or styles.

| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| Publishing without the check, or with the editor's own report (calling the publish API, an AI tool) | Only the publish service's run on the server decides, on the stored trees it publishes; errors block, warnings never do | `check.test.ts`: "gives { errors, warnings }, and only errors block publishing"; the publish service's tests (platform step 7, C8) |
| Hiding a problem inside a component (where Webflow's audit stops), or in a component inside a component | Instances are expanded with their slots, properties and classes; issues point at the node and the instance path | `components.test.ts`: "gives the instance path from the page down to the node", "follows a property through two components…"; each rule's "inside a component" tests |
| Hiding a problem in a branch the editor doesn't show (the Else of a condition true while editing, a list's empty branch) | Every branch is checked; only a condition known when published prunes one | `components.test.ts`: "checks content in a branch an editor can't see…", "checks a list's empty branch and its items"; `headings.test.ts`: "checks every branch of an If…" |
| Passing the one-h1, one-main or unique-id rules with copies that "never show together" (two Ifs with opposite conditions, an If inside a list) | Only the two branches of one If (or a list's items and its empty branch) exclude each other, and not inside a list, where each item takes its own branch | `headings.test.ts`: "allows an h1 in each branch of one If, but not in two Ifs…", "refuses an h1 that repeats with a list's items, even inside a branch of an If in the list"; `components.test.ts`: "tells branches that never show together…" |
| Getting a page through by giving the checker what it can't read (a tree that isn't one, a `<script>` or `onclick` that skipped `validateTree`, styles that don't validate, a missing or unreadable component) | It fails closed: each is an error that blocks publishing | `check.test.ts`: "refuses what isn't a tree…", "refuses a tree that never passed validateTree…", "refuses styles that don't validate…", "refuses an instance of a component the library doesn't have…", "refuses a component whose tree can't be read" |
| Prototype pollution or a lookup that finds the prototype (`__proto__` in a tree, a library whose entries are inherited) | `__proto__` refused before parsing; the library read by own key only; names never `Object.prototype` members (the tree's) | `check.test.ts`: "refuses a tree holding __proto__…", "… A library's inherited keys are never read" |
| A getter or a Proxy that throws, or shows the checker something else than the renderer | The checker reads copies (`migrateTree`'s clone and the schema's parse, `validateStyles`' copy); a throwing getter is an input error; the publish service checks and renders the same stored JSON | `check.test.ts`: "refuses … a getter that throws" |
| Making the check slow or let a page through by size: a component that uses itself, a library built to multiply (ten instances of ten of …), deep nesting, thousands of uses of one id | Expansion bounded by rendered nodes, nested components and depth, refused past them (`too-large`); pairs compared at most 256 times (past that taken as together); headings walked once per list and level; styles computed once per element; names remembered per list | `check.test.ts`: "refuses, quickly, a library built to multiply…", "refuses a component that contains itself…", "refuses components nested deeper than the limit", "checks a page with 900 component instances … in well under the limit" |
| A crash in the checker that a caller takes for "no errors" | An exception becomes an `internal` error; the function never throws for its input | `check.test.ts`: "turns an exception inside the check into an error, never an empty report" |
| Burying errors in a flood of issues, or a huge answer | At most `maxIssues` of each severity, the last saying how many more; errors past the cap still block | `check.test.ts`: "lists at most maxIssues of each, and still blocks publishing past them" |
| Markup or a huge text in a message, carried into the editor or the AI's context | Messages quote an editor's text on one line, cut at 40 characters; they are plain text, which the editor renders as text | `check.test.ts`: "quotes an editor's text on one line and cut short, as plain text" |
| Unreadable text through variables: a colour that reads in light mode only, the theme's `--color-text` made the background (0062's open row) | Contrast in every mode, at every breakpoint, on hover and focus, from the page's theme colours down | `styling.test.ts`: "refuses text that fails in dark mode only…", "starts from the theme's text and background variables, in every mode", "checks every breakpoint", "checks hover and keyboard focus…" |
| Hiding focusable content from screen readers (`aria-hidden` on a menu), or taking the focus outline away | `aria-hidden-focus`, `focus-removed`, `focus-style` | `content.test.ts`: "refuses focusable content hidden from screen readers"; `styling.test.ts`: "refuses taking the focus outline away…", "refuses a hover style without a focus style" |
| Lowering a rule to a warning in one place only | Severities live in one table, and every issue carries its rule's | `check.test.ts`: "gives every issue its rule's severity…" |

**Not covered here:** what a binding gives when the page renders (taken to show something; B4 may check names and alt
texts again), raw HTML embeds and code components (a warning, and git review), text over images and content positioned
over other content, non-text contrast (WCAG 1.4.11: borders of fields, focus indicators), a placeholder's contrast,
`opacity`, motion (B5's reduced motion), and who may publish (C6).

## Choices made
These needed a product choice; each took the safer side, and each is one line to change in `rules.ts` or one place in
the code:
- **A focus style wherever a hover style exists is an error**, as the editor plan lists it, though WCAG 2.4.7 passes
  with the browser's own focus ring when nothing removes it.
- **One `h1` and labelled navigations are errors**, as the plan lists them; a missing `h1` or `main` is a warning (the
  layout or the site may hold it, and WCAG doesn't require either).
- **Text that falls back to the default language is a warning**, so a site can publish before every text is translated;
  B4 may mark it with `lang` itself.
- **Two Ifs never exclude each other**, even with opposite conditions; the message says to use one If and its Else.
- **A binding the checker can't resolve shows something**, rather than blocking every page bound to its entry.
- **An instance's classes go on its component's top element**, and a component's tree id defaults to its name (dots as
  dashes); B4 and C5 follow them.

## Revisit when
- A rule is needed that the tree or the styles can't show today (non-text contrast, a placeholder's contrast, motion):
  add it to `RULES` with its severity and a test.
- Dimitri decides a severity differently (above): one line in `rules.ts`.
- Conditions become comparable (an If's condition and another's are known opposites): `exclusive` can take them, so
  fewer pages need an Else.
