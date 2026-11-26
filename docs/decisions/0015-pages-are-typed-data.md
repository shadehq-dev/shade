# 0015 — Pages are typed data: the node tree, styles, interactions and the accessibility check

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except reading the interactions to warn about content that starts hidden (Threat model). Changes: [history](history/0015.md).

## Context
The visual editor (shade-workspace: `plans/website-editor-plan-2026-10-18.md`) replaced the block editor completely. Its
pages are not a list of blocks with props but the free HTML tree that makes Oxygen, Bricks, Webflow and Webstudio feel
developer-grade: plain elements that nest freely, a tag chosen per element, attributes, a link around any part of the
tree, components with slots, and data, loops and conditions in the tree itself. The research behind the plan found the
builders weakest exactly there:
- code that runs from fields: Oxygen's code blocks still run for restricted editors; Bricks had an actively exploited
  remote-code-execution flaw (CVE-2024-25600); Retool, Builder.io and Plasmic carry sandbox problems because they run
  JavaScript an editor wrote;
- content hidden instead of removed (Bubble leaked data that way);
- formats that can't be migrated (Oxygen 6 can't open Oxygen 4 sites).

So the editor plan's rules hold here: no code in the database (rule 1), conditions remove content rather than hide it
(rule 2), and a versioned schema with a migration for every change (rule 6).

Everything else reads this tree: the styles and interactions attach to its nodes
([0015](0015-pages-are-typed-data.md)), the rendering core resolves it
([0016](0016-frontends-and-the-rendering-core.md)), the accessibility checker walks it
([0015](0015-pages-are-typed-data.md)), the editor changes it
([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)), and the website plugin keeps it in a json field it checks itself
(point 8).

What changed from the old records:
- Old 0060's expression placeholder (`{ expr }`) and its deferral of island actions were replaced by old 0061 (schema
  version 2). This record states version 2 only.
- Old 0061 compiled client islands with `compileTemplate`. Old 0063 changed that: the islands' runtime interprets them
  in the browser with `evaluate`; `compileTemplate` stays for writing a tree out as code.
- Old 0005 point 4 kept a blocks field, a block registry and a block view for the old editors. The block system is gone
  (editor plan C9): a page's content is a tree of elements, text and components, and the old blocks came back as
  starter components ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)).
- Old 0058 converted `pages.content` once with a migration, while nothing was live. The pages tables then moved to the
  website plugin, with that test. Its rule is kept below, its test rows are not.
- **Names** (the glossary is shade-docs `content/1.start/3.glossary.md`): a person who works in the admin is a team
  member ("the editor" here is the website editor); a visitor who signed in is a user, and the scope name `visitor` in
  a server island holds the user's projection; a plugin's routes for users are user routes (the tree's lookup of them
  keeps the name `visitorRoutes`, as "visitor" still means anyone on a frontend); the content API; the user API
  (`/api/v1/user/*`).

The editor plan's research (`shade-workspace: plans/website-editor-plan-2026-10-18.md`) found that what makes Oxygen 6,
Bricks, Webflow and Webstudio feel developer-grade is real CSS: styling that starts from classes, controls that map 1:1
to CSS properties, states, variables with light and dark modes, a breakpoint cascade, and indicators that show where
each value comes from. None of them offers container queries. The ones that let editors type CSS let them type anything
a stylesheet can do: load other files, close the `<style>` element, or (in old browsers) run script.

The same research found declarative interactions (a trigger, a target, a timeline) in Webflow (with GSAP) and Framer,
and none that respects reduced motion by default or keeps click effects reachable from the keyboard. Animation libraries
are large: GSAP alone is bigger than everything else a static SHADE page loads. Every browser SHADE supports has the Web
Animations API (`element.animate()`), individual transform properties (`translate`, `scale`, `rotate`) and
`IntersectionObserver`.

The node tree ([0015](0015-pages-are-typed-data.md)) gives every element a list of class ids and every node an id
unique within its tree, and keeps styles and interactions outside the tree. Before this, the theme (old 0018) was a set
of tokens turned into CSS variables that the 17 old blocks read, with the client's own CSS on top.

What changed from the old records:
- Old 0017's "theme first, client CSS on top" became "variables first, classes on top" (old 0062). The theme's tokens
  are the default variables. The website plugin's Custom CSS field went with the blocks in editor plan C3
  ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)); the style panel takes its place.
- Old 0064's "Settled questions" are stated as decisions here.
- Package names are `@shadestack/…` ([0005](0005-releases-docs-and-the-native-flake.md)).
- **Names** (the glossary is shade-docs `content/1.start/3.glossary.md`): a person who works in the admin is a team
  member ("the editor" here is the website editor).

SHADE's commitment is WCAG 2.1 AA ([0017](0017-privacy-and-the-european-market.md)). The European Accessibility Act
applies to e-commerce and other consumer services, and most clients are Dutch and European businesses.

The research behind the editor plan (`shade-workspace: plans/website-editor-plan-2026-10-18.md`) found that none of the
builders checks the accessibility of the sites built with it properly: Webflow's audit covers four checks and skips
components, and Figma Sites' semantic HTML was its main launch complaint. Builders that let a designer style hover
rarely ask for focus, and colour pickers with light and dark modes make it easy to choose a text colour that reads well
in one mode only.

SHADE's editor has what such a check needs before anything is rendered: a typed tree whose tags and attributes come from
allow-lists, components that are data, conditions and loops as nodes, text per language
([0015](0015-pages-are-typed-data.md)), and styles kept as typed values with variables per mode, read through one
cascade ([0015](0015-pages-are-typed-data.md)). The tree already refuses what the HTML content rules forbid when a
tree is saved, against the component interfaces of that day.

What changed from the old records:
- Old 0065 blocked publishing on every failure of WCAG 2.1 AA it could see, and also on rules WCAG doesn't require (one
  `h1`, labelled navigations, a focus style wherever a hover style exists, nesting checked again on the rendered page, a
  summary, legend or caption first, and colours it couldn't resolve). Asked on 19 October 2026, Dimitri chose the
  client's freedom: "while the choices a client makes are questionable we should still allow them". Asked whether that
  means the rules stricter than WCAG become warnings while real WCAG failures still block, he answered "correct"
  (old 0072). The rules table below has the severities as they are now.
- Old 0018 said that required alt text already blocks publishing in the old editor. The old editor is gone; alt text is
  the checker's `image-alt` error.
- Package names are `@shadestack/…` ([0005](0005-releases-docs-and-the-native-flake.md)).
- **Names** (the glossary is shade-docs `content/1.start/3.glossary.md`): a person who works in the admin is a team
  member ("the editor" here is the website editor); the worker container role and a worker thread are always named in
  full.

## Decision
### The tree (`@shadestack/tree`)

### Styles (`@shadestack/styles`)

1. **A framework-free package, `@shadestack/tree`** (`packages/tree`). Its dependencies are zod and
   `@shadestack/expressions` (a workspace package with no dependencies of its own). It knows nothing of core, the
   database or a framework, so the renderers, the editor and core all use it.
2. **Eight node types**, the first seven matching what a developer writes in code one to one:
   - `element`: an allow-listed HTML tag, allow-listed attributes, style class ids
     ([0015](0015-pages-are-typed-data.md)) and children;
   - `text`: plain text, escaped when rendered;
   - `component`: an instance of a component, its properties set and its slots filled (`slots`, Puck's model);
   - `if`: a condition with a `then` and an `else` branch;
   - `each`: a loop with an explicit item name, an optional index name and a key, over a data source written in the tree
     (`{ source: 'collection:posts', parameters }`, [0008](0008-content.md)) or over what
     a binding gives: a list (`entry.products`) or a source (`props.feed`, a component's `source` property);
   - `slot`: where an instance's content goes, only in a component's own tree;
   - `island`: a part rendered per visitor on the server (`server`) or hydrated in the browser with state (`client`).
     Only inside a server island may a binding read the signed-in user (`visitor` in scope), and only inside a client
     island its state: a client island's content reaches the browser as it is, so it never reads the user. Islands don't
     nest, and don't stand where only some tags or only text may (a list, a table row, a select). Personal content still
     renders on the server, in server islands only ([0016](0016-frontends-and-the-rendering-core.md));
   - `embed`: raw HTML (editor plan rule 1), behind a separate permission (`validateTree`'s `embeds`). Refused when the
     stored string holds `<script`, an `on…=` attribute, a `javascript:`/`vbscript:` URL (also with a tab or newline
     in the scheme, or written with character references such as `&#x61;`) or `srcdoc`; at most 20,000 characters;
     sanitised by every renderer. It stands only where flow content may, outside links, buttons and forms.

   A stored tree is `{ version, nodes }`. Every node has an id unique in its tree. The shapes are strict, so a key that
   isn't part of a node is refused rather than carried along. Every node may carry **locks** (editor plan rule 4, C6):
   `structure` (not moved, removed or duplicated, its lists unchanged), `properties` (fields by the dotted names
   `diffTrees` reports: `tag`, `attributes.href`, `props.title`, `value`) and `styles`. The tree checks their shape and
   that each locked field exists on the node; the website plugin's check enforces them when saving (point 9,
   [website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)). The `styles` lock covers a node's `classes`, its local styles and
   its interactions ([0015](0015-pages-are-typed-data.md)). Styles and interactions stay outside the tree, keyed by
   tree id and node id ([0015](0015-pages-are-typed-data.md)). SHADE's
   widgets are named by a reserved id with a colon (`shade:<name>`) that no library, plugin or code component can use
   ([0016](0016-frontends-and-the-rendering-core.md)).
3. **Values are a literal or a binding**, both tagged (`{ kind: 'literal', value }`, `{ kind: 'binding', expression }`),
   so a literal can never be read as a binding. The tree decides where a binding may stand, what type the place expects
   and which names are in scope there: `entry`, `site`, `page` (the page's own language and its languages), `visitor`
   (in server islands), `props` (in a component's tree),
   `state` (in client islands, with each state's type), `event` (in an event's actions only), and each enclosing Each's
   item and index. It calls the expression checker with that; without a checker every binding is refused. The value
   types include `source` (a data source with its parameters), which counts as a `list`, so a component's `source`
   property can feed an Each in its tree; `key` (what an Each's key gives: text or a number); `data` (a route call's
   field); `content` (what a text node's binding may give: text, a URL or rich text); and `link` and `image`, which a
   URL place also takes (a link value or a media library image, resolved and checked when rendered,
   [0016](0016-frontends-and-the-rendering-core.md)). These last two were widenings by old 0063, not new nodes. An `img`
   takes `sizes`, and `@shadestack/tree/html` exports the allow-list alone (no schemas), for the browser.
4. **Text per language** ([0008](0008-content.md)): a text, and every translatable
   attribute or property, is `{ [language]: string }`; one structure, text per language. Saving requires the default
   language's text and refuses languages the site doesn't have.
5. **`validateTree` is the gate before a tree is stored**, run by the API on every save:
   - allowed tags (no `script`, `style`, `iframe`, `svg`, `object`, `template` and the like) and allowed attributes per
     tag; never an `on*` attribute; no `style`, `srcdoc`, `formaction` or a form's `action`; no `data-shade-*`
     attribute, which only renderers write;
   - URLs through a scheme allow-list: links http, https, mailto, tel; quotations' `cite` http, https; audio, video,
     their sources and tracks https; relative forms everywhere. Whitespace, control characters and
     backslashes are refused, so browsers can't undo the check. `javascript:`, `vbscript:`, `data:`, `file:`, `blob:`,
     `filesystem:` and `about:` never pass, even when a list names them (`NEVER_SCHEMES`). An image's `src` is a media
     library image (`{ mediaId }`, its address resolved by the renderer) or an address on the site, never another host;
     so is a video's `poster`. A video's, an audio's, a source's and a track's `src` is a file of the media library
     (`{ mediaId }`, the attribute kind `media` with the types it takes: video, audio, either for a source, WebVTT for
     a track) or an address on the site or over https (another host's video). The renderer writes the file's address
     (no `srcset`) and leaves out a file of another type; the website plugin's check refuses one on save
     ([0008](0008-content.md) point 6). The URL rules live in `@shadestack/expressions`
     (`urls.ts`); the tree re-exports them;
   - ids and form names that would clobber the DOM: none may be the name of a property of Document, HTMLFormElement or
     Window (`submit`, `action`, `cookie`, `location`, `elements`, `length`, `name`…), and names are literal only,
     except an `input`'s, `select`'s or `textarea`'s, which may be bound so a form's controls come from data (Dimitri,
     18 November 2026): the renderer writes a bound name only when it is key-shaped (lowercase letters, digits and
     dashes) and none of those properties, else it leaves the name out and reports it (`isBoundNameAllowed`);
   - names never one of `Object.prototype`'s members (`constructor`, `toString`, `__proto__`, also `prototype`), and
     every lookup by a name from the tree reads own keys only;
   - the HTML content rules, so a browser builds exactly the tree it is given: no interactive element inside another (no
     link inside a link, no button in a link or a summary), phrasing content where only phrasing may stand, lists,
     tables (rows only in `thead`, `tbody` or `tfoot`), description lists (`dt`/`dd` in a `div` only directly in a `dl`)
     and selects holding only their own children, nothing in void elements;
   - component instances against their component's interface (properties, slots, allowed components, variants), and
     **seen through both ways**: an instance counts as the tag it renders as, with the tags, interactive content,
     islands and embeds it holds (a card holding a link can't stand in a link, a component holding a form or an embed
     not in a form, one holding an island not in an island), and what an instance puts in a slot is checked where the
     slot stands in the component's tree (no link in a link component's slot). `describeComponent` computes this part of
     the interface from a component's tree; the website plugin keeps it with the component. Without the components,
     every instance is refused;
   - size and depth limits on the raw input before any parsing (5,000 nodes and 64 levels by default, `maxNodes` and
     `maxDepth`, with room for one expression's size and depth on top), and no `__proto__` keys;
   - the expressions of one tree hold at most 50,000 parts together (`maxExpressionParts`); past it the tree is refused
     once and nothing more is checked;
   - events and actions in client islands (point 15), and what one `load` plays (at most five seconds in all,
     `MAX_LOAD_INTERACTION_MS`, [0015](0015-pages-are-typed-data.md));
   - password fields only in a form of a client island, with no events of their own; a form holding one goes only to
     the account action (point 15), never to a route call.

   The tree operations use the same nesting rules (`nesting.ts`), so what the editor offers and what the API accepts
   can't drift apart.
6. **The schema is versioned** (`SCHEMA_VERSION`, now 2). Every change to the format raises it and adds a migration from
   the version before; `readTree` migrates a stored tree of any earlier version and validates it. A fixture of every
   version stays in the tests and must keep reading, and a test fails when the version is raised without a migration.
   Version 2 stores the expression AST: the migration from version 1 parses every `{ expr }` with the formula grammar,
   and stops with its reason when one doesn't parse or isn't exactly `{ expr: '<formula>' }`, instead of guessing.
7. **Tree operations** (insert, move, remove, duplicate, update) are immutable and share untouched subtrees, for undo
   and redo, the editor's patches and the AI tools. They take untrusted nodes: each goes through the same raw size check
   as `validateTree` before its schema reads it, the tree's limits refuse an insert, move or duplicate past them
   (`too-large`), and every walk is iterative, so no input overflows the stack. **Comparison per node** (`diffTrees`)
   reports nodes added, removed, moved and changed, with the changed fields down to the attribute, property and
   language. Reviews, AI changes and the version history compare versions with it, through the website plugin's
   field check (its `changes`, `server/changes.ts`; [0008](0008-content.md)): core
   shows what the plugin describes and never reads a tree itself.

### The plugin keeping the site checks its trees
8. **A tree is a json field's value** ([0008](0008-content.md) point 6a): one `jsonb`
   value, its text holding every language, that the plugin keeping the site checks with its own field check (the
   website plugin's pages and headers and footers: `{ kind: 'json', check: 'website:tree' }`). Core runs the check
   when an entry is created, saved, restored or published (in the publish's precheck and again in its transaction), so
   every route goes through it, and stores the tree it gives back; the content API gives the tree as saved
   (`PublishedPage.tree`). The check migrates an older schema version and validates (`readTree`) with the site's
   languages and what point 9 lists, and refuses media of a type its place doesn't take (an image for an image's
   `src`, a video's `poster` and a component's image property; a video, audio or WebVTT file where the attribute
   takes one): core takes a file of any type in a json field and only checks that it exists. Being run twice on a
   publish, it does nothing slow (the accessibility check stays the publish check's). A stored value is read as a tree
   with `@shadestack/tree`'s `asNodeTree` and `isNodeTree`; the scanners for links and media in stored JSON are
   core's `findEntryLinks` and `findMediaReferences` (`shade/fields/references.ts`). Core has no tree field of its own.
9. **What the check holds a tree to**, from the plugin's own data. What it can't look up is refused (deny by default).
   - Components: its library's, checked against each component's properties, slots and variants when an entry is saved
     and published. A component's own tree is checked as one (`kind: 'component'`, its properties as `props`), and may
     not hold itself.
   - Embeds: whoever adds or changes a raw HTML embed needs the plugin's `website.embeds.manage`. Someone without it
     may save the entry with its embeds unchanged (by node id, with the same HTML, against the stored version), and a
     publish takes the embeds its version was saved with.
   - Roles: whoever holds neither `website.pages.design` nor `website.pages.build` is a content editor, and the check
     compares a create, save or restore with the stored version (`editProblems` in `rights.ts`, on `diffTrees`): a
     content editor changes literal texts, attributes and properties, a builder also places, moves and removes
     component instances, and both are held to the stored version's locks
     ([website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)). A publish puts a version someone saved, so it isn't compared.
   - Interactions: the entry's own `action` interactions an island's `playInteraction` may play
     ([0015](0015-pages-are-typed-data.md)), at every save and publish. A new entry has none.
10. **Bindings, loops and island actions are checked when saved**, by the plugin's check (the website plugin's
    `server/bindings.ts`), against what core knows, read through lookups that are not about trees:
    - a `TypeEnvironment` (the plugin's `treeTypes`, with its `fieldsExpressionType` and `sourceItemType`) made from the entry's own
      fields (`entry`, or in an item template the item it is shown for: the check reads the entry's other values;
      files, relations and json fields are not read), the site (`site`: its name and address), the page
      (`page.language`, the code of the page's own language, and `page.languages`, the page in each language it has
      an address in: code, name in that language, address, whether it is the page's own) and each data source's items
      (an item's fields with its `id` and its own page's `path`). Inside a server island the visitor is
      `VISITOR_EXPRESSION_TYPE`: `signedIn` (yes or no, which the renderer adds: `visitorValue`, `{ signedIn: false }`
      for nobody) and the allow-listed `name` and `email`, nothing else of the account. `lang` and `hreflang` may be
      bound, checked as a language code when rendered;
    - Each nodes over a data source, and a component's `source` property (`ComponentProperty.source`, the one source it
      takes, whose item fields its tree reads), against the registry of data sources (`findDataSource`,
      `dataSourceParameterIssues`): the source exists and takes those settings;
    - route calls against the routes of plugins that are on (`visitorRoutes`, from `findVisitorRoute`: a `user` or
      `public` route, with the type of what it answers, point 12);
    - media of the type each place takes (`findMediaTypes`).

    The editor's `fx` bar and data picker check with the same types (the website plugin's `/data`).
11. **What a published page gives a frontend**: its tree as saved, its own field values for the renderer's `entry`
    (`PublishedPage.entry`, `bindableValues`) and the components it uses (`PublishedPage.components`); the canvas may
    preview a component alone (`PublishedPage.component`, `resolvePage`'s `component`). A frontend fetches the items
    of the sources a tree loops over (`pageSources`) before it renders.
12. **Typed route answers.** A user or public route may say what it answers (`PluginRoute.answer`, a schema of objects, lists,
    text, URLs, numbers, on/off, dates and times (`z.iso.date()`, `z.iso.datetime()`, typed `date`), each maybe
    nothing); SHADE sends only what fits it. Route calls go to SHADE's user API (`userApiBase`, the page's
    `shade-user-api` address), and the plugins' public routes take credentialed calls from the site's origin
    ([0009](0009-signing-in.md) point 18).
13. **Components are data.** A component is a stored node tree with typed properties in the website plugin's library
    ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)), so SHADE's renderers need no code per component and stay
    in SHADE's repository, released with it. The escape hatch to code is **code components**: developers register them
    in a frontend's repository with typed properties, and they go through git and review (editor plan rule 1). The old
    blocks came back as starter components, which an admin adds to the library.

### Expressions (`@shadestack/expressions`)
14. **An expression is a small typed tree, stored as JSON**, in a framework-free package with no dependencies at all.
    - **Seven node types**: `literal` (text, number, true, false, null), `path` (a name in scope and the fields read
      from it: `entry.title`), `member` (fields read from what a call or a ternary gives), `unary` (`!`, `-`), `binary`
      (`==` `!=` `<` `<=` `>` `>=` `&&` `||` `??` `+` `-` `*` `/` `%`), `conditional` (a ternary) and `call` (an
      approved function).
    - `readExpression` checks untrusted input against strict shapes and canonical forms (one tree per expression),
      refuses every name that would reach a prototype (`__proto__`, `constructor`, `prototype` and `Object.prototype`'s
      other members), and enforces limits: 256 parts, 32 levels, 1,000 characters per text, 8 fields per path, 8
      arguments per call. It is iterative. Everything that reads an expression runs it first.
    - **Types and a checker.** Values are text, number, on/off, date (ISO 8601), money (`{ amount, currency }`, SHADE's
      money type), URL, rich text, link, image, nothing, a value that may be nothing, a list, a record and a data
      source. `checkExpression(expression, scope, expected)` checks it fits its place: a text can't stand where a toggle
      is expected, `+` never joins a text and a number, `&&` takes on/off values only (no truthiness), a value that may
      be nothing needs `??` where something must be decided. Every issue points at the part it concerns (`args.0.left`),
      says what is wrong in plain English and, where it can, how to fix it ("format it with formatNumber(…)", "did you
      mean title?").
    - **The approved functions**, the only calls there are, each pure and checked twice (number and types when saved;
      `arity` and values when run): `formatDate` (short, medium, long, full, datetime, time), `formatNumber`,
      `formatMoney` and `translate`, per the page's locale, the site's time zone and texts; `lower`, `upper`, `trim`,
      `slice`, `includes`, `startsWith`, `replace` (plain text, never a pattern); `length`, `first`, `last`, `slice`,
      `join`, `includes`, `isEmpty`; `min`, `max`, `round`, `floor`, `ceil`, `abs`. The registry is a `Map`.
    - **One interpreter on one runtime.** `evaluate(expression, values, runtime)` walks the tree and calls the runtime
      (`createRuntime({ locale, timeZone, translations })`, frozen, without a prototype) for every field read, operator
      and function. Field reads take own properties of plain records only; a function, a class instance, a Date or an
      object with another prototype is refused. Errors are `ExpressionError`s with a code and the path of the part that
      failed, never a silent fallback (nothing where a value is needed, a division by zero, a missing translation, a
      text longer than 100,000 characters), and nothing but an `ExpressionError` comes out. Dates are read strictly (no
      month 13, no 30 February, no 24:00); two dates with a time compare by moment in every comparison, `==` and `!=`
      included; one that isn't a real moment (an hour past 23, an offset past 23:59) is an error. `replace`, `join`,
      `upper` and `lower` check their result against the result limit.
    - **URLs pass the scheme allow-list wherever an expression gives one**, three times: URLs written in a tree when it
      is saved; the URL texts an expression gives that are known when saved (`knownUrlProblem`: a literal, a ternary's
      or a `??`'s literal branch, a literal start such as `'javascript:' + x`, joined literals); and whatever an
      expression gives when it runs, through the runtime's `url(value, schemes)`, which gives the URL, null for nothing,
      or throws. An expression with more than `MAX_KNOWN_URLS` (64) known texts is refused (`TOO_MANY_URLS`: "Too many
      possible URLs to check (more than 64); simplify the expression"), never checked in part. An empty text where a URL
      is known is refused. Escaping alone never makes a URL safe; the renderers call `url` for every URL place
      ([0016](0016-frontends-and-the-rendering-core.md)).
    - **Compilers to template code**, for writing a tree out as code. `compileExpression` writes one JavaScript
      expression that calls the same runtime (`fx_.path('entry', entry, 'title')`), so compiled and interpreted mean the
      same: a test compares them on a thousand random expressions, and the fuzz run runs the compiled code under its
      traps. Text literals are escaped to `\uXXXX` for everything but letters, digits and spaces. `compileTemplate`
      places code only where Astro and JSX, Vue or Svelte escape it, never as HTML; wraps every URL attribute
      (`URL_ATTRIBUTES`: `href` with the links' schemes, `cite` the web's, `src`, `action`, `poster` and the other
      fetched ones https only, or the place's own `schemes`) in `fx_.url(…)`; and refuses `on*` attributes and
      `style`, `srcdoc`, `formaction`, `srcset`, `imagesrcset` and `http-equiv`. Roots that are JavaScript reserved
      words (`new`, `this`, `class`…), `event` or a few globals can't be loop names, so an item can be a variable in
      compiled template code. Client islands are not compiled: they arrive as data and are interpreted in the browser
      with `evaluate`, since compiling them would need `eval`.
    - **The formula bar's grammar.** `parseFormula` reads a small JavaScript-like syntax (no assignment, brackets,
      regular expressions or templates) into the AST, with the span of every part for underlining; `printFormula` writes
      the fewest parentheses that keep the tree. They round-trip. Syntax errors say where and why (`use == to compare`,
      `read list items with first(…)`); nesting is limited, so 2,000 parentheses are refused, not a stack overflow.
    - `createExpressionChecker(environment)` is the checker `validateTree` takes. It types `entry`, `site`, `page`,
      `visitor`, `props`, a client island's `state` (a list's items from `items`: text, number or on/off), each loop's
      item and index, and maps each place to what it accepts (`EXPECTED`: a text shows nothing for an empty value, a
      condition must decide, a key is text or a number, a route call's field is plain data). Each loop's item is typed
      once, in the scope its Each stands in, and remembered, so checking is linear in the tree. What it isn't given
      types for, it can't read.
15. **Events and actions in client islands.** An element inside a client island may answer `events` (`click`,
    `submit`, `change`, `input`, `keydown` narrowed to a key, `load`), each with a list of actions run in order:
    - `setState` (one of the island's state, to an expression of exactly its type: never nothing, a list's items of its
      type, never a data source; it may read `event.value` and `event.checked`), `toggleState` (on/off state only);
    - `navigate` (a URL through the link scheme allow-list: a literal when saved, or a binding that is never nothing,
      its known texts checked when saved and what it gives checked with `url` before going);
    - `submitForm` (a form of the island, by its id);
    - (`sendForm`, which sent a form to a published form of the form builder, is gone with core's forms: built out
      18 November 2026, batch E3a; a form is sent with `callRoute` and its `form` option, below, to the forms plugin's route
      ([0013](0013-capabilities-shade-gives-plugins.md)), and `validateTree` has no `forms` option or `findPublishedForms`.)
    - `searchSite`: searches the site's index for what an expression gives and puts the results (title, address,
      excerpt) in a list state of `searchResult` items, which starts empty;
    - `callRoute`: a plugin's user or public route through `callUserRoute` ([0009](0009-signing-in.md)),
      with a route path of letters, digits, `-` and `_` segments only that can't leave the plugin's routes, and checked
      expressions for its `query` (values sent in the address) and `body`; the dispatcher's own checks (session,
      origin, rate limits) still decide. Its answer goes in an `answer` state of that same route (`result`), typed by
      what the route says it answers, and how it went in a text state (`status`: `sending`, `done`, `refused`, `busy`,
      `failed`); with a status, a call that doesn't go well stops the actions after it without being reported. With
      `form` (`true` for the form it stands on or in, or a form's id; POST, PUT or PATCH only) it sends that form's
      controls by name, `website`, `elapsedMs` and a ticked `consent` box's label, with `body` on top; a form the
      browser finds invalid isn't sent (`refused`). With `idempotent` (not on GET) the runtime sends an
      `Idempotency-Key` it keeps for that action until a call of it is done, so trying again never orders twice. With
      `repeat` (GET only, `{ every, while }`, every 2 to 60 seconds) a call that went well is made again while the
      condition holds, for at most `MAX_REPEAT_MS` (two minutes) from the first; with `realtime` too (`live` in trees stored before [0002](0002-what-belongs-in-core.md) point 9.1, read as it), also as soon as SHADE
      says the answer changed ([0013](0013-capabilities-shade-gives-plugins.md));
    - `playInteraction` (an `action` interaction of the entry's own, point 9, [0015](0015-pages-are-typed-data.md));
    - `copyText`: what an expression gives, on the visitor's clipboard, `copied` or `failed` in an
      optional text state; a refusal stops the actions after it. Only on a gesture, never on `load`;
    - `account`: fixed steps on SHADE's own account routes (`ACCOUNT_STEPS`: `session`, `signIn`, `signUp`,
      `signOut`, `forgotPassword`, `resetPassword`, `confirm`, `deleteAccount`, `downloadData`), how each went in a
      text state (`ACCOUNT_STATUSES`), and who is signed in in an `account` state (`name`, `email`; nothing while no
      one is), which only this action changes. A step with a form sends that form's fields by fixed names
      (`ACCOUNT_FIELDS`; `fullName`, as a control named `name` clobbers its form). The renderer writes a form holding a
      password with `method="post"`, so a submit before the island's script runs never puts a password in the address,
      and the runtime empties a step's password fields after it runs.

    Text, number and on/off state may be `kept` in the visitor's browser (local storage, `shade.kept.<name>`): an
    island starts from what was kept under its name once it is in the page, and tells the page's other islands with a
    kept state of that name and type when it changes (a cart's id on every page). A route's answer state starts as
    nothing and changes only by its route. A text state may have a fixed set of `options` (2–16 lower-case names) and
    a number a `range` (`{ min, max }`), which styles read (points 17 and 18, 0016 point 8): such a state is never kept,
    starts as one of its options or inside its range, and `setState` with a literal outside the options is refused at
    save (a computed one at run time, as a value of another type is).

    An action that fails stops the rest and is reported. Events are refused outside client islands and on elements that
    don't answer them (only buttons, links, summaries and form controls take clicks and keys), in `validateTree` and the
    operations alike; `validateTree` refuses actions naming state, routes (`visitorRoutes`) or interactions
    (`interactions`) that aren't there, and without those lookups refuses every route call and interaction. `load` runs
    without the visitor doing anything, so it takes only `LOAD_ACTIONS`: `setState`, `toggleState`, `playInteraction`,
    a `GET` route call, `searchSite` and the account's `session`. A redirect, a form sent or a `POST`, `PUT`, `PATCH`
    or `DELETE` in the visitor's name that they didn't start are refused. A page that needs to send something when it
    opens asks the visitor first (a button).
16. **A framework-free package, `@shadestack/styles`** (`packages/styles`), with no dependencies at all. It knows nothing
   of core, the database, a framework or the tree's code: it reads class ids and node ids as strings in the tree's
   patterns, so renderers, the editor and core can all use it. Styles are kept apart from the tree, keyed by class id
   and node id, the way Webstudio keeps style sources apart from instances.
17. **The model** (`StyleSheet`, version 1):
   - **classes**: named, reusable, with an id (what elements carry) and a name (what the editor shows, never written to
     CSS). Their order in the list is their order in the cascade;
   - **local styles**: one node's own styles, **by tree id, then node id** (`local: { <tree id>: { <node id>: … } }`),
     after every class. The tree id is the id of the record the website plugin keeps a tree for: a page, a header or
     footer (`part-<id>`), or a component (`component-<name>`; `TREE_ID` takes no `:`, and component names have at most
     54 characters so it fits). Keyed by node id alone, a copied page, an import, a fixture or a node given another
     page's id on purpose would pick up that page's local styles; keyed by both, it can't;
   - **rules**: each class and local style holds rules for one context each: the base or one condition (a breakpoint,
     a container query, a visitor's setting, a feature test or, inside a client island, its state being one of its
     fixed options, `island: { state, is }`, written `:where([data-shade-state~="<state>:<is>"])` before the
     selector so specificity stays the same); no state or one of `hover`, `focus`, `focus-visible`, `active`, `disabled`; the element or one of
     `::before`, `::after`, `::placeholder`, `::marker`. **These are the only selectors**: no free CSS selectors;
   - **variables**: colour, size, font, radius, shadow and number, in collections with modes (`light`, `dark`; the first
     is the collection's default). A variable is the custom property `--<name>`; a value may refer to another variable
     of a type it takes, never in a loop;
   - **breakpoints** with a chosen base: desktop-first (`max-width`, widest first) or mobile-first (`min-width`,
     narrowest first). A new site starts mobile-first, with tablet from 768 and desktop from 992 (`emptyStyleSheet`);
     a stored sheet keeps its base. The base switches only while no rule is set at a breakpoint, since it turns what
     every breakpoint means around; saving refuses the switch otherwise;
   - **container queries** on a container class: a class marked as a container (`inline-size` or `size`) makes its
     elements query containers, and a container query is a width range of it;
   - **visitors' settings** (`media`): `forced-colors` (`@media (forced-colors:active)`, Windows' high contrast and
     other forced colours) and `reduced-motion` (`@media (prefers-reduced-motion:reduce)`), each only in the form
     that asks for the setting (`active`, `reduce`);
   - **feature tests** (`supports: { property, value, not? }`): an allow-listed property that takes no text, with a
     typed value it takes, never a variable or an image, written through `valueCss` like any declaration:
     `@supports (display:grid)`, or with `not` `@supports not (display:grid)`. No free text: no `or`, `and`,
     `selector()` or a property off the list. **A rule has one condition at most**: a breakpoint, a container query, a
     setting and a test don't combine, as a breakpoint and a container query already don't. A style for reduced motion
     on a phone is written as the phone's look (point 21 puts settings after every breakpoint, so it holds at every
     width); combining them would multiply the contexts the panel, the origin rules and the checker read, for no use
     we have;
   - **fluid values**: a size from a minimum to a maximum over a viewport range (the sheet's, 375–1440 by default),
     compiled to `clamp()`.
18. **No free text reaches CSS.** Every value is typed (`values.ts`): lengths with units, numbers, angles, times, hex
   colours, keywords, `var()` references, fluid sizes, font stacks, shadows, images, linear and radial gradients, grid tracks and
   placements, grid areas, ratios, filters, clip shapes, and a pseudo-element's `content`. Each CSS property comes from
   an **allow-list** (`properties.ts`) that says which kinds, units, keywords, ranges and variable types it takes. So:
   - no at-rule (`@import`, `@font-face`), custom property or vendor hack is a property. A prefixed name is written
     only where CSS has no other, for an allow-listed property whose entry names it (`css`): the text outline below;
   - no `url()` but a media library image (resolved when compiling and checked again) or a path on the site, with no dot
     segment, plain or percent-escaped (`%2e`), and no escaped `/` or `\` either. A media library image's address may
     be http as well as https, as an image's in the tree ([0016](0016-frontends-and-the-rendering-core.md)): it comes
     from SHADE's configuration (`http://localhost:3000/uploads` on a developer's machine); a `path` stays a path on
     the site;
   - no `expression()`, `behavior` or `-moz-binding`: there is no kind for them;
   - no escape or character that closes a string, a declaration, a block or the `<style>` element: keywords come from
     lists, font names are letters, digits, spaces, dashes and underscores (quoted by the compiler), and `content` (only
     on `::before` and `::after`) is written with every character but letters, digits and spaces as a hex escape;
   - values CSS would drop are refused too, so the origin rules never call a dropped value the winner: `fr` or a keyword
     repeated by `auto-fill`/`auto-fit`, `fr` as a `minmax()` minimum, `none` inside a list (`translate: none 3px`), a
     position with two keywords on one axis or a vertical one first (`top 10px`), and a `var()` whose variable comes to
     a value the property doesn't take in some mode (a size of `50%` in `border-top-width`, a negative one in
     `padding-top`, a weight of 700 in `opacity`).

   **What the allow-list holds beyond the first set** (more CSS properties, typed; free CSS stays out):
   - `overflow-x` and `overflow-y`;
   - `grid-template-areas` (the kind `areas`: rows of cells, each an area's name or empty, written `.`; names are
     lowercase letters, digits and dashes, never a CSS keyword such as `auto` or `span`; every row as long, and each
     name's cells one rectangle) and `grid-area` (`area`: one such name, or `auto`);
   - a group for columns: `column-count` (`auto`, 1–12), `column-width`, `column-rule-width`, `column-rule-style` and
     `column-rule-color` (the gap stays `column-gap`);
   - a group for scrolling: `scroll-snap-type` (`none`, `x`, `y` or `both`, each alone or `mandatory` or
     `proximity`), `scroll-snap-align`, `scroll-padding-top`/`-right`/`-bottom`/`-left`, and
     `scroll-margin-top`/`-right`/`-bottom`/`-left` (lengths only: no percentages, no keywords, negative allowed, as CSS
     has them), on the element an anchor leads to, so a sticky bar doesn't cover it;
   - `text-shadow` (the `shadow` kind without spread or inset; a shadow variable's value held to that too);
   - `transform-origin` (a position, as `object-position` takes it);
   - `filter` and `backdrop-filter` (`filter`: 1–8 functions; `blur` with a length in px, rem or em; `brightness`,
     `contrast` and `saturate` with an amount 0–10; `grayscale`, `invert`, `opacity` and `sepia` 0–1, where 1 is
     100%; `hue-rotate` with an angle; `drop-shadow` with lengths and a colour or colour variable);
   - `mix-blend-mode` (its sixteen keywords);
   - `clip-path` (`clip`: `inset()` with four sides and rounded corners, `circle()`, `ellipse()` with radii (a length,
     `closest-side` or `farthest-side`) and a centre, `polygon()` with 3–24 points; every length a length or a
     percentage);
   - `text-wrap`, `text-underline-offset` and `text-decoration-thickness`;
   - a text outline, beside `color` in the typography group: `text-stroke-width` (pixels 0–8, or a size variable that
     comes to that in every mode) and `text-stroke-color` (a colour or colour variable, so it follows the modes), both
     inherited, written `-webkit-text-stroke-width` and `-webkit-text-stroke-color`: that prefixed form is the one every
     current browser supports (it is in the WHATWG compatibility standard) and no unprefixed property exists. The
     accessibility check ([0015](0015-pages-are-typed-data.md)) reads text whose colour is
     transparent by its outline's colour, at 4.5:1 (3:1 large), and refuses such text with an outline under 2px
     (`text-outline-thin`, a 1.4.3 failure the colours alone don't show) unless it is decoration: `aria-hidden` on it
     or around it, and every word of it shown in a text elsewhere on the page that isn't hidden. The two properties are
     **experimental** (`experimental` in their entries, named so by the MCP tools) until a second, different use adopts
     them: until then their names and ranges may change in a minor version;
   - 3D transforms, in the effects group: `perspective` (`none`, a length from 0 to 10000 without a percentage, or a
     size variable) and `perspective-origin` (a position) for a parent, `transform-style` (`flat`, `preserve-3d`) and
     `backface-visibility` (`visible`, `hidden`). `rotate` takes, besides an angle, a list of an axis and an angle
     (`axis` in its entry: `x`, `y` or `z`, written `rotate: x 55deg`): one axis, as CSS's `rotate` has it. `translate`
     takes a third value, a depth (`depth` in its entry): a length without a percentage or `calc()`, from -10000 to
     10000. The four new properties are **experimental** as the text outline is, and so are the axis and the depth
     (the MCP tools say so for each);
   - a mask, in a group of its own after the effects: `mask-image` (`none`, or a linear or radial gradient as
     `background-image` takes them, never an image, so no `url()` or `data:` reaches it; a media library image as a
     mask waits for a first use) and `mask-size`, `mask-position` and `mask-repeat` with the values of their
     `background-*` twins. They are written as the standard properties only: every browser SHADE supports takes them
     unprefixed (Safari since 15.4, Chromium since 120), so no `-webkit-` copy is written. The accessibility check
     ([0015](0015-pages-are-typed-data.md)) warns on visible text under a mask whose gradient has a
     fully transparent stop in some mode (`text-masked`: it may be hidden), and says nothing on text hidden from
     assistive technology (`aria-hidden`). The four properties are **experimental** as the text outline is;
   - a number from the client island around the element: `{ kind: 'state-number', state, min, max, rest, unit? }`,
     a number state with a `range` (0015), written `clamp(<min>,var(--shade-value-<state>,<rest>),<max>)`, times one
     `unit` (a length unit or `deg`; none for a number that need not be whole). Its ends and rest are in the
     property's range and the rest between the ends; it shows before the island runs and outside one. No whole-number
     property and no feature test takes one; the accessibility checker reads it at its lowest end;
   - a radial gradient's centre that follows the pointer: `position: 'pointer'` with a `rest` (`{ x, y }` in
     percent, the middle when left out), in `background-image` and `mask-image`. It is written
     `at var(--shade-pointer-x,<rest x>%) var(--shade-pointer-y,<rest y>%)`, the two properties the interactions runtime
     writes (point 32), so with no script, on touch and under reduced motion it sits at its rest. A `rest` without
     `'pointer'` is refused. Saving styles doesn't look at the trees; publishing a page refuses a centre that follows
     the pointer on a node no `pointer` interaction follows, nor one around it, in the page or its components
     (`untrackedPointers`), as it would never move. **Experimental** as the text outline is.

   `transform` itself is not on it: `rotate`, `scale` and `translate` with `transform-origin` cover turning, growing
   and moving. Two pairs overlap, as CSS has them: `overflow` with `overflow-x`/`overflow-y`, and `grid-area` with
   `grid-column`/`grid-row`; the narrower comes later in the allow-list's order, so within one rule it wins. Otherwise
   only longhands are listed, so no two properties set the same thing. Looping keyframe animations are not styles: the
   interactions (points 27–19) run motion, with point 30's limits.

   `validateStyles` is the gate before styles are stored. It reads its input once into a plain JSON copy, checks that
   and gives it back (what isn't JSON, a BigInt or a throwing getter, is refused). It collects the issues with their
   paths, at most 200 (then one saying how many more), repeating at most 40 characters of a key, so an answer is never
   much larger than the request.
19. **SHADE keeps two prefixes.** A class id may not start with `shade-` or `site-`, nor a variable name with `shade-`
   (in any case; `RESERVED_CLASS_PREFIXES`, `packages/styles/src/names.ts`). Renderers, widgets and the editor keep
   their own classes and custom properties under `shade-` (the consent banner's `shade-consent`, a skip link, an editor
   overlay), and `site-` stays reserved for the site's own. So no style can hide or restyle them: a class
   `shade-consent` with `display: none` is refused. The tree may still name such classes; styles never define them.
20. **The compiler** (`compileStyles`) validates again and writes **one ordered, minified CSS file** at publish: the
   variables as custom properties, then every rule in cascade order, consecutive rules under the same query sharing one
   block. The same styles always give the same bytes, whatever order their keys came in (snapshot tests). Collections
   a frontend writes itself (`omitCollections`: the theme's, from the current theme) are checked and referred to but
   not written, so their variables are in a page once.
   - **It writes what was checked, never the caller's object**, so a getter or a Proxy can't show the checks a safe
     keyword and the writer `red}*{display:none}`.
   - **Modes:** each collection's default mode on `:root`; the other modes' own values under `prefers-color-scheme` when
     no mode is picked; and under `[data-shade-mode=…]` every value that differs between a collection's modes, the
     default mode's included. So `data-shade-mode` works on `<html>` and on any element inside another mode (the editor
     previewing one section in light inside a dark page). Each mode's block also declares every variable that refers to
     one in that block, directly or through others (an alias `accent` of `brand`), since a custom property holding
     `var()` is resolved on the element that declares it.
   - **Typed colours:** every colour variable of every collection is registered before `:root`, as
     `@property --<name>{syntax:"\3c color\3e ";inherits:true;initial-value:<hex>}`, starting at its default mode's
     colour (an alias followed); `themeToCss` registers the theme's colours the same way, since the publish leaves the
     theme's collection to it. The syntax's `<` and `>` are hex escapes, the same string to CSS, so the output still
     holds no `<`. Typed, a variable can be transitioned: `transition-property` takes colour variables, written by
     name (`--color-background`), with up to 16 items, so what is drawn from a variable inside a gradient, a mask or a
     filter fades with the page when the mode switches instead of jumping. A browser test pauses such a transition
     halfway and reads the variables and a gradient between the two modes' colours.
   - **The last check** (`cssProblem`) on the output refuses anything the compiler should never write: a `<`, an at-rule
     but its `@media` and `@container` queries, a colour's `@property` exactly as written above, and its `@supports` tests (one property, checked against the allow-list
     by name, with a value whose parentheses close inside the test), `expression(`, a `url()` but a quoted safe address, a backslash but a
     hex escape, a `!` (so no `!important`), unbalanced braces, and any block outside the compiler's grammar (a head
     that isn't one of its selectors (`:root`, a mode's, a class or a node's local styles with a listed state in
     `:where()` and a listed pseudo-element) or queries, an at-rule inside another, a custom property outside the
     variables' blocks, a property off the allow-list). SHADE's prefixes hold there too: no class head under `shade-` or
     `site-` and no custom property under `shade-`, declared or read with `var()`, but for exactly
     `var(--shade-pointer-x,<n>%)` and `var(--shade-pointer-y,<n>%)`, a pointer centre's reads with their rest, and
     `var(--shade-value-<name>,<n>)`, an island's number with its rest (point 18); a rule head may start with an
     island's state in `:where()`. Its strings may hold a `.` (a grid's
     empty cell). A failure there throws, as it can only be a bug; whatever publishes reports it to the error log
     ([0018](0018-errors-alerts-and-security-testing.md)).
   - **Holding settings** (`holding`): for an editor's canvas only, the rules of the settings named are written
     without their `@media`, as if they held, so a change for reduced motion or forced colours shows while it is
     edited. A canvas can't show the system colours a browser puts in place of the site's under forced colours; the
     panel says so. A site's CSS never holds a setting.
21. **The cascade is the order** (`cascade.ts`). Every selector has the same specificity (one class or attribute; a state
   wrapped in `:where()`; a pseudo-element), so the order alone decides:
   1. states outermost: no state, then hover, focus, focus-visible, active, disabled (a hover colour set at the base
      still shows on a phone where the phone's own colour is set without a state, as specificity would have it);
   2. conditions: the base, the breakpoints in cascade order, then the container queries (after every breakpoint),
      then the visitors' settings (forced colours, then reduced motion) and the feature tests, all at one rank, so of
      two tests that hold the later in the source wins, then an island's states, one rank after them;
   3. sources: the classes in their listed order, then local styles.

   The order of the classes on an element doesn't matter, only the sheet's. **Local styles win over classes within the
   same state and condition only**: at the tablet breakpoint a class's tablet value wins over the node's own base value,
   as in Webstudio and in hand-written CSS with media queries; to win there, the editor sets the node's own value at the
   tablet. This keeps "order is the cascade" with one specificity level, and the origin rules report it (`class`), so
   the indicator never hides it. **Several states hold at once**, as the browser matches them: `:focus-visible` only
   with `:focus`, and a pointer press (`:active`) with `:hover`; among the states that hold, the later one in the order
   wins.
22. **Where values come from** (`originOf`, `originsOf`): for an element (its classes, tree id and node id), a property
   and what the editor is editing (a class or the local styles, at a breakpoint or under a container query, in a state,
   on a pseudo-element), the winning value and how it relates to the edited rule: `here`, another `breakpoint`, a
   `container` query, a setting or feature test that holds (`condition`), another `state`, another `class`, the `local` styles, or `none` (with whether the property is
   inherited from an ancestor). The context says which states hold; without it, the edited state and what it implies
   (`IMPLIED_STATES`: editing `focus-visible` previews `focus` too, editing `active` previews `hover` too; a keyboard
   press is passed as `['focus', 'active']`). It also says when the edited rule sets the property but loses, lists every
   value that applies in order, and follows a variable to its value in every mode. It reads the cascade through the same
   functions the compiler writes with, and a test reads the compiled CSS the way a browser does to prove they agree for
   every element (the same node id in another tree included), set of states, breakpoint, container width and property of
   a sample site, desktop-first and mobile-first.
23. **Rendering**: an element's `class` attribute holds its class ids as they are (a selector escapes a leading digit,
   `\32 col`, and writes the id `-` as `\2d `, hex escapes only). A node with local styles gets
   `data-s="<tree hook>:<node id>"` (`localStyleKey`): the hook is a short hash of the tree id (`treeHook`), the same
   every publish, and two trees of one sheet with one hook are refused. Only renderers write it, since the tree refuses
   `data-s` and every `data-shade-*` attribute; a published page names the nodes with local styles (`localStyles`), and in edit mode every
   element carries its key, so unsaved local styles apply. An instance's classes and local styles render on its
   component's top elements, as the accessibility checker reads them
   ([0015](0015-pages-are-typed-data.md)); a variant adds its classes there too. A page picks a mode
   with `data-shade-mode` on `<html>`, or on any element for the part inside it. A component's nodes are styled the same
   in every instance, keyed by the component's tree id.
24. **The theme is the default variables** (`themeVariables`, `themeStyleSheet`): the theme's tokens are a collection
   `theme` with one mode, keeping every custom property's name and value (`--color-primary`, `--font-body`, `--text-lg`,
   `--space-4`, `--radius`, `--container`); the large text steps are fluid values whose `clamp()` is the one
   `themeToCssVariables` writes. The theme's CSS and variables (`themeToCssVariables`, `themeToCss`, `fontFacesCss`,
   `theme.ts`) are this package's, for any theme given; the theme itself, its schema and `DEFAULT_THEME` (the theme a
   new site starts with) are the website plugin's ([website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) point 5), so
   neither core nor the styles carry a theme of their own. A test of this package compares the variables with the
   theme's CSS for two themes and for every corner of the theme schema's ranges. What doesn't carry over is said by
   `themeWarnings`: font families the styles can't name (dropped from the stack, `sans-serif` when none is left) and
   the web fonts, whose `@font-face` rules stay the theme's (`fontFacesCss`). The default variables are the published
   theme for the site (the styles a publish compiles, `/styles.css`) and the theme's draft in the editor (the Theme
   screen, the visual editor and its canvas). Starter components and SHADE's widgets never hard-code colours, fonts or
   spacing; they read the variables.
25. **Accessibility helpers** (`contrast.ts`): the contrast of two colours as WCAG 2.2 defines it, with see-through
    colours composited, resolving variables in every mode the site has, and the thresholds for text, large text, AAA and
    non-text parts. The checker uses them ([0015](0015-pages-are-typed-data.md)).
26. **Storing**: the website plugin stores the sheet, runs `validateStyles` on save and `compileStyles` on publish, and
    removes orphaned local styles ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)). The CSS is compiled once at
    publish into a static file; nothing is computed per request.
    - A component's own nodes' local styles are kept with the component, under `component-<name>`, and removed with it.
    - A starter component brings its elements' own styles, reading the theme's variables, and its variants' classes,
      named after it (`hero-split`), added to the site's styles with it (a class the styles already have is kept as it
      is). Since an element's own styles beat its classes, what a variant changes is never in the outer element's own
      styles: the usual look is a default variant's class (`hero-centered`).
    - The website plugin's Site styles screen manages the starting point, breakpoints, container queries and variable
      collections. Removing what is still used is refused, and the screen lists where it is used (validation refuses a
      sheet that names a breakpoint, container query or variable it lacks anyway). The theme's collection is shown there
      and changed on the Theme screen. Renaming a variable rewrites every reference to it.
    - A node's `styles` lock keeps its own styles: only a designer changes the local styles of a locked node
      ([website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)).

### Interactions (`@shadestack/interactions`)
27. **A framework-free package, `@shadestack/interactions`** (`packages/interactions`). It depends on `@shadestack/tree`
    and `@shadestack/styles` for validation (the tree's nodes and `InteractionId`, the styles' breakpoints, variables
    and value types); no outside dependency. Its runtime (`@shadestack/interactions/runtime`, `runtime.ts`) imports only
    `page-format.ts` (the page's JSON format) and the styles' property writer (`@shadestack/styles/write`), which import
    nothing at all.
28. **The model** (`SiteInteractions`, version 1): interactions **by tree id** (`trees: { <tree id>: Interaction[] }`),
    each naming nodes of its own tree:
    - `id`, unique in its tree, and an optional `label` for the editor;
    - **`trigger`**: `load`; `hover` on a node (pointer over or focus inside, so the keyboard gets it too; leaving plays
      it back); `click` on a node (`toggle`: a second click plays it back); `inView` of a node from a `threshold`
      (`once`, default true; otherwise leaving plays it back); `scrollProgress` between a `start` and an `end` of the
      page's scroll or of a node's way through the viewport; `action`, played only by an island's `playInteraction`;
      and `pointer` over a node (`leave`: `stay`, the default, or `rest`), which plays nothing: such an interaction has
      only an `id`, a `label`, its trigger and a `scope`, no targets, animation or `reducedMotion`;
    - **`targets`**: 1–16 element nodes of the same tree;
    - **`animation`**: `keyframes` with one timing, or a `timeline` of up to 16 steps, each with its own targets (among
      the interaction's), start (`at`), keyframes and timing. A keyframe animates opacity, the transform parts
      `translateX`, `translateY`, `translateZ` (no percentage), `scale`, and one turn of `rotate`, `rotateX` and
      `rotateY` (one keyframe takes one rotation axis, written as `rotate`'s axis; the 3D parts experimental, as the
      styles' are), `blur`, and `color` or `backgroundColor` through the styles' colour variables only. A timing has a duration, a delay, an easing from a fixed list (`EASINGS`: the CSS keywords
      and five cubic curves), 1–10 iterations or `infinite` (for a loading spinner, a marquee, a pulsing badge; held by
      points 30 and 32) and a direction (`normal`, `alternate`);
    - **`scope`**: the base and the styles' breakpoints it plays at, each meaning the widths where it is the one that
      applies (desktop-first with 991 and 767: the base above 991, the 991 one above 767 up to 991, the 767 one up to
      767);
    - **`reducedMotion`**: under reduced motion nothing animates over time. `opacity` (the default) keeps opacity and
      colour changes, drops translate, scale, rotate and blur on every axis, and goes straight to the end state; `end` goes straight
      to the whole end state; `skip` plays nothing. There is no choice that ignores the visitor's setting. When reduced
      motion leaves keyframes out, the others keep their offsets.
29. **No free text.** Values are typed as the styles' (`LengthValue`, `AngleValue`, `TimeValue`, `NumberValue`,
    `VarValue`), each with the units and ranges its part takes. There is no CSS string anywhere: no free easing, no
    `cubic-bezier()`, no hex colour (a colour follows the site's modes), no property outside the keyframe's twelve keys.
30. **`validateTreeInteractions(treeId, interactions, options)` is the gate**, run when a tree is saved, against the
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
      breakpoints are the styles'. A tree has at most one `pointer` interaction, and its node is never inside an Each,
      so a page follows a handful of boxes, never one per item.
    - **Time**: a timeline runs at most 20 seconds, and **at most five seconds when no visitor starts it** (`load`,
      `inView`, `action`; WCAG 2.2.2). A step that repeats takes at least 350 ms each time.
    - **Endless runs.** A step repeats forever only on `hover` (the loop ends when the pointer and focus leave: the
      runtime cancels it and the element is back to its styles, since an endless run has no end to play back from), or,
      on what starts by itself (`load`, `inView`, `action`), only when **the same tree** has a pause control, the widget
      `shade:pause-motion` ([0016](0016-frontends-and-the-rendering-core.md)), standing where it always renders: at the
      top of the tree or inside plain elements, never in an If, an Each, an island, a component's slot, or a `details`,
      `dialog` or `hidden` element (`hasPauseControl`). The tree's own, not the page's trees together: a header, footer
      or component a page shows with it changes on its own later, which would take the control away unchecked. The
      validator refuses an endless self-started interaction without one ("add "Pause animations" to this page (Add
      element → Interactive)"), and an endless one on `click` and `scrollProgress` always. The other steps of an endless
      timeline still end within 20 seconds, and flashes are counted through the first minute (`ENDLESS_COUNTED_MS`),
      past every other step's end. An endless `action` can be played by a click in an island but never by its `load`,
      whose five seconds it would exceed.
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
31. **The page's JSON** (`page.ts`). `pageInteractions(interactions, treeIds, styles)` takes the interactions of the
    trees a page can render, fills in defaults, writes times in milliseconds and scopes as width bands, and gives **null
    for a page without interactions, which then loads no runtime**. `treeIds` is the static set: the page's own tree and
    every component tree it can render whatever its Ifs show, worked out at publish; never the trees one visitor's page
    showed, which would make the JSON and the cached HTML differ per visitor. The width bands are drawn with the very
    media queries the styles compile and their opposites, so the runtime and the styles agree at every width, fractional
    ones included. `serializePageInteractions` writes it with `<`, `>`, `&`, U+2028 and U+2029 escaped, for
    `<script type="application/json" id="shade-interactions">`. No code is generated. A renderer writes
    `data-shade-interaction="<tree id>:<node id>"` (`interactionAttribute`) on the nodes of `interactionNodes` (in edit
    mode on every element); only renderers write it. A component's node is marked by the component's tree id, so it is
    marked in every instance.
32. **One small runtime**, plain TypeScript on the Web Animations API, no animation library:
    - it reads the JSON again (`readPageInteractions`): strict keys, every string from a list or a narrow pattern, every
      number finite and in range, keyframe offsets in order, at most five seconds for what starts by itself unless it
      repeats forever; a stale or edited copy is refused before anything is bound;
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
    - **endless motion**: it plays an endless self-started interaction only on a page that has a `shade-pause-motion`
      element (code `no-pause-control` otherwise), and never under reduced motion, whatever `reducedMotion` says
      (turning reduced motion on stops one, turning it off starts it as its trigger says). `pause(paused)` holds every
      endless animation (and those that start later) and finishes the others at their end state, so nothing is left half
      faded; resuming lets the held ones go on. `bootPageInteractions` follows the control's `shade:motion` event, and a
      runtime reads the visitor's kept choice (`shade-motion` in the browser's storage) when it starts, so the next page
      starts with its endless motion held and its other motion playing;
    - **runs never pile up**: a run built on elements another run animates takes only those elements from it; seeking
      never takes them back, while playing a run again (a hover, a click, coming into view) does; runs of elements gone
      from the page are dropped;
    - an interaction scoped to some widths plays only there (`matchMedia`) and is cancelled when the page leaves them;
    - **the pointer**: over a `pointer` interaction's node it writes `--shade-pointer-x` and `--shade-pointer-y`, the
      place in percent of the node's box (two decimals, clamped to 0–100), for a mouse or a pen only, at most once per
      animation frame (`createPropertyWriter` of `@shadestack/styles/write`, the one writer of custom properties a later
      runtime reuses); touch and the keyboard change nothing. It writes nothing under reduced motion, whatever the
      interaction says, and takes the properties off when reduced motion is turned on, when the width leaves the
      interaction's scope, when the pointer leaves with `leave: 'rest'`, and on `stop()`;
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
      interaction ids and tag names only, never a visitor's data ([0018](0018-errors-alerts-and-security-testing.md)).
33. **`interactionLookup(site, treeId)`** is `validateTree`'s `interactions` option: `playInteraction` names only the
    tree's `action` interactions, each held to five seconds, with how long it runs (`{ duration }`). `validateTree`
    holds what one `load` plays to five seconds in all (`MAX_LOAD_INTERACTION_MS`); when the option says only true or
    false, a `load` plays one interaction at most (the option still takes a plain boolean, so earlier callers keep
    working). **`interactionReferences(site, treeId, tree)`** lists interactions that name nodes a saved tree no longer
    has.
34. **The website plugin and the renderers** (editor plan C7):
    - **Storing.** The website plugin keeps a page's interactions by its id, a header's or footer's under `part-<id>`
      and a component's under `component-<name>` (`website_page_interactions`, `website_part_interactions`,
      `website_component_interactions`; `plugins/website/server/interactions.ts`). Each tree's are checked with
      `validateTreeInteractions` against the tree and the site's styles when saved (`PUT
      /api/plugins/website/interactions/<tree id>`, `{ interactions, tree?, baseVersionId? }`): the editor sends its
      draft tree and saves them before the page, so an island may play one the same save adds; a save based on a
      version someone else has since replaced is refused with CONFLICT and stores nothing. Saving them takes
      `website.styles.update` and, for a page or a header or footer, `website.pages.design` with the update action of
      its collection, or for a component `website.components.manage`. Only a designer changes interactions, so a node's
      `styles` lock keeps its interactions too; there is no separate interactions lock
      ([website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)).
    - **Keeping them in step.** In a page's or part's save, the interactions naming nodes no version it shows has
      (working, published or waiting to be published, `shownNodeIds`) go, so a new node given a removed node's id never
      picks one up and a draft never takes motion off the live site; a component's update drops those naming nodes its
      tree lost; deleting a page, part or component removes its interactions. Saving styles that remove a breakpoint or
      colour variable an interaction uses is refused (`missingStyles`); a page published meanwhile leaves out a
      breakpoint that is gone (`widthBands`).
    - **Publishing.** A page's publish keeps what `pageInteractions` makes of its interactions and its components'
      (`website_published_interactions`, leaving out those `interactionReferences` lists), which a published page
      carries as `interactions` (a preview's from the draft); a header's or footer's likewise.
    - **Rendering.** The renderers mark the nodes (`resolvePage`'s `interactionNodes`), write the JSON and start the
      runtime (`bootPageInteractions`) after their islands hydrate: Astro from the page's JSON script, Next, Nuxt and
      SvelteKit with the interactions as data. When an island replaces marked elements, the runtime binds what it put
      there and lets the old go (`rebind`), the rest of the page going on as it is, and they play what an
      island's `playInteraction` asks for (with its tree and the element whose action ran); a page without interactions
      loads no runtime. Their conformance suite checks the markers ("interaction markers",
      [0016](0016-frontends-and-the-rendering-core.md)).
    - **The editor.** The Motion tab on an element adds an interaction from a preset with a from and a to state (fade
      in, slide up, slide in, grow, spin, blur in), edits its trigger, targets (picked in the structure panel), states,
      timing, screens and reduced motion, and previews it on the canvas (the protocol's `play`). Timelines of several
      steps have no editor: the API and the MCP tools make them.
    - **Copying.** A copied page takes its interactions (and local styles) under the copy's id. Copied nodes (duplicated,
      pasted, or copied by the MCP tools, into the same tree or another) take their own styles and the interactions
      whose every node is among them, under new ids (`<id>-copy`, then `-copy-2` …) naming the copies; an `action`
      interaction goes only when a copied node plays it, and the copies' `playInteraction` names its copy. One that also
      names a node left behind stays with the original. Both need the caller to be allowed to change them.
35. **A framework-free package, `@shadestack/a11y`** (`packages/a11y`). It depends on `@shadestack/tree` and
   `@shadestack/styles` and nothing else. It knows nothing of core, the database or a framework, so the editor (to show
   issues as a team member works) and the publish check (to decide) both use it. It is published with SHADE.
36. **One function, `checkAccessibility(input)`, gives `{ errors, warnings }`.** Its input is the page as it will be
   published: the page's tree (`{ id, tree }`, the id its local styles are keyed by), the layout around it (parts before
   and after the page, and whether the layout wraps the page in `<main>`), the component library by name, the site's
   styles, the site's languages and the page's own colours.
   - A library entry is **exactly one of** a library component (`tree`, with its tree id, its property defaults and its
     variants, `variants` and `defaultVariant`) or a **code component** (`code: true`, which the frontend's registry
     says, never inferred from a missing tree; it is reviewed in its frontend's repository, and the checker lets it
     through with a `code-component-unchecked` warning on each). An entry with neither, or both, is refused
     (`component-missing`).
   - **SHADE's widgets** ([0016](0016-frontends-and-the-rendering-core.md)) are known to the checker: it trusts a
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
37. **It checks the rendered page** (`render.ts`), which reaches where Webflow stops:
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
38. **The rules**, each in `RULES` (`packages/a11y/src/rules.ts`) with its severity, the one table of severities. **An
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
   | `input`, `too-large`, `component-missing`, `component-cycle`, `component-variant`, `internal`, `truncated` | error | The checker fails closed (point 40): a page that can't be checked can't be shown to meet WCAG. |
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
39. **Contrast comes from the styles** (`styling.ts`), computed as the browser would through the styles' own cascade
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
40. **It fails closed** on what it can't read: a page or component tree that isn't a node tree (read through
   `migrateTree` and the tree's strict schema, into a copy), a tag or attribute off the tree's allow-lists, styles that
   don't pass `validateStyles` (whose copy it reads), page colours that aren't colours at all, languages that aren't
   language codes, a component the library doesn't have (read by own key only), an entry that is neither a tree nor
   marked as a code component, one that contains itself, an instance of a variant the library doesn't describe, and a
   page past the limits. An exception inside a rule becomes an `internal` error; the function never throws for what it
   is given. A colour it can't compute is a `contrast-unresolved` warning, never a silent pass.
41. **The publish check decides; it runs off the request path, with a time budget.** The editor runs the checker as a
   team member works, in a Web Worker after typing stops, never on the main thread; that run is advisory and a report
   sent by the editor is never trusted. The website plugin runs it on the server whichever route publishes a page, a
   header or a footer ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)):
   - with the stored page, the published header and footer it shows as the layout's parts before and after it (so ids
     and landmarks count across them; a header or footer is checked alone around an empty page), the component library
     (library components only: trees, tree ids, defaults, variants; the frontend's code components marked `code: true`
     from its registry), the styles and the site's languages;
   - after the page's content check (`website:tree`, which core runs at publish too) against the library as it is now,
     which refuses first and checks attribute values the checker doesn't repeat. The check of a draft the editor sends
     reads that draft against the library before checking it;
   - in a worker thread (`node:worker_threads`, no dependency; always named apart from the `worker` container role
     of [0004](0004-an-instance.md)), as the website plugin's thread task `accessibility`
     ([0013](0013-capabilities-shade-gives-plugins.md) point 21), with a 30-second budget; at most two thread tasks at once
     per API process (`THREAD_TASKS_AT_ONCE`), each with memory limits; a check waiting for its turn counts against its
     budget;
   - as a publish precheck, before the publish's transaction, so it holds no pooled connection or row lock;
   - publishing only when `errors` is empty. A run past the budget, a failed thread and an `internal` error don't
     publish and go to the error log ([0018](0018-errors-alerts-and-security-testing.md)), with the message and never
     the page's content. Warnings are kept beside the page and shown in its accessibility panel. A publish from the
     visual editor that has warnings opens its Accessibility panel with them, under "Published, with accessibility
     warnings", each one that names an element of the page selecting it. The publish has gone through first: warnings
     never stop or delay it. The list is the check on the saved tree just published, since a publish's answer doesn't
     carry its warnings; a header's or footer's too, as it is checked alone.

   The check's worst cases within the limits take under a second in the package's tests (a library built to multiply,
   20,000 references to one id, 45,000 texts under 8 breakpoints, 32 container queries and 2,000 classes); the thread
   and budget are there regardless.
42. **The renderers' contract** is pinned as fixtures, `packages/render/src/conformance/renderer-contract.json` (exported
   as `@shadestack/render/renderer-contract.json`): an instance's classes on every top element of its component (after
   the element's own, an inner instance's before an outer one's), slot content without them and a slot's fallback with
   them, the island's wrapper without classes, an attribute bound to an unset property left out (so such an `alt` is no
   alt; an empty one stays), a text bound to one rendering nothing, a property set to an unset one taking the
   component's default, a known If showing one branch, and the layout's `<main>` around the page. A component's tree id
   defaults to its name (dots as dashes). The checker's `contract.test.ts` renders them with its own expansion, and the
   renderers' conformance suite ([0016](0016-frontends-and-the-rendering-core.md)) holds every renderer to the same file
   (`contractFixtures` in `packages/render/src/conformance/fixtures.ts`, all but the layout's `<main>`, which is the
   site's): a case whose HTML rightly differs in a renderer gives `rendererHtml` (SHADE's `<shade-island>` wrapper, and
   point 43's `alt=""`).
43. **Images without alt text.** The rendering core writes an image without alt text with `alt=""` and reports it, rather
   than leaving the image out: a page keeps its image and a screen reader never reads out a file name. The checker's
   `image-alt` error stops such a page before it is published.
44. **SHADE's own screens and site are checked in the browser.** The browser tests check every kind of site page and the
    admin's main screens (the entry editor included) against WCAG 2.1 A and AA with axe (`@axe-core/playwright`,
    `e2e/a11y.ts`). A violation fails the test with the rule, the elements and the contrast found. The rendering core's
    widgets pass axe too ([0016](0016-frontends-and-the-rendering-core.md)). When these checks were added they found and
    fixed: Nuxt UI's 500 shades too light for text (light mode now uses darker shades for primary, the status colours
    and muted text), unnamed table row checkboxes and row-action buttons (`ariaLabel` through `h()` never became
    `aria-label`), unnamed filter selects, and an email log scroll area the keyboard couldn't reach. The accessibility
    review of 14 November 2026 added sign-in, two-factor, the password pages, a plugin's settings, the search palette,
    the phone sidebar, dark mode and the plugins' cart, order and booking states; it found the two-factor QR code
    labelled without a role, and gave the admin a skip link, and a `main` landmark.

## Rejected alternatives
- **Code in fields** (an escape hatch to JavaScript, PHP or SQL from the editor, as Oxygen, Bricks and Retool have):
  every builder that does it carries sandbox or remote-code-execution problems. Code belongs in code components, in a
  frontend's repository, through git and review.
- **`eval` or `new Function`** to run expressions, or compiling client islands at request time: there is no code path
  from text to code, and the source never names `eval`, `Function`, `constructor`, `import()` or `Reflect`.
- **Truthiness and silent fallbacks**: they show a wrong value quietly. `&&` takes on/off values only, and every failure
  is an `ExpressionError`.
- **A pattern language** (a regular expression in `replace`) or a way to call a function by name: patterns can be slow
  or surprising; functions are a fixed, typed list.
- **Keeping the old block list** (`[{ id, type, variant, props, children }]` with its own validation, operations and
  comparison, old 0052 point 2), or blocks as component nodes beside the tree: two stored forms, two gates and two
  comparisons for reviews. The old blocks are starter components, as data.
- **A normalised form now** (Webstudio's instances, props and style sources apart): JSON trees are enough at today's
  sizes; Webstudio is AGPL, studied, not copied.
- **Hiding content in the browser** for conditions (Bubble): a condition removes content on the server.
- **Checking only the first 64 known URLs** of an expression: it let a `javascript:` branch after the 64th through.
  Every limit refuses past it; none passes what it didn't check.

- **Free CSS or free selectors** (what Webflow's custom code and the WordPress builders allow): they let editors load
  files, close the `<style>` element and reach the editor's own markup. Every value is typed and selectors are built.
- **Local styles keyed by node id alone**: a copied or imported page, or a node given another page's id, would pick up
  that page's styles. Keyed by tree id, then node id.
- **Local styles winning at every breakpoint**: it needs a second specificity level and breaks "order is the cascade"
  (point 21).
- **`transform` as one property**: `rotate`, `scale` and `translate` with `transform-origin` cover what editors need,
  without a second way to set the same thing.
- **Looping keyframe animations in the styles**: motion is the interactions', which hold it to their limits.
- **An animation library such as GSAP**: larger than everything else a static page loads, for what the Web Animations
  API does. Adding one is asked first.
- **Free easings (`cubic-bezier()`)**: free numbers that can crowd keyframes past the flashing check; a fixed list is
  read as its curves.
- **An option to ignore reduced motion**: WCAG 2.3.3 (AAA) is taken as a rule.
- **A pause control anywhere on the page counting for an endless interaction**: the trees around a page change on their
  own later; the tree that holds the interaction holds the control.
- **Any interaction for `playInteraction` within five seconds**: one interaction, one way to start; only `action`
  interactions are played by islands.
- **`inView` as visitor-started**: an entrance no visitor started counts as self-starting, as `load` does, though a
  scroll brought it into view, so it keeps the strict five seconds.
- **Clicks on any input or a `div` with a `tabindex`**: only elements whose click the keyboard reaches.
- **A separate interactions lock**: the `styles` lock covers them, as only a designer changes either.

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
Attackers: a team member with fewer rights than the page needs, a compromised team member's account, the AI tools
writing what a prompt injection asked for, a plugin's code, anyone who can write the database directly or call the API
with a crafted tree, and data (an entry, a plugin's answer, a user's projection) shaped to trip the interpreter.

| Threat | Defence | Proven by |
| --- | --- | --- |
| Script injection into the page (stored XSS) through tags and attributes | No `script`, `style`, `iframe`, `svg` or `object`; no `on*`, `style`, `srcdoc`, `formaction`; URLs through scheme allow-lists, whitespace and backslashes refused | `packages/tree/test/validate.test.ts`: "refuses tags that are not on the allow-list", "refuses every on* attribute, in any case, on any tag", "refuses attributes a tag does not take, style and srcdoc included", "refuses URL attributes with a refused scheme, on every URL attribute"; `packages/tree/test/urls.test.ts`: "refuses script and data schemes, whatever their case", "refuses the tricks browsers undo: whitespace and control characters inside, backslashes, protocol-relative" |
| Script through the raw HTML embed | A separate permission; a first check on the stored string (`<script`, `on…=`, script URLs also with a tab, newline or character references, `srcdoc`); the renderers' sanitiser ([0016](0016-frontends-and-the-rendering-core.md)) | `packages/tree/test/validate.rules.test.ts`: "are refused without the permission to embed, and accepted with it", "refuse scripts in the stored HTML, with the permission too", "refuse script URLs with a tab, LF or CR in the scheme, or written with character references", "stand only where flow content may, outside links, buttons and forms"; `packages/tree/test/nodes.test.ts`: "refuse scripts, event handler attributes, script URLs and srcdoc in the stored HTML, whatever their case" |
| DOM clobbering | Ids and names can't be a property of the document, a form or the window; names literal only, but a control's bound name checked when rendered | `packages/tree/test/validate.rules.test.ts`: "refuses ids that are properties of the document, a form or the window", "refuses form and control names that are such properties, and takes a bound name only on a control", "renders a bound control name only when it is key-shaped and none of the page's or form's own (no clobbering)"; `packages/render/test/resolve.test.ts`: "names a control from a binding only when the name is key-shaped and none of the form's own, and leaves any other out" |
| Prototype pollution and lookups that find the prototype, in trees | No `__proto__` key anywhere in the input; no name may be an `Object.prototype` member; records read by own key | `packages/tree/test/validate.test.ts`: "refuses __proto__ and constructor keys in attributes, props and texts"; `packages/tree/test/nodes.test.ts`: "refuse the names every object already has: …"; `packages/tree/test/validate.rules.test.ts`: "refuses constructor as a tag, …", "reads a component's slots by own key only"; `packages/tree/test/operations.test.ts`: "refuses a node with a __proto__ key before its schema reads it" |
| Denial of service through tree size or depth | Size and depth checked iteratively on the raw input before any schema reads it, in `validateTree`, `migrateTree` and every operation; operations refuse trees past their limits; every walk is iterative | `packages/tree/test/validate.test.ts`: "refuses a deeply nested input before parsing it, without overflowing the stack", "refuses more nodes or more depth than allowed", "refuses a huge flat input cheaply"; `packages/tree/test/operations.test.ts`: "refuses a node nested 20,000 levels deep without overflowing the stack", "refuses an insert, a move or a duplicate past maxNodes or maxDepth", "walks, finds, changes and compares a tree deeper than the call stack"; `packages/tree/test/migrations.test.ts`: "refuses an oversized or __proto__-holding input before migrating it" |
| Content that breaks the page structure (the browser reparenting nodes and moving the editor's markers), also through components | HTML content rules; no link in a link, no island in an island, seen through components both ways; the operations and `validateTree` share the rules | `packages/tree/test/validate.test.ts`: "refuses a link inside a link, also through other elements, conditions and loops", "refuses an interactive element inside another", "keeps lists, tables and selects to their own children"; `packages/tree/test/components.test.ts`: "refuses a component that holds a link inside a link, though its root is not one", "refuses a component holding an island inside an island, also through a component it uses"; `packages/tree/test/validate.rules.test.ts`: "refuses an island in a list, a table, a row, a select, an option or a textarea"; `packages/tree/test/operations.test.ts`: "accept and refuse the same placements, over many random insertions" |
| Personal data reaching the browser, or every visitor | `visitor` is in scope only in server islands; client islands get their own state only | `packages/tree/test/validate.test.ts`: "lets visitor be read only inside a server island, and state only inside a client island that declares it"; `packages/tree/test/expression.test.ts`: "reads the visitor only inside a server island…" |
| Tracking and mixed content | Images and posters from the media library or the site; other media from the media library, the site or https only | `packages/tree/test/validate.rules.test.ts`: "takes addresses of audio, video, sources and tracks from the site or https only, and posters from the site", "takes an image from the media library or the site, never another host", "takes video, audio, sources, tracks and posters from the media library too, of the type each takes"; `packages/render/test/resolve.test.ts`: "resolves media library video, audio and captions to their address, of the type each place takes" |
| Privilege: embeds, bindings or instances slipped in without what allows them | Deny by default: without the expression checker every binding is refused, without the components every instance, without the permission every embed | `packages/tree/test/validate.test.ts`: "refuses every binding when no expression checker is given", "refuses bindings on literal-only properties, and every instance when the components are not given" |
| Locks lifted by an editor who shouldn't | Locks stored per node and checked for shape; enforced by the API when saving | `packages/tree/test/validate.rules.test.ts`: "accepts locks on fields the node has", "refuses locks on fields the node does not have"; `packages/tree/test/rights.test.ts`: "keeps locked fields and the locks themselves, even lifted in the same save"; `plugins/website/test/server/trees.test.ts`: "holds builders and content editors to their role and the locks, against what is stored, on headers and footers too" |
| A format that can't be migrated, leaving sites to be rebuilt by hand | A versioned schema, a migration per version, a fixture of every version that must keep reading | `packages/tree/test/migrations.test.ts`: "have one unbroken chain of migrations up to the current version", "read every stored version's fixture as a valid tree of the current version, with the real expression checker", "notice a version raised without a migration" |
| A stored version 1 expression read as something it didn't say | The migration parses it with the same grammar and stops with the reason when it can't, or when it isn't exactly `{ expr: text }` | `packages/tree/test/migrations.test.ts`: "refuses a version 1 tree whose expression doesn't parse…", "refuses a version 1 expression that isn't exactly { expr: text }…" |
| A stored tree that skipped validation (written into the database past the gate) | Publishing runs the website plugin's content check on the version being published again; the renderers sanitise embeds and check every URL when rendering ([0016](0016-frontends-and-the-rendering-core.md)) | `plugins/website/test/server/trees.test.ts`: "saves elements and text in the site's languages, and publishes the tree as it was checked" |
| A component, plugin or code component taking the name of one of SHADE's widgets | Widgets are named with a colon (`shade:<name>`) that no library, plugin or code component can use | `packages/tree/test/nodes.test.ts`: "name SHADE's widgets with a colon no library, plugin or code component can use (decision 0016)" |
| An AI change smuggling an embed, a script or a changed component past review | The website plugin's content check refuses it as for a person (the AI holds no embed action); the comparison names every changed field, down to the attribute, property and language; the page tools draft only | `packages/tree/test/diff.test.ts`: "names the fields that changed, per attribute and per language", "reports component properties by name and language, and ignores the child lists"; `plugins/website/test/server/mcp.test.ts`: "adds, updates, moves and removes nodes as new draft versions, never publishing", "creates an unpublished page, from elements and text only" |
| A loop over a data source that doesn't exist, or with parameters it refuses | The website plugin's check (point 10) holds an Each's literal source, and a component's `source` property, to core's registry of data sources | `plugins/website/test/server/bindings.test.ts`: "checks the loops of a tree over its data sources: Each nodes and component instances" |
| Running code from a field (`eval`, `new Function`, a script in a formula) | No code path from text to code: the grammar has no such syntax, the AST no such node | `packages/expressions/test/hardening/security.test.ts`: "never evaluates text as code, builds a function from text, or reaches a constructor", and a fuzz run of 5,000 formulas and 5,000 trees with `eval` and `Function` replaced by traps ("never reaches eval, the Function constructor or a prototype, from random formulas", "… from random trees and random JSON") |
| Reaching a prototype through a name in an expression (`entry.__proto__`, `constructor.constructor`), or a `__proto__` key in a stored expression | `readExpression` refuses every `Object.prototype` member and `prototype`, and a stored tree with a `__proto__` key is refused before parsing; the registry is a `Map`; lookups use `Object.hasOwn` | `packages/expressions/test/ast.test.ts`: "refuses names that reach a prototype, everywhere a name stands", "refuses a class instance or an object with another prototype as a node"; `packages/tree/test/migrations.test.ts`: "refuses an oversized or __proto__-holding input before migrating it" |
| Data handing over a function, getter or prototype (`Object.create({ secret })`, a class instance, a Date) | Field reads accept own properties of plain records only; the runtime is frozen without a prototype | `packages/expressions/test/evaluate.test.ts`: "never reads the prototype, inherited fields, getters on classes…", "is frozen and has no prototype, so compiled code reaches nothing else through it" |
| Breaking out of template code (a quote, `}}`, `</script>`, a line separator) | Text literals escaped to `\uXXXX`; code only where the framework escapes it; `on*` refused | `packages/expressions/test/compile.test.ts`: "escapes every text literal…", "keeps a Vue attribute closed…", "refuses event handler attributes…" |
| A JavaScript keyword or global as a loop item (`this`, `window`) | Reserved for Each items; `compileExpression` refuses it as a root | `packages/tree/test/expression.test.ts`: "include JavaScript's reserved words…"; `packages/expressions/test/compile.test.ts`: "refuses names that can't stand in template code…" |
| Denial of service with a huge, deep or slow expression | Limits on parts, depth, fields, arguments, text and results; iterative reading; a parser nesting guard; each loop's item typed once; 50,000 parts per tree | `packages/expressions/test/ast.test.ts`: "refuses an input nested deeper than the stack…"; `packages/expressions/test/formula.test.ts`: "refuses formulas past the limits…"; `packages/expressions/test/evaluate.test.ts`: "limits the texts it builds", "takes the min and max of a list longer…"; `packages/tree/test/expression.test.ts`: "types each loop's item once: a tree at the node and depth limits…", "refuses a tree whose expressions together pass the budget…" |
| A wrong value shown quietly (a number where a toggle is expected, an invalid date compared) | The checker refuses it when saved; the runtime throws when data differs from its type; invalid moments are errors | `packages/tree/test/expression.test.ts`: "refuses a text where a toggle is expected…"; `packages/expressions/test/check.test.ts`: "accepts what fits the place, and says what the place needs", "reports each wrong part once, without cascading, pointing at it"; `packages/expressions/test/evaluate.test.ts`: "refuses a date with a time that isn't a real one…" |
| Compiled code meaning something else than the interpreter | One runtime for both; compared on random expressions; compiled code run under the traps | `packages/expressions/test/compile.test.ts`: "means what the interpreter means: the same value or the same error, for a thousand random expressions"; `packages/expressions/test/hardening/security.test.ts`: "never reaches eval, the Function constructor or a prototype, from random formulas" |
| Events outside a client island, or on an element a keyboard can't reach | Events only inside client islands, on elements that answer them, in `validateTree` and the operations; `on*` stays refused | `packages/tree/test/events.test.ts`: "are refused outside an island…", "never allow an on* attribute…", "are refused by the tree operations…" |
| An action reaching what the island doesn't hold, or state of the wrong type | Actions name only the island's declared state and its own forms; `setState` checked against the state's exact type | `packages/tree/test/events.test.ts`: "setState names declared state…", "submitForm names a form of the island…", "setState keeps exactly the state's type…" |
| `navigate` or a bound `href`/`src` to `javascript:` or another scheme, also obfuscated or hidden behind 64 harmless texts | The link allow-list; known texts checked when saved with each attribute's own schemes; past 64 known texts the expression is refused; the runtime's `url` at run time | `packages/tree/test/events.test.ts`: "navigate goes through the link scheme allow-list…", "navigate refuses a bound target that may be nothing, and a known bound URL off the allow-list"; `packages/tree/test/expression.test.ts`: "refuses a bound URL whose text is known when saved…", "uses each attribute's own schemes…"; `packages/expressions/test/urls.test.ts`: "fails closed past the cap: a javascript: branch after 64 harmless ones is refused", "checks every text up to the cap…" |
| A `javascript:` URL from data or the visitor at run time, or `style`/`srcdoc` set through compiled code | `compileTemplate` wraps URL attributes in `url` and refuses attributes no expression sets; the renderers call `url` on interpreted URL places | `packages/expressions/test/compile.test.ts`: "wraps a URL attribute in the runtime's url…", "refuses attributes no expression sets…"; `packages/expressions/test/urls.test.ts`: "the runtime's url…" |
| A page that acts in the visitor's name without them (a `POST`, a form sent or a redirect on `load`) | `load` takes only `LOAD_ACTIONS` | `packages/tree/test/events.test.ts`: "load runs only what changes the island or reads…" |
| `callRoute` leaving the plugin's routes (`/../auth/sign-out`, `%2e%2e`, `\`), or calling an admin or unknown route | Route paths of letters, digits, `-` and `_` segments only; only routes `visitorRoutes` confirms, none without it | `packages/tree/test/events.test.ts`: "callRoute calls a plugin's visitor route that exists…" |
| A page reading what a route's answer doesn't hold, or a route sending more than it says | An answer state is typed by the route's declared answer, checked when saved; the API sends only what parses by it | `packages/tree/test/events.test.ts`: "callRoute sends checked values in the address, keeps the answer of its own route, …", "an answer state names a visitor route that says what it answers, …"; `apps/api/test/http/controllers/plugins.user-routes.test.ts`: "sends only what a route says it answers, and never an answer that doesn't fit" |
| Kept state carrying more than a value, or a forged value in the visitor's storage breaking an island | Only text, numbers and on/off are kept; what was kept is used only when it fits the state's type | `packages/tree/test/events.test.ts`: "keeps only text, numbers and on/off in the browser"; `packages/render/test/island.test.ts`: "keeps marked state in the browser and shares it with the page's other islands of that name" |
| A password sent somewhere other than SHADE's account routes, or read by a formula (a page's editor, the AI tools, a crafted tree) | A password field only in a form of a client island, with no events of its own; a form holding one refused for `sendForm` and route calls; only the account action sends it | `packages/tree/test/events.test.ts`: "keeps a password field for the account action: in a form of an interactive part, read by nothing else" |
| A password in the address when a form is sent before the island's script runs | The renderer writes a form holding a password with `method="post"`, and no password field outside a client island | `packages/render/test/resolve.test.ts`: "writes a password field only in an interactive part, its form posting so no address ever holds it" |
| A password left in a field after a try | The runtime empties a step's password fields after it runs | the site's `e2e/site.spec.ts`: "a visitor signs up, signs in and out on the account pages, built from the account starters" |

Not covered here: who may lift a lock ([website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)), what a renderer outputs
(the rendering core's conformance suite, [0016](0016-frontends-and-the-rendering-core.md)), styles and interactions
([0015](0015-pages-are-typed-data.md)). A trusted plugin's user route still does what its code does
([0009](0009-signing-in.md)).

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
| Hiding or restyling SHADE's own parts (a class `shade-consent` with `display: none`, a variable `--shade-…`) | Class ids under `shade-` or `site-` and variable names under `shade-` refused, in any case | `packages/styles/test/validate.test.ts`: "keeps SHADE's own prefixes …"; `packages/render/test/contract/styles-tree.test.ts`: "except that styles keep SHADE's prefixes …" |
| Forging another node's local styles or interactions from the tree (`data-s`, `data-shade-interaction`) | The tree refuses `data-s` and every `data-shade-*` attribute, so only renderers write them | `packages/render/test/contract/styles-tree.test.ts`: "on the attributes only renderers write …"; `packages/interactions/test/page.test.ts`: "on the attribute only renderers write …" |
| Borrowing another node's local styles or interactions by reusing its id (a copied or imported page, a new node given a removed node's id) | Keyed by tree id and node id, and the selector or marker holds both; saving a tree removes the local styles and interactions of nodes no version shows | `packages/styles/test/origin.test.ts`: "says local styles win over the class being edited"; `packages/styles/test/references.test.ts`: "keeps node ids apart per tree …"; `packages/styles/test/validate.test.ts`: "keys local styles by tree, then node"; `packages/interactions/test/page.test.ts`: "list what a saved tree no longer has …"; `plugins/website/test/server/interactions.test.ts`: "go when a saved page no longer shows their nodes, and are kept for the site when it is published", "keep the breakpoints and colours they use in the styles, and go with a component's nodes" |
| Changing interactions without the right to change the page | A designer's action with the styles' permission and the page's collection's update action; a save based on a replaced version is refused | `plugins/website/test/server/interactions.test.ts`: "are checked against the draft tree and the styles, and are a designer's with the styles' permission", "need the update action of the collection of the page or header they belong to", "are refused with CONFLICT when the page was saved by someone else since the editor read it, and then store nothing" |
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
| Motion that harms visitors: ignoring reduced motion, endless loops, long self-starting animation | Reduced motion read on every play with no opt-out, and the pointer never followed under it; 1–10 iterations, or endless only on hover (ended on leaving) or with a pause control in the tree and on the page, never under reduced motion; at most five seconds for what no visitor starts and twenty otherwise, checked when saved and in the page; repeats of at least 350 ms | `packages/interactions/test/validate.test.ts`: "stops what starts by itself within five seconds …"; `packages/interactions/test/runtime.test.ts`: "honours reduced motion …", "reads reduced motion every time something plays …", "refuses what starts by itself for longer than five seconds …"; `e2e/tests/interactions.spec.ts`: "drops movement under reduced motion, keeps opacity and goes straight to the end, and skips what says skip", "reads reduced motion again when the visitor changes it, also for an animation built before" |
| Flashing (WCAG 2.3.1), split over parts, nodes, steps, easings, the scroll or hiding movement | What a node shows counted together per change, with its ancestors' changes and hiding movement, through offsets, easing curves, iterations, direction and jumps: no eight changes within a second, none past seven for what follows the scroll | `packages/interactions/test/validate.test.ts`: "counts flashes per change of opacity or a colour …", "counts what a node shows together …", "reads the easings as their curves …" |
| Getting around the five seconds through `playInteraction` (an island's `load` starting a hover's twenty seconds, or chaining sixteen plays), or naming one that fails every time | `playInteraction` names only `action` interactions and `play()` rejects others; the plays of one `load` add up to five seconds at most | `packages/interactions/test/page.test.ts`: "on what playInteraction may name: action interactions only …", "on what load may play in all …"; `packages/tree/test/events.test.ts`: "keeps what load plays to five seconds in all …"; `packages/interactions/test/runtime.test.ts`: "plays by id for playInteraction …"; `e2e/tests/interactions.spec.ts`: "rejects playInteraction of what isn't an action interaction, never throwing" |
| Content left hidden for good (a high threshold on an element taller than the screen, a trigger with no height) | Seen at `threshold` of the element or of the screen, looked at again on scroll; a zero-height element is in view while its top is on screen | `packages/interactions/test/runtime.test.ts`: "shows a section taller than the screen …", "looks again on scroll …", "counts a zero-height trigger as in view …"; `e2e/tests/interactions.spec.ts`: "shows a section taller than the screen whose threshold is 1" |
| Leaving listeners, observers or animations behind | `stop()` removes all and cancels every animation; a failed start undoes what it bound; a refused animation is reported | `packages/interactions/test/runtime.test.ts`: "cleans up on stop …", "removes what it bound when starting fails part way …", "reports an animation the browser refuses …", "never piles animations up …"; `e2e/tests/interactions.spec.ts`: "stops: every animation cancelled, nothing answers any more" |
| A stale or edited JSON in the page (offsets out of order, longer self-starting motion) | The runtime checks it again and starts nothing, reporting it | `packages/interactions/test/runtime.test.ts`: "does nothing outside a browser, and nothing but report JSON it cannot read", "refuses keyframe offsets that go back …"; `e2e/tests/interactions.spec.ts`: "refuses keyframe offsets out of order before binding anything, which animate() would throw on" |
| A cached page that differs per visitor (an interaction JSON from one visitor's Ifs) | `pageInteractions` takes the static set of trees a page can render, worked out at publish | The contract on `pageInteractions`; a conformance fixture holding the renderers to it: to be built |

Not covered here: who may change styles and interactions ([website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)), and
content a team member animates or styles out of sight (it stays in the page for assistive technology). (to be built)
The accessibility checker reading the interactions to warn about content that starts hidden (`opacity: 0` first) with
`once: false` and no other way to reveal it ([0015](0015-pages-are-typed-data.md)).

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
| Changing a component after the pages that use it were saved, so a link ends up in a link or a heading in a heading | The nesting rules run again on the rendered page, as warnings; the page's content check runs at publish against the library as it is now and refuses such a page before any accessibility run | `packages/a11y/test/structure.test.ts`: "warns about a link in a link when a component inside a link now renders one (decision 0015)", "refuses a link the page put in a slot of a component that is now a button", "refuses a heading in a heading, and passes the page once the component is fixed"; `plugins/website/test/server/accessibility.test.ts`: "leaves a version that no longer fits to the content's own check at publish, which refuses it before any accessibility run" |
| Hiding a real WCAG failure behind a rule that became a warning (a link in a link that also has no name, an empty `h1`) | Each rule runs on its own; the WCAG rules report as errors whatever else is wrong | `packages/a11y/test/check.test.ts`: "blocks only WCAG failures and what it can't read: the client's other choices are warnings (decision 0015)" |
| Lowering a WCAG rule to a warning by accident, or in one place only | Severities live in one table; every issue carries its rule's; the test lists every error rule | `packages/a11y/test/check.test.ts`: "gives every issue its rule's severity, and every rule a title", "blocks only WCAG failures and what it can't read: …" |
| A control a keyboard can't reach: an `a` without an `href` that answers a click | `control-keyboard`, and it is named as a button | `packages/a11y/test/content.test.ts`: "refuses an <a> without an href that answers a click or a key…", "names such an <a> as a button" |
| Hiding focusable content from screen readers, or taking the focus outline away | `aria-hidden-focus`; `focus-removed` wherever the outline goes and nothing else shows focus, with or without a hover style | `packages/a11y/test/content.test.ts`: "refuses focusable content hidden from screen readers"; `packages/a11y/test/styling.test.ts`: "refuses taking the focus outline away without showing focus another way", "doesn't count a focus style that only removes the outline", "checks the outline at every breakpoint" |
| A focus style that shows nothing (a transparent outline, a colour set to the one it has, a border without a style, a shadow without colour, transparent in dark mode only, a see-through gradient, a stop with no width, `text-decoration-style: solid`, `text-decoration-thickness: auto`, keys reordered) | Focus compared with the element without it, per condition and mode; only what shows counts | `packages/a11y/test/styling.test.ts`: "doesn't count a transparent outline, a colour set to the one it has, or one barely different", "doesn't count a border without a style, or a shadow without colour", "resolves variables per mode: an outline colour transparent in dark mode only, a width that comes to 0", "checks focus at every breakpoint where the hover style holds", and the `it.each` cases of "doesn't count %s" (`a see-through gradient`, `a gradient whose last stop has no width`, `text-decoration-style: solid, the default`, `text-decoration-thickness: auto, the default`); a missing focus style is a warning: "warns about a hover style without a focus style of its own, and still publishes (decision 0015)", "warns about a hover style on something inside a link when the link shows nothing on focus" |
| Unreadable text through variables: a colour that reads in light mode only, the theme's `--color-text` made the background | Contrast in every mode, at every breakpoint, on hover and focus, from the page's theme colours down | `packages/a11y/test/styling.test.ts`: "refuses text that fails in dark mode only, with the mode, ratio and what is needed", "starts from the theme's text and background variables, in every mode", "checks every breakpoint", "checks hover and keyboard focus where the styles change them" |
| Turning a contrast error into a warning: a one-colour gradient, a `currentcolor` background, a background image without a colour below it | Gradients read as their colours at their worst point; `currentcolor` is the text's colour; text over an image is checked against the colour below it | `packages/a11y/test/styling.test.ts`: "reads a gradient as its colours: a one-colour gradient is that colour", "takes the worst point of a gradient, also between its stops, in every mode", "reads a currentcolor background as the text's own colour: 1:1", "checks text on a background image against the colour below the image, and warns to check the image by hand" |
| Fading text past the contrast check with `opacity`, or changing its colours with a filter or blend mode | An opacity below 1 fades the element as one layer (its background and text) over what is behind it, opacities around one another multiply, on hover too; text under a `filter`, `backdrop-filter` or `mix-blend-mode` gets a `contrast-unresolved` warning, never a silent pass | `packages/a11y/test/styling.test.ts`: "fades the text and its background by the opacity of the element and every element around it", "fades an element's own background with its text, as one layer over what is behind it", "checks an opacity set on hover, and skips text faded out completely", "sends text under a filter or a blend mode to a check by hand" |
| Making the colours uncomputable on purpose (too many see-through gradients, a variable missing in one mode) | Not blocked: Dimitri accepted that what the checker can't compute is the client's to check. Never a silent pass: each text gets a `contrast-unresolved` warning, and a colour that resolves and fails is still a `contrast` error | `packages/a11y/test/styling.test.ts`: "reads a see-through gradient over what is below it, and warns about what it can't compute", "warns about see-through gradients over see-through gradients without compositing them all"; `packages/a11y/test/check.test.ts`: "warns about page colours it can't resolve in every mode, and the text on them, and still publishes (decision 0015)" |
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
rules), and who may publish ([website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)). Content an interaction animates out of
sight: (to be built) the checker reading the interactions to warn about content that starts hidden (`opacity: 0`
first) with `once: false` and no other way to reveal it ([0015](0015-pages-are-typed-data.md)).

## Consequences
- `@shadestack/tree` depends on `@shadestack/expressions`; both are published with SHADE. No outside dependency was
  added. Core uses neither since 7 November 2026: the website plugin does
  ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md) point 31), and plugins that give it starter components build
  them with its SDK (`@shadestack/plugin-website/sdk`), taking it as an optional peer (point 13 there). The tree also
  carries the canvas protocol (`@shadestack/tree/canvas`, [website:0002](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0002-editing-over-the-real-frontend.md)).
- Core's services and admin API give the website plugin's json fields as node trees (`getEntry(…).data.content`, a
  version's `content`), and so do what is built on them: the admin routes and the website plugin's `website_get_page`. Plugins that read
  content through the SDK read a node tree.
- The column's default is the empty tree at the current schema version; a later version raises it with a migration.
- Bindings, conditions and loops are only data in the tree; the rendering core evaluates them with `evaluate` on the
  server and its islands' runtime runs actions in the browser ([0016](0016-frontends-and-the-rendering-core.md)).
- The editor's `fx` bar parses with `parseFormula`, checks as it is typed, underlines with the spans, and offers
  `FUNCTIONS`' signatures for autocomplete. The website plugin builds a `TypeEnvironment` from the collection's
  fields, the site's settings, the page, the user's projection and the data sources (point 10), and one from a
  component's properties with `propertyTypes`.
- The website plugin computes a library component's nesting part with `describeComponent` and keeps it with the
  component (again when it changes, and the instances using it are checked again); a code component declares it.
- Data source parameters are checked for shape in the tree; whether a source exists and takes them is the website
  plugin's check, against core's registry, when the tree is saved (point 10).
- Converting stored data in place, as old 0058 did once while nothing was live, needs its own answer once instances are
  live ([0004](0004-an-instance.md)).

- The style panel builds on this model. It styles the selected element: styling a bare element sets its own (local)
  styles; picking one of its classes styles every element with it; classes are made by typing a name (their id from
  it, never under `shade-` or `site-`), renamed and taken off there. A change goes to the rule of the screen previewed
  (point 21's breakpoint), the state and pseudo-element picked, or the condition picked instead of the screen (a
  container query, high contrast, reduced motion or a feature test, in one select); each allowed property has its
  control, and the dot beside it is `originsOf`'s kind (point 22). The editor compiles the unsaved sheet with
  `compileStyles` and sends the canvas the CSS ([website:0002](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0002-editing-over-the-real-frontend.md)). Adding a property is
  adding it to the allow-list with its kinds, units and keywords, never loosening a check.
- Copying a page or component gives the copy its own tree id, so it starts without the original's local styles and
  interactions unless the copy also copies them under its id.
- Renaming a variable changes the name every reference uses; the editor rewrites references when it renames.
  Inheritance from ancestors is only flagged (`inherits`).
- Web fonts (`@font-face`) stay the theme's until the website plugin owns fonts; the compiler writes no at-rule but
  `@media`, `@container`, `@supports` and a colour's `@property`.
- While an interaction holds its end (`fill: both`) its values win over the styles' for the properties it animates on
  its targets, as an inline animation does in CSS.
- A component's interaction that joins two of its root nodes reaches the matching nodes of every instance that shares
  their parent; a component that needs this wraps them in one element.
- A page with an endless self-started animation needs "Pause animations" in the same tree.
- Styles and interactions add no plugin capability, so nothing new appears on the consent screen
  ([0011](0011-trusted-and-untrusted-plugins.md)).
- The render package's tests check that the styles and the tree agree on class ids, node ids and the attributes only
  renderers write (`packages/render/test/contract/styles-tree.test.ts`), since it depends on both; the packages import
  nothing of core.

- More pages publish: a page with two `h1`s, a skipped heading level, unlabelled navigations, a hover style with the
  browser's focus ring, or colours the checker can't compute publishes, with the warnings shown. Since they are no
  longer forced, the editor shows warnings as prominently as errors, and a publish from the visual editor lists them in
  its Accessibility panel (point 41).
- The website plugin gives the checker the library: each component's tree with its tree id, property defaults and
  variants, and the frontend's code components marked `code: true` from its registry.
- Content the checker can't see is the frontend's or the editor's: code components (reviewed in git), raw HTML embeds,
  and what a binding gives.
- Whether a renderer marks fallback text with `lang` itself (which would make `lang-fallback` moot) is the rendering
  core's to settle.

## Revisit when
- A tag or attribute is needed that the allow-list refuses: add it to `html.ts` with its content rule, never by
  loosening the checks.
- A function is needed that the registry lacks: add it to `functions.ts` with its checks on types and values, pure and
  without a pattern language, never a way to call something by name.
- Editors need list literals, dates computed from now, or arithmetic on money: each is a new node or function, with a
  schema version if stored trees change.
- Storing trees as JSON stops being enough (multiplayer editing, very large pages): a normalised form can come in as a
  schema version with a migration.

- A property, value or animated part is needed that the allow-lists refuse (skew or perspective, a width as a
  keyframe): add it typed, with its kinds, units and ranges, here and in the runtime's reader, never as free CSS.
- Sites need more modes than light and dark (high contrast, a brand mode): `MODES` grows, with its media query where one
  exists.
- A shorthand is wanted for smaller output: the origin rules must account for it.
- Local styles should win over classes at every breakpoint after all, or container queries should rank elsewhere: the
  order changes in `cascade.ts` alone, and the agreement test keeps compiler and origin rules together.
- Browsers' scroll-driven animations (`ScrollTimeline`, `ViewTimeline`) are everywhere SHADE supports: `scrollProgress`
  can hand them the work, with the same model.
- Islands re-render their marked elements often enough that restarting the runtime is awkward: bind clicks and hovers by
  delegation from the document.
- An animation library turns out to be worth its size: ask first.

- WCAG 2.2 AA becomes SHADE's commitment: its new criteria (focus not obscured, target size, 2.4.11 and 2.5.8) join the
  errors where the checker can see them.
- A client or Dimitri asks for a stricter house mode: a per-site option could turn warnings back into errors, without
  changing the table.
- A rule is needed that the tree or the styles can't show today (non-text contrast, a placeholder's contrast, motion):
  add it to `RULES` with its severity and a test.
- Conditions become comparable (an If's condition and another's are known opposites): `exclusive` can take them, so
  fewer pages need an Else.
