# 0060 — Pages are a typed node tree

**Status: Proposed** (October 2026). Step B1 of the website editor plan (`docs/website-editor-plan-2026-10-18.md`),
which the plan named as needing this decision. Its types are the contract B2–B6 and platform step 6 build on.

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
2. **Seven node types**, each matching what a developer writes in code one to one:
   - `element`: an allow-listed HTML tag, allow-listed attributes, style class ids (B3's) and children;
   - `text`: plain text, escaped when rendered;
   - `component`: an instance of a component, its properties set and its slots filled (`slots`, Puck's model);
   - `if`: a condition with a `then` and an `else` branch;
   - `each`: a loop over a list, with an explicit item name, an optional index name and a key;
   - `slot`: where an instance's content goes, only in a component's own tree;
   - `island`: a part rendered per visitor on the server (`server`, decision 0014) or hydrated in the browser with
     state (`client`). Only inside an island may a binding read the visitor, and only in a client island its state.
     Islands don't nest.

   A stored tree is `{ version, nodes }`. Every node has an id unique in its tree; the shapes are strict, so a key
   that isn't part of a node is refused rather than carried along. Styles and interactions stay outside the tree,
   keyed by class and node id.
3. **Values are a literal or a binding**, both tagged (`{ kind: 'literal', value }`, `{ kind: 'binding', expression }`),
   so a literal can never be read as a binding. The expression is a narrow, clearly marked placeholder
   (`{ expr }`) that B2 replaces with its AST; B1 decides where a binding may stand, what type the place expects and
   which names are in scope there (`entry`, `site`, `visitor` in islands, `props` in components, `state` in client
   islands, and each enclosing Each's item), and calls B2's checker with that. Without a checker every binding is
   refused.
4. **Text per language** (0015): a text, and every translatable attribute or property, is
   `{ [language]: string }`; one structure, text per language. Saving requires the default language's text and
   refuses languages the site doesn't have.
5. **Validation is the gate before a tree is stored** (`validateTree`), run by the API on every save:
   - allowed tags (no `script`, `style`, `iframe`, `svg`, `object`, `template` and the like) and allowed attributes
     per tag; never an `on*` attribute; no `style`, `srcdoc`, `formaction` or a form's `action`;
   - URLs through a scheme allow-list (links: http, https, mailto, tel; media: http, https; relative forms), with
     whitespace, control characters and backslashes refused so browsers can't undo the check;
   - the HTML content rules, so a browser builds exactly the tree it is given: no interactive element inside another
     (no link inside a link, no button in a link), phrasing content where only phrasing may stand, lists, tables and
     selects holding only their own children, nothing in void elements;
   - component instances against their component's interface (properties, slots, allowed components, variants, the
     tag it renders as); without the components, every instance is refused;
   - size and depth limits on the raw input before any parsing, and no `__proto__` keys.
   The tree operations use the same nesting rules (`nesting.ts`), so what the editor offers and what the API accepts
   can't drift apart, as with the old blocks' `nestingProblem`.
6. **The schema is versioned** (`SCHEMA_VERSION`, starting at 1). Every change to the format raises it and adds a
   migration from the version before; `readTree` migrates a stored tree of any earlier version and validates it.
   A fixture of every version stays in the tests and must keep reading, and a test fails when the version is raised
   without a migration.
7. **Tree operations** (insert, move, remove, duplicate, update) are immutable and share untouched subtrees, for undo
   and redo, the editor's patches and the AI tools. **Comparison per node** (`diffTrees`) reports nodes added,
   removed, moved and changed, with the changed fields down to the attribute, property and language.

## Earlier decisions and what changes
- **0052** ("the blocks field is the block system's") and **0013** (data blocks): the block tree becomes this node
  tree. Data sources stay. The change itself lands with platform step 6 (0058), which adopts the package; until then
  `shade/blocks` is unchanged.
- The old block tree's operations (`shade/blocks/tree`) are replaced by this package's when platform step 6 adopts
  it.
- **0015** (multi-language): text and bindable values per language in the tree; the editor's language switch stays.
- **0014** (server islands): islands become an explicit node type. Personal content still renders on the server.
- **0041** ("blocks as data"): stays true for the node tree.

## Consequences
- B2–B6 build on these types. B2 replaces the expression placeholder (`packages/tree/src/expression.ts`) and adds
  a schema version with a migration from `{ expr }`; the rest of the types stay.
- Bindings, conditions and loops are only data here: nothing in the package evaluates them. Rendering them, and
  checking bound URLs again when they are known, is B4's.
- What a component is (a stored tree with typed properties in the website plugin's library, or a code component in a
  frontend's repository) stays editor plan C5's and platform step 6's; the tree only needs its interface.
- Island actions (set, toggle, navigate, submit, call a plugin's route) are not in the tree yet: editor plan C4 adds
  them, with a schema version.

## Revisit when
- A tag or attribute is needed that the allow-list refuses: add it to `html.ts` with its content rule, never by
  loosening the checks.
- Storing trees as JSON stops being enough (multiplayer editing, very large pages): a normalised form can come in as a
  schema version with a migration.
