# 0016 — Accessibility is checked on the tree; only WCAG failures block publishing

**Status: Accepted** (21 October 2026). Built, except reading the interactions to warn about content that starts
hidden (Threat model, with [0015](0015-styles-and-interactions.md)). Consolidates the old records 0065 (accessibility
checked on the tree) and old 0072 (only WCAG failures block), with the accessibility part of old 0019 and its
implemented axe checks, the server run of old 0059 point 2, old 0063's images without alt, and the website editor plan's
security rule 5 and step B6.

## Context
SHADE's commitment is WCAG 2.1 AA ([0018](0018-privacy-and-the-european-market.md)). The European Accessibility Act
applies to e-commerce and other consumer services, and most clients are Dutch and European businesses.

The research behind the editor plan (`shade-workspace: plans/website-editor-plan-2026-10-18.md`) found that none of the
builders checks the accessibility of the sites built with it properly: Webflow's audit covers four checks and skips
components, and Figma Sites' semantic HTML was its main launch complaint. Builders that let a designer style hover
rarely ask for focus, and colour pickers with light and dark modes make it easy to choose a text colour that reads well
in one mode only.

SHADE's editor has what such a check needs before anything is rendered: a typed tree whose tags and attributes come from
allow-lists, components that are data, conditions and loops as nodes, text per language
([0014](0014-pages-are-a-typed-node-tree.md)), and styles kept as typed values with variables per mode, read through one
cascade ([0015](0015-styles-and-interactions.md)). The tree already refuses what the HTML content rules forbid when a
tree is saved, against the component interfaces of that day.

What changed from the old records:
- Old 0065 blocked publishing on every failure of WCAG 2.1 AA it could see, and also on rules WCAG doesn't require (one
  `h1`, labelled navigations, a focus style wherever a hover style exists, nesting checked again on the rendered page, a
  summary, legend or caption first, and colours it couldn't resolve). Asked on 19 October 2026, Dimitri chose the
  client's freedom: "while the choices a client makes are questionable we should still allow them". Asked whether that
  means the rules stricter than WCAG become warnings while real WCAG failures still block, he answered "correct"
  (old 0072). The rules table below has the severities as they are now.
- Old 0019 said that required alt text already blocks publishing in the old editor. The old editor is gone; alt text is
  the checker's `image-alt` error.
- Package names are `@shadestack/…` ([0020](0020-releases-licence-and-names.md)).
- **Names** (the glossary is shade-docs `content/1.start/3.glossary.md`): a person who works in the admin is a team
  member ("the editor" here is the website editor); the worker container role and a worker thread are always named in
  full.

## Decision
1. **A framework-free package, `@shadestack/a11y`** (`packages/a11y`). It depends on `@shadestack/tree` and
   `@shadestack/styles` and nothing else. It knows nothing of core, the database or a framework, so the editor (to show
   issues as a team member works) and the publish check (to decide) both use it. It is published with SHADE.
2. **One function, `checkAccessibility(input)`, gives `{ errors, warnings }`.** Its input is the page as it will be
   published: the page's tree (`{ id, tree }`, the id its local styles are keyed by), the layout around it (parts before
   and after the page, and whether the layout wraps the page in `<main>`), the component library by name, the site's
   styles, the site's languages and the page's own colours.
   - A library entry is **exactly one of** a library component (`tree`, with its tree id, its property defaults and its
     variants, `variants` and `defaultVariant`) or a **code component** (`code: true`, which the frontend's registry
     says, never inferred from a missing tree; it is reviewed in its frontend's repository, and the checker lets it
     through with a `code-component-unchecked` warning on each). An entry with neither, or both, is refused
     (`component-missing`).
   - **SHADE's widgets** ([0017](0017-frontends-and-the-rendering-core.md)) are known to the checker: it trusts a
     widget's own markup and ARIA, checks what the page puts in its slots, and counts a labelled icon (`shade:icon` with
     a `label`) as a name. An unknown `shade:` name is `component-missing`.
   - **Errors block publishing** (`canPublish`: no errors); warnings are shown and never block.
   - Every issue has its rule, severity and a plain English message that says how to fix it, and points at the node it
     concerns in the tree that holds it (`treeId`, `nodeId`, and `component` when that tree is a component's), with the
     component instances the page reaches it through (`instances`, outermost first), so the editor can select the
     instance on the page and the node inside the component. A contrast or focus issue also has its mode, breakpoint or
     container query, state, and (contrast) the ratio and the ratio needed; an issue in one language's page only, the
     language.
   - The same issue is listed once with how often it occurs (`occurrences`), in document order, at most 200 errors and
     200 warnings (`maxIssues`), the last saying how many more there were; errors past the cap still block.
   - Messages quote a team member's text on one line, cut at 40 characters, as plain text.
3. **It checks the rendered page** (`render.ts`), which reaches where Webflow stops:
   - **inside components:** an instance is replaced by its component's tree; the instance's slot content stands where
     the component's slots are (or their fallback); a binding that reads `props.<name>` gets the instance's literal (or
     the component's default, or what the outer instance gave, through any number of components); the instance's classes
     and local styles go on the component's top elements. Slot content stays the outer tree's node. A property the
     instance leaves unset, with no default, is **known to be unset** (it renders nothing): a button that shows
     `props.label` is empty where the label is left out, and an image whose `alt` is bound to an unset property has no
     alt. A property set to one the instance around leaves unset takes the inner component's default. An attribute that
     comes to nothing is left out, as renderers leave it out. An instance of a **component variant** is checked as it
     renders: with its variant's classes and property defaults, the instance's own variant or the component's default
     one. Only a variant the library doesn't describe is refused (`component-variant`); a code component's variant is
     left to its frontend, unchecked like the component;
   - **through every branch:** an If keeps both branches and an Each its items and its `empty` branch, each with the
     choice that leads there, so every branch is checked and the rules know what can be on the page together
     (`exclusive`: the two branches of one If, or a list's items and its `empty` branch, never meet, unless that If is
     inside a list, where each item takes its own branch) and what repeats. An If whose condition is known (a literal,
     or a property the instance sets) keeps only the branch it shows. Two Ifs are never taken to exclude each other,
     even when their conditions look opposite: content that shows in one place or another goes in one If and its Else;
   - a binding the checker can't resolve (an entry's field, the visitor, a longer path such as `props.link.href`) is
     taken to show something;
   - **bounded:** at most 50,000 rendered nodes and four times as many steps, where every node read is a step, also one
     that renders nothing of its own, so a library built to multiply is refused (`too-large`) quickly; 16 nested
     components; 512 levels.
4. **The rules**, each in `RULES` (`packages/a11y/src/rules.ts`) with its severity, the one table of severities. **An
   error is a WCAG 2.1 AA failure the checker can see, or a page it can't read. Everything else is a warning**, shown on
   its node in the editor, never blocking.

   | Rule | Severity | What it asks |
   | --- | --- | --- |
   | `image-alt` | error | An image has alt text, or is marked decorative with an empty alt (`alt=""`, HTML's way). No `alt` at all, or one bound to an unset property, is never taken for decorative (1.1.1). |
   | `link-name`, `link-empty`, `button-name`, `button-empty` | error | Links (`a` with `href`), buttons, summaries, input buttons and an `a` that answers a click have an accessible name (text, an image's alt, `aria-label`, `aria-labelledby`, `title`; a submit or reset button has the browser's), per language and in every branch (2.4.4, 4.1.2). An `aria-labelledby` id finds the first element with that id that can be on the page with it. |
   | `form-label` | error | Inputs, selects and text areas have a label: around them, pointing at their id, or `aria-label`/`aria-labelledby`/`title`. A placeholder is not one (1.3.1, 3.3.2, 4.1.2). |
   | `aria-hidden-focus` | error | Nothing hidden with `aria-hidden` takes focus (4.1.2). |
   | `heading-empty` | error | Headings have text in every language and branch (1.3.1, 2.4.6). |
   | `control-keyboard` | error | What answers a click or a key is a button, or a link with an `href`: an `a` without one is not keyboard-focusable and not announced as a control (2.1.1, F42; 4.1.2, F59; the tree has no `role` attribute to make it one). |
   | `duplicate-id` | error | Ids are unique on the rendered page: across the layout, the page and components (one used twice repeats its ids), and the items of a list. A duplicate makes a label's `for`, `aria-labelledby` or a cell's `headers` point at the wrong element (4.1.2, 1.3.1). |
   | `id-reference` | error | `aria-labelledby`, `aria-describedby`, a label's `for`, a cell's `headers` and an input's `list` name ids on the page, with an element that can show with it (1.3.1, 4.1.2). |
   | `contrast` | error | Text (and the text of an input button or a filled-in field) contrasts with its background (4.5:1, large text 3:1) in every mode, at the base, every breakpoint and container query, under reduced motion and each feature test (not under forced colours, where the browser sets the colours), on hover and on keyboard focus; over a gradient at its worst point; over a background image, against the colour below the image (1.4.3). |
   | `text-outline-thin` | error | Text whose colour is fully transparent has an outline (`text-stroke-width`) of at least 2px, and is checked for contrast by the outline's colour; a thinner one is allowed only on decoration: hidden from screen readers (`aria-hidden` on it or around it) with every word of it shown in a text elsewhere on the page that can show with it (1.4.3). |
   | `focus-removed` | error | No style takes the focus outline away (`outline-style: none`, an `outline-width` of 0, a transparent `outline-color`, in any mode or through a variable) without a focus style that shows something else, at any breakpoint (2.4.7), with or without a hover style. |
   | `input`, `too-large`, `component-missing`, `component-cycle`, `component-variant`, `internal`, `truncated` | error | The checker fails closed (point 6): a page that can't be checked can't be shown to meet WCAG. |
   | `heading-one` | warning | One `h1` on the page, its layout and components counted; none that repeats with a list. WCAG asks for no number of `h1`s. |
   | `heading-order` | warning | Levels go down one at a time, in document order across components and in every branch (a walk with the levels the previous heading may have had; an Each's items repeated until nothing changes); the first heading may have any level. Skipping a level is not a failure of 1.3.1 or 2.4.6. |
   | `heading-missing` | warning | The page has an `h1` (in every branch). |
   | `nav-label`, `nav-label-unique` | warning | With more than one `nav`, each has a label, and different ones (ARIA11 is advice). |
   | `main-one`, `main-missing` | warning | At most one `main`, the layout's counted; a missing one. A second `main` is an HTML problem, not a WCAG failure. |
   | `nesting` | warning | The tree's nesting rules applied again to the rendered page (no interactive element inside another, no link in a link, no heading in a heading), when a component changed after the page was saved or a slot is filled. 4.1.1 Parsing is always met by HTML (2023 errata), and `validateTree` still refuses such nesting when a tree is saved. |
   | `summary-first`, `legend-first`, `caption-first` | warning | A details element's summary, a fieldset's legend and a table's caption come first in every branch, once. |
   | `details-summary`, `fieldset-legend` | warning | A details element has a summary; a fieldset a legend. |
   | `contrast-unresolved` | warning | A text colour or background the checker can't compute (a variable that comes to no colour in a mode, too many see-through gradients), and page colours that are colours but don't resolve in every mode: not known to fail 1.4.3, so checked by hand. |
   | `contrast-unknown` | warning | Text over a background image, whose colour below the image passes: check the image by hand. |
   | `text-masked` | warning | Text under a mask (`mask-image`, on it or around it) whose gradient has a fully transparent stop in some mode may be hidden: check it by hand. Nothing on text hidden from screen readers (`aria-hidden`). |
   | `focus-style` | warning | An interactive element whose styles change on hover (or that holds one whose styles do) changes visibly on focus or focus-visible too. It passes 2.4.7 while the browser's focus ring stays. A hover style inside a link or button counts as the link's (the card pattern). |
   | `image-alt-language`, `image-alt-text` | warning | An image decorative in one language and described in another; an alt text that names the file (`IMG_2041.jpg`, `image`). |
   | `lang-fallback`, `lang-mismatch` | warning | A text (or alt, label, title, placeholder) that falls back to the default language on another language's page is marked with that language; a `lang` mark doesn't contradict a text translated per language. A warning, so a site can publish before every text is translated. |
   | `media-captions`, `embed-unchecked`, `code-component-unchecked` | warning | A video has a captions track; raw HTML and code components are checked by hand. |

   Warnings say how to fix them, with the same messages, nodes and instances as errors. Adding a rule is adding it to
   `RULES` with its severity and a test; changing a severity is one line there, and `check.test.ts` pins which rules are
   errors.
5. **Contrast comes from the styles** (`styling.ts`), computed as the browser would through the styles' own cascade
   (`cascadeOrder`, `ruleApplies`):
   - for each text: the colour set nearest above it; its background (the first opaque one going up, see-through ones
     composited over it, the page's background below them all; `currentcolor` as a background is the text's own colour);
     its size and weight (the browser's heading sizes and bold where the styles set none; a fluid size counts as its
     smallest; a size the checker can't turn into pixels as normal text, the stricter case);
   - colours resolved per mode with the styles' contrast helpers;
   - a **gradient** is read as the colours it shows on its box: its stops placed as CSS places them, and points along
     each stretch between two (eight, or four where a stop is see-through); a stop with no width shows nothing; the
     worst point counts. When a layer's colours times the colours below it come to more than 256, the background is
     unresolved without compositing any, and compositing stops at 256 distinct colours;
   - text over a **background image** is checked against the colour below the image (what shows while it loads, or when
     it doesn't), with a warning to check the image by hand;
   - a container query's styles apply only to elements inside a container of its class;
   - the rules for reduced motion and for each feature test are a condition of their own that may hold, each alone; the
     rules for forced colours are left out of contrast (the browser puts system colours in place of the site's) and
     counted by the focus checks;
   - the page's own colours are the theme's `color-text` and `color-background` variables when the styles have them,
     else black on white, or what the caller passes (a hex colour or a colour variable);
   - each element is computed once per condition and state and inherits from its parent's result; rules are indexed by
     class and local style; texts with the same nearest element share its result; so the check is linear in the page.
     Keyboard focus on an element recomputes only that element, and what is inside it only when its focus changes
     something that inherits. Disabled controls and hidden text are exempt.
   - **Focus** compares each focusable element with and without focus, per condition and mode. A focus style counts only
     for what it changes and shows: a colour that differs by at least 16 of 255 in a channel (about 6 %), an outline
     with a style, a width and a colour, a shadow with a colour and a size, a border with a style, an underline that
     comes or goes, a gradient that shows a colour that wasn't behind. A transparent outline, a colour set to the one it
     has, a see-through gradient, or a text decoration set to its default (`solid`, `auto`) shows nothing. Declarations
     are compared as values, whatever the order of their keys.
6. **It fails closed** on what it can't read: a page or component tree that isn't a node tree (read through
   `migrateTree` and the tree's strict schema, into a copy), a tag or attribute off the tree's allow-lists, styles that
   don't pass `validateStyles` (whose copy it reads), page colours that aren't colours at all, languages that aren't
   language codes, a component the library doesn't have (read by own key only), an entry that is neither a tree nor
   marked as a code component, one that contains itself, an instance of a variant the library doesn't describe, and a
   page past the limits. An exception inside a rule becomes an `internal` error; the function never throws for what it
   is given. A colour it can't compute is a `contrast-unresolved` warning, never a silent pass.
7. **The publish check decides; it runs off the request path, with a time budget.** The editor runs the checker as a
   team member works, in a Web Worker after typing stops, never on the main thread; that run is advisory and a report
   sent by the editor is never trusted. The website plugin runs it on the server whichever route publishes a page, a
   header or a footer ([0013](0013-website-editing-is-an-official-plugin.md)):
   - with the stored page, the published header and footer it shows as the layout's parts before and after it (so ids
     and landmarks count across them; a header or footer is checked alone around an empty page), the component library
     (library components only: trees, tree ids, defaults, variants; the frontend's code components marked `code: true`
     from its registry), the styles and the site's languages;
   - after the page's content check (`website:tree`, which core runs at publish too) against the library as it is now,
     which refuses first and checks attribute values the checker doesn't repeat. The check of a draft the editor sends
     reads that draft against the library before checking it;
   - in a worker thread (`node:worker_threads`, no dependency; always named apart from the `worker` container role
     of [0002](0002-an-instance-anywhere-docker-runs.md)), as the website plugin's thread task `accessibility`
     ([0010](0010-services-shade-gives-plugins.md) point 26), with a 30-second budget; at most two thread tasks at once
     per API process (`THREAD_TASKS_AT_ONCE`), each with memory limits; a check waiting for its turn counts against its
     budget;
   - as a publish precheck, before the publish's transaction, so it holds no pooled connection or row lock;
   - publishing only when `errors` is empty. A run past the budget, a failed thread and an `internal` error don't
     publish and go to the error log ([0019](0019-errors-alerts-and-security-testing.md)), with the message and never
     the page's content. Warnings are kept beside the page and shown in its accessibility panel. A publish from the
     visual editor that has warnings opens its Accessibility panel with them, under "Published, with accessibility
     warnings", each one that names an element of the page selecting it. The publish has gone through first: warnings
     never stop or delay it. The list is the check on the saved tree just published, since a publish's answer doesn't
     carry its warnings; a header's or footer's too, as it is checked alone.

   The check's worst cases within the limits take under a second in the package's tests (a library built to multiply,
   20,000 references to one id, 45,000 texts under 8 breakpoints, 32 container queries and 2,000 classes); the thread
   and budget are there regardless.
8. **The renderers' contract** is pinned as fixtures, `packages/render/src/conformance/renderer-contract.json` (exported
   as `@shadestack/render/renderer-contract.json`): an instance's classes on every top element of its component (after
   the element's own, an inner instance's before an outer one's), slot content without them and a slot's fallback with
   them, the island's wrapper without classes, an attribute bound to an unset property left out (so such an `alt` is no
   alt; an empty one stays), a text bound to one rendering nothing, a property set to an unset one taking the
   component's default, a known If showing one branch, and the layout's `<main>` around the page. A component's tree id
   defaults to its name (dots as dashes). The checker's `contract.test.ts` renders them with its own expansion, and the
   renderers' conformance suite ([0017](0017-frontends-and-the-rendering-core.md)) holds every renderer to the same file
   (`contractFixtures` in `packages/render/src/conformance/fixtures.ts`, all but the layout's `<main>`, which is the
   site's): a case whose HTML rightly differs in a renderer gives `rendererHtml` (SHADE's `<shade-island>` wrapper, and
   point 9's `alt=""`).
9. **Images without alt text.** The rendering core writes an image without alt text with `alt=""` and reports it, rather
   than leaving the image out: a page keeps its image and a screen reader never reads out a file name. The checker's
   `image-alt` error stops such a page before it is published.
10. **SHADE's own screens and site are checked in the browser.** The browser tests check every kind of site page and the
    admin's main screens (the entry editor included) against WCAG 2.1 A and AA with axe (`@axe-core/playwright`,
    `e2e/a11y.ts`). A violation fails the test with the rule, the elements and the contrast found. The rendering core's
    widgets pass axe too ([0017](0017-frontends-and-the-rendering-core.md)). When these checks were added they found and
    fixed: Nuxt UI's 500 shades too light for text (light mode now uses darker shades for primary, the status colours
    and muted text), unnamed table row checkboxes and row-action buttons (`ariaLabel` through `h()` never became
    `aria-label`), unnamed filter selects, and an email log scroll area the keyboard couldn't reach. The accessibility
    review of 14 November 2026 added sign-in, two-factor, the password pages, a plugin's settings, the search palette,
    the phone sidebar, dark mode and the plugins' cart, order and booking states; it found the two-factor QR code
    labelled without a role, and gave the admin a skip link, and a `main` landmark.

## Rejected alternatives
- **Blocking on rules stricter than WCAG** (old 0065's one `h1`, labelled navigations, a focus style wherever a hover
  style exists, nesting on the rendered page, first children, unresolved colours): Dimitri chose the client's freedom
  (old 0072). A page that meets WCAG 2.1 AA publishes, with the advice shown.
- **Trusting a report from the editor**: anyone can call the publish API; only the server's run on the stored trees
  decides.
- **Running the check on the request path**: it is synchronous and bounded, but a thread with a budget keeps one slow
  page from holding the API.
- **A component-blind audit** (Webflow's four checks that skip components): problems hide in components, slots and
  branches a team member doesn't see.
- **Inferring a code component from a missing tree**: a record that lost its tree would pass unseen; the library says
  `code: true`.
- **Taking two Ifs with opposite-looking conditions as exclusive**: conditions aren't comparable yet; one If and its
  Else express it.
- **Blocking every page with a binding the checker can't resolve**: every page bound to its entry would block; such a
  binding is taken to show something.
- **Leaving an image without alt out of the page**: the page would silently lose content; it is written decorative,
  reported, and refused at publish.
- **Warnings that hold up a publish**: they stay warnings, listed after the publish went through.

## Threat model
Attackers: a team member who wants a page published that the checker should stop (to save time, or because a client
asked), a compromised team member's account, the AI tools writing what a prompt injection asked for, anyone who can call
the publish API directly, and in-process code that hands the checker a crafted tree, library or styles.

| Threat | Defence | Proven by |
| --- | --- | --- |
| Publishing without the check, or with the editor's own report (calling the publish API, an AI tool) | Only the website plugin's run on the server decides, on the stored trees it publishes, whichever route publishes; errors block, warnings never do | `packages/a11y/test/check.test.ts`: "gives { errors, warnings }, and only errors block publishing"; `plugins/website/test/server/accessibility.test.ts`: "refuses a page with an accessibility error, with its issues", "publishes a page with warnings only, and keeps the warnings beside it", "refuses with VALIDATION and writes the error log when core's own route publishes, not only the plugin's code" |
| A check past its budget, a failed thread or a crash taken for "no errors" | A run past the budget, a failed thread and an `internal` error don't publish and go to the error log; an exception becomes an `internal` error, never an empty report | `apps/api/test/threads/task-threads.test.ts`: "stops a thread past its budget, and says so", "says a run failed when the task failed, the thread threw, ended without an answer, ran out of memory, or the input can't cross"; `plugins/website/test/server/accessibility.test.ts`: "refuses a run past its budget, or one that failed, and writes it to the error log"; `packages/a11y/test/check.test.ts`: "turns an exception inside the check into an error, never an empty report" |
| Slow checks holding up every publish or the server | At most two threads at once, each with memory limits; the check runs as a precheck before the publish's transaction | `apps/api/test/threads/task-threads.test.ts`: "runs at most maxThreads at once; the others wait their turn within their own budget", "gives the thread its plugin, task, input and heap limit, and no environment, and gives back what it answers"; `shade/test/features/entries/server/publish-checks.test.ts`: "runs before the publish's transaction, on the version being published, as the plugin's code, and hands its result to the check"; `plugins/website/test/server/accessibility.test.ts`: "holds nothing other publishes need while a page's check runs: another page publishes, the styles save" |
| Hiding a problem inside a component, or a component inside a component | Instances are expanded with their slots, properties and classes; issues point at the node and the instance path | `packages/a11y/test/branches.test.ts`: "gives the instance path from the page down to the node", "follows a property through two components to the text that shows it" |
| Leaving a component's property empty, so a button, link, heading or alt bound to it renders nothing | An unset property with no default is known to be unset, and an attribute bound to it is left out | `packages/a11y/test/branches.test.ts`: "checks a property neither set nor defaulted as empty: a label, an alt text, an aria-label, a title", "follows an unset property through a component that passes it on"; `packages/a11y/test/contract/contract.test.ts` (the renderers' contract cases) |
| Hiding a problem in a branch the editor doesn't show (the Else of a condition true while editing, a list's empty branch) | Every branch is checked; only a condition known when published prunes one | `packages/a11y/test/branches.test.ts`: "checks content in a branch an editor can't see while editing (the else of a condition that holds now)", "checks a list's empty branch and its items"; `packages/a11y/test/headings.test.ts`: "checks every branch of an If: an h4 after a branch that has no h3" |
| Copies that "never show together" (two Ifs with opposite conditions, an If inside a list) to pass unique-id rules or keep warnings away | Only the two branches of one If (or a list's items and its empty branch) exclude each other, and not inside a list | `packages/a11y/test/branches.test.ts`: "tells branches that never show together from those that may"; `packages/a11y/test/headings.test.ts`: "allows an h1 in each branch of one If, but not in two Ifs that may both show", "refuses an h1 that repeats with a list's items, even inside a branch of an If in the list"; `packages/a11y/test/structure.test.ts`: "allows the same id in the two branches of one If" |
| Naming a label or a field with an id that is only in the other branch of an If | An id reference finds only an element that can show with it (past 256 elements with one id, the first); one with none is an `id-reference` error and gives no name | `packages/a11y/test/structure.test.ts`: "refuses a reference whose only targets are in a branch that never shows with it" |
| Getting a page through by giving the checker what it can't read (a tree that isn't one, a `<script>` or `onclick` that skipped `validateTree`, styles that don't validate, page colours that aren't colours, a missing or unreadable component, an entry without a tree, a variant the library doesn't describe) | It fails closed: each is an error that blocks publishing | `packages/a11y/test/check.test.ts`: "refuses what isn't a tree, instead of passing it unchecked", "refuses a tree that never passed validateTree: a tag or an attribute off the allow-lists", "refuses styles that don't validate, and languages that aren't codes", "refuses page colours that aren't colours at all", "refuses an instance of a component the library doesn't have, also without a library", "refuses a component whose tree can't be read", "refuses an instance of a component variant the library doesn't describe"; `packages/a11y/test/content.test.ts`: "refuses a library entry without a tree that isn't marked as a code component…" |
| A variant hiding what it changes | An instance is checked with its variant's classes and property defaults | `packages/a11y/test/check.test.ts`: "checks a variant as it renders: its property defaults, the instance's or the component's default one (C5)", "leaves a code component's variant to its frontend: unchecked like the component, never refused" |
| Changing a component after the pages that use it were saved, so a link ends up in a link or a heading in a heading | The nesting rules run again on the rendered page, as warnings; the page's content check runs at publish against the library as it is now and refuses such a page before any accessibility run | `packages/a11y/test/structure.test.ts`: "warns about a link in a link when a component inside a link now renders one (decision 0016)", "refuses a link the page put in a slot of a component that is now a button", "refuses a heading in a heading, and passes the page once the component is fixed"; `plugins/website/test/server/accessibility.test.ts`: "leaves a version that no longer fits to the content's own check at publish, which refuses it before any accessibility run" |
| Hiding a real WCAG failure behind a rule that became a warning (a link in a link that also has no name, an empty `h1`) | Each rule runs on its own; the WCAG rules report as errors whatever else is wrong | `packages/a11y/test/check.test.ts`: "blocks only WCAG failures and what it can't read: the client's other choices are warnings (decision 0016)" |
| Lowering a WCAG rule to a warning by accident, or in one place only | Severities live in one table; every issue carries its rule's; the test lists every error rule | `packages/a11y/test/check.test.ts`: "gives every issue its rule's severity, and every rule a title", "blocks only WCAG failures and what it can't read: …" |
| A control a keyboard can't reach: an `a` without an `href` that answers a click | `control-keyboard`, and it is named as a button | `packages/a11y/test/content.test.ts`: "refuses an <a> without an href that answers a click or a key…", "names such an <a> as a button" |
| Hiding focusable content from screen readers, or taking the focus outline away | `aria-hidden-focus`; `focus-removed` wherever the outline goes and nothing else shows focus, with or without a hover style | `packages/a11y/test/content.test.ts`: "refuses focusable content hidden from screen readers"; `packages/a11y/test/styling.test.ts`: "refuses taking the focus outline away without showing focus another way", "doesn't count a focus style that only removes the outline", "checks the outline at every breakpoint" |
| A focus style that shows nothing (a transparent outline, a colour set to the one it has, a border without a style, a shadow without colour, transparent in dark mode only, a see-through gradient, a stop with no width, `text-decoration-style: solid`, `text-decoration-thickness: auto`, keys reordered) | Focus compared with the element without it, per condition and mode; only what shows counts | `packages/a11y/test/styling.test.ts`: "doesn't count a transparent outline, a colour set to the one it has, or one barely different", "doesn't count a border without a style, or a shadow without colour", "resolves variables per mode: an outline colour transparent in dark mode only, a width that comes to 0", "checks focus at every breakpoint where the hover style holds", and the `it.each` cases of "doesn't count %s" (`a see-through gradient`, `a gradient whose last stop has no width`, `text-decoration-style: solid, the default`, `text-decoration-thickness: auto, the default`); a missing focus style is a warning: "warns about a hover style without a focus style of its own, and still publishes (decision 0016)", "warns about a hover style on something inside a link when the link shows nothing on focus" |
| Unreadable text through variables: a colour that reads in light mode only, the theme's `--color-text` made the background | Contrast in every mode, at every breakpoint, on hover and focus, from the page's theme colours down | `packages/a11y/test/styling.test.ts`: "refuses text that fails in dark mode only, with the mode, ratio and what is needed", "starts from the theme's text and background variables, in every mode", "checks every breakpoint", "checks hover and keyboard focus where the styles change them" |
| Turning a contrast error into a warning: a one-colour gradient, a `currentcolor` background, a background image without a colour below it | Gradients read as their colours at their worst point; `currentcolor` is the text's colour; text over an image is checked against the colour below it | `packages/a11y/test/styling.test.ts`: "reads a gradient as its colours: a one-colour gradient is that colour", "takes the worst point of a gradient, also between its stops, in every mode", "reads a currentcolor background as the text's own colour: 1:1", "checks text on a background image against the colour below the image, and warns to check the image by hand" |
| Fading text past the contrast check with `opacity`, or changing its colours with a filter or blend mode | An opacity below 1 fades the element as one layer (its background and text) over what is behind it, opacities around one another multiply, on hover too; text under a `filter`, `backdrop-filter` or `mix-blend-mode` gets a `contrast-unresolved` warning, never a silent pass | `packages/a11y/test/styling.test.ts`: "fades the text and its background by the opacity of the element and every element around it", "fades an element's own background with its text, as one layer over what is behind it", "checks an opacity set on hover, and skips text faded out completely", "sends text under a filter or a blend mode to a check by hand" |
| Making the colours uncomputable on purpose (too many see-through gradients, a variable missing in one mode) | Not blocked: Dimitri accepted that what the checker can't compute is the client's to check. Never a silent pass: each text gets a `contrast-unresolved` warning, and a colour that resolves and fails is still a `contrast` error | `packages/a11y/test/styling.test.ts`: "reads a see-through gradient over what is below it, and warns about what it can't compute", "warns about see-through gradients over see-through gradients without compositing them all"; `packages/a11y/test/check.test.ts`: "warns about page colours it can't resolve in every mode, and the text on them, and still publishes (decision 0016)" |
| Prototype pollution or a lookup that finds the prototype (`__proto__` in a tree, a library whose entries are inherited) | `__proto__` refused before parsing; the library read by own key only | `packages/a11y/test/check.test.ts`: "refuses a tree holding __proto__, a tree too deep or too large, and a getter that throws", "refuses an instance of a component the library doesn't have, also without a library" |
| A getter or a Proxy that throws, or shows the checker something else than the renderer | The checker reads copies; a throwing getter is an input error; the publish check reads and renders the same stored JSON | `packages/a11y/test/check.test.ts`: "refuses a tree holding __proto__, a tree too deep or too large, and a getter that throws" |
| Making the check slow by size: a component that uses itself, a library built to multiply, deep nesting, thousands of uses of one id, many breakpoints and container queries, deep trees of focusable elements, see-through gradients over see-through gradients | Every node read is a step, at most four per allowed rendered node; nested components and depth bounded; pairs compared at most 256 times; an id reference finds one element; labels read at most 256 per id; headings walked once per list and level; styles computed once per element; gradients bounded before compositing; the server runs it in a thread with a budget | `packages/a11y/test/check.test.ts`: "refuses, quickly, a library that multiplies components rendering nothing (an empty tree, an If known to be false)", "refuses, quickly, a library built to multiply (ten instances of a component holding ten of another…)", "refuses a component that contains itself, directly or through another", "refuses components nested deeper than the limit", "resolves twenty thousand references to one id in linear time, in three languages", "reads fifteen thousand labels pointing at one id in linear time"; `packages/a11y/test/styling.test.ts`: "checks 45,000 texts with 8 breakpoints, 32 container queries and 2000 classes of 20 rules in seconds, not minutes", "checks 480 nested focusable elements, with hover and focus styles, 8 breakpoints and 32 container queries, quickly", "warns about see-through gradients over see-through gradients without compositing them all" |
| Burying errors in a flood of issues, or a huge answer | At most `maxIssues` of each severity, the last saying how many more; errors past the cap still block | `packages/a11y/test/check.test.ts`: "lists at most maxIssues of each, and still blocks publishing past them" |
| Markup or a huge text in a message, carried into the editor or the AI's context | Messages quote a team member's text on one line, cut at 40 characters, as plain text | `packages/a11y/test/check.test.ts`: "quotes an editor's text on one line and cut short, as plain text" |
| A renderer drifting from what the checker read (classes on another element, an unset `alt` written as text) | The renderers' contract fixture, checked by the checker and run by every renderer's conformance suite | `packages/a11y/test/contract/contract.test.ts` (each case of `renderer-contract.json`); `packages/render/test/conformance/conformance.test.ts` (the "accessibility contract: …" fixtures), run by the Astro, Next, Nuxt and SvelteKit packages' `tree` tests |
| SHADE's own admin screens or site failing WCAG 2.1 AA | axe in the browser tests, failing on any violation | `e2e/tests/zz-a11y.spec.ts` ("… meets WCAG 2.1 AA" per screen and "… in dark mode", "an entry with a tree meets WCAG 2.1 AA in its editor", "the search palette, open, …", "a skip link, first on every screen, …"); `e2e/tests/login.spec.ts`, `security.spec.ts` (two-factor) and `password-links.spec.ts`; shade-site's `e2e/a11y.spec.ts` ("… meets WCAG 2.1 AA" per page, "the phone menu, opened, meets WCAG 2.1 AA", "the consent banner meets WCAG 2.1 AA", "the header dropdown, opened, meets WCAG 2.1 AA"); `e2e/tests/render-dom.spec.ts`: "the widgets pass axe (WCAG 2.1 AA)" |

Not covered here: what a binding gives when the page renders (taken to show something; the rendering core may check
names and alt texts again), raw HTML embeds and code components (a warning, and git review), the text over a background
image itself and content positioned over other content, non-text contrast (WCAG 1.4.11: borders of fields, focus
indicators), a placeholder's contrast, text a visitor types into an empty field, what a filter or blend mode does to colours (a warning to check by hand), motion (the interactions'
rules), and who may publish ([0022](0022-what-each-editor-role-may-change.md)). Content an interaction animates out of
sight: (to be built) the checker reading the interactions to warn about content that starts hidden (`opacity: 0`
first) with `once: false` and no other way to reveal it ([0015](0015-styles-and-interactions.md)).

## Consequences
- More pages publish: a page with two `h1`s, a skipped heading level, unlabelled navigations, a hover style with the
  browser's focus ring, or colours the checker can't compute publishes, with the warnings shown. Since they are no
  longer forced, the editor shows warnings as prominently as errors, and a publish from the visual editor lists them in
  its Accessibility panel (point 7).
- The website plugin gives the checker the library: each component's tree with its tree id, property defaults and
  variants, and the frontend's code components marked `code: true` from its registry.
- Content the checker can't see is the frontend's or the editor's: code components (reviewed in git), raw HTML embeds,
  and what a binding gives.
- Whether a renderer marks fallback text with `lang` itself (which would make `lang-fallback` moot) is the rendering
  core's to settle.

## Revisit when
- WCAG 2.2 AA becomes SHADE's commitment: its new criteria (focus not obscured, target size, 2.4.11 and 2.5.8) join the
  errors where the checker can see them.
- A client or Dimitri asks for a stricter house mode: a per-site option could turn warnings back into errors, without
  changing the table.
- A rule is needed that the tree or the styles can't show today (non-text contrast, a placeholder's contrast, motion):
  add it to `RULES` with its severity and a test.
- Conditions become comparable (an If's condition and another's are known opposites): `exclusive` can take them, so
  fewer pages need an Else.

## History
- 20 October 2026: written, consolidating old 0065 and old 0072 with parts of old 0019, 0059 and 0063.
- 21 October 2026: accepted; names revised to the glossary's.
- 24 October 2026: the check's thread entry renamed for the worker thread (naming pull request 11).
- 28 October 2026: the checker reads a component's variants (editor plan C5a; points 2 and 3).
- 29 October 2026: the library has library components only; registered blocks are gone (editor plan C9).
- 30 October 2026: a page is checked with the header and footer it shows; the checker knows SHADE's widgets (point 2,
  point 7).
- 30 October 2026: *Revisit when* no longer waits for C5 to define component variants.
- 4 November 2026: the renderers' contract moved to `@shadestack/render`, and every renderer's conformance suite runs it
  (point 8).
- 7 November 2026: the server's check is the website plugin's thread task `accessibility`, replacing core's own
  thread; the page's content check refuses first at publish (point 7).
- 7 November 2026: warnings stay warnings, and the editor lists them after a publish (point 7).
- 13 November 2026: statuses and paths checked against the code: the renderers run the contract fixture; reading the
  interactions is still to be built.
- 25 November 2026: `text-outline-thin` added to the rules table as an error (WCAG 1.4.3), Dimitri's choice (point 4).
- 26 November 2026: `text-masked` added to the rules table as a warning: a mask may hide text, which the checker
  can't see (point 4).
- 26 November 2026: contrast is checked under reduced motion and each feature test the styles have, each a condition
  that may hold; not under forced colours, where the browser sets the colours, though the focus checks count it
  ([0015](0015-styles-and-interactions.md) point 2).
