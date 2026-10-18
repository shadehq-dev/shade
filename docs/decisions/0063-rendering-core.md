# 0063 — One rendering core; the packages own routing, SEO, images and accessible widgets

**Status: Accepted** (October 2026). Step B4 of the website editor plan (`docs/website-editor-plan-2026-10-18.md`),
which the plan named as needing this decision. It builds on the node tree (0060), the expressions (0061) and the
styles (0062), and renders what they describe in Astro, Next, Nuxt and SvelteKit.

## Context
The node tree (0060) is only data: nothing evaluated its bindings, decided its conditions, repeated its loops,
expanded its components or rendered its islands. 0061 gave expressions an interpreter and a runtime and left it to
this step to call the runtime's `url` on every URL place it fills; 0060 left the embed's sanitiser, media images and
data sources to it. The editor plan wants one rendering core shared by four framework packages "so they behave the
same", with a conformance suite in place of frontend plan step 10's block parity test, and the accessible widgets
(dialog, tabs, menu, accordion, disclosure) provided by the packages so that editors choose meaning, never ARIA.

The research behind the plan found the builders weakest exactly where rendering happens: content hidden instead of
removed (Bubble), code running from fields (Bricks, Oxygen, Builder.io), and widgets whose semantics editors had to
assemble themselves (Figma Sites). Four renderers written apart would drift on all of these.

## Decision
1. **A new framework-free package, `@shadecms/render`** (`packages/render`), set up like `packages/tree`. It depends
   on `@shadecms/tree`, `@shadecms/expressions` and `@shadecms/styles` (workspace packages; no new dependency). Its
   `dom` entry is the browser side; its `conformance` entry the suite.
2. **`resolvePage(input)` resolves a page on the server** into a **resolved tree** of plain elements and texts
   (`resolved.ts`). It takes the stored tree (read again: migrated, its shape checked), the component library
   (components as data, keyed by name, with their interface, defaults, variants and tree id; the website plugin
   stores it), the page's entry, the site, the visitor's allow-listed projection, the data sources' items (fetched by
   the caller first; `pageSources` lists the ones the tree and its components name), the language with the site's
   default, the time zone and texts, a media resolver, a link resolver and the local styles' keys. It gives the
   nodes, the client islands' data, the style classes the elements carry and the local styles written (the CSS is
   `compileStyles`', linked once by the caller), and the **issues**: what wasn't rendered and where, with an
   expression's error code and path but never the data's values (0054). It never throws for a tree or data.
   - **Bindings** are evaluated by `@shadecms/expressions`' interpreter on one runtime per render; a binding that
     fails shows nothing in its place and is reported.
   - **Every URL place** goes through the runtime's `url` with the attribute's own schemes, literal or bound: links,
     quotations, media, a resolved media library image's address (https or the site), its `srcset`, a menu item's
     link, `navigate`'s target. Every attribute value is checked against its spec again (`attributes.ts`).
   - **If/Else** keeps the branch that holds; the other is never rendered. **Each** repeats its children per item of
     a list or a data source (a source that is gone gives its `empty` branch), its item and index in scope, its key
     for the frameworks' keyed lists.
   - **Component instances** render their component's tree with their properties (literal per language, bound, or
     the component's defaults, then the property's empty value), their slots' content in the scope it was written in
     (an outer loop's item stays readable in a slot), the slot's fallback when it is empty, and their variant's
     classes and their own on the component's top elements. A component's local styles are keyed by its tree id.
     **A bound property is held to its declared type** (`properties.ts`), as a literal is: a choice is one of its
     choices, a number finite, a toggle on or off, a text a string, a link a link, an image a media library image, a
     source or a class never bound. The save gate types a choice as text and can't see what an entry or a plugin's data
     source holds, so a value that doesn't fit is reported and the property's empty value used.
   - **Text** is chosen in the page's language, the default language's where it is missing (0015), and stays text:
     every renderer escapes it, and `toHtml` (the core's own writer) does too. A text node bound to **rich text**
     renders the document from its schema's nodes and marks only (`richtext.ts`: paragraphs, headings 2 to 4 (a level is
     rounded and held to `h2`, `h3` or `h4`, `h2` for anything that is no number), lists,
     quotes, line breaks; bold, italic, underline, code, links through the links' allow-list), as much of it as may
     stand there: blocks where blocks may, texts and marks joined by line breaks in a paragraph, its text in an option.
   - **Links and images in their places**: a link value (a link property, a link field) or a media library image
     where a URL goes (`href`, a video's `poster`, `navigate`) is its address (an entry's through the caller's link
     resolver), checked with the place's schemes like any URL.
   - **Images** from the media library get their other sizes as `srcset` (the original among them), the tree's
     `sizes` (default `100vw`), their dimensions, `loading="lazy"` and the library's alt text; their other formats
     (`image/avif`, `image/webp`) become a `<picture>` with a source per format. Alt text is required: an empty one
     (`alt=""`) marks an image as decorative, and an image with none is written as decorative and reported.
   - **Embeds** are sanitised into elements (point 5): no renderer ever sets HTML from a string.
   - **Tags and attributes** come from the tree's allow-lists again; an `on…` attribute is refused even in a tree
     that skipped the save gate; events are answered only inside a client island of the same tree.
3. **Islands** (0014, 0060):
   - a **server island** reads `visitor`, the projection the caller made on the server (editor plan rule 2); outside
     server islands `visitor` is not in scope at all. It renders with that visitor by default; with
     `serverIslands: 'defer'` it is a placeholder with a **payload**, the island's template with everything that
     doesn't depend on the visitor already resolved, rendered per request by `renderServerIsland(payload, {
     visitor })`, which reads only the visitor fields the payload names. A payload holds what only some visitors may
     see (both branches of a condition on the visitor), so it must never reach the browser readable: it is **never
     part of the result's data**. `serverIslandPayload(result, key)` reads it from the result object it was resolved
     in, so a result serialised into a framework's page data (Nuxt's `useAsyncData`, a SvelteKit `load`), copied or
     cloned carries none. Astro's `server:defer` encrypts it as the island's props; the other frameworks render
     islands at once;
   - a page with a server island rendered for a signed-in visitor is **that visitor's** (`result.personal`), and is
     sent with `Cache-Control: private, no-store` (`cacheHeaders(result)`): in Astro the page's frontmatter, where `resolvePage`
     runs, calls `applyCacheHeaders(Astro, result)` (`ShadeTree` sets it too, but only as a fallback: inside a layout
     or component that awaits first it runs after the headers went out, under streaming), Nuxt's sets it on the
     request it renders, Next's `shadeNoStore(result)` makes the route dynamic (Next then sends `no-store`
     itself), and a SvelteKit `load` passes `cacheHeaders(result)` to `setHeaders`;
   - a **client island** becomes `ClientIslandData`: its state's first values and types, and a **template**: the
     island's content with everything decided on the server except what depends on its state, an event or a live
     loop's item (live texts, live attributes, live If and Each, scope frames for components with live properties and
     their slots). Each live expression carries only the fields it reads of the names known on the server
     (`entry.title` gives `{ entry: { title } }`), so the browser gets the state and those fields and nothing else
     of the entry, the site, the props or the loops around it, and never the visitor;
   - **the islands' runtime** (`createIsland`, `listenIsland`) is shared by all four renderers: it evaluates the
     template with the same interpreter (in the browser too, no `eval`), checks every live attribute against its
     spec and every live URL with `url`, and runs 0061's actions. `setState` keeps exactly the state's type,
     `navigate` goes only to a URL on the links' allow-list (checked when it runs), `submitForm` submits a form of the
     island, `callRoute` goes through the caller's `callVisitorRoute` (0053), `playInteraction` dispatches
     `shade:interaction` for B5. An action that fails stops the rest and is reported (`reportIslandError`, which
     throws outside the island so `reportErrors` of 0054 sends it, with the island's key and the error's code only).
     On a server (no `window`) it reports nothing: a throw there would be an uncaught exception that stops the
     server. What fails in an island's first view is `resolvePage`'s issue instead (`island` names it), so one bad
     entry value shows nothing in its place and never takes the site down.
   - Islands are the frameworks' own components keyed by the island: new data for one (the next page of a route, a
     refresh after a publish) makes a new island, and the old one stops listening. The browser loads only the
     islands' runtime (`@shadecms/render/island`, and `@shadecms/expressions/evaluation`, `@shadecms/client/visitor`):
     never the resolver, the sanitiser, the tree's schemas (zod), the type checker or the compilers, held to a budget
     of source by `island-entry.test.ts`.
     Events are caught once on the island's wrapper and found by the element's `data-shade-on` index, so no framework
     binds handlers of its own.
   - Islands render inside a `<shade-island>` wrapper (`display: contents` in `render.css`).
4. **Edit mode** (`edit: true`) adds `data-shade-node="<node id>"` to every element, and `data-shade-instance` with
   the component instances around it (`hero/button`); a widget's top element (and each tab or menu item) carries
   its instance's id, an embed's top elements the embed's, and an island's wrapper the island's. Nothing else changes (a test strips the markers and compares). Server islands render
   for nobody in edit mode.
5. **The embed sanitiser** (`sanitizeEmbed`) builds elements from a strict allow-list, with its own tokenizer that
   reads tags, attributes, comments, character references and raw text elements as browsers do, and no dependency.
   Scripts, styles, `iframe`, `object`, `embed`, `svg`, `math`, `template`, `noscript`, forms and their controls,
   media, `base`, `meta` and `link` go with their content; unknown tags are unwrapped. Attributes per tag only; no
   `on…`, `style`, `srcset` or `srcdoc`; URLs through the scheme allow-lists (links, https or site images, the web
   for quotations); ids that would clobber the DOM and classes under `shade-` or `site-` dropped; a new tab gets
   `rel="noopener noreferrer"`. At most 2,000 nodes and 32 levels. What it removed is reported to the editor. It is
   tested against known XSS vectors (OWASP's list, mutation XSS, parser differentials) and 2,000 random mixes of them.
   It applies **the tree's own content models and nesting rules** (`placementProblem`), from where the embed stands,
   as a browser applies them, so a browser builds exactly the elements it gives and no framework's hydration
   mismatches: what may not stand where it is (a link in a link, a block in a paragraph, a list item outside a list) is
   unwrapped or closes what a browser closes (an open `p`, `li` or cell), table rows and cells get the `tbody` and `tr`
   a browser adds, and text where only certain elements may stand is left out.
6. **Render limits** (`limits.ts`): components nest at most 16 deep and a component inside itself (directly or
   through others) is refused at once; a loop renders at most 1,000 items; a render resolves at most 20,000 nodes and
   2,000,000 characters of text, which counts attribute values (bound or from the media library), an embed's
   attributes, widget labels and what client islands carry to the browser (first state, the fields their live
   expressions read) as well as texts; an island's template in the browser is held to the same. The client islands'
   first views (what the server renders of them) are part of the page: all of them share one budget, what the page
   left of its own nodes and text, so many islands can't each give a full render's worth. Past a limit the part
   (a loop, an instance) or the render gives nothing and an issue, never part of what it should have been: past the
   nodes or text limit that is the whole render, islands included.
7. **Head data** (`headData`): title, description, canonical, `hreflang` (with `x-default`), Open Graph and
   **structured data** (JSON-LD: plain JSON written by `scriptJson`, editor plan rule 3's escaped writer, so nothing in
   it can end its script), every address an absolute http(s) URL (an Open Graph image https), text without control
   characters; written by each framework's own head API: Astro's `<ShadeHead>` in `<head>`, Next's `Metadata`
   (`shadeMetadata`, for `generateMetadata`) and `<ShadeJsonLd>`, Nuxt's `useHead(shadeHead(…))`, Svelte's
   `<ShadeHead>` in `<svelte:head>`. **`sitemapXml(entries)`** writes the sitemap protocol's XML with each page's
   other languages, every address checked and every value escaped, for each package's own route.
8. **The four renderers** render the resolved tree with their own components and hydration, and keep the old block
   rendering beside it until editor plan C9:
   - **Astro** (`@shadecms/astro/tree`: `ShadeTree`, `ShadeHead`): elements as dynamic tags, deferred server islands
     with `server:defer` (`ShadeServerIsland`, which asks the API's visitor session for the fields the island reads,
     `name` and `email` at most), client islands as their first view followed by their data as JSON
     (`scriptJson`, which nothing can end) and patched in place by `@shadecms/render/dom`'s `<shade-island>`;
   - **Next** (`ShadeTree` a server component, `ShadeClientIsland` a client component on `useSyncExternalStore`);
   - **Nuxt** (`ShadeTree` and `ShadeClientIsland` as render functions; the module registers `ShadeTree`, adds
     `render.css` and tells Vue that `shade-…` tags are custom elements);
   - **SvelteKit** (`ShadeTree`, `ShadeNode`, `ShadeClientIsland` on runes, `ShadeHead`).
   None of them sets HTML from a string (`set:html`, `v-html`, `innerHTML`, `dangerouslySetInnerHTML`, `{@html}`);
   Astro's island data is JSON in a `type="application/json"` script, which the CSP integration leaves unhashed, and
   structured data is `scriptJson`'s output as a `application/ld+json` script's text (the one string each package
   writes as it is: it holds no `<`, `>` or `&`, and each writer checks so with `isScriptJson` of
   `@shadecms/render/island` and leaves out an entry that fails, whoever made it). **Every renderer checks names again** (`isWritableTag`,
   `writableAttributes`): an element whose tag isn't a plain tag name is left out with what is in it and an attribute
   whose name isn't, or that is an `on…` one, is left off, never written or thrown on, whatever result it was given.
   Form controls follow the islands' state the same way in each: React keeps a bound value, checked state or a
   select's selected option controlled (also when the state turns it off), Vue writes a value the state doesn't set as
   the attribute only (it would otherwise put it back over what was typed), and Astro's DOM patcher (`patch.ts`)
   changes only the attributes the island's view changed and sets live values only for bound attributes, so what the
   visitor or a widget changed in between (an open `<details>`, a selected tab, an open dialog, what was typed) stays.
9. **Accessible widgets** as components a tree names by a **reserved id**, `shade:<name>` (0060, below): editors choose
   what something is, the core writes ARIA's pattern for it, and one framework-free set of custom elements
   (`defineWidgets` in `@shadecms/render/dom`) gives the behaviour, the same for all four frameworks. That was
   smaller than four implementations and equally safe: the markup is the core's, checked once, and the script reads
   only its own markup.
   - `shade:disclosure` (`<details>`), `shade:accordion` (disclosures sharing a `name`, one open at a time): no script;
   - `shade:dialog`: a button that opens a modal `<dialog>` labelled by its title (`showModal`: focus moves in and
     stays in, Escape closes), a close button, a click on the backdrop closes, focus back on the button;
   - `shade:tabs` with `shade:tab`: `tablist`, `tab` and `tabpanel` linked by ids, the arrows, Home and End;
   - `shade:menu` with `shade:menu-item`: the menu button pattern for a menu of links, the arrows, Home, End,
     Escape (focus back) and Tab.
   - `shade:skip-link`: a link to the main content (`#main`, or the id its `target` names), hidden until it has
     focus, for the top of the layout's header part (WCAG's bypass blocks).
   `WIDGETS` holds their interfaces for the tree's checks (`ComponentLookup`) and the editor. Ids come from one counter
   per render, scoped to the render (`shade:<idScope>:1`, the scope the part's tree id unless the caller names one),
   with a colon no id in a tree or an embed can hold, so they never meet an editor's nor another part's on the same
   page; widgets that need ids can't stand in a live part of a client island. A widget's markup is built from its
   properties only where they can't name markup: a dialog's heading level is one of its declared levels, or 2.
10. **The conformance suite** (`@shadecms/render/conformance`): fixture trees with the HTML every renderer must give
    (elements and text, bindings and URLs, conditions and loops, components, an embed full of vectors, islands, edit
    mode, languages, form controls, widgets), run against the core (exactly) and the four renderers (after
    `normalizeHtml`, which drops only what a framework adds of its own: comments, scripts, React's image preload
    hints, attribute order and spelling of booleans). It replaces frontend plan step 10's block parity test for the
    node tree. Its fixtures include bound properties off their type, an embed's nesting, rich text and images. A
    Playwright test (`e2e/tests/render-dom.spec.ts`) runs the widgets and the islands' DOM runtime in a real browser,
    with axe on the widgets; another (`e2e/tests/render-frameworks.spec.ts`) renders one island page with React, Vue
    and Svelte on the server, hydrates it with each (built from the packages' sources with the esbuild tsx brings) and
    with Astro's DOM runtime, and holds all four to the same behaviour: no hydration mismatch, the same actions, a
    controlled checkbox and select, what the state doesn't hold kept, and a new island's actions after new data.

## Earlier decisions and what changes
- **0060** (the node tree):
  - `ComponentName` also takes `shade:<name>` (one lowercase name after the colon): SHADE's widgets. A widening;
    every stored tree still reads, and no library, plugin or code component can take such a name.
  - A text node's binding may give rich text (a new value type, `content`: text, a URL or rich text), and a URL place
    may be given a link or a media library image (`url` takes `link` and `image`), resolved and checked when rendered:
    the render places link and rich text properties lacked. Widenings: every stored tree still passes.
  - An `img` takes `sizes` (a string). `@shadecms/tree/html` is the allow-list alone (no schemas), for the browser.
  - "sanitised by every renderer (B4)": done by one sanitiser in the core, into elements, so no renderer sets HTML.
  - "resolving media images and data sources … is B4's": media images through the caller's media resolver, their
    address checked again; data sources fetched by the caller (`pageSources`) and looked up while rendering.
- **0061** (expressions): `@shadecms/expressions/evaluation` is the interpreter, the runtime and the URL allow-lists
  alone, for the browser. "The rendering core (B4) … compiles client islands with `compileTemplate`" is replaced:
  client islands are **interpreted** in the browser with the same `evaluate` and runtime, from a template that is
  data. Pages arrive as data at request time, so compiling them would need `eval` or `new Function`, which editor plan
  rule 1 forbids. `compileTemplate` stays for writing a tree out as code (a frontend's own repository, C9). "B4 must
  call the runtime's `url` for interpreted URL places and `navigate`": done, in `attributes.ts` and the islands'
  runtime, proven by the conformance suite and the browser test.
- **0062** (styles): unchanged. Elements carry their class ids in `class` and `data-shade-style="<tree id>:<node
  id>"` for local styles; a component's nodes are keyed by the component's tree id. The core reports the classes used;
  `render.css` holds the widgets' and islands' own `shade-` classes.
- **0014** (server islands): Astro's `server:defer` stays the way to render personal parts of a static page; the
  other frameworks render server islands with the visitor at once, on a dynamic route, and send that page with
  `no-store`.
- **0053** (visitor routes): unchanged; `callRoute` goes through `callVisitorRoute`, whose own checks still hold.
- **0054** (the error log): render issues and island errors carry codes and paths, never the data's values; the
  islands' default reporter throws so `reportErrors` picks it up when the site turned it on.
- **0042** and the frontend plan's step 10: the block renderers stay as they are until C9; the conformance suite
  takes over the parity test's role for the node tree.

## Consequences
- The website plugin (platform step 7, C5) stores the component library in `LibraryComponent`'s shape (interface,
  defaults, variants with their classes and default props, tree id) and answers the tree's `ComponentLookup` for
  `shade:` widgets with `WIDGETS`. Platform step 6 serves stored trees to the sites; the packages' catch-all routes
  then call `resolvePage` with the page's data (`findPage` and friends stay the blocks' until then).
- Editor plan C1 builds on edit mode's markers; C4 on the islands' runtime; B5's interactions listen for
  `shade:interaction`; B6 checks what the widgets do not (alt texts, contrast).
- Sites link `@shadecms/render/render.css` once, next to the compiled styles. Pages with client islands or widgets
  load the islands' runtime or `defineWidgets`: in Astro through the components' bundled scripts, in the other
  frameworks through their client components.
- A page rendered with a visitor is that visitor's (`personal`): each package sends it with `no-store`; an Astro page
  calls `applyCacheHeaders(Astro, result)` in its own frontmatter. A result
  resolved with `serverIslands: 'defer'` is only for Astro's `server:defer`, and passed to `ShadeTree` as it is (a copy
  has no payloads: its deferred islands render empty).
- Two parts of one page (a header part and the page) are resolved with their own tree ids (or `idScope`), so their
  widgets' ids differ.
- The e2e typecheck gains the DOM library (the browser test imports the core's sources).
- No dependency was added; the lockfile gains the new workspace package and the framework packages' link to it.

## Threat model
Attackers: an editor with fewer rights than the page needs, a compromised editor account, the AI tools writing what
a prompt injection asked for, anyone who can store a crafted tree past the save gate (a bug, a direct database
write, an old version), data shaped to trip the renderer (an entry, a plugin's answer, a visitor's own name), and a
visitor tampering with what reaches their browser.

| An attacker tries | What stops it | Proven by |
| --- | --- | --- |
| Script in a text, a title or an attribute (`<script>`, `"><img onerror>`) | Text stays text in every renderer (frameworks escape children; `toHtml` escapes); attribute values written as values | `resolve.test.ts`: "writes text as text…"; the conformance fixtures "elements and text", "bindings and URLs" in the core and the four renderers |
| Markup through a widget's or a component's bound property (a dialog `level` bound to `1><img onerror>`, which Vue would write as a tag, and React and Svelte throw on) | Every bound property held to its declared type; a dialog's level one of its levels; every renderer leaves out an element whose tag isn't a tag name (`isWritableTag`), never writes or throws on it | `hardening.test.ts`: "never lets a bound dialog level name a tag", "checks every type…"; the conformance fixture "bound properties"; each renderer's "leaves out an element whose tag can't be written" |
| Rich text carrying script (a link to `javascript:`, a node of its own, an `onerror` in its attributes) | Only the schema's nodes and marks are read, as elements and texts; links through the allow-list | `hardening.test.ts`: "renders a rich text document from its schema…"; fixture "rich text" |
| A `javascript:`, `data:` or `//host` URL, bound or stored past the save gate, also with a tab in the scheme | Every URL place through the runtime's `url` with its own schemes, literal or bound; resolved media addresses and `srcset` checked again | `resolve.test.ts`: "refuses a bound javascript: href…", "refuses script and data URLs written in a stored tree…", "checks other URL places with their own schemes…", "resolves media library images and checks their address again"; fixture "bindings and URLs" |
| A script URL typed by a visitor into an island's state, then `navigate` or an `href` bound to it | The islands' runtime checks `navigate`'s target and every live URL attribute with `url` in the browser | `island.test.ts`: "navigates only to URLs on the links' allow-list…", "checks live URL attributes in the browser too"; `render-dom.spec.ts`: "navigates only to URLs on the links' allow-list…" |
| Raw HTML in an embed: scripts, `on…`, `iframe`, `style`, forms, `svg`/`math` mutation XSS, character-reference tricks | A strict allow-list sanitiser into elements; nothing is ever written as HTML; text and values escaped on output | `sanitize.test.ts`: "keeps nothing that runs, loads or styles, for every known vector", "survives any input: random fragments…", "refuses script URLs however they are written…"; fixture "embed" |
| A tag or attribute the allow-list refuses, stored past the save gate (`script`, `iframe`, `onclick`, `style`, `srcdoc`) | Tags and attributes checked against the tree's allow-lists again when rendering | `resolve.test.ts`: "refuses tags and attributes off the allow-lists, also in a tree that skipped the save gate" |
| An event handler attribute through island data tampered with in the browser | Template evaluation and every writer refuse `on…` names | `island.test.ts`: "never writes an event handler attribute, even from island data that was tampered with"; `toHtml`, the four renderers and the DOM patcher leave it off (`writableAttributes`) |
| Members-only content reaching everyone (hidden, not removed) | If keeps only the branch that holds; the other isn't in the output | `resolve.test.ts`: "removes the branch that doesn't hold…"; fixture "conditions and loops" |
| The visitor's data in a static part or a client island (which reaches the browser as it is) | `visitor` is in scope only in server islands; client island data never holds it | `resolve.test.ts`: "reads the visitor only inside a server island", "never gives a client island the visitor"; fixture "islands" |
| More of the entry than an island shows reaching the browser (a secret field next to the title) | Live expressions carry only the fields they read; the rest is resolved on the server | `resolve.test.ts`: "renders a client island with its first state, and gives the browser only the fields…"; `island.test.ts`: "calls a plugin's visitor route…" (no `secret` in the data) |
| A deferred server island's payload (both branches of a visitor condition) read in the browser | Rendering with the visitor is the default; `defer` only on request, for Astro's encrypted `server:defer` props; the per-request render reads only the fields the payload names, of `name` and `email` | `resolve.test.ts`: "renders a server island with the visitor the caller gives" (no payload without `defer`), "defers a server island when asked…"; `tree.test.ts` (Astro): "render their payload per request…", "gives a deferred server island only the allowed fields it reads" |
| Island data closing its script element (`</script>` in an entry's text) | `scriptJson` escapes `<`, `>`, `&` and the line separators | `head.test.ts`: "writes JSON that can't end the script element…"; `tree.test.ts` (Astro): "writes a client island's data after it as JSON nothing can end" |
| Structured data that didn't come from `scriptJson` (a cache, a framework's page data, a bug) closing its JSON-LD script | Each JSON-LD writer (Next's `ShadeJsonLd`, Svelte's and Astro's `ShadeHead`, Nuxt's `shadeHead`) writes only what `isScriptJson` passes: no `<`, `>` or `&` | `head.test.ts`: "tells the JSON-LD writers which texts…"; each renderer's "leaves out a structured data text that could end its script…" |
| A heading level in stored rich text naming another tag (`2.5`, `7`, `2"><script>`) | Levels rounded and held to `h2`, `h3`, `h4`, from a fixed list of tags | `hardening.test.ts`: "gives a heading of level 2, 3 or 4 only…" |
| Acting in the visitor's name without them (a `POST` or a redirect on `load`), or on another island's state | `LOAD_ACTIONS` checked again; actions only on the island's declared state, of exactly its type; events only in a client island of the same tree | `resolve.test.ts`: "refuses a load event that would act in the visitor's name", "refuses events outside client islands…"; `island.test.ts`: "reads what was typed, and refuses a value that doesn't fit the state…" |
| Denial of service: a component that places itself, a chain of components, a loop over a huge list, loops in loops | Recursion refused at once; nesting, items, nodes and text limited; past a limit nothing of that part, never part of it | `resolve.test.ts`: "refuses a component that places itself, and components nested past the limit", "refuses a loop past its limit…", "stops a render that resolves to too many nodes…"; `sanitize.test.ts`: "stays within its limits" |
| Denial of service through data: a loop of 1,000 items each with a 1 MB bound attribute (a page of a gigabyte), copies of a large field in client islands' data | The text limit counts attribute values, embed attributes, labels and island data too, on the server and in the browser | `hardening.test.ts`: "refuses a loop of large bound attributes…", "counts … what an island carries" |
| Denial of service through many client islands (a loop of islands whose live text expands, each first view within the limits alone) | The islands' first views share the page's one budget of nodes and text; past it, the page is refused as too large | `hardening.test.ts`: "the client islands' first views share the page's budget" |
| Taking the server down with one bad value (a live expression failing in an island's first view, thrown as an uncaught exception on the server) | The islands' reporter throws only in a browser; the server's first view is `resolvePage`'s issue | `hardening.test.ts`: "a client island's first view on the server"; each renderer's "renders a client island whose first view fails…" |
| A visitor's page from a shared cache (a CDN serving visitor A's server island to visitor B) | `result.personal` and `Cache-Control: private, no-store` from each package; in Astro from the page's frontmatter (`applyCacheHeaders`), where streaming can't lose it | `resolve.test.ts`: "says when the page is the visitor's own…"; Astro's, Nuxt's, Next's and SvelteKit's tests of it; `tree.test.ts` (Astro): "applyCacheHeaders" (a `ShadeTree` in a layout that awaits loses its own header) |
| A deferred island's payload sent to the browser with a framework's page data (`return { result }`) | Payloads are never part of the result's data (`serverIslandPayload`) | `resolve.test.ts`: "keeps a deferred island's payload out of the result's data…" |
| An embed that a browser rebuilds (a link in a link, a block in a paragraph, a cell in a table): hydration mismatches, markers on the wrong nodes | The tree's nesting rules in the sanitiser, from where the embed stands | `sanitize.test.ts`: "gives only elements a browser builds as they are…", "obeys where the embed itself stands"; fixture "embed nesting" |
| Two parts' widgets with the same ids (a dialog's `aria-controls` opening another part's) | Widget ids scoped to the render | `hardening.test.ts`: "widget ids are scoped to their render" |
| A crafted stored tree (an unknown shape, a newer version, `__proto__`) | Read again with `migrateTree` and the tree's strict schema before anything renders | `resolve.test.ts`: "refuses a tree that is not a node tree" |
| A failing render leaking data into the error log (a visitor's name in an error message) | Issues and island errors carry codes, places and paths only | `resolve.test.ts`: "reports failures without the data's values"; `island.test.ts`: "…reporting it without the value" |
| An embed's ids clobbering the page's DOM (`id="cookie"`), or its classes restyling SHADE's own parts | Ids that are DOM property names and `shade-`/`site-` classes dropped | `sanitize.test.ts`: "never lets an id clobber the page…", "drops event handlers, styles and unknown attributes…" |
| A widget made inaccessible or a trap for focus | ARIA's patterns in the core's markup; focus moved and returned by the widgets' script; axe in a real browser | `render-dom.spec.ts`: the widgets' tests and "the widgets pass axe (WCAG 2.1 AA)" |
| One framework drifting from the others (an attribute dropped, an escape missed, a widget's state reset by a patch) | One core; the conformance suite runs every fixture against all four; the same island page hydrated by each in a real browser | the four `tree.test` files, `conformance.test.ts` and `render-frameworks.spec.ts` |

**Not covered here:** who may embed or change what (C6), what a trusted plugin's visitor route does (0053), styles
(0062), and the accessibility of what editors build (B6: alt texts beyond their presence, contrast, landmarks).

## Choices made
Product choices this step had to make; each took the safer or the smaller side, and each is Dimitri's to confirm:
- **Client islands are interpreted, not compiled** (see 0061 above): compiling data at request time needs `eval`.
- **Server islands render with the visitor by default**; deferring is asked for (`serverIslands: 'defer'`), so a
  payload can't end up in a framework's page data by accident. Without a visitor they render for nobody.
- **Variants are classes (and default props)** on the component's top elements: styles only select classes and
  local styles (0062), so a variant can't be an attribute. C5 may add more.
- **Widgets are one set of custom elements**, not four framework implementations; disclosures and accordions use
  `<details>` and need no script. Widget ids are reserved as `shade:<name>`, which needed 0060's name pattern widened.
- **The visitor fields a deferred Astro island may read** are `name` and `email`; a wider projection is the caller's
  to pass when it renders islands at once.
- **Rich text, link and image properties render through the places they fit** (fix round): a text node shows rich
  text, a URL place takes a link or a media library image; a widening of the tree's value types, not a new node, so
  no schema version.
- **Images**: the core writes `srcset` (from the media library's variants and the original), the tree's `sizes`
  (default `100vw`), the dimensions, the media library's alt text when the element has none, `loading="lazy"`, and a
  `<picture>` for other formats; the frameworks' own image components (`next/image`, `astro:assets`, `@nuxt/image`)
  are not used: SHADE resizes its media already, and those would fetch and re-encode them from the CMS again, need a
  remote image allow-list per site and render different markup in each framework, which the conformance suite holds
  them out of. **An image without alt text** is written with `alt=""` and reported rather than left out: a page with
  a missing alt keeps its image, a screen reader never reads out a file name, and the editor sees the issue (B6
  checks it before publishing).
- **Routing stays the packages' existing `findPage`** until platform step 6 serves stored trees: a catch-all route
  for node trees needs the API that serves them. The packages give what a route needs meanwhile: `sitemapXml`,
  structured data, the skip link widget. **Focus between pages** is each framework's own (Next's and SvelteKit's
  route announcers and focus reset, Nuxt's `<NuxtRouteAnnouncer>`, Astro's full page loads); **landmarks** are the
  tree's own elements (`main`, `nav`, `header`, `footer`), checked by B6.

### Choices made in the review's fix round
- **A bound property that doesn't fit its type gets the property's empty value**, reported: the save gate keeps
  typing a choice as text (an expression has no type for "one of these texts"), and the render is where the value is
  known.
- **Widget ids are scoped by the part's tree id** (`shade:<treeId>:<n>`), which is unique per part; a scope with
  characters an id list can't hold is cleaned and reported.
- **Deferred payloads live beside the result, not in it** (a `WeakMap` keyed by the result object): no serialisation
  can carry them; the price is that only the original result object can render deferred islands.
- **`personal` is set only by a server island rendered for a signed-in visitor**: nothing else in a page can read
  the visitor. Each package sends `no-store` its own way (above).
- **On a server, the islands' reporter is silent** and the first view is reported by `resolvePage` (`island` names
  the island): a server never throws for a page's data.
- **Deferred server islands stay Astro's**: Next, Nuxt and SvelteKit render server islands at request time on a
  dynamic route and send that page with `no-store`; a static page of theirs renders its server islands for nobody.
- **The browser bundle is held to a budget of source** (200,000 characters before minifying, for the islands and the
  widgets with each framework's components; about 165,000 today, most of it comments), not of minified bytes: the
  repository has no bundler of its own to measure with, and adding one was not wanted.
- **The skip link is a widget** (`shade:skip-link`) the layout's header part places, not something each `ShadeTree`
  adds: the tree decides where the page starts, as it decides everything else on it.
- **An embed applies the tree's nesting rules as a browser would** (unwrapping what can't stand, closing what a
  browser closes, adding a table's `tbody` and `tr`) rather than refusing the embed: what an editor pastes keeps its
  content, and the result is exactly what a browser builds.

### Settled by the integrator
- **Widget component ids use the `shade:` namespace** (`shade:<name>`), confirmed: no editor's, library's or plugin's
  component id can hold a colon.
- **Client islands are interpreted in the browser by the shared runtime, not compiled**: pages arrive as data, and
  compiling a data tree would need `eval` or `new Function` (editor plan rule 1). This amends 0061, which had B4
  compile them with `compileTemplate`.
- **Variants as a class list on the component's top elements** (with their default props) is the proposal C5 adopts,
  unless it finds a reason not to.
- In the last fix items: the islands' first views share the page's budget; an Astro page sets `no-store` itself
  (`applyCacheHeaders`); rich text headings are `h2` to `h4` only; every JSON-LD writer checks `isScriptJson`.

## Revisit when
- Platform step 6 serves node trees: each package's catch-all route gains `resolvePage` with the page's data.
- B5 lands: `playInteraction` hands over to its runtime instead of dispatching an event.
- A widget is needed that the set lacks (a combobox, a carousel): add it to `WIDGETS` with ARIA's pattern and a test
  in the browser, never by letting editors write roles.
- Pages need server islands without Astro's `server:defer` in a static Next, Nuxt or SvelteKit site: a per-request
  route that renders `renderServerIsland`, with the payload kept on the server.
