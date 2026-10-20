# Website editor plan (October 2026)

*Decision numbers in this document were changed on 20 October 2026 to the records that now hold those decisions;
the table under "Earlier records" in [the decisions index](decisions/index.md) maps each old number to its new record.*

The plan for SHADE's new visual editor, which replaces the block editor completely. Nothing has been built with the
block editor yet, so nothing needs migrating.

The aim is an editor that works like Oxygen 6, Bricks or Webflow, but is safer and works with any framework:
- **For designers and client staff alike,** each with the freedom their role allows.
- **Layout and styling:** free layout, real CSS styling, reusable components, interactions.
- **Content that follows data or the visitor.**
- **The same logic a developer has in code:** properties, slots, conditions, loops, state and events, without code
  in the database.

Agreed with Dimitri on 18 October 2026. It runs alongside the platform plan (`platform-plan-2026-10-18.md`):
- Track B (B1–B6) builds the editor's foundations as standalone packages while the platform steps run.
- Track C (C1–C9) builds the editor itself in the website plugin, once platform step 7 has created that plugin.

Steps B1–B6 recorded decisions now part of 0014, 0015, 0016 and 0017 (B1 0014, B2 0014, B3 0015, B4 0017, B5 0015,
B6 0016); C1, C5 and C6 each record a new one, with the next free number, when decided; the other steps (C2–C4,
C7–C9) record none. Each decision lists what changes in the
earlier ones.

## Context: what the research found

On 18 October 2026 we looked at about twenty-five builders:
- **Design-led:** Framer, Wix Studio, Webflow, Webstudio, Figma Sites, Squarespace, Relume.
- **Headless and code-native:** Builder.io, Plasmic, Puck, Makeswift, Onlook, Storyblok, Sanity, Payload, TinaCMS,
  Craft.js, GrapesJS.
- **Logic-first:** Nordcraft, WeWeb, Bubble, Retool.
- **WordPress builders:** Oxygen 6, Bricks, Breakdance.

**What makes Oxygen, Bricks, Webflow and Webstudio feel "developer-grade" (what Gutenberg lacks):**
1. **A free HTML tree.** Plain elements nest freely, the tag is chosen per element, attributes can be added, and a
   link can wrap any part of the tree.
2. **Real CSS:**
   - styling starts from classes, and each control maps 1:1 to a CSS property;
   - hover, focus and other states;
   - variables with modes (light and dark);
   - a breakpoint cascade, with indicators that show where each value comes from.
3. **Components with typed properties, slots and variants.** Bricks 2.2's model is the most mature.
4. **Data, loops and conditions in the tree,** with conditions evaluated on the server.
5. **An escape hatch to code everywhere.**

**Where all of them fall short:**
- **Safety.**
  - Oxygen's docs warn that code blocks still run for restricted editors.
  - Bricks had an actively exploited remote-code-execution flaw (CVE-2024-25600).
  - Retool, Builder.io and Plasmic carry sandbox and edge-runtime problems because they run JavaScript from fields.
  - Bubble leaked data because hiding something was treated as protecting it.
- **Accessibility of the sites built.**
  - None of them checks it properly.
  - Webflow's audit covers four checks and skips components.
  - Figma Sites' semantic HTML was its main launch complaint.
- **Migration.** Oxygen 6 can't open Oxygen 4 sites, and that is its main complaint.
- **Roles.** Builders offer "full access" or "content only". Nothing can lock a single part of a page.
- **Container queries.** None of them offers them.

**What the strongest ideas are, and where they come from:**

| Idea | From |
| --- | --- |
| A normalised typed tree (instances, props, style sources, breakpoints, data sources, expressions) | Webstudio (AGPL: study only, don't copy) |
| Slots as props holding nested nodes; allow and disallow lists; per-component permissions | Puck (MIT), Plasmic |
| Pure formulas kept apart from event workflows with side effects | Nordcraft, WeWeb |
| A small expression subset instead of JavaScript | Webstudio |
| Typed component properties, slots, variants and property bindings | Bricks 2.2, Webflow (2026) |
| Class-first styling with origin indicators and variables | Oxygen 6, Webflow |
| Declarative interactions (trigger, target, timeline) that respect reduced motion | Webflow with GSAP, Framer |
| Editing over the real frontend in an iframe, with node markers and `postMessage` patches | Storyblok, Payload, Sanity, Builder.io |
| Designer, marketer and content-editor roles that differ in what they can do with components | Webflow, Bricks, Framer |

## Security rules for the editor

These come on top of the platform plan's rules:
1. **No code in the database.** Editors never write JavaScript, PHP or SQL.
   - Logic is a typed expression tree (B2) that the renderers interpret or compile, with no `eval` and no
     `new Function`.
   - The escape hatch is **code components**: developers register them in the frontend's repository, with typed
     properties, and they go through git and review.
   - A raw HTML embed is a separate permission. Its contents are sanitised.
2. **Conditions remove content; they don't hide it.** Content that fails a condition is not rendered on the server.
   Visitor data reaches the page only as an allow-listed projection made on the server, and the browser receives
   only the fields an island binds to.
3. **Escaping by default:**
   - text is escaped;
   - rich text passes a sanitiser built from its schema;
   - URLs pass a scheme allow-list (no `javascript:`);
   - JSON-LD is serialised with `<`, `>` and `&` escaped;
   - tags and attributes come from allow-lists, with no `on*` attributes.
4. **Roles are enforced by the API.** Locks and content-only editing are checked when a tree is saved, not only
   greyed out in the editor.
5. **Accessibility blocks publishing.** The checker (B6) runs on every publish. Errors stop it; warnings are shown.
6. **The schema is versioned.** Every change to the tree's format comes with a migration, so no site ever has to be
   rebuilt by hand.

## The model

| Area | Model |
| --- | --- |
| Structure | **Element nodes:** an allow-listed HTML tag, allow-listed attributes, and children. **Component instances.** Structural nodes that match code one to one: **If / Else**, **Each** (a loop over data, with an explicit item name and key), **Slot**. Text per language (0005). |
| Styling | **Starts from classes.** Selectors with states (hover, focus, focus-visible, active) and pseudo-elements, and controls that map 1:1 to CSS properties. **Variables** (colour, size, font, radius, shadow) with modes. **Breakpoints:** a cascade with a chosen base breakpoint (desktop-first or mobile-first). **Container queries** on components, and fluid sizes with `clamp()`. Each value shows where it comes from (this class, another class, another breakpoint). Everything compiles at publish to one static CSS file. |
| Components | **Typed properties:** text, rich text, number, toggle, choice, link, image, data source, class. Also **slots** (with allowed components), **variants**, and property bindings to inner nodes. Components are **data** in the website plugin's library, so renderers need no code per component. The 17 old blocks come back as starter components. |
| Logic | **Expressions** are pure: paths (`entry.title`, `visitor.name`, `props.x`, `item.price`, `state.open`), operators, ternaries and approved functions (format a date, number or money; translate; string and list helpers). You pick a value with a data picker that shows the scope as a tree with live values, or write it in an `fx` formula bar with autocomplete and type checking. **State and actions** (set, toggle, navigate, submit a form, call a plugin's route, play an interaction) belong to islands only, and marking a component as an island is what decides hydration. |
| Data | Collections, through data sources (0005); plugins' data; the signed-in visitor (platform step 1); the page's own entry for item templates (0013). |
| Interactions | Declarative triggers (load, hover, click, in view, scroll progress), targets and keyframes or timelines, scoped to breakpoints. One small shared runtime, loaded only on pages that use it. Reduced motion drops movement and keeps opacity. |
| Roles | **Designer:** everything. **Builder:** builds pages from approved components and fills their slots. **Content editor:** text, media and properties only. Locks can be set per node, per property and per component, and are enforced by the API. |
| Editing | The real frontend, in any of the four frameworks, inside an iframe. Its package renders an edit mode with `data-shade-node` markers. The admin owns the tree (undo and redo; multiplayer later) and sends patches over `postMessage`. Each save is a version. Reviews and AI changes compare versions node by node (0012). |

## What the web packages own, not the editor

All four packages (Astro, Next, Nuxt, SvelteKit) share one rendering core (B4) and a conformance suite, so they
behave the same:
- **Routing:** a catch-all route; data fetching and pagination.
- **SEO metadata,** through each framework's own head API: title, description, canonical, hreflang, Open Graph, the
  sitemap, and structured data from typed templates.
- **Images:** `srcset` and `sizes`, formats, lazy loading, dimensions, and required alt text unless an image is marked
  decorative.
- **Accessible widgets:** dialog, tabs, menu, accordion, disclosure, a skip link, landmarks, and focus management
  between pages. Editors choose meaning (heading level, landmark), never ARIA.
- **Escaping and sanitising** (rule 3) and the visitor projection (rule 2).
- **Forms:** validation run on both server and client, spam protection, accessible error messages.
- **The rest:** i18n routing, the consent gate, cache headers and revalidation on publish, the interaction runtime
  (B5), and error reporting to SHADE (platform step 2).

---

## Track B: the foundations (standalone packages, in parallel with the platform plan)

B1 comes first, and its types are settled before B2–B6 start. B2–B6 can then run in parallel. Each is a framework-free
TypeScript package in SHADE's `packages/` folder with its own tests; final names are settled in B1.

### B1: the tree, its schema and versions

**Decision to record: 0014, "Pages are a typed node tree".**
- **Node types:** element, text, component instance, If/Else, Each, Slot, and island.
- **Values:** literal or bound.
- **Validation:** nesting rules (no interactive element inside another, such as a link inside a link); allowed tags
  and attributes.
- **Schema versions** with migrations, and tree operations (insert, move, remove, duplicate, update).
- **Comparison per node** for reviews.
- Replaces the old block tree's operations (`shade/blocks/tree`) when platform step 6 adopts it.

### B2: expressions

**Decision to record: 0014, "Expressions are a typed tree, never code".**
- **The format:** an AST with paths, literals, operators, ternaries and calls to approved functions, plus the
  function registry.
- **A type checker** against a scope, so a text can't stand where a toggle is expected.
- **One shared interpreter** of about 200 lines, plus helpers that compile to native template code for each
  framework.
- **The formula bar's grammar,** which parses to the AST and prints back from it.
- **Errors surface** in the editor, never fall back silently.
- **Tests:** a fuzz test that no input can reach `eval` or a prototype.

### B3: styles and the CSS compiler

**Decision to record: 0015, "Styles are classes, variables and breakpoints, compiled once".**
- **The model:**
  - classes and selectors with states;
  - local styles;
  - variables with modes;
  - breakpoints (cascade and base);
  - container queries;
  - fluid values.
- **CSS properties** come from an allow-list, with typed values.
- **The compiler:** turns a site's styles into one ordered, minified CSS file, with a stable output for snapshot
  tests.
- **Where values come from:** the rules for showing the origin of each value in the editor.
- **The theme:** today's theme tokens (0015) become the default variables.

### B4: the rendering core and the four renderers

**Decision to record: 0017, "One rendering core; the packages own routing, SEO, images and accessible widgets".**
- **The rendering core,** framework-free:
  - it resolves bindings, conditions, loops, slots, variants and the visitor projection on the server;
  - its output is a resolved tree.
- **Renderers for Astro, Next, Nuxt and SvelteKit:**
  - each builds on its framework's native head, image and routing APIs;
  - each emits the edit-mode markers.
- **The accessible widgets and the escaping rules** (rules 2 and 3).
- **A conformance suite:** fixture trees with expected HTML, run against all four renderers. It replaces the block
  parity test of frontend plan step 10.

### B5: interactions

**Decision to record: 0015, "Interactions are data, run by one small runtime".**
- **The format:** trigger, target, keyframes or timeline, breakpoint scope.
- **One runtime** in vanilla TypeScript, loaded per page. It is built on the Web Animations API, so no animation
  library is needed (if one turns out to be worth it, adding it is asked first).
- **Reduced motion and keyboard:** reduced motion is honoured, and click interactions also work from the keyboard.

### B6: the accessibility checker

**Decision to record: 0016, "Accessibility is checked on the tree and blocks publishing".**
- **Rules:**
  - heading order;
  - alt text and accessible names;
  - empty links and buttons;
  - nesting (no interactive element inside another);
  - duplicate ids;
  - contrast computed from the variables, in every mode;
  - a focus style wherever a hover style exists;
  - landmarks.
- **Checks reach inside components,** where Webflow stops.
- **Errors and warnings** each point to the node they concern.

## Track C: the editor in the website plugin (after platform step 7)

The editor's UI is Vue, in the website plugin's admin screens. It is built on the platform plan's admin slots and host
components (platform step 4). Within track C, C1 and C2 come first; C3–C8 can then run in parallel; C9 closes.

| Step | What | Decision |
| --- | --- | --- |
| C1 | **Canvas and transport.** The frontend's edit mode in an iframe; `postMessage` patches; selection and hover overlays from the node markers; breakpoint and mode previews. | Next free number, "Editing over the real frontend" |
| C2 | **Structure.** The structure panel; drag and drop under the nesting rules; multi-select; copy and paste checked against the schema; keyboard shortcuts; undo and redo. | — |
| C3 | **Style panel.** Classes and selectors, controls per CSS property, variables, breakpoints and container queries, origin indicators. | — |
| C4 | **Data and logic panel.** The data picker with live values; the `fx` formula bar; If/Else and Each; island state and actions. | — |
| C5 | **Components.** Create from a selection; properties, slots and variants; the library; the starter components (the old blocks rebuilt). | Next free number, "Components are data; code components live in the frontend's repository" |
| C6 | **Roles and locks.** Designer, builder and content editor; locks per node, property and component; enforced when saving. | Next free number, "What each editor role may change" |
| C7 | **Interactions panel** on B5. | — |
| C8 | **Versions, reviews and publishing.** Comparison per node; the accessibility checker blocks publishing; AI tools (MCP) on the new tree. | — |
| C9 | **SHADE's site rebuilt on the new renderer, and the old blocks removed.** The 17 Astro components, `html.ts` and `blocks.css` go; SHADE's e2e and accessibility tests run on the new site. | — |

## Earlier decisions and what changes

- **0005** ("the blocks field is the block system's") and **0005** (data blocks): the block tree becomes the node tree
  (B1). Data sources stay. The List and Cards blocks become Each nodes inside starter components.
- **0015** (layered design, theme first): the theme's tokens become the default variables (B3). "Theme first, client
  CSS on top" becomes "variables first, classes on top".
- **0017** ("blocks as data"): stays true for the node tree.
- **0017**, section 2, and **0017**, point 3 (packages released with SHADE): stay true. Components are data, so the
  renderers in SHADE's packages need no code per component.
- **0013** (layout in the visual builder): the header and footer are component instances in the layout, edited in
  the same editor.
- **0005** (multi-language): text and bindable values per language in the tree; the editor's language switch stays.
- **0013** (item pages): a template is a page whose bindings read `entry.*`.
- **0012** and **0012** (reviews, releases): they compare and publish node trees; their workflow is unchanged.
- **0016** (WCAG 2.1 AA): enforced on publish by B6.
- **0017** (server islands): islands become an explicit node type (B1). Personal content still renders on the
  server.

## How the work runs

- **Agents in parallel:**
  - each step is built by its own agent, in its own git worktree and branch, with one PR and its paired docs PR;
  - Claude integrates: reviews, runs every check (CI is off), merges in dependency order, and reports at milestones.
- **Contracts first:**
  - B1's types are merged before B2–B6 start;
  - C1's transport and C2's operations are merged before C3–C8 start.
- **Shared files are worked on one agent at a time:** the plugin manifest (`define.ts`), the SDK exports, the admin
  layout.
- **Isolated test environments are a prerequisite** (platform step 0): each worktree gets its own database and
  ports.
- **The usual checks per step:** core, workspace, the site's e2e, and each plugin's tests. Track B also runs the
  conformance suite; track C also runs axe on every editor screen.

## Effort, roughly
- **Track B:**
  - B1: 3–4 days;
  - B2–B6 in parallel: 1–2 weeks of elapsed time.
- **Track C:**
  - C1–C2: 2 weeks;
  - C3–C8 in parallel: 2–3 weeks;
  - C9: 1 week.

With three or four agents working at once, the editor is done about five to six weeks after platform step 7. These
are estimates; integration is where they usually slip.
