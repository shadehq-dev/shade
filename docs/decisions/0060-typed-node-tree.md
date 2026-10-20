# 0060 — Pages are a typed node tree

**Status: Accepted, amended by [0061](0061-expressions-typed-tree.md), [0062](0062-styles-and-the-css-compiler.md), [0064](0064-interactions-runtime.md), [0058](0058-core-keeps-the-node-tree.md)** (October 2026). Step B1 of the website editor plan (`docs/website-editor-plan-2026-10-18.md`),
which the plan named as needing this decision. Its types are the contract B2–B6 and platform step 6 build on.

**Amended by** [0061](0061-expressions-typed-tree.md) (point 3: the expression is `@shadecms/expressions`' AST in schema version 2; island state and actions come with it) and [0062](0062-styles-and-the-css-compiler.md) (how class ids and local styles render; no schema change). Also [0064](0064-interactions-runtime.md) (interactions keyed by tree id, the data-shade-interaction attribute and validateTree's per-tree interactions option). And [0058](0058-core-keeps-the-node-tree.md) (point 2's components: a property type `data` for registered node types; no schema change).

## Context
The new visual editor (the editor plan) replaces the block editor completely. Its pages are not a list of blocks with
props, but the free HTML tree that makes Oxygen, Bricks, Webflow and Webstudio feel developer-grade: plain elements
that nest freely, a tag chosen per element, attributes, a link around any part of the tree, components with slots, and
data, loops and conditions in the tree itself. The research behind the plan found the builders weakest exactly there:
code that runs from fields, content hidden instead of removed, and formats that can't be migrated (Oxygen 6 can't open
Oxygen 4 sites).

Everything after B1 reads this tree: the expressions (B2) stand in it, the styles (B3) and interactions (B5) attach to
its nodes, the rendering core (B4) resolves it, the accessibility checker (B6) walks it, the editor (track C) changes
it, and core's blocks field stores it (platform step 6). So its types come first and settle before the rest starts.

## Decision
1. **A new framework-free package, `@shadecms/tree`** (`packages/tree`), with zod as its only dependency (already
   SHADE's). It knows nothing of core, the database or a framework, so the renderers, the editor and core all use it.
2. **Eight node types**, the first seven matching what a developer writes in code one to one:
   - `element`: an allow-listed HTML tag, allow-listed attributes, style class ids (B3's) and children;
   - `text`: plain text, escaped when rendered;
   - `component`: an instance of a component, its properties set and its slots filled (`slots`, Puck's model);
   - `if`: a condition with a `then` and an `else` branch;
   - `each`: a loop with an explicit item name, an optional index name and a key, over a data source written in the
     tree (`{ source: 'collection:posts', parameters }`, decision 0013) or over what a binding gives: a list
     (`entry.products`) or a source (`props.feed`, a component's `source` property);
   - `slot`: where an instance's content goes, only in a component's own tree;
   - `island`: a part rendered per visitor on the server (`server`, decision 0014) or hydrated in the browser with
     state (`client`). Only inside a server island may a binding read the visitor, and only inside a client island
     its state: a client island's content reaches the browser as it is, so it never reads the visitor. Islands don't
     nest, and don't stand where only some tags or only text may (a list, a table row, a select);
   - `embed`: raw HTML (editor plan rule 1), behind a separate permission (`validateTree`'s `embeds`), refused when
     the stored string holds `<script`, an `on…=` attribute, a `javascript:`/`vbscript:` URL (also with a tab or
     newline in the scheme, or written with character references such as `&#x61;`) or `srcdoc`, at most
     20,000 characters, and sanitised by every renderer (B4). It stands only where flow content may, outside links,
     buttons and forms.

   A stored tree is `{ version, nodes }`. Every node has an id unique in its tree; the shapes are strict, so a key
   that isn't part of a node is refused rather than carried along. Every node may carry **locks** (editor plan rule 4,
   C6): `structure` (not moved, removed or duplicated, its lists unchanged), `properties` (fields by the dotted names
   `diffTrees` reports: `tag`, `attributes.href`, `props.title`, `value`) and `styles`. B1 checks their shape and that
   each locked field exists on the node; C6 enforces them when saving, so it needs no schema change. Styles and
   interactions stay outside the tree, keyed by class and node id.
3. **Values are a literal or a binding**, both tagged (`{ kind: 'literal', value }`, `{ kind: 'binding', expression }`),
   so a literal can never be read as a binding. The expression is a narrow, clearly marked placeholder
   (`{ expr }`) that B2 replaces with its AST; B1 decides where a binding may stand, what type the place expects and
   which names are in scope there (`entry`, `site`, `visitor` in server islands, `props` in components, `state` in
   client islands, and each enclosing Each's item with what it loops over), and calls B2's checker with that. Without
   a checker every binding is refused. The value types include `source` (a data source with its parameters), which
   counts as a `list` (`acceptsValue`), so a component's `source` property can feed an Each in its tree.
4. **Text per language** (0015): a text, and every translatable attribute or property, is
   `{ [language]: string }`; one structure, text per language. Saving requires the default language's text and
   refuses languages the site doesn't have.
5. **Validation is the gate before a tree is stored** (`validateTree`), run by the API on every save:
   - allowed tags (no `script`, `style`, `iframe`, `svg`, `object`, `template` and the like) and allowed attributes
     per tag; never an `on*` attribute; no `style`, `srcdoc`, `formaction` or a form's `action`;
   - URLs through a scheme allow-list (links: http, https, mailto, tel; quotations' `cite`: http, https; audio,
     video, their sources and tracks and a video's poster: https; relative forms everywhere), with whitespace,
     control characters and backslashes refused so browsers can't undo the check. An image's `src` is a media
     library image (`{ mediaId }`, its address resolved by the renderer) or an address on the site, never another
     host;
   - ids and form names that would clobber the DOM: none may be the name of a property of Document, HTMLFormElement
     or Window (`submit`, `action`, `cookie`, `location`, `elements`, `length`, `name`…), and names are literal only;
   - names never one of `Object.prototype`'s members (`constructor`, `toString`, `__proto__`, also `prototype`), and
     every lookup by a name from the tree reads own keys only;
   - the HTML content rules, so a browser builds exactly the tree it is given: no interactive element inside another
     (no link inside a link, no button in a link or a summary), phrasing content where only phrasing may stand,
     lists, tables (rows only in `thead`, `tbody` or `tfoot`), description lists (`dt`/`dd` in a `div` only directly
     in a `dl`) and selects holding only their own children, nothing in void elements;
   - component instances against their component's interface (properties, slots, allowed components, variants), and
     **seen through both ways**: an instance counts as the tag it renders as, with the tags, interactive content,
     islands and embeds it holds (a card holding a link can't stand in a link, a component holding a form or an
     embed not in a form, one holding an island not in an island), and what an
     instance puts in a slot is checked where the slot stands in the component's tree (no link in a link
     component's slot). `describeComponent` computes this part of the interface from a component's tree; C5 stores
     it with the component. Without the components, every instance is refused;
   - size and depth limits on the raw input before any parsing, and no `__proto__` keys.
   The tree operations use the same nesting rules (`nesting.ts`), so what the editor offers and what the API accepts
   can't drift apart, as with the old blocks' `nestingProblem`.
6. **The schema is versioned** (`SCHEMA_VERSION`, starting at 1). Every change to the format raises it and adds a
   migration from the version before; `readTree` migrates a stored tree of any earlier version and validates it.
   A fixture of every version stays in the tests and must keep reading, and a test fails when the version is raised
   without a migration.
7. **Tree operations** (insert, move, remove, duplicate, update) are immutable and share untouched subtrees, for undo
   and redo, the editor's patches and the AI tools. They take untrusted nodes: each goes through the same raw size
   check as `validateTree` before its schema reads it, the tree's limits (`maxNodes`, `maxDepth` in `TreeRules`)
   refuse an insert, move or duplicate past them (`too-large`), and every walk is iterative, so no input overflows
   the stack. **Comparison per node** (`diffTrees`) reports nodes added, removed, moved and changed, with the changed
   fields down to the attribute, property and language.

## Earlier decisions and what changes
- **0052** ("the blocks field is the block system's") and **0013** (data blocks): the block tree becomes this node
  tree. Data sources stay, and an Each loops over them as a List block did. The change itself lands with platform
  step 6 (0058, to be written), which adopts the package; until then `shade/blocks` is unchanged.
- The old block tree's operations (`shade/blocks/tree`) are replaced by this package's when platform step 6 adopts
  it.
- **0015** (multi-language): text and bindable values per language in the tree; the editor's language switch stays.
- **0014** (server islands): islands become an explicit node type. Personal content still renders on the server,
  in server islands only.
- **0041** ("blocks as data"): stays true for the node tree.

## Consequences
- B2–B6 build on these types. B2 replaces the expression placeholder (`packages/tree/src/expression.ts`) and adds
  a schema version with a migration from `{ expr }`; the rest of the types stay.
- Bindings, conditions and loops are only data here: nothing in the package evaluates them. Rendering them, checking
  bound URLs again when they are known, resolving media images and data sources, and sanitising embeds is B4's.
- What a component is (a stored tree with typed properties in the website plugin's library, or a code component in a
  frontend's repository) stays editor plan C5's and platform step 6's; the tree only needs its interface. C5 computes
  a library component's nesting part with `describeComponent` and stores it with the component (again when the
  component changes, and the instances using it are checked again); a code component declares it.
- **Island actions and events are deferred.** The actions a client island runs (set, toggle, navigate, submit, call
  a plugin's route) and the events that trigger them are not in the tree yet: B2 defines them as expressions and
  editor plan C4 adds them (`actions` on a client island, events on its elements as data, never `on*` attributes)
  with a new schema version. Its migration only raises the version, since no stored island has actions.
- Locks are stored now so C6 needs no migration; until C6, nothing enforces them.
- Data source parameters are checked for shape only; whether a source exists and takes those parameters is core's
  data sources' when the tree is saved through core (platform step 6).

## Threat model
What the tree defends against, and where each defence lives. Attackers: an editor with fewer rights than the page
needs, a compromised editor account, the AI tools writing what a prompt injection asked for, and anyone who can call
the API with a crafted tree.
- **Script injection into the page (stored XSS).** No `script`, `style`, `iframe`, `svg` or `object` element, no
  `on*` attribute, no `srcdoc` or `formaction`, URLs through scheme allow-lists (no `javascript:`/`data:`), text
  escaped and rich text sanitised when rendered (B4), bound URLs checked again when rendered (`safeUrl`). The raw HTML
  embed is the one place for HTML: a separate permission, a first check on the stored string, and B4's sanitiser.
- **DOM clobbering.** Ids and names can't be a property of the document, a form or the window, so the renderers'
  islands and form handling (and a site's own scripts) never read an element where they expect a value or a method.
- **Prototype pollution and lookups that find the prototype.** No `__proto__` key anywhere in the input; no name may
  be an `Object.prototype` member; records are read by own key (`Object.hasOwn`).
- **Denial of service.** Size and depth checked on the raw input, iteratively, before any schema reads it, in
  `validateTree`, `migrateTree` and every tree operation; the operations refuse trees past their limits; every walk is
  iterative.
- **Content that leaks or breaks the page structure.** The content rules keep the browser's DOM equal to the tree
  (no reparenting that moves the editor's node markers, no link in a link and no island in an island, also through
  components); conditions
  remove content on the server instead of hiding it.
- **Personal data reaching the browser.** `visitor` is in scope only in server islands; client islands get their own
  state only.
- **Tracking and mixed content.** Images come from the media library or the site, other media from the site or
  https only.
- **Privilege.** Embeds need their permission; locks are stored per node for C6 to enforce on the API. Deny by
  default throughout: without an expression checker every binding is refused, without the components every
  instance, without the permission every embed.
- **Not covered here:** what a binding's expression may compute (B2's checker and interpreter), styles (B3), what a
  renderer outputs (B4's conformance suite), and who may lift a lock (C6).

## Revisit when
- A tag or attribute is needed that the allow-list refuses: add it to `html.ts` with its content rule, never by
  loosening the checks.
- Storing trees as JSON stops being enough (multiplayer editing, very large pages): a normalised form can come in as a
  schema version with a migration.
