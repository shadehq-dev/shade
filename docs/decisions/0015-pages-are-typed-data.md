# 0015 — Pages are typed data: the node tree, styles, interactions and the accessibility check

**Status: Accepted** (points accepted from 21 October 2026; renumbered 26 November 2026). Built, except a conformance fixture holding the renderers to a page's static set of interaction trees (point 31) and the checker reading the interactions to warn about content that starts hidden (Threat model). How it is built: the frontend kit's packages (`shade-frontend`: `packages/tree`, `expressions`, `styles`, `interactions`, `render` and `a11y`) and the website plugin (`shade-plugin-website`); core's side of the json field in `shade/modules/content/fields/README.md` and `shade/modules/content/entries/README.md`. Changes: [history](history/0015.md).

## Context
The visual editor replaced the block editor. Its pages are the free HTML tree that makes Oxygen, Bricks, Webflow and
Webstudio feel developer-grade (plain elements nested freely, a tag per element, attributes, a link around any part,
components with slots, and data, loops and conditions in the tree), styled with real CSS (classes, controls 1:1 to
properties, states, variables with light and dark modes, a breakpoint cascade, indicators of where a value comes from).
The editor plan's research (shade-workspace: `plans/website-editor-plan-2026-10-18.md`) found the builders weakest
exactly there: code that runs from fields (Oxygen's code blocks for restricted editors, Bricks' exploited
CVE-2024-25600, the sandbox problems of Retool, Builder.io and Plasmic); content hidden instead of removed (Bubble
leaked data that way); formats that can't be migrated (Oxygen 6 can't open Oxygen 4 sites); typed CSS that can load
files, close the `<style>` element or (in old browsers) run script; no container queries; declarative interactions
(Webflow with GSAP, Framer) that ignore reduced motion and the keyboard, on libraries larger than everything else a
static SHADE page loads; and accessibility audits that skip components (Webflow's four checks) or semantic HTML (Figma
Sites), with hover styled but focus rarely asked for and colours that read in one mode only.

So the editor plan's rules hold: no code in the database (rule 1), conditions remove content rather than hide it
(rule 2), and a versioned schema with a migration for every change (rule 6). SHADE's commitment is WCAG 2.1 AA
([0017](0017-privacy-and-the-european-market.md)); the European Accessibility Act applies to e-commerce and consumer
services, and most clients are European. Every browser SHADE supports has the Web Animations API, individual transform
properties and `IntersectionObserver`. Everything reads the tree: styles and interactions attach to its nodes, the
rendering core resolves it ([0016](0016-frontends-and-the-rendering-core.md)), the checker walks it, the editor changes
it ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)) and the website plugin keeps it in a json field it checks
(point 8). "Visitor" means anyone on a frontend, so a server island's `visitor` (a signed-in user's projection) and the
tree's `visitorRoutes` (user routes) keep the word.

## What it decides
### The tree (`@shadestack/tree`)
1. **A framework-free package**, depending on zod and `@shadestack/expressions` (no dependencies of its own) only, and
   knowing nothing of core, the database or a framework, so renderers, the editor and the website plugin share it. Core
   uses neither since 7 November 2026: the website plugin does ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)
   point 31), and plugins giving starter components build them with its SDK (`@shadestack/plugin-website/sdk`, an
   optional peer). The tree carries the canvas protocol (`@shadestack/tree/canvas`, [website:0002](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0002-editing-over-the-real-frontend.md)).
2. **Eight node types**, the first seven matching what a developer writes one to one:
   - `element`: an allow-listed tag, allow-listed attributes, style class ids and children; `text`: plain text, escaped;
   - `component`: an instance, its properties set and its `slots` filled (Puck's model); `slot`: where an instance's
     content goes, only in a component's own tree;
   - `if` (a `then` and an `else`); `each`: a loop with an explicit item name, an optional index name and a key, over a
     data source written in the tree (`{ source: 'collection:posts', parameters }`, [0008](0008-content.md)) or what a
     binding gives (a list, `entry.products`, or a source, a component's `source` property);
   - `island`: rendered per visitor on the server (`server`) or hydrated in the browser with state (`client`). Only a
     server island's bindings read the signed-in user (`visitor`), only a client island's its state, and a client
     island never reads the user, since its content reaches the browser as it is. Islands don't nest, nor stand where
     only some tags or text may (a list, a table row, a select). Personal content renders on the server, in server
     islands only ([0016](0016-frontends-and-the-rendering-core.md));
   - `embed`: raw HTML (rule 1) behind its own permission (`validateTree`'s `embeds`); refused when it holds `<script`,
     an `on…=` attribute, a `javascript:` or `vbscript:` URL (also with a tab or newline in the scheme, or in character
     references such as `&#x61;`) or `srcdoc`; at most 20,000 characters; sanitised by every renderer; only where flow
     content may, outside links, buttons and forms.

   A stored tree is `{ version, nodes }`, every node id unique in it, the shapes strict (an unknown key is refused). Any
   node may carry **locks** (rule 4): `structure` (not moved, removed or duplicated, its lists unchanged), `properties`
   (by `diffTrees`' dotted names: `tag`, `attributes.href`, `props.title`, `value`) and `styles` (its classes, local
   styles and interactions). The tree checks their shape and that each locked field exists; the website plugin enforces
   them on save (point 9, [website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)). Styles and interactions stay outside the tree, keyed by tree id
   and node id. SHADE's widgets are `shade:<name>`, a colon no library, plugin or code component can use
   ([0016](0016-frontends-and-the-rendering-core.md)).
3. **Values are a literal or a binding**, both tagged (`{ kind: 'literal', value }`, `{ kind: 'binding', expression }`),
   so a literal is never read as a binding. The tree decides where a binding may stand, the type expected and the names
   in scope: `entry`, `site`, `page` (its own language and its languages), `visitor` (server islands), `props` (a
   component's tree), `state` (client islands, typed), `event` (an event's actions) and each enclosing Each's item and
   index. Without an expression checker every binding is refused. The value types include `source` (counted as a
   `list`, so a component's `source` feeds an Each in its tree), `key` (text or a number), `data` (a route call's
   field), `content` (text, a URL or rich text), and `link` and `image`, which a URL place also takes (resolved and
   checked when rendered). An `img` takes `sizes`; `@shadestack/tree/html` exports the allow-list alone, for the
   browser. Bindings are only data: the rendering core evaluates them on the server, the islands' runtime in the browser.
4. **Text per language** ([0008](0008-content.md)): a text and every translatable attribute or property is
   `{ [language]: string }`. Saving requires the default language's text and refuses languages the site lacks.
5. **`validateTree` is the gate before a tree is stored**, run by the API on every save:
   - allowed tags (no `script`, `style`, `iframe`, `svg`, `object`, `template` and the like) and attributes per tag;
     never `on*`, `style`, `srcdoc`, `formaction`, a form's `action` or `data-shade-*` (renderers' only);
   - URLs through a scheme allow-list: links http, https, mailto, tel; `cite` http, https; audio, video, sources and
     tracks https; relative forms everywhere. Whitespace, control characters and backslashes are refused, so browsers
     can't undo the check; `javascript:`, `vbscript:`, `data:`, `file:`, `blob:`, `filesystem:` and `about:` never pass
     (`NEVER_SCHEMES`). An image's `src` and a video's `poster` are a media library image (`{ mediaId }`) or an address
     on the site, never another host; a video's, audio's, source's and track's `src` a media library file of its type
     (the `media` kind: video, audio, either, WebVTT) or the site or https. The renderer writes the file's address (no
     `srcset`) and leaves out a wrong type, which the website plugin refuses on save ([0008](0008-content.md) point 6).
     The URL rules live in `@shadestack/expressions` (`urls.ts`), re-exported;
   - no id or form name that clobbers the DOM (a property of Document, HTMLFormElement or Window: `submit`, `action`,
     `cookie`, `location`, `elements`, `length`, `name`…); names are literal, except an `input`'s, `select`'s or
     `textarea`'s (Dimitri, 18 November 2026), written only when key-shaped and none of those properties, else left
     out and reported (`isBoundNameAllowed`);
   - no name that is an `Object.prototype` member (or `prototype`); every lookup by a tree's name reads own keys;
   - the HTML content rules, so a browser builds exactly the tree given: no interactive element inside another,
     phrasing only where phrasing may stand, lists, tables (rows only in `thead`, `tbody`, `tfoot`), description lists
     (`dt`/`dd` in a `div` only directly in a `dl`) and selects holding only their own children, nothing in void
     elements;
   - instances against their component's interface (properties, slots, allowed components, variants), **seen through
     both ways**: an instance counts as the tag it renders as, with the interactive content, islands and embeds it
     holds (a card holding a link can't stand in a link, one holding a form or an embed not in a form, one holding an
     island not in an island), and slot content is checked where the slot stands (no link in a link component's slot). `describeComponent` computes this from a component's
     tree; the website plugin keeps it with the component, again when it changes, checking its instances again (a code
     component declares it). Without the components every instance is refused;
   - size and depth limits on the raw input before parsing (5,000 nodes and 64 levels by default, `maxNodes`,
     `maxDepth`, with room for one expression on top), no `__proto__` keys, and at most 50,000 expression parts a tree
     (`maxExpressionParts`), past which it is refused once and nothing more is checked;
   - events and actions in client islands (point 15), and at most five seconds played by one `load`
     (`MAX_LOAD_INTERACTION_MS`, point 33);
   - password fields only in a form of a client island, with no events of their own; such a form goes only to the
     account action (point 15), never to a route call.

   The tree operations share the nesting rules (`nesting.ts`), so what the editor offers and the API accepts can't drift.
6. **The schema is versioned** (`SCHEMA_VERSION`, now 2): every format change raises it with a migration from the version
   before, and `readTree` migrates any earlier version and validates. A fixture of every version must keep reading, and a
   test fails on a raise without a migration. Version 2 stores the expression AST: the migration from 1 parses every
   `{ expr }` with the formula grammar and stops with its reason when one doesn't parse or isn't exactly
   `{ expr: '<formula>' }`, instead of guessing. A field's default is the empty tree at the current version. Converting
   stored data in place (as old 0058 did once, while nothing was live) needs its own answer once instances are live
   ([0004](0004-an-instance.md)).
7. **Tree operations** (insert, move, remove, duplicate, update) are immutable and share untouched subtrees, for undo and
   redo, the editor's patches and the AI tools. Each untrusted node passes the raw size check before its schema reads
   it, an insert, move or duplicate past the limits is refused (`too-large`), and every walk is iterative. **`diffTrees`**
   reports nodes added, removed, moved and changed, down to the attribute, property and language. Reviews, AI changes
   and the version history compare through the website plugin's field check (its `changes`, `server/changes.ts`;
   [0008](0008-content.md)): core shows what the plugin describes and never reads a tree.

### The plugin keeping the site checks its trees
8. **A tree is a json field's value** ([0008](0008-content.md) point 6a): one `jsonb` value holding every language, checked
   by the plugin's own field check (`{ kind: 'json', check: 'website:tree' }` for the pages, headers and footers). Core
   runs it on create, save, restore and publish (the precheck and again in the transaction), so every route goes
   through it, and stores what it gives back; core's services, the admin API, `website_get_page` and the content API
   (`PublishedPage.tree`) give the tree as saved. The check migrates and validates (`readTree`) with the site's
   languages and point 9's lookups, and refuses media of a type its place doesn't take (an image for an image's `src`, a
   video's `poster` and a component's image property; a video, audio or WebVTT file where the attribute takes one;
   core takes a file of any type and checks only that it exists); run twice on a publish, it does nothing slow (the
   accessibility check stays the publish check's). A stored value is read with
   `asNodeTree` and `isNodeTree`; core's `findEntryLinks` and `findMediaReferences` (`shade/modules/content/fields/references.ts`) scan
   stored JSON. Core has no tree field.
9. **What the check holds a tree to**, from the plugin's own data; what it can't look up is refused:
   - components: its library's, against properties, slots and variants on save and publish; a component's own tree is
     checked as one (`kind: 'component'`, its properties as `props`) and may not hold itself;
   - embeds: adding or changing one needs `website.embeds.manage`; without it an entry saves with its embeds unchanged
     (by node id and HTML, against the stored version), and a publish takes the embeds its version was saved with;
   - roles: whoever holds neither `website.pages.design` nor `website.pages.build` is a content editor; a create, save
     or restore is compared with the stored version (`editProblems` in `rights.ts`, on `diffTrees`): content editors
     change literal texts, attributes and properties, builders also place, move and remove instances, both held to the
     locks ([website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)). A publish puts a saved version, so it isn't compared;
   - interactions: the entry's own `action` interactions an island's `playInteraction` may play, at every save and
     publish (none for a new entry).
10. **Bindings, loops and island actions are checked when saved**, by the plugin's check (`server/bindings.ts`), through
    lookups that are not about trees:
    - a `TypeEnvironment` (`treeTypes`, `fieldsExpressionType`, `sourceItemType`) from the entry's own fields (in an
      item template, the item it is shown for; the check reads the entry's other values; files, relations and json
      fields are not read), the site (name, address), the page
      (`page.language`; `page.languages`: code, name in that language, address, whether it is the page's own) and each
      source's items (fields, `id`, their page's `path`). In a server island `visitor` is `VISITOR_EXPRESSION_TYPE`:
      `signedIn` (`visitorValue`, `{ signedIn: false }` for nobody) and the allow-listed `name` and `email`, nothing
      else. `lang` and `hreflang` may be bound, checked as language codes when rendered;
    - Each nodes over a source and a component's `source` property (`ComponentProperty.source`, the one source it takes, whose item
      fields its tree reads) against core's registry (`findDataSource`, `dataSourceParameterIssues`): the source exists
      and takes those settings; the tree itself checks only the parameters' shape;
    - route calls against the plugins that are on (`visitorRoutes`, `findVisitorRoute`: a `user` or `public` route with
      its answer's type, point 12);
    - media of the type each place takes (`findMediaTypes`).

    The editor's `fx` bar and data picker use the same types (the plugin's `/data`; a component's from `propertyTypes`):
    the bar parses with `parseFormula`, checks as it is typed, underlines with the spans and completes from `FUNCTIONS`.
11. **A published page gives a frontend** its tree as saved, its own field values for `entry` (`PublishedPage.entry`,
    `bindableValues`) and the components it uses (`PublishedPage.components`); the canvas may preview one component
    alone (`PublishedPage.component`, `resolvePage`'s `component`). A frontend fetches the items of the sources a tree
    loops over (`pageSources`) before it renders.
12. **Typed route answers.** A user or public route may say what it answers (`PluginRoute.answer`: objects, lists, text,
    URLs, numbers, on/off, dates and times (`z.iso.date()`, `z.iso.datetime()`, typed `date`), each maybe nothing); SHADE sends only
    what fits. Route calls go to the user API (`userApiBase`, the page's `shade-user-api`), and plugins' public routes
    take credentialed calls from the site's origin ([0009](0009-signing-in.md) point 18).
13. **Components are data**: stored trees with typed properties in the website plugin's library
    ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)), so renderers need no code per component and stay in
    SHADE's repository, released with it. The escape hatch is **code components**, registered in a frontend's
    repository with typed properties, through git and review (rule 1). The old blocks came back as starter components, which an admin adds to the library.

### Expressions (`@shadestack/expressions`)
14. **An expression is a small typed tree, stored as JSON**, in a package with no dependencies.
    - **Seven node types**: `literal` (text, number, true, false, null), `path` (`entry.title`), `member` (fields of
      what a call or ternary gives), `unary` (`!`, `-`), `binary` (`==` `!=` `<` `<=` `>` `>=` `&&` `||` `??` `+` `-`
      `*` `/` `%`), `conditional` (a ternary) and `call` (an approved function).
    - `readExpression` checks untrusted input against strict, canonical shapes, refuses every name reaching a prototype,
      and limits 256 parts, 32 levels, 1,000 characters a text, 8 fields a path, 8 arguments a call. It is iterative;
      everything that reads an expression runs it first.
    - **Types and a checker**: text, number, on/off, date (ISO 8601), money (`{ amount, currency }`), URL, rich text,
      link, image, nothing, a value that may be nothing, a list, a record, a data source.
      `checkExpression(expression, scope, expected)`: no text where a toggle is expected, `+` never joins text and a
      number, `&&` on/off only (no truthiness), a maybe-nothing needs `??` where something must be decided. Each issue
      points at its part (`args.0.left`), in plain English, with a fix where it can ("did you mean title?").
    - **The approved functions**, the only calls, pure and checked twice (number and types when saved, `arity` and
      values when run): `formatDate` (short, medium, long, full, datetime, time), `formatNumber`, `formatMoney`,
      `translate` (the page's locale, the site's time zone and texts); `lower`, `upper`, `trim`, `slice`, `includes`,
      `startsWith`, `replace` (plain text, never a pattern); `length`, `first`, `last`, `slice`, `join`, `includes`,
      `isEmpty` on lists; `min`,
      `max`, `round`, `floor`, `ceil`, `abs`. The registry is a `Map`.
    - **One interpreter on one runtime**: `evaluate(expression, values, runtime)` calls the runtime
      (`createRuntime({ locale, timeZone, translations })`, frozen, without a prototype) for every read, operator and
      function. Reads take own properties of plain records only (never a function, class instance, Date or other
      prototype). Errors are `ExpressionError`s with a code and the part's path, never a silent fallback (nothing where
      a value is needed, a division by zero, a missing translation, a text over 100,000 characters), and nothing else
      comes out. Dates are strict (no month 13, 30 February or 24:00); two with a time compare by moment, `==` and `!=`
      included; one that isn't a real moment is an error. `replace`, `join`, `upper` and `lower` check the result limit.
    - **URLs pass the scheme allow-list** three times: written in a tree, when saved; texts known when saved
      (`knownUrlProblem`: a literal, a ternary's or `??`'s literal branch, a literal start such as `'javascript:' + x`,
      joined literals), more than 64 refused (`MAX_KNOWN_URLS`, `TOO_MANY_URLS`), never checked in part, an empty one
      refused; and at run time through the runtime's `url(value, schemes)` (the URL, null, or a throw), which renderers
      call for every URL place ([0016](0016-frontends-and-the-rendering-core.md)). Escaping alone never makes one safe.
    - **Compilers to template code**, for writing a tree out as code: `compileExpression` writes JavaScript calling the
      same runtime (`fx_.path('entry', entry, 'title')`), compared with the interpreter on a thousand random expressions
      and fuzzed under traps; text literals escaped to `\uXXXX` but letters, digits and spaces. `compileTemplate` puts
      code only where Astro, JSX, Vue or Svelte escape it, wraps every URL attribute (`URL_ATTRIBUTES`: `href` with the
      links' schemes, `cite` the web's, `src`, `action`, `poster` and the other fetched ones https only, or the place's
      `schemes`) in `fx_.url(…)`, and refuses `on*`, `style`, `srcdoc`, `formaction`, `srcset`, `imagesrcset` and
      `http-equiv`. JavaScript reserved words, `event` and a few globals can't be loop names. Client islands are never
      compiled: they arrive as data and are interpreted with `evaluate`, since compiling them would need `eval`.
    - **The formula bar's grammar**: `parseFormula` reads a small JavaScript-like syntax (no assignment, brackets,
      regular expressions or templates) into the AST with every part's span; `printFormula` writes the fewest
      parentheses; they round-trip. Syntax errors say where and why (`use == to compare`, `read list items with
      first(…)`); nesting is limited (2,000 parentheses refused, never a stack overflow).
    - `createExpressionChecker(environment)` is what `validateTree` takes: it types `entry`, `site`, `page`, `visitor`,
      `props`, a client island's `state` (a list's items from `items`) and each loop's item and index, maps each place
      to what it accepts (`EXPECTED`: a text shows nothing for an empty value, a condition must decide, a key is text or
      a number, a route call's field is plain data), types each loop's item once (linear in the tree), and reads nothing untyped.
15. **Events and actions in client islands.** An element inside one may answer `events` (`click`, `submit`, `change`,
    `input`, `keydown` narrowed to a key, `load`), each a list of actions run in order:
    - `setState` (to an expression of exactly the state's type: never nothing, a list's items of its type, never a data
      source; it may read
      `event.value` and `event.checked`), `toggleState` (on/off only);
    - `navigate` (the link scheme allow-list: a literal, or a binding never nothing, known texts checked when saved and
      the result with `url` before going);
    - `submitForm` (a form of the island, by id). `sendForm` is gone with core's forms (18 November 2026): a form is sent
      with `callRoute` and its `form` to the forms plugin's route ([0013](0013-capabilities-shade-gives-plugins.md));
    - `searchSite`: the site's index for an expression, its results (title, address, excerpt) in a list state of
      `searchResult` items, which starts empty;
    - `callRoute`: a plugin's user or public route through `callUserRoute` ([0009](0009-signing-in.md)), its path of
      letters, digits, `-` and `_` segments only, so it can't leave the plugin's routes, with checked `query` and `body`; the dispatcher's session, origin and
      rate checks still decide. The answer goes in an `answer` state of that route (`result`), typed by its declared
      answer; how it went in a text state (`status`: `sending`, `done`, `refused`, `busy`, `failed`), and with a status a
      call that goes wrong stops the next actions unreported. `form` (`true` or a form's id; POST, PUT, PATCH) sends the
      form's controls by name, `website`, `elapsedMs` and a ticked `consent` box's label, `body` on top; an invalid form
      isn't sent (`refused`). `idempotent` (not GET) sends an `Idempotency-Key` kept until a call of it is done, so trying again never orders twice.
      `repeat` (GET only, `{ every, while }`, 2 to 60 seconds) calls again while the condition holds, for at most two
      minutes (`MAX_REPEAT_MS`); with `realtime` too (`live` in trees stored before [0002](0002-what-belongs-in-core.md)
      point 9.1, read as it), also as soon as SHADE says the answer changed ([0013](0013-capabilities-shade-gives-plugins.md));
    - `playInteraction` (an `action` interaction of the entry's own, point 9);
    - `copyText`: an expression's value on the clipboard, `copied` or `failed` in an optional text state, a refusal
      stopping the rest; on a gesture only, never `load`;
    - `account`: fixed steps on SHADE's account routes (`ACCOUNT_STEPS`: `session`, `signIn`, `signUp`, `signOut`,
      `forgotPassword`, `resetPassword`, `confirm`, `deleteAccount`, `downloadData`), how each went in a text state
      (`ACCOUNT_STATUSES`), who is signed in in an `account` state (`name`, `email`; nothing while no one is) only it changes, and a form's
      fields by fixed names (`ACCOUNT_FIELDS`; `fullName`, as a control named `name` clobbers its form). A form holding a
      password is written `method="post"`, and the runtime empties a step's password fields after it runs.

    Text, number and on/off state may be `kept` in the browser (local storage, `shade.kept.<name>`): an island starts
    from what was kept and tells the page's other islands with a kept state of that name and type (a cart's id). An
    answer state starts as nothing and changes only by its route. A text state may have fixed `options` (2–16
    lower-case names) and a number a `range` (`{ min, max }`), which styles read (points 17 and 18, 0016 point 8): never
    kept, starting inside them, a literal `setState` outside refused at save (a computed one at run time).

    An action that fails stops the rest and is reported. Events are refused outside client islands and on elements that
    don't answer them (clicks and keys only on buttons, links, summaries and form controls), in `validateTree` and the
    operations; actions naming state, routes (`visitorRoutes`) or interactions (`interactions`) that aren't there are
    refused, and without those lookups every route call and interaction. `load` takes only `LOAD_ACTIONS` (`setState`,
    `toggleState`, `playInteraction`, a GET route call, `searchSite`, the account's `session`): no redirect, form sent,
    or POST, PUT, PATCH or DELETE the visitor didn't start. A page that must send something when it opens asks first.

### Styles (`@shadestack/styles`)
16. **A framework-free package with no dependencies**, knowing nothing of core, the database, a framework or the tree's
    code (it reads class and node ids as strings in the tree's patterns). Styles are kept apart from the tree, keyed by
    class id and node id, as Webstudio keeps style sources apart from instances.
17. **The model** (`StyleSheet`, version 1):
    - **classes**: an id (what elements carry) and a name (the editor's, never written to CSS); their list order is
      their cascade order;
    - **local styles**: a node's own, **by tree id, then node id**, after every class. The tree id is the record's the
      plugin keeps a tree for: a page, a header or footer (`part-<id>`), a component (`component-<name>`; `TREE_ID`
      takes no `:`, component names at most 54 characters). Keyed by node id alone, a copied or imported page, a fixture
      or a node given another page's id on purpose would pick up that page's styles;
    - **rules**, one context each: the base or one condition (a breakpoint, a container query, a visitor's setting, a
      feature test, or in a client island its state being one of its options, `island: { state, is }`, written
      `:where([data-shade-state~="<state>:<is>"])` before the selector, so specificity stays the same); no state or `hover`, `focus`, `focus-visible`,
      `active`, `checked`, `disabled`, and (experimental) `selected`, `expanded` and `current`, which hold while the
      element's `aria-selected` or `aria-expanded` is `true` or its `aria-current` is set (a widget's tab, an open
      menu's button, the link to the page shown); the element or `::before`, `::after`, `::placeholder`, `::marker`.
      **The only selectors**. A widget's inner elements take classes only through the parts it names (0016 point 8);
    - **variables**: colour, size, font, radius, shadow and number, in collections with modes (`light`, `dark`; the first
      the default), each the custom property `--<name>`, referring to another of a type it takes, never in a loop;
    - **breakpoints** desktop-first (`max-width`, widest first) or mobile-first (`min-width`, narrowest first); a new
      site starts mobile-first, tablet from 768 and desktop from 992 (`emptyStyleSheet`); a stored sheet keeps its base,
      which switches only while no rule is set at a breakpoint (saving refuses it otherwise);
    - **container queries**: a class marked a container (`inline-size` or `size`), a query a width range of it;
    - **visitors' settings** (`media`): `forced-colors` (`active`) and `reduced-motion` (`reduce`), each only in the form
      that asks for the setting;
    - **feature tests** (`supports: { property, value, not? }`): an allow-listed property that takes no text and a typed
      value (never a variable or image), written through `valueCss`; no `or`, `and`, `selector()` or free text. **A rule
      has one condition at most**: a reduced-motion style for phones is written as the phone's look, since settings rank
      after every breakpoint (point 21); combining would multiply the contexts for no use we have;
    - **fluid values**: a size from a minimum to a maximum over a viewport range (375–1440 by default), as `clamp()`.
18. **No free text reaches CSS.** Every value is typed (`values.ts`: lengths, numbers, angles, times, hex colours,
    keywords, `var()`, fluid sizes, font stacks, shadows, images, linear and radial gradients, grid tracks, placements
    and areas, ratios, filters, clip shapes, a pseudo-element's `content`), and each property comes from an
    **allow-list** (`properties.ts`) with its kinds, units, keywords, ranges and variable types. So:
    - no at-rule, custom property or vendor hack is a property; a prefixed name is written only for an allow-listed
      property whose entry names it (`css`: the text outline);
    - no `url()` but a media library image (resolved when compiling and checked again; http allowed, as its address comes
      from SHADE's configuration) or a site path with no dot segment, plain or `%2e`, and no escaped `/` or `\`;
    - no `expression()`, `behavior` or `-moz-binding`; no escape or character closing a string, declaration, block or
      `<style>`: keywords from lists, font names of letters, digits, spaces, dashes and underscores (quoted), `content`
      (only on `::before` and `::after`) hex-escaped but letters, digits and spaces;
    - values CSS would drop are refused, so the origin rules never call one the winner: `fr` or a keyword repeated by
      `auto-fill`/`auto-fit`, `fr` as a `minmax()` minimum, `none` in a list, a position with two keywords on one axis or
      a vertical one first, a `var()` coming to a value the property doesn't take in some mode.

    Beyond the first set, typed: `overflow-x`/`-y`; `grid-template-areas` (rows of equal length, names of lowercase
    letters, digits and dashes, never a CSS keyword, each a rectangle, `.` empty) and `grid-area`; `column-count` (`auto`,
    1–12), `column-width`, `column-rule-*`; `scroll-snap-type` (`none`, `x`, `y` or `both`, alone or with `mandatory` or `proximity`), `scroll-snap-align`, `scroll-padding-*` and
    `scroll-margin-*` (lengths only, negative allowed: an anchor under a sticky bar); `text-shadow` (no spread or inset, a shadow variable's value held to that too);
    `transform-origin`; `filter` and `backdrop-filter` (1–8 functions: `blur` in px, rem or em; `brightness`,
    `contrast`, `saturate` 0–10; `grayscale`, `invert`, `opacity`, `sepia` 0–1; `hue-rotate`; `drop-shadow`);
    `mix-blend-mode` (its sixteen keywords); `clip-path` (`inset()` with rounded corners, `circle()`, `ellipse()` with
    radii (a length, `closest-side` or `farthest-side`) and a centre, `polygon()` of 3–24 points; every length a length
    or a percentage); `text-wrap`, `text-underline-offset`, `text-decoration-thickness`; and a number from the
    client island around (`{ kind: 'state-number', state, min, max, rest, unit? }`, a number state with a `range`),
    written `clamp(<min>,var(--shade-value-<state>,<rest>),<max>)` times its `unit`, its ends and rest in range and the
    rest between, shown before and outside the island, never on a whole-number property or in a feature test, read by
    the checker at its lowest end. **Experimental** until a second, different use adopts them (names and ranges may
    change in a minor version; the MCP tools say so):
    - a text outline beside `color`: `text-stroke-width` (0–8px, or a size variable that comes to that) and
      `text-stroke-color` (a colour or variable), inherited, written `-webkit-text-stroke-*`, the only form browsers
      support (WHATWG compatibility standard); the checker reads transparent text by its outline (point 38);
    - 3D: `perspective` (`none`, 0–10000 without a percentage, or a size variable), `perspective-origin`,
      `transform-style`, `backface-visibility`; `rotate` about one axis (`x`, `y`, `z`) and `translate` with a depth
      (-10000 to 10000, no percentage or `calc()`);
    - a mask: `mask-image` (`none` or a gradient, never an image, so no `url()` or `data:` reaches it; a media library image
      as a mask waits for a first use) and `mask-size`, `-position`, `-repeat` as their
      `background-*` twins, written unprefixed (Safari 15.4, Chromium 120); text under one may warn (`text-masked`);
    - a radial gradient's centre following the pointer (`position: 'pointer'`, a `rest` `{ x, y }` in percent, the
      middle by default), in `background-image` and `mask-image`, written `at var(--shade-pointer-x,<x>%)
      var(--shade-pointer-y,<y>%)` (point 32), so with no script, on touch and under reduced motion it rests; a `rest`
      without `'pointer'` is refused; saving styles doesn't look at the trees, but publishing refuses one on a node no `pointer` interaction follows, nor one
      around it, in the page or its components (`untrackedPointers`).

    `transform` is not listed: `rotate`, `scale`, `translate` and `transform-origin` cover it. Only longhands, but two
    overlaps CSS has (`overflow` with its axes, `grid-area` with `grid-column`/`grid-row`), where the narrower comes later
    and wins. Looping keyframe animations are not styles: the interactions (points 27–34) run motion, with point 30's
    limits. `validateStyles` is the gate before storing: it reads its input once into a plain JSON copy, checks and gives
    back that copy (what isn't JSON is refused), and lists at most 200 issues (then how many more), quoting at most 40
    characters of a key.
19. **SHADE keeps two prefixes.** No class id starts with `shade-` or `site-`, and no variable name with `shade-`, in any
    case (`RESERVED_CLASS_PREFIXES`, `names.ts`). Renderers, widgets and the editor keep theirs under `shade-`
    (`shade-consent`, a skip link, an overlay) and `site-` stays the site's own, so no style can hide or restyle them.
    The tree may name such classes; styles never define them.
20. **The compiler** (`compileStyles`) validates again and writes **one ordered, minified CSS file** at publish: the
    variables, then the rules in cascade order, consecutive rules under one query sharing a block; the same styles always
    give the same bytes. Collections a frontend writes itself (`omitCollections`: the theme's) are checked and referred
    to but not written.
    - **It writes what was checked, never the caller's object**, so a getter or Proxy can't show the checks a safe
      keyword and the writer `red}*{display:none}`.
    - **Modes**: each collection's default on `:root`; the others' values under `prefers-color-scheme` when no mode is
      picked; under `[data-shade-mode=…]` every value that differs, the default's included, so a mode works on `<html>`
      or any element inside another; each mode's block also declares every variable referring to one in it, directly or
      through others, since `var()` resolves where it is declared.
    - **Typed colours**: every colour variable is registered before `:root` as
      `@property --<name>{syntax:"\3c color\3e ";inherits:true;initial-value:<hex>}` at its default mode's colour
      (`themeToCss` the theme's likewise), `<` and `>` hex-escaped. So `transition-property` takes colour variables by
      name (up to 16 items), and what a variable draws in a gradient, mask or filter fades when the mode switches; a
      browser test reads a transition paused halfway.
    - **The last check** (`cssProblem`) refuses what the compiler never writes: a `<`; an at-rule but `@media`,
      `@container`, a colour's `@property` exactly as above and `@supports` (one allow-listed property, parentheses
      closing inside); `expression(`; a `url()` but a quoted safe address; a backslash but a hex escape; a `!`;
      unbalanced braces; a block outside its grammar (heads `:root`, a mode's, a class's or local styles' with a listed
      state in `:where()` and a listed pseudo-element, an island's state in `:where()` first; no at-rule in another, no
      custom property outside the variables' blocks, no property off the list); and SHADE's prefixes (no `shade-` or
      `site-` class head, no `--shade-` declared or read but `var(--shade-pointer-x,<n>%)`, `var(--shade-pointer-y,<n>%)`
      and `var(--shade-value-<name>,<n>)`, point 18). Its strings may hold a `.`. A failure throws, as it can only be a
      bug, and whatever publishes reports it to the error log ([0018](0018-errors-alerts-and-security-testing.md)).
    - **Holding settings** (`holding`), for an editor's canvas only: the named settings' rules written without `@media`,
      as if they held; a site's CSS never holds one. A canvas can't show forced colours' system colours; the panel says so.
21. **The cascade is the order** (`cascade.ts`). Every selector has one specificity (one class or attribute; a state in
    `:where()`; a pseudo-element), so order alone decides:
    1. states outermost: none, then hover, focus, focus-visible, active, checked, selected, expanded, current, disabled
       (a hover colour set at the base still shows on a phone whose own colour is set without a state; a selected tab
       keeps its look under the pointer);
    2. conditions: the base, the breakpoints in cascade order, the container queries, then the visitors' settings
       (forced colours, then reduced motion) and the feature tests at one rank (of two that hold, the later wins), then an
       island's states;
    3. sources: the classes in their listed order, then local styles.

    The classes' order on an element doesn't matter. **Local styles win over classes within the same state and condition
    only** (a class's tablet value beats a node's own base value at the tablet, as in Webstudio and hand-written CSS; the
    editor sets the node's own tablet value to win there), one specificity level, reported by the origin rules (`class`).
    **Several states hold at once** as the browser matches them (`:focus-visible` with `:focus`, `:active` with
    `:hover`); the later wins.
22. **Where values come from** (`originOf`, `originsOf`): for an element (classes, tree id, node id), a property and what
    is edited (a class or local styles, a breakpoint or container query, a state, a pseudo-element), the winning value and
    its relation: `here`, `breakpoint`, `container`, `condition` (a setting or test that holds), `state`, `class`, `local`
    or `none` (with whether it is inherited; inheritance is only flagged, `inherits`). Without a context the edited state
    and what it implies hold (`IMPLIED_STATES`: `focus-visible` previews `focus`, `active` `hover`; a keyboard press is
    `['focus', 'active']`). It says when the edited rule loses, lists every applying value in order and follows variables
    in every mode. It reads the cascade through the compiler's functions, and a test reads the compiled CSS as a browser
    does for every element (the same node id in another tree too), state set, breakpoint, container width and property
    of a sample site, desktop-first and mobile-first.
23. **Rendering**: an element's `class` holds its ids as they are (selectors escape a leading digit, `\32 col`, and `-`
    as `\2d `, hex only). A node with local styles gets `data-s="<tree hook>:<node id>"` (`localStyleKey`; `treeHook`, a
    short hash of the tree id, stable across publishes; two trees of one sheet with one hook are refused); only renderers
    write it, since the tree refuses `data-s` and every `data-shade-*` attribute. A published page names those nodes (`localStyles`); in edit mode every
    element carries its key, so unsaved local styles apply. An instance's classes and local styles, and its variant's
    classes, render on its component's top elements, as the checker reads them; a component's nodes are styled alike in
    every instance. A page picks a mode with `data-shade-mode` on `<html>` or any element. The render package's tests
    check that the styles and the tree agree on ids and the renderers' attributes; neither imports core.
24. **The theme is the default variables** (`themeVariables`, `themeStyleSheet`): a collection `theme` of one mode keeping
    every custom property's name and value (`--color-primary`, `--font-body`, `--text-lg`, `--space-4`, `--radius`,
    `--container`), its large text steps fluid with `themeToCssVariables`' `clamp()`. The theme's CSS
    (`themeToCssVariables`, `themeToCss`, `fontFacesCss`, `theme.ts`) is this package's; the theme, its schema and
    `DEFAULT_THEME` are the website plugin's ([website:0001](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0001-website-editing-is-an-official-plugin.md) point 5), so neither core nor the styles carry one. A test
    compares the variables with the theme's CSS for two themes and every corner of the schema's ranges. `themeWarnings`
    says what doesn't carry over: font families the styles can't name (dropped, `sans-serif` when none is left) and web
    fonts, whose `@font-face` stays the theme's until the website plugin owns fonts. The default variables are the
    published theme on the site (`/styles.css`) and the theme's draft in the editor (Theme screen, visual editor, canvas).
    Starter components and SHADE's widgets never hard-code colours, fonts or spacing.
25. **Accessibility helpers** (`contrast.ts`): the contrast of two colours as WCAG 2.2 defines it, see-through colours
    composited, variables resolved in every mode, and the thresholds for text, large text, AAA and non-text parts.
26. **Storing and the panel**: the website plugin stores the sheet, runs `validateStyles` on save and `compileStyles` once
    at publish into a static file (nothing per request), and removes orphaned local styles
    ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)). Styles and interactions add no plugin capability, so nothing
    new reaches the consent screen ([0011](0011-trusted-and-untrusted-plugins.md)).
    - A component's own nodes' local styles live under `component-<name>` and go with it.
    - A starter component brings its elements' own styles (on the theme's variables) and its variants' classes named
      after it (`hero-split`); a class the styles already have is kept. As own styles beat classes, a variant's change is
      never in the outer element's own styles: the usual look is a default variant's class (`hero-centered`).
    - The Site styles screen manages the base, breakpoints, container queries and collections; removing what is used is
      refused, listing where (validation refuses a sheet naming a breakpoint, container query or variable it lacks
      anyway). The theme's collection is changed on the Theme screen. Renaming a variable rewrites every
      reference to it.
    - A node's `styles` lock: only a designer changes a locked node's local styles ([website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)).
    - The style panel styles the selected element: a bare element's own styles, or a class picked (every element with
      it); classes are made by typing a name (never under `shade-` or `site-`), renamed and taken off there. A change goes
      to the screen previewed, the state and pseudo-element, or a condition picked instead (a container query, high
      contrast, reduced motion, a feature test); the dot beside each control is `originsOf`'s kind. The editor compiles
      the unsaved sheet and sends the canvas its CSS ([website:0002](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0002-editing-over-the-real-frontend.md)). Adding a property is adding it to the allow-list,
      never loosening a check.

### Interactions (`@shadestack/interactions`)
27. **A framework-free package**, depending on the tree and the styles for validation and nothing outside. Its runtime
    (`@shadestack/interactions/runtime`) imports only the page's JSON format (`page-format.ts`) and the styles' property
    writer (`@shadestack/styles/write`), which import nothing.
28. **The model** (`SiteInteractions`, version 1): interactions **by tree id**, each naming nodes of its own tree:
    - `id`, unique in its tree, and an optional `label`;
    - **`trigger`**: `load`; `hover` (pointer over or focus inside, so the keyboard gets it; leaving plays it back);
      `click` (`toggle`: a second click plays back); `inView` from a `threshold` (`once`, default true; otherwise leaving
      plays back); `scrollProgress` between a `start` and an `end` of the page's scroll or a node's way through the
      viewport; `action`, played only by `playInteraction`; `pointer` over a node (`leave`: `stay` or `rest`), which
      plays nothing and has only `id`, `label`, trigger and `scope`;
    - **`targets`**: 1–16 element nodes of the tree;
    - **`animation`**: `keyframes` with one timing, or a `timeline` of up to 16 steps, each with its own targets, start
      (`at`), keyframes and timing. A keyframe animates opacity, `translateX`, `translateY`, `translateZ` (no
      percentage), `scale`, one turn of `rotate`, `rotateX` or `rotateY` (one axis a keyframe; the 3D parts
      experimental), `blur`, and `color` or `backgroundColor` through colour variables only. A timing has a duration, a
      delay, an easing from `EASINGS` (the CSS keywords and five cubic curves), 1–10 iterations or `infinite` (a spinner,
      a marquee, a pulsing badge; points 30 and 32) and a direction (`normal`, `alternate`);
    - **`scope`**: the base and the breakpoints it plays at, each meaning the widths where it applies;
    - **`reducedMotion`**: nothing animates over time. `opacity` (the default) keeps opacity and colour, drops movement
      and blur and goes straight to the end; `end` goes to the whole end state; `skip` plays nothing. No choice ignores
      the visitor's setting; keyframes it leaves out leave the others' offsets.
29. **No free text**: values typed as the styles' (`LengthValue`, `AngleValue`, `TimeValue`, `NumberValue`, `VarValue`)
    with their units and ranges; no CSS string, free easing, `cubic-bezier()`, hex colour or key outside a keyframe's
    twelve.
30. **`validateTreeInteractions(treeId, interactions, options)` is the gate**, on save, against the site's validated trees
    and styles, giving back the plain copy it checked; a tree at a time, never a site's as one document.
    - Raw size and depth first, no `__proto__`, one JSON copy, strict shapes; at most 5,000 trees, 64 interactions a
      tree, 16 targets, 16 steps, 8 keyframes, 200 issues and 320,000 values (`MAX_VALUES`).
    - Names: tree ids as `TREE_ID`, interaction ids as `InteractionId`, never `Object.prototype`'s members, unique.
    - References, deny by default: without trees every interaction is refused, without styles every scope and colour.
      Triggers and targets are **elements** of the tree. A click trigger is **already interactive** (a button, a summary,
      a link with an `href`, an input of type button, submit, reset, checkbox or radio), never a `div` or what a
      `tabindex` makes focusable (WCAG 2.1.1), stricter than the tree's `EVENT_TAGS.click`. Colours are the styles'
      variables (never `shade-`), breakpoints the styles'. One `pointer` interaction a tree, never inside an Each.
    - **Time**: a timeline runs at most 20 seconds, and **five when no visitor starts it** (`load`, `inView`, `action`;
      WCAG 2.2.2). A repeating step takes at least 350 ms each time.
    - **Endless runs** only on `hover` (cancelled when pointer and focus leave, back to the styles) or, for what starts
      by itself, when **the same tree** has the pause control `shade:pause-motion` ([0016](0016-frontends-and-the-rendering-core.md)) where it always
      renders: at the top or inside plain elements, never in an If, an Each, an island, a slot, or a `details`, `dialog`
      or `hidden` element (`hasPauseControl`). The tree's own, since the trees a page shows with it change later.
      Without one it is refused ("add "Pause animations" to this page (Add element → Interactive)"), on `click` and
      `scrollProgress` always. The other steps still end within 20 seconds; flashes are counted through the first minute
      (`ENDLESS_COUNTED_MS`). An endless `action` may be played by a click, never by `load`.
    - **No flashing** (WCAG 2.3.1, `flashes.ts`): no eight changes of what one node shows start within a second. What a
      node shows counts together (opacity, colour, background colour and movement that hides it, as opacity 0:
      `HIDING`, a scale of 0.1 or less, a blur of 8px or 0.5rem or more, a translate of its own size, the screen's, or
      1000px), with its animated ancestors'. A change is a stretch only rising or falling, from one colour to another, or
      between shown and hidden; keyframes that keep going one way are one change; jumps count; every step of a timeline
      adds its changes, and movement that doesn't hide a node isn't counted; changes within 8 ms of a group's first (`FOLD_MS`) are one, two of one part
      of one node always two. Times come from step starts, iterations, direction, computed offsets (missing ones spread
      evenly, as CSS does) and the easing curve itself (which may crowd keyframes, and for the `-back` easings adds turns). Interactions count apart, but a tree's `load` ones together; for what follows the scroll, eight changes at
      all are too many. This refuses some sequences WCAG's luminance and area thresholds would pass.
31. **The page's JSON** (`pageInteractions(interactions, treeIds, styles)`, `page.ts`): the interactions of the trees a
    page can render, defaults filled, times in milliseconds and scopes as width bands drawn with the very media queries
    the styles compile, so both agree at every width; **null for a page without interactions, which loads no runtime**.
    `treeIds` is the static set worked out at publish (the page's tree and every component tree it can render whatever
    its Ifs show), never one visitor's, so the JSON and cached HTML never differ per visitor. `serializePageInteractions`
    escapes `<`, `>`, `&`, U+2028 and U+2029 for `<script type="application/json" id="shade-interactions">`. No code is
    generated. Renderers alone write `data-shade-interaction="<tree id>:<node id>"` (`interactionAttribute`) on
    `interactionNodes` (every element in edit mode); a component's nodes by its tree id, so in every instance.
32. **One small runtime**, plain TypeScript on the Web Animations API, no animation library:
    - it reads the JSON again (`readPageInteractions`: strict keys, strings from lists or narrow patterns, finite numbers
      in range, offsets in order, five seconds for what starts by itself unless endless), refusing a stale or edited copy
      before binding anything;
    - it binds triggers to marked elements and finds targets **nearest the triggering element** (the same card, the same
      instance), else every one on the page; a component's interaction joining two of its root nodes so reaches every
      instance sharing their parent (a component that needs this wraps them in one element);
    - a timeline's steps end together (`endDelay`); `fill: both`, so an `inView` entrance shows its first keyframe until
      seen (without script the content just shows), and while it holds its end its values beat the styles' on those
      properties, as an inline animation does;
    - **`inView`** counts `threshold` of the element **or of the screen when it is taller**, looks again on scroll once
      a frame, and counts a zero-height element in view while its top is on the screen;
    - **`prefers-reduced-motion` is read every time something plays**; a run built before a change is built again;
    - **endless motion** plays only on a page with a `shade-pause-motion` element (`no-pause-control` otherwise) and never
      under reduced motion, whatever `reducedMotion` says (turning it on stops one, turning it off starts it as its
      trigger says); `pause(paused)` holds every endless animation (later ones too) and finishes the others at their
      end, so nothing is left half faded, and resuming lets the held ones go on; `bootPageInteractions` follows the control's `shade:motion` event, and the visitor's kept choice
      (`shade-motion` in storage) holds the next page's endless motion;
    - **runs never pile up**: a run takes only the elements another animates; seeking never takes them back, playing
      again does; runs of elements gone from the page are dropped;
    - a scoped interaction plays only at its widths (`matchMedia`) and is cancelled when the page leaves them;
    - **the pointer**: over a `pointer` node it writes `--shade-pointer-x` and `-y` (percent of the box, two decimals,
      0–100) for a mouse or pen, at most once a frame (`createPropertyWriter`, the one writer of custom properties a
      later runtime reuses); touch and the keyboard change nothing; nothing under reduced motion; taken off when reduced
      motion turns on, the width leaves the scope, the pointer leaves with `leave: 'rest'`, and on `stop()`;
    - **clicks**: `click` only, on already interactive elements (which Enter and Space click); never a `tabindex`, role
      or key handler; a click trigger on anything else is reported;
    - **`play(id, { tree, from })`**, for `playInteraction`, plays an `action` interaction from the element whose action
      ran and resolves when it finishes; it **rejects, never throws** (`InteractionError`: `unknown`, `ambiguous`,
      `not-playable`);
    - **`stop()`** removes every listener, observer, media query listener and frame and cancels every animation; a start
      failing part way undoes what it bound, reports it (`start`) and gives a runtime that does nothing; an animation the
      browser refuses is reported (`animation`), never thrown from a listener;
    - what it can't do goes through `reportError` as a site error, with interaction ids and tag names only, never a
      visitor's data ([0018](0018-errors-alerts-and-security-testing.md)).
33. **`interactionLookup(site, treeId)`** is `validateTree`'s `interactions`: `playInteraction` names only the tree's
    `action` interactions, each within five seconds (`{ duration }`), and one `load` plays at most five seconds in all;
    given only true or false, a `load` plays one interaction at most (a plain boolean still accepted, so earlier callers
    keep working). **`interactionReferences(site, treeId, tree)`** lists interactions naming nodes a saved tree lost.
34. **The website plugin and the renderers**:
    - **Storing**: a page's interactions by its id, a header's or footer's under `part-<id>`, a component's under
      `component-<name>` (`website_page_interactions`, `website_part_interactions`, `website_component_interactions`;
      `server/interactions.ts`), checked on save against the tree and the styles (`PUT
      /api/packages/website/interactions/<tree id>`, `{ interactions, tree?, baseVersionId? }`): the editor sends its draft
      tree and saves them before the page, so an island may play one the same save adds; a save based on a replaced
      version is refused with CONFLICT and stores nothing. It takes `website.styles.update` and, for a page, header or
      footer, `website.pages.design` with its collection's update action, or for a component
      `website.components.manage`. Only a designer changes interactions, so the `styles` lock covers them ([website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)).
    - **Keeping in step**: a page's or part's save drops interactions naming nodes no version it shows has
      (`shownNodeIds`: working, published, waiting), so a new node given a removed id never picks one up and a draft never
      takes motion off the live site; a component's update drops those its tree lost; deleting removes them. Saving
      styles that remove a breakpoint or colour variable in use is refused (`missingStyles`); a page published meanwhile
      leaves out a breakpoint that is gone (`widthBands`).
    - **Publishing** keeps what `pageInteractions` makes of the page's and its components' (`website_published_interactions`,
      without what `interactionReferences` lists), carried as `interactions` (a preview's from the draft); a header's
      or footer's likewise.
    - **Rendering**: renderers mark the nodes (`resolvePage`'s `interactionNodes`), write the JSON and start the runtime
      (`bootPageInteractions`) after their islands hydrate (Astro from the JSON script; Next, Nuxt and SvelteKit as
      data); when an island replaces marked elements the runtime binds the new ones and lets the old go (`rebind`), and
      plays what `playInteraction` asks. Their conformance suite checks the markers ([0016](0016-frontends-and-the-rendering-core.md)).
    - **The editor**: the Motion tab adds an interaction from a preset (fade in, slide up, slide in, grow, spin, blur in),
      edits trigger, targets (picked in the structure panel), states, timing, screens and reduced motion, and previews it
      on the canvas (`play`). Timelines of several steps are the API's and the MCP tools'.
    - **Copying**: a copied page takes its interactions and local styles under the copy's id (its own tree id, so it
      starts without them otherwise). Copied nodes (duplicated, pasted or copied by the MCP tools, in one tree or
      another) take their own styles and the interactions whose every node is among them, under new ids (`<id>-copy`,
      then `-copy-2`…); an `action` one only when a copied node plays it, renamed in the copies' `playInteraction`; one
      naming a node left behind stays with the original. Both need the right to change them.

### The accessibility check (`@shadestack/a11y`)
35. **A framework-free package**, depending on the tree and the styles only, so the editor (to show issues as a team
    member works) and the publish check (to decide) both use it. It is published with SHADE.
36. **`checkAccessibility(input)` gives `{ errors, warnings }`**, from the page as it will be published: its tree
    (`{ id, tree }`, the id its local styles are keyed by), the layout (parts before and after, whether it wraps the page
    in `<main>`), the component library by name, the styles, the site's languages and the page's colours.
    - A library entry is **exactly one of** a library component (`tree` with its tree id, property defaults, `variants`,
      `defaultVariant`) or a **code component** (`code: true`, from the frontend's registry, never inferred; let through
      with a `code-component-unchecked` warning); neither or both is `component-missing`.
    - **SHADE's widgets** ([0016](0016-frontends-and-the-rendering-core.md)) are known: their markup and ARIA trusted,
      what the page puts in their slots checked, a labelled `shade:icon` a name; an unknown `shade:` name is
      `component-missing`.
    - **Errors block publishing** (`canPublish`); warnings are shown and never block.
    - Every issue has its rule, severity, a plain English message saying how to fix it, the node and the tree holding it
      (`treeId`, `nodeId`, `component`) and the instances it is reached through (`instances`, outermost first); a
      contrast or focus issue its mode, breakpoint or container query, state and (contrast) the ratio and ratio needed; an
      issue of one language's page, the language.
    - The same issue is listed once with `occurrences`, in document order, at most 200 errors and 200 warnings
      (`maxIssues`), the last saying how many more; errors past the cap still block. Messages quote a team member's text
      on one line, cut at 40 characters, as plain text.
37. **It checks the rendered page** (`render.ts`), reaching where Webflow stops:
    - **inside components**: an instance is replaced by its component's tree, its slot content where the slots are (or
      their fallback), `props.<name>` from the instance, the default or an outer instance through any depth, its classes
      and local styles on the top elements; slot content stays the outer tree's node. A property unset with no default is
      **known to be unset** (it renders nothing: a button showing `props.label` is empty, a bound `alt` is no alt); one
      set to an unset one takes the inner default; an attribute that comes to nothing is left out. A **variant** is
      checked as it renders (its classes and defaults, the instance's or the default one); one the library doesn't
      describe is refused (`component-variant`); a code component's is left to its frontend;
    - **through every branch**: an If keeps both branches and an Each its items and `empty` branch, each with its
      choice, so every branch is checked and the rules know what can show together (`exclusive`: one If's two branches,
      or items and `empty`, never meet, unless that If is inside a list) and what repeats. An If whose condition is known
      (a literal, a property the instance sets) keeps only its branch. Two Ifs are never taken to exclude each other:
      content shown in one place or another goes in one If and its Else;
    - a binding it can't resolve (an entry's field, the visitor, `props.link.href`) is taken to show something;
    - **bounded**: 50,000 rendered nodes and four times as many steps (every node read is one, also one rendering
      nothing), 16 nested components, 512 levels; past them `too-large`, quickly.
38. **The rules**, each in `RULES` (`rules.ts`) with its severity, the one table. **An error is a WCAG 2.1 AA failure the
    checker can see, or a page it can't read; everything else is a warning**, shown on its node, never blocking. Asked on
    19 October 2026, Dimitri chose the client's freedom ("while the choices a client makes are questionable we should
    still allow them"), with real WCAG failures still blocking (old 0072); so the editor shows warnings as prominently as
    errors. Adding a rule is adding it to `RULES` with its severity and a test; a severity is one line there, and
    `check.test.ts` pins the errors. Warnings carry the same messages, nodes and instances as errors.
    - **Errors**: `image-alt` (alt text, or `alt=""` for decorative; none, or one bound to an unset property, is never
      decorative; 1.1.1); `link-name`, `link-empty`, `button-name`, `button-empty` (links with `href`, buttons,
      summaries, input buttons and an `a` that answers a click have a name (text, an image's alt, `aria-label`,
      `aria-labelledby`'s first element that can show with it, `title`; a submit or reset button the browser's), per
      language and branch; 2.4.4, 4.1.2); `form-label` (inputs, selects and text areas labelled around, by `for`, or by
      `aria-label`, `aria-labelledby` or `title`, never a placeholder; 1.3.1, 3.3.2, 4.1.2); `aria-hidden-focus` (4.1.2);
      `heading-empty` (in every language and branch; 1.3.1, 2.4.6); `control-keyboard` (what answers a click or key is a
      button or a link with `href`; 2.1.1 F42, 4.1.2 F59; the tree has no `role`); `duplicate-id` (unique across layout,
      page, components and list items; 4.1.2, 1.3.1); `id-reference` (`aria-labelledby`, `aria-describedby`, `for`,
      `headers` and `list` name an id that can show with them; 1.3.1, 4.1.2); `contrast` (4.5:1, large text 3:1, also an
      input button's and a filled field's, in every mode, at the base, every breakpoint and container query, under
      reduced motion and each feature test, not under forced colours, on hover and keyboard focus; a gradient at its
      worst point; over an image, the colour below it; 1.4.3); `text-outline-thin` (fully transparent text has an
      outline of 2px or more, checked by its colour; thinner only on decoration, `aria-hidden` on or around it with every
      word shown in a text elsewhere that can show with it; 1.4.3); `focus-removed` (no style takes the outline away
      (`outline-style: none`, width 0, a transparent colour, in any mode or through a variable) without a focus style
      showing something else, at any breakpoint, with or without hover; 2.4.7); and `input`, `too-large`,
      `component-missing`, `component-cycle`, `component-variant`, `internal`, `truncated` (fails closed, point 40).
    - **Warnings**: `heading-one` (one `h1`, layout and components counted, none repeating with a list); `heading-order`
      (levels down one at a time across components and branches; the first any level); `heading-missing`; `nav-label`,
      `nav-label-unique` (with several `nav`s, each labelled, differently; ARIA11); `main-one`, `main-missing` (the
      layout's counted); `nesting` (the nesting rules again on the rendered page, when a component changed after the page
      was saved or a slot is filled; 4.1.1 is always met by HTML, and `validateTree` still refuses on save);
      `summary-first`, `legend-first`, `caption-first` (first in every branch, once); `details-summary`,
      `fieldset-legend`; `contrast-unresolved` (a colour it can't compute, or page colours not resolving in every mode);
      `contrast-unknown` (text over an image whose colour below passes); `text-masked` (under a mask with a fully
      transparent stop in some mode; nothing on `aria-hidden` text); `focus-style` (a hover style without a visible
      change on focus or focus-visible; it passes 2.4.7 while the focus ring stays; a hover inside a link or button
      counts as theirs); `image-alt-language`, `image-alt-text` (decorative in one language only; an alt naming the
      file); `lang-fallback`, `lang-mismatch` (fallback text marked with its language; no `lang` contradicting a
      translated text); `media-captions` (a video's captions track), `embed-unchecked`, `code-component-unchecked`.
39. **Contrast comes from the styles** (`styling.ts`), through their own cascade (`cascadeOrder`, `ruleApplies`):
    - for each text: the colour set nearest above it; its background (the first opaque going up, see-through ones
      composited, the page's below; `currentcolor` the text's own colour); its size and weight (the browser's heading
      sizes and bold where unset; a fluid size at its smallest; one not in pixels as normal text, the stricter case);
    - colours per mode through the styles' helpers; container queries' styles only inside a container of their class;
    - a **gradient** as the colours it shows: stops placed as CSS does, points between each two (eight, four where
      see-through), a zero-width stop showing nothing, the worst counting; past 256 colours of a layer times those below,
      unresolved without compositing, and compositing stops at 256 distinct colours;
    - text over a **background image** against the colour below it, with a warning to check the image by hand;
    - reduced motion and each feature test a condition that may hold, each alone; forced colours left out of contrast
      (system colours replace the site's) and counted by the focus checks;
    - the page's colours: the theme's `color-text` and `color-background` when the styles have them, else black on white,
      or what the caller passes (a hex colour or a colour variable);
    - linear: each element once per condition and state, inheriting its parent's result, rules indexed by class and
      local style, texts sharing their nearest element's result; keyboard focus recomputes that element, and its inside
      only when focus changes something inherited; disabled controls and hidden text are exempt;
    - **focus** compares each focusable element with and without focus, per condition and mode, counting only what
      shows: a colour differing by 16 of 255 in a channel (about 6 %), an outline with a style, width and colour, a shadow
      with a colour and size, a border with a style, an underline coming or going, a gradient showing a colour that
      wasn't behind; a transparent outline, an unchanged colour, a see-through gradient or a default text decoration
      (`solid`, `auto`) shows nothing; declarations compared as values, whatever their keys' order.
40. **It fails closed** on what it can't read: a tree that isn't one (read through `migrateTree` and the strict schema,
    into a copy), a tag or attribute off the allow-lists, styles failing `validateStyles` (whose copy it reads), page
    colours that aren't colours, languages that aren't codes, a component the library lacks (own keys only), an entry
    neither a tree nor marked code, one containing itself, an undescribed variant, a page past the limits. An exception
    in a rule is an `internal` error; it never throws for what it is given. An uncomputable colour is a
    `contrast-unresolved` warning, never a silent pass.
41. **The publish check decides, off the request path, with a time budget.** The editor's run (a Web Worker after typing
    stops, never the main thread) is advisory, and a report it sends is never trusted. The website plugin runs it on the
    server whichever route publishes a page, header or footer ([0012](0012-the-plugin-sdk-and-how-plugins-connect.md)):
    - with the stored page, the published header and footer it shows (ids and landmarks count across them; a header or
      footer alone around an empty page), the library (trees, tree ids, defaults, variants; code components `code: true`
      from the frontend's registry), the styles and the languages;
    - after the page's content check (`website:tree`) against the library as it is now, which refuses first and checks
      attribute values the checker doesn't repeat; a draft the editor sends is read against the library first;
    - in a worker thread (`node:worker_threads`, no dependency; never the `worker` container role of [0004](0004-an-instance.md)) as the
      plugin's thread task `accessibility` ([0013](0013-capabilities-shade-gives-plugins.md) point 21), with a 30-second
      budget, at most two at once per API process (`THREAD_TASKS_AT_ONCE`), each with memory limits, waiting counting
      against the budget;
    - as a precheck before the publish's transaction, holding no pooled connection or row lock;
    - publishing only when `errors` is empty. A run past the budget, a failed thread or an `internal` error don't publish
      and go to the error log ([0018](0018-errors-alerts-and-security-testing.md)), never with the page's content.
      Warnings are kept beside the page and never stop or delay it; a publish from the visual editor with warnings opens
      its Accessibility panel under "Published, with accessibility warnings", each selecting its element, from the check
      on the saved tree just published (a header's or footer's alone).

    The worst cases within the limits take under a second in the tests (a library built to multiply, 20,000 references
    to one id, 45,000 texts under 8 breakpoints, 32 container queries and 2,000 classes); the thread and budget stay.
42. **The renderers' contract** is pinned as fixtures (`packages/render/src/conformance/renderer-contract.json`, exported
    as `@shadestack/render/renderer-contract.json`): an instance's classes on every top element of its component (after
    the element's own, an inner instance's before an outer one's), slot content without them and a fallback with them,
    the island's wrapper without classes, an attribute bound to an unset property left out (an empty `alt` stays), a
    text bound to one rendering nothing, a property set to an unset one taking the default, a known If showing one
    branch, and the layout's `<main>`. A component's tree id defaults to its name (dots as dashes). The checker's
    `contract.test.ts` and every renderer's conformance suite ([0016](0016-frontends-and-the-rendering-core.md)) hold to
    the same file (`contractFixtures` in `fixtures.ts`, all but the layout's `<main>`, the site's); a case whose HTML
    rightly differs gives `rendererHtml` (SHADE's `<shade-island>` wrapper, point 43's `alt=""`).
43. **Images without alt text** are written by the rendering core with `alt=""` and reported, never left out: the page
    keeps its image and a screen reader never reads a file name. `image-alt` stops such a page at publish.
44. **SHADE's own screens and site are checked in the browser** against WCAG 2.1 A and AA with axe
    (`@axe-core/playwright`, `e2e/a11y.ts`): every kind of site page and the admin's main screens (the entry editor
    included; since the review of 14 November 2026 also sign-in, two-factor, the password pages, a plugin's settings, the
    search palette, the phone sidebar, dark mode and the plugins' cart, order and booking states). A violation fails the
    test with the rule, the elements and the contrast found; the rendering core's widgets pass axe too ([0016](0016-frontends-and-the-rendering-core.md)). The
    checks found and fixed Nuxt UI's too-light 500 shades (darker shades in light mode for primary, the status colours
    and muted text), unnamed row checkboxes and row actions (`ariaLabel` through `h()` never became `aria-label`),
    unnamed filter selects, an email log scroll area the keyboard couldn't reach and a two-factor QR code labelled
    without a role, and gave the admin a skip link and a `main` landmark.

## Rejected alternatives
- **Code in fields** (JavaScript, PHP or SQL from the editor, as Oxygen, Bricks and Retool allow): every builder that does
  it carries sandbox or remote-code-execution problems. Code belongs in code components, through git and review.
- **`eval` or `new Function`** for expressions, or compiling client islands at request time: there is no path from text
  to code, and the source never names `eval`, `Function`, `constructor`, `import()` or `Reflect`.
- **Truthiness and silent fallbacks**: they show a wrong value quietly; `&&` takes on/off only, failures are errors.
- **A pattern language** (a regular expression in `replace`) or calling a function by name: patterns can be slow or
  surprising; functions are a fixed, typed list.
- **Keeping the old block list** (`[{ id, type, variant, props, children }]`, old 0052 point 2), or blocks as nodes
  beside the tree: two stored forms, two gates and two comparisons for reviews. The old blocks are starter components.
- **A normalised form now** (Webstudio's instances, props and style sources apart): JSON trees are enough at today's
  sizes; Webstudio is AGPL, studied, not copied.
- **Hiding content in the browser** for conditions (Bubble): a condition removes content on the server.
- **Checking only the first 64 known URLs**: it let a `javascript:` branch after the 64th through. Every limit refuses.
- **Free CSS or free selectors** (Webflow's custom code, the WordPress builders): they load files, close the `<style>`
  element and reach the editor's own markup. Every value is typed and selectors are built.
- **Local styles keyed by node id alone**: a copied or imported page, or a node given another's id, takes its styles.
- **Local styles winning at every breakpoint**: a second specificity level, breaking "order is the cascade".
- **`transform` as one property**: a second way to set what `rotate`, `scale` and `translate` set.
- **Looping keyframe animations in the styles**: motion is the interactions', held to their limits.
- **An animation library such as GSAP**: larger than everything else a static page loads, for what the Web Animations
  API does. Adding one is asked first.
- **Free easings (`cubic-bezier()`)**: free numbers can crowd keyframes past the flashing check; a fixed list is read as
  its curves.
- **An option to ignore reduced motion**: WCAG 2.3.3 (AAA) is taken as a rule.
- **A pause control anywhere on the page counting**: the trees around a page change later; the interaction's tree holds it.
- **Any interaction for `playInteraction` within five seconds**: one interaction, one way to start.
- **`inView` as visitor-started**: an entrance no visitor started self-starts, as `load` does, and keeps five seconds.
- **Clicks on any input or a `div` with a `tabindex`**: only elements whose click the keyboard reaches.
- **A separate interactions lock**: the `styles` lock covers them, as only a designer changes either.
- **Blocking on rules stricter than WCAG** (one `h1`, labelled navigations, a focus style wherever there is a hover style,
  nesting on the rendered page, first children, unresolved colours): Dimitri chose the client's freedom (old 0072). A page that meets WCAG 2.1 AA publishes, with the advice shown.
- **Trusting a report from the editor**: anyone can call the publish API; only the server's run on the stored trees decides.
- **Running the check on the request path**: bounded, but a thread with a budget keeps one slow page from holding the API.
- **A component-blind audit** (Webflow's four checks): problems hide in components, slots and unseen branches.
- **Inferring a code component from a missing tree**: a record that lost its tree would pass unseen; the library
  says `code: true`.
- **Taking two Ifs with opposite-looking conditions as exclusive**: conditions aren't comparable yet; If and Else say it.
- **Blocking every page with a binding the checker can't resolve**: every page bound to its entry would block; such
  a binding is taken to show something.
- **Leaving an image without alt out of the page**: the page would silently lose content; it is written decorative,
  reported, and refused at publish.
- **Warnings that hold up a publish**: they stay warnings, listed after the publish went through.

## Threat model
Attackers: a team member with fewer rights than the page, its styles or its interactions need, or who wants a page
published that the checker should stop (to save time, or because a client asked); a compromised team member's account;
the AI tools writing what a prompt injection asked for; a plugin's code and other in-process code handing the
validators, the compiler or the checker a crafted object (the website plugin, the AI tools, the editor's code); anyone
who can write the database directly or call the API (the publish API included) with a crafted tree, styles or
interactions; data (an entry, a plugin's answer, a user's projection) shaped to trip the interpreter; and anything that
changes the page's JSON on the way (a stale cache, a proxy).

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
| Publishing without the check, or with the editor's own report (calling the publish API, an AI tool) | Only the website plugin's run on the server decides, on the stored trees it publishes, whichever route publishes; errors block, warnings never do | `packages/a11y/test/check.test.ts`: "gives { errors, warnings }, and only errors block publishing"; `plugins/website/test/server/accessibility.test.ts`: "refuses a page with an accessibility error, with its issues", "publishes a page with warnings only, and keeps the warnings beside it", "refuses with VALIDATION and writes the error log when core's own route publishes, not only the plugin's code" |
| A check past its budget, a failed thread or a crash taken for "no errors" | A run past the budget, a failed thread and an `internal` error don't publish and go to the error log; an exception becomes an `internal` error, never an empty report | `apps/api/test/threads/task-threads.test.ts`: "stops a thread past its budget, and says so", "says a run failed when the task failed, the thread threw, ended without an answer, ran out of memory, or the input can't cross"; `plugins/website/test/server/accessibility.test.ts`: "refuses a run past its budget, or one that failed, and writes it to the error log"; `packages/a11y/test/check.test.ts`: "turns an exception inside the check into an error, never an empty report" |
| Slow checks holding up every publish or the server | At most two threads at once, each with memory limits; the check runs as a precheck before the publish's transaction | `apps/api/test/threads/task-threads.test.ts`: "runs at most maxThreads at once; the others wait their turn within their own budget", "gives the thread its plugin, task, input and heap limit, and no environment, and gives back what it answers"; `shade/test/modules/content/entries/server/publish-checks.test.ts`: "runs before the publish's transaction, on the version being published, as the plugin's code, and hands its result to the check"; `plugins/website/test/server/accessibility.test.ts`: "holds nothing other publishes need while a page's check runs: another page publishes, the styles save" |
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

Not covered here: who may lift a lock, change styles and interactions or publish ([website:0003](https://github.com/shadehq-dev/shade-plugin-website/blob/main/docs/decisions/0003-what-each-editor-role-may-change.md)); what a renderer
outputs (the rendering core's conformance suite, [0016](0016-frontends-and-the-rendering-core.md)); what a trusted plugin's user route does with its
code ([0009](0009-signing-in.md)); what a binding gives when the page renders (taken to show something; the rendering
core may check names and alt texts again); raw HTML embeds and code components (a warning, and git review); the text
over a background image itself and content positioned over other content; non-text contrast (WCAG 1.4.11: field
borders, focus indicators), a placeholder's contrast and text a visitor types into an empty field; what a filter or
blend mode does to colours (a warning to check by hand); and content a team member animates or styles out of sight (it
stays in the page for assistive technology). (to be built) The accessibility checker reading the interactions to warn
about content that starts hidden (`opacity: 0` first) with `once: false` and no other way to reveal it.

## Revisit when
- A tag or attribute is needed that the allow-list refuses: add it to `html.ts` with its content rule, never by
  loosening the checks.
- A function is needed: add it to `functions.ts` with its checks on types and values, pure, without a pattern language,
  never a way to call something by name.
- Editors need list literals, dates computed from now or arithmetic on money: each a new node or function, with a
  schema version if stored trees change.
- JSON trees stop being enough (multiplayer editing, very large pages): a normalised form as a schema version.
- A property, value or animated part is needed that the allow-lists refuse (skew or perspective, a width as a keyframe): add it typed,
  here and in the runtime's reader, never as free CSS.
- Sites need more modes than light and dark (high contrast, a brand mode): `MODES` grows, with its media query.
- A shorthand is wanted for smaller output: the origin rules must account for it.
- Local styles should win at every breakpoint after all, or container queries rank elsewhere: the order changes in
  `cascade.ts` alone, and the agreement test keeps compiler and origin rules together.
- Scroll-driven animations (`ScrollTimeline`, `ViewTimeline`) are in every browser SHADE supports: `scrollProgress` can
  hand them the work.
- Islands re-render marked elements often enough that restarting the runtime is awkward: bind by delegation.
- An animation library turns out to be worth its size: ask first.
- WCAG 2.2 AA becomes SHADE's commitment: its new criteria (focus not obscured, target size: 2.4.11, 2.5.8) join the errors where the checker sees them.
- A client or Dimitri asks for a stricter house mode: a per-site option could turn warnings back into errors.
- A rule is needed that the tree or styles can't show today (non-text contrast, a placeholder's contrast, motion): add it
  to `RULES` with its severity and a test.
- Conditions become comparable: `exclusive` can take known opposites, so fewer pages need an Else.
- Whether a renderer marks fallback text with `lang` itself (making `lang-fallback` moot) is settled by the rendering core.
