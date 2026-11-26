# 0014 — Pages are a typed node tree; expressions are data, never code

**Status: Accepted** (21 October 2026). Built. Consolidates the old records 0060 (the typed node tree), old 0058
(core keeps the node tree; components are data) and old 0061 (expressions as a typed tree, as old 0063 and old 0064
amended it), with what still holds of old 0013 (loops over data sources), old 0052 point 2, old 0014 (islands as a
node type), old 0041 (blocks as data) and the website editor plan's security rules 1, 2 and 6 and steps B1 and B2.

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
([0015](0015-styles-and-interactions.md)), the rendering core resolves it
([0017](0017-frontends-and-the-rendering-core.md)), the accessibility checker walks it
([0016](0016-accessibility-blocks-only-wcag-failures.md)), the editor changes it
([0013](0013-website-editing-is-an-official-plugin.md)), and the website plugin keeps it in a json field it checks itself
(point 8).

What changed from the old records:
- Old 0060's expression placeholder (`{ expr }`) and its deferral of island actions were replaced by old 0061 (schema
  version 2). This record states version 2 only.
- Old 0061 compiled client islands with `compileTemplate`. Old 0063 changed that: the islands' runtime interprets them
  in the browser with `evaluate`; `compileTemplate` stays for writing a tree out as code.
- Old 0052 point 2 kept a blocks field, a block registry and a block view for the old editors. The block system is gone
  (editor plan C9): a page's content is a tree of elements, text and components, and the old blocks came back as
  starter components ([0013](0013-website-editing-is-an-official-plugin.md)).
- Old 0058 converted `pages.content` once with a migration, while nothing was live. The pages tables then moved to the
  website plugin, with that test. Its rule is kept below, its test rows are not.
- **Names** (the glossary is shade-docs `content/1.start/3.glossary.md`): a person who works in the admin is a team
  member ("the editor" here is the website editor); a visitor who signed in is a user, and the scope name `visitor` in
  a server island holds the user's projection; a plugin's routes for users are user routes (the tree's lookup of them
  keeps the name `visitorRoutes`, as "visitor" still means anyone on a frontend); the content API; the user API
  (`/api/v1/user/*`).

## Decision
### The tree (`@shadestack/tree`)
1. **A framework-free package, `@shadestack/tree`** (`packages/tree`). Its dependencies are zod and
   `@shadestack/expressions` (a workspace package with no dependencies of its own). It knows nothing of core, the
   database or a framework, so the renderers, the editor and core all use it.
2. **Eight node types**, the first seven matching what a developer writes in code one to one:
   - `element`: an allow-listed HTML tag, allow-listed attributes, style class ids
     ([0015](0015-styles-and-interactions.md)) and children;
   - `text`: plain text, escaped when rendered;
   - `component`: an instance of a component, its properties set and its slots filled (`slots`, Puck's model);
   - `if`: a condition with a `then` and an `else` branch;
   - `each`: a loop with an explicit item name, an optional index name and a key, over a data source written in the tree
     (`{ source: 'collection:posts', parameters }`, [0005](0005-collections-fields-languages-and-media.md)) or over what
     a binding gives: a list (`entry.products`) or a source (`props.feed`, a component's `source` property);
   - `slot`: where an instance's content goes, only in a component's own tree;
   - `island`: a part rendered per visitor on the server (`server`) or hydrated in the browser with state (`client`).
     Only inside a server island may a binding read the signed-in user (`visitor` in scope), and only inside a client
     island its state: a client island's content reaches the browser as it is, so it never reads the user. Islands don't
     nest, and don't stand where only some tags or only text may (a list, a table row, a select). Personal content still
     renders on the server, in server islands only ([0017](0017-frontends-and-the-rendering-core.md));
   - `embed`: raw HTML (editor plan rule 1), behind a separate permission (`validateTree`'s `embeds`). Refused when the
     stored string holds `<script`, an `on…=` attribute, a `javascript:`/`vbscript:` URL (also with a tab or newline
     in the scheme, or written with character references such as `&#x61;`) or `srcdoc`; at most 20,000 characters;
     sanitised by every renderer. It stands only where flow content may, outside links, buttons and forms.

   A stored tree is `{ version, nodes }`. Every node has an id unique in its tree. The shapes are strict, so a key that
   isn't part of a node is refused rather than carried along. Every node may carry **locks** (editor plan rule 4, C6):
   `structure` (not moved, removed or duplicated, its lists unchanged), `properties` (fields by the dotted names
   `diffTrees` reports: `tag`, `attributes.href`, `props.title`, `value`) and `styles`. The tree checks their shape and
   that each locked field exists on the node; the website plugin's check enforces them when saving (point 9,
   [0022](0022-what-each-editor-role-may-change.md)). The `styles` lock covers a node's `classes`, its local styles and
   its interactions ([0015](0015-styles-and-interactions.md)). Styles and interactions stay outside the tree, keyed by
   tree id and node id ([0015](0015-styles-and-interactions.md)). SHADE's
   widgets are named by a reserved id with a colon (`shade:<name>`) that no library, plugin or code component can use
   ([0017](0017-frontends-and-the-rendering-core.md)).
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
   [0017](0017-frontends-and-the-rendering-core.md)). These last two were widenings by old 0063, not new nodes. An `img`
   takes `sizes`, and `@shadestack/tree/html` exports the allow-list alone (no schemas), for the browser.
4. **Text per language** ([0005](0005-collections-fields-languages-and-media.md)): a text, and every translatable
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
     ([0005](0005-collections-fields-languages-and-media.md) point 6). The URL rules live in `@shadestack/expressions`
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
     `MAX_LOAD_INTERACTION_MS`, [0015](0015-styles-and-interactions.md));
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
   field check (its `changes`, `server/changes.ts`; [0012](0012-drafts-schedules-reviews-and-releases.md)): core
   shows what the plugin describes and never reads a tree itself.

### The plugin keeping the site checks its trees
8. **A tree is a json field's value** ([0005](0005-collections-fields-languages-and-media.md) point 6a): one `jsonb`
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
     ([0022](0022-what-each-editor-role-may-change.md)). A publish puts a version someone saved, so it isn't compared.
   - Interactions: the entry's own `action` interactions an island's `playInteraction` may play
     ([0015](0015-styles-and-interactions.md)), at every save and publish. A new entry has none.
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
    ([0011](0011-visitors-routes-and-groups.md) point 8).
13. **Components are data.** A component is a stored node tree with typed properties in the website plugin's library
    ([0013](0013-website-editing-is-an-official-plugin.md)), so SHADE's renderers need no code per component and stay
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
      ([0017](0017-frontends-and-the-rendering-core.md)).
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
      ([0010](0010-services-shade-gives-plugins.md)), and `validateTree` has no `forms` option or `findPublishedForms`.)
    - `searchSite`: searches the site's index for what an expression gives and puts the results (title, address,
      excerpt) in a list state of `searchResult` items, which starts empty;
    - `callRoute`: a plugin's user or public route through `callUserRoute` ([0011](0011-visitors-routes-and-groups.md)),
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
      condition holds, for at most `MAX_REPEAT_MS` (two minutes) from the first; with `realtime` too (`live` in trees stored before [0049](0049-what-belongs-in-core.md) point 9.1, read as it), also as soon as SHADE
      says the answer changed ([0010](0010-services-shade-gives-plugins.md));
    - `playInteraction` (an `action` interaction of the entry's own, point 9, [0015](0015-styles-and-interactions.md));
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
    a number a `range` (`{ min, max }`), which styles read (0015 points 2 and 3, 0017 point 8): such a state is never kept,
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

## Threat model
Attackers: a team member with fewer rights than the page needs, a compromised team member's account, the AI tools
writing what a prompt injection asked for, a plugin's code, anyone who can write the database directly or call the API
with a crafted tree, and data (an entry, a plugin's answer, a user's projection) shaped to trip the interpreter.

| Threat | Defence | Proven by |
| --- | --- | --- |
| Script injection into the page (stored XSS) through tags and attributes | No `script`, `style`, `iframe`, `svg` or `object`; no `on*`, `style`, `srcdoc`, `formaction`; URLs through scheme allow-lists, whitespace and backslashes refused | `packages/tree/test/validate.test.ts`: "refuses tags that are not on the allow-list", "refuses every on* attribute, in any case, on any tag", "refuses attributes a tag does not take, style and srcdoc included", "refuses URL attributes with a refused scheme, on every URL attribute"; `packages/tree/test/urls.test.ts`: "refuses script and data schemes, whatever their case", "refuses the tricks browsers undo: whitespace and control characters inside, backslashes, protocol-relative" |
| Script through the raw HTML embed | A separate permission; a first check on the stored string (`<script`, `on…=`, script URLs also with a tab, newline or character references, `srcdoc`); the renderers' sanitiser ([0017](0017-frontends-and-the-rendering-core.md)) | `packages/tree/test/validate.rules.test.ts`: "are refused without the permission to embed, and accepted with it", "refuse scripts in the stored HTML, with the permission too", "refuse script URLs with a tab, LF or CR in the scheme, or written with character references", "stand only where flow content may, outside links, buttons and forms"; `packages/tree/test/nodes.test.ts`: "refuse scripts, event handler attributes, script URLs and srcdoc in the stored HTML, whatever their case" |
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
| A stored tree that skipped validation (written into the database past the gate) | Publishing runs the website plugin's content check on the version being published again; the renderers sanitise embeds and check every URL when rendering ([0017](0017-frontends-and-the-rendering-core.md)) | `plugins/website/test/server/trees.test.ts`: "saves elements and text in the site's languages, and publishes the tree as it was checked" |
| A component, plugin or code component taking the name of one of SHADE's widgets | Widgets are named with a colon (`shade:<name>`) that no library, plugin or code component can use | `packages/tree/test/nodes.test.ts`: "name SHADE's widgets with a colon no library, plugin or code component can use (decision 0017)" |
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

Not covered here: who may lift a lock ([0022](0022-what-each-editor-role-may-change.md)), what a renderer outputs
(the rendering core's conformance suite, [0017](0017-frontends-and-the-rendering-core.md)), styles and interactions
([0015](0015-styles-and-interactions.md)). A trusted plugin's user route still does what its code does
([0011](0011-visitors-routes-and-groups.md)).

## Consequences
- `@shadestack/tree` depends on `@shadestack/expressions`; both are published with SHADE. No outside dependency was
  added. Core uses neither since 7 November 2026: the website plugin does
  ([0013](0013-website-editing-is-an-official-plugin.md) point 14), and plugins that give it starter components build
  them with its SDK (`@shadestack/plugin-website/sdk`), taking it as an optional peer (point 13 there). The tree also
  carries the canvas protocol (`@shadestack/tree/canvas`, [0021](0021-editing-over-the-real-frontend.md)).
- Core's services and admin API give the website plugin's json fields as node trees (`getEntry(…).data.content`, a
  version's `content`), and so do what is built on them: the admin routes and the website plugin's `website_get_page`. Plugins that read
  content through the SDK read a node tree.
- The column's default is the empty tree at the current schema version; a later version raises it with a migration.
- Bindings, conditions and loops are only data in the tree; the rendering core evaluates them with `evaluate` on the
  server and its islands' runtime runs actions in the browser ([0017](0017-frontends-and-the-rendering-core.md)).
- The editor's `fx` bar parses with `parseFormula`, checks as it is typed, underlines with the spans, and offers
  `FUNCTIONS`' signatures for autocomplete. The website plugin builds a `TypeEnvironment` from the collection's
  fields, the site's settings, the page, the user's projection and the data sources (point 10), and one from a
  component's properties with `propertyTypes`.
- The website plugin computes a library component's nesting part with `describeComponent` and keeps it with the
  component (again when it changes, and the instances using it are checked again); a code component declares it.
- Data source parameters are checked for shape in the tree; whether a source exists and takes them is the website
  plugin's check, against core's registry, when the tree is saved (point 10).
- Converting stored data in place, as old 0058 did once while nothing was live, needs its own answer once instances are
  live ([0002](0002-an-instance-anywhere-docker-runs.md)).

## Revisit when
- A tag or attribute is needed that the allow-list refuses: add it to `html.ts` with its content rule, never by
  loosening the checks.
- A function is needed that the registry lacks: add it to `functions.ts` with its checks on types and values, pure and
  without a pattern language, never a way to call something by name.
- Editors need list literals, dates computed from now, or arithmetic on money: each is a new node or function, with a
  schema version if stored trees change.
- Storing trees as JSON stops being enough (multiplayer editing, very large pages): a normalised form can come in as a
  schema version with a migration.

## History
- 20 October 2026: written, consolidating old 0060, old 0058 and old 0061 with parts of old 0013, 0014, 0041 and 0052.
- 21 October 2026: accepted; names revised to the glossary's.
- 22 October 2026: the visitor API became the user API; a `callRoute` action goes through `callUserRoute`.
- 28 October 2026: pages are built from HTML elements (editor plan C3: the field kind `tree`); bindings, If / Else and
  Each checked against the entry, the site and the data sources (C4a); islands, the visitor in server islands and
  client island actions (C4b); component instances from the owner's library (C5a); embeds behind the owner's action and
  a component's `source` property (C5b); `sendForm` (removed in batch E3a), `searchSite` and `page` (C5c).
- 29 October 2026: locks and roles enforced on save (C6); `playInteraction` through the owner's interactions (C7);
  blocks removed (C9): the blocks field, the block registry, the block view and the block operations; typed route
  answers, answer state and kept state.
- 30 October 2026: `callRoute` sends a form, `idempotent` and `repeat`; `page.language`; dates in route answers.
- 31 October 2026: the `account` action and password fields.
- 7 November 2026: video, audio, sources and tracks from the media library (the `media` attribute kind), posters as
  images (point 5); the `copyText` action (point 15).
- 7 November 2026: point 8 names the json field, which runs a plugin's check where the tree field runs
  `validateTree`; the trees move onto it next.
- 7 November 2026 (the website editor's engine moves out of core, step 2): points 8 to 10: trees are json fields the
  website plugin checks (`website:tree`), with the components, embeds, roles, interactions and media types its check
  brings; core's tree field and the manifest parts `treeComponents`, `treeEmbeds`, `treeRoles` and `treeInteractions`
  are gone.
- 7 November 2026 (the website editor's engine moves out of core, step 7): core no longer depends on the tree; the
  binding types and the builders are the website plugin's SDK, which plugins giving starters take as an optional peer;
  the canvas protocol is `@shadestack/tree/canvas`.
- 13 November 2026: statuses and paths checked against the code.
- 18 November 2026: `sendForm` and the `forms` option of `validateTree` are removed with core's forms; a form is sent with `callRoute` and a `form`, to the forms plugin's route (points 5, 12 and 13; batch E3a).
- 18 November 2026: a form control's `name` may be bound (Dimitri, batch E3a): key-shaped and never a property of the page or a form when rendered, else left out; the forms plugin's Form starter names its controls by field key, and its save check refuses the same names (point 5's clobbering rule and its threat row).
- 26 November 2026: a text state's fixed `options` and a number's `range`, for styles; never kept; a first value and a literal `setState` inside them (point 15).
