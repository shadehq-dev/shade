# 0058 — Core keeps the node tree; components are data

**Status: Proposed** (October 2026). Step 6 of the platform plan (`docs/platform-plan-2026-10-18.md`), which the plan
named as needing this decision. It follows the editor plan's B1 (decision [0060](0060-typed-node-tree.md)), which
defines the tree, and amends [0052](0052-field-kinds-and-blocks.md), [0013](0013-data-sources-and-data-blocks.md),
[0060](0060-typed-node-tree.md) and [0017](0017-one-image-every-client.md).

## Context
The website editor (editor plan, tracks B and C) builds pages as `@shadecms/tree`'s node trees, rendered by
`@shadecms/render`. Core's blocks field still stored the old block tree (`[{ id, type, variant, props, children }]`),
validated, changed, compared and edited by code of its own (`shade/blocks/tree`, `validateBlockTree`). Platform step 7
makes website editing an official plugin that saves node trees through core, so core has to keep them: one stored
form, one gate, one set of operations and one comparison for reviews and AI changes.

Three things constrain how:
- **SHADE's site and the framework packages keep working unchanged until editor plan C9**: the 17 standard blocks,
  their Astro components, `@shadecms/client`'s `html.ts` and `blocks.css` render the blocks as they do, from the
  public read API, until C9 rebuilds the site.
- **No stored content may be lost**: every page, every version (which reviews, releases, schedules and AI changes
  point at) and every language's text.
- **The plugin SDK's names are a contract** (0057): plugins define blocks with `defineBlock` and type their block
  components with `BlockNode` and `BlockTree`.

## Decision
1. **The blocks field stores node trees.** Its value is `@shadecms/tree`'s `{ version, nodes }`. Until C9 every node is
   a block: a **component node naming its registered node type**, the block type, with the block's props as literal
   values and its child blocks in the slot `children`:

   ```
   before: { id, type, variant?, props: { title: 'Hi' }, children?: [ …blocks ] }
   after:  { id, type: 'component', component: type, variant?, props: { title: { kind: 'literal', value: 'Hi' } },
             slots?: { children: [ …nodes ] } }
   ```

   Ids, types, variants and prop values are kept exactly; a block with `children` (even empty) gets the slot, one
   without gets none. So the two forms convert into each other without loss (`toNodeTree`, `toBlockTree` in
   `shade/fields/blocks/nodes.ts`, iterative), which the migration (point 8) checks for every stored value.
2. **The registry keeps registering node types** (`shade/blocks`): every registered block type (core's, a plugin's own,
   an uploaded plugin's built from existing ones) is a component the tree can name (`blockComponent`): its props are
   properties of a new type **`data`** (plain JSON, literal only, that the node type checks itself with its Zod
   schema), its child blocks stand in the slot `children` when it takes children, its variants are its own. The tree
   sees it as a plain flow element; the blocks' own nesting rules (`nesting.ts`) say where it may stand. The plugin
   SDK keeps its names (`defineBlock`, `BlockNode`, `BlockTree`: the block view) and adds `NodeTree` and `TreeNode`
   (since 0.1.0); nothing is deprecated, since a block definition is still how a node type is registered.
3. **One gate, `validateBlocksValue`**, before a blocks field is stored (the collection service, so every route):
   - `@shadecms/tree`'s `validateTree` with the registry's node types (`blockTreeRules`): size and depth on the raw
     input, no `__proto__` key, the strict shapes, unique ids, known components, props, slots and variants. No embed
     permission and no expression checker are passed, so every embed and binding is refused (deny by default);
   - **the block profile** (`blockProfileIssues`): blocks only, literal props, the slot `children` only, no style
     classes, no locks, until website editing comes (platform step 7);
   - the blocks' own rules (`validateBlockTree`, on the block view): props through each block's schema, normalised;
     bindings in data blocks; the nesting rules; at most 500 blocks and 3 levels; data blocks against their sources.
   It returns the normalised node tree. A caller still sending the old form (a list) has it converted first: the AI's
   `create_draft_page`, an API client or a plugin that hasn't moved yet. Issue paths are block paths
   (`content.0.props.title`), which the old editors place on their fields.
4. **The block view for the old consumers until C9.** `toBlockTree` (and `blockView` for any stored form) gives what
   they read: the public read API (its output is unchanged, point 9), the old editors (the page editor and
   `FieldBlocks` convert at their edges: they load the block view and save a node tree), translations and references.
   The block view holds only blocks: a node that isn't a component, a prop that isn't a literal and any other slot are
   left out of it, so a tree stored past the gate can't reach the site with more than blocks.
5. **Tree operations are `@shadecms/tree`'s.** `insertBlockNode`, `moveBlockNode`, `removeBlockNode`,
   `duplicateBlockNode` and `updateBlockNode` (`shade/blocks/operations.ts`) check the blocks' rules in their own
   words (where a block may stand, a container's minimum and maximum), then run `insertNode`, `moveNode`… with the
   registry's node types (structure, ids, sizes, structural sharing). They add only blocks. The AI tools and core's
   services use them. **`shade/blocks/tree` is kept as a thin adapter** (block view in, node tree operation, block view
   out) because the old editors in core's admin (`useEditor`, `FieldBlocks`, the outline) still call it until C9;
   its `findBlock`, `canContain`, `createBlockNode`, `withTreeItemIds` and `withoutUnavailableBlocks` stay as helpers
   on the block view.
6. **Comparison is `diffTrees`.** `diffBlockNodes` maps its changes to the history's and the reviews' `BlockChange`
   (added, removed, moved, changed with the props by name and the variant), and lists every field `diffTrees`
   reports: a changed block type, classes, locks or a node that is no block are named too, so no change reaches a
   review unseen. The version history, the AI changes review (`diffEntryData`) and the old editors' diff use it.
7. **Data sources stay in core (0013).** Loops over them are Each nodes: core checks an Each over a source written in
   the tree against the registry of data sources, the source and its parameters (`eachSourceIssues`, registered with
   the blocks field's checks like the data blocks' own), as 0060 left to this step. The List and Cards blocks stay
   registered blocks and render as today until editor plan C5's starter components; a List's item template keeps its
   `{ bind }` values as the List block's data.
8. **A migration converts every stored value** (`0006_pages_content_node_trees`): `pages.content` and
   `pages_versions.content`, which hold every working copy and every version reviews, releases, schedules and AI
   changes point at (they keep no copies of their own). Each row's node tree is read back as a block tree and
   compared with the value it replaces before it is written; a value that doesn't read back, or that is neither a
   block tree nor a node tree (`null`, a string, any other object), stops it, and its transaction leaves every row as
   it was. Run again, it changes nothing. Pages stay readable while it runs: the conversion locks only the rows it
   changes (saves of those pages wait), and the column defaults, which lock the tables, change last, just before the
   commit; it keeps no copy of the content (about 3 ms per version of a page with every standard block, 30 s per
   10,000). The other languages' text (`_locales`) is by block id and stays as it is. A plugin's table with a blocks
   field (none of the official plugins has one) is converted when read and stored converted on its next save.
11. **Rolling back this release takes a step (amends 0017).** 0017 has releases only add tables and columns, so the
   previous image runs on the new database; this one converts a column in place, and the previous image can't read a
   node tree (its public pages and editors fail on one). So the migration ships a rollback script,
   `migrations/rollbacks/0006_pages_content_node_trees.sql`, run with the **new** image before the previous one starts
   (`node console/roll-back.mjs 0006_pages_content_node_trees`, `pnpm db:rollback …` in development;
   `rollBackMigration`): every node tree goes back to its block tree, without loss (blocks only, each row converted
   forward again and compared), the block trees an instance of the previous image wrote meanwhile stay, the defaults
   go back, and 0006 leaves drizzle's history, so the next update applies it again. A tree it can't turn back without
   loss stops it, changing nothing; so does rolling back out of order. Restoring the backup is no longer the way back,
   and no edit to a page made since the update is lost. The rollback runs in a one-off container of the new image, and
   no new-image container may run or restart between it and the previous image starting (one that does writes node
   trees again, or applies 0006 again on start). It covers `pages` and `pages_versions` only: a blocks field in a
   plugin's own collection saved by the new image stays a node tree, which the previous image serves as it is (no
   official plugin has one; a third-party plugin's is checked before rolling back). What remains: while old and new containers overlap during a switch, the
   old one fails on converted pages; an update to this release is not run as a rolling switch. Every later release that
   converts stored data in place follows the same rule: a rollback script, tested.
9. **The public read API keeps the block tree** it served: pages, entries with blocks fields, previews and the
   preview bridge give the block view, so `@shadecms/client`, `@shadecms/astro`, `@shadecms/next`,
   `@shadecms/sveltekit`, `@shadecms/nuxt` and the site render exactly as before and are not changed. What changes is
   core's own API: an entry's blocks field, a page's `draft.content` and a version's `content` (admin routes, MCP's
   `get_page`, the page hooks' `version`) are node trees.
10. **Components are data.** A component is a stored node tree with typed properties in the website plugin's library
   (C5), so SHADE's renderers need no code per component and stay in SHADE's repository, released with it.

## Earlier decisions and what changes
- **0052** (field kinds and blocks): "the blocks field is the block system's" becomes "the blocks field stores node
  trees". Point 2: the field's value is `NodeTree`; the block tree types stay in `fields/blocks/tree.ts` as its block
  view, with the conversion beside them (`fields/blocks/nodes.ts`). Point 3 (`setBlockFields`) and point 4 (the
  field's editor is the block system's) stay until C9. The registry stays for plugins' node types.
- **0013** (data sources and data blocks): data sources stay; loops over them are Each nodes, checked by core; the
  List and Cards blocks become Each nodes inside starter components with C5, and render as today until then.
- **0060** (the node tree): a component property type `data`, plain JSON of a registered node type that the type
  checks itself, literal only. A widening: every stored tree still reads, the schema version stays 2.
  `@shadecms/render` takes it as literal only.
- **0041** ("blocks as data"): stays true for the node tree; `GET /api/v1/content/blocks` is unchanged.
- **0042**, section 2, and **0047**, point 3: unchanged. The packages stay in SHADE's repository, because components are
  data.
- **0015** (multi-language): a blocks field's text in other languages stays per block id in the `_locales` tables
  until C9; the tree's own text per language (0060, point 4) comes with website editing.
- **0057** (the SDK's promise): no name removed or renamed; `NodeTree` and `TreeNode` added.
- **0017** ("Database changes across every client"): "releases only add tables and columns, so the previous image
  still runs on the new database" gets an exception: a release whose migration converts stored data in place ships a
  tested rollback script, and rolling back runs it with the new image before the previous image starts (point 11).

## Consequences
- `@shadecms/shade` depends on `@shadecms/tree` (a workspace package, published with SHADE).
- Core's services and admin API give node trees for blocks fields: `getEntry(…).data.content`, `PageVersion.content`,
  `getPageDraftIn`, the page hooks. Plugins that read a page's content through the SDK read a node tree (`blockView`
  gives the blocks); the appointments plugin's turn-off test reads `data.content` as a list and changes with this.
  Inputs take both forms.
- The column's default is the empty tree at the current schema version; a later version raises it with a migration.
- A block tree can still stand in `pages.content` after the migration (one an instance of the previous image saved while
  the two overlapped, or after a rollback): every read converts it, and its next save stores a node tree. A later SQL
  migration on these columns takes both forms.
- The old editors convert the whole tree per edit (blocks are at most 500); they go with C9.
- Until step 7 the blocks field holds blocks only: elements, text, conditions, loops, islands and embeds are refused
  there even where `@shadecms/tree` allows them.

## Threat model
Attackers: an editor with fewer rights than the page needs, a compromised editor account, the AI tools writing what a
prompt injection asked for, a plugin's code, and anyone who can write the database directly or call the API with a
crafted tree.

| Threat | Defence | Proven by |
| --- | --- | --- |
| A stored tree that skipped validation (written into the database past the gate) | The block view holds blocks only: no element, text, embed or island, no bound prop, no other slot reaches the site; saving it again runs the gate | `node-tree-migration.test.ts`: "never lets a tree stored past the gate reach the site with more than blocks, nor be saved again"; `node-tree.test.ts`: "shows only blocks in the block view" |
| A plugin's node type shadowing a core one | The registry refuses a type that exists (`registerBlock`, `setRuntimeBlocks`); a plugin's types are `<plugin>.<name>`; SHADE's widgets (`shade:…`) can't be block types; lookups are by `Map` | `node-tree.test.ts`: "lets no node type of a plugin shadow a core one"; `loader.test.ts`: "rejects block types not prefixed with <name>.", "keeps the plugins loaded before when registering fails halfway" |
| A migration that drops or alters content | Shape guards on every block and every stored value; every converted row read back against its old value; one transaction; run again, no change | `node-tree-migration.test.ts`: "converts every stored block tree, losslessly…", "stops, changing nothing, when a stored value is not a block tree", "…when a value does not read back as it was stored", "…on a stored value that is neither a block tree nor a node tree"; `node-tree.test.ts`: "reads back every stored block tree exactly" |
| A rollback to the previous image that loses content, or a migration that stops the site while it runs | A tested rollback script turns every node tree back without loss, keeps what the previous image wrote meanwhile, refuses what it would lose or a rollback out of order; the migration locks the tables only at its end | `node-tree-migration.test.ts`: "rolls back without loss…", "refuses to roll back what it would lose, or out of order…", "keeps pages readable while it converts…"; `roll-back.test.ts` |
| Prototype keys in stored JSON | The conversion writes own keys only; the gate refuses `__proto__` before any schema reads the input; names never `Object.prototype` members; the registry is a `Map` | `node-tree.test.ts`: "keeps keys such as __proto__ as the content's own keys…", "refuses prototype keys anywhere…"; `node-tree-migration.test.ts`: "converts every stored block tree, losslessly…" (an old version with a `__proto__` prop stays the node's own key) |
| Oversized trees | Size and depth on the raw input before parsing (5000 nodes, 64 levels), 1000 nodes per list, then the blocks' 500 blocks and 3 levels; conversion, walks and operations iterative | `node-tree.test.ts`: "refuses oversized and too deeply nested trees cheaply…", "converts a tree deeper than the call stack allows…", "refuse an untrusted node too large or of the wrong shape…" |
| An AI change smuggling an embed or script past review comparison | The gate refuses embeds (no permission), scripts (the tag allow-list), bindings (no checker) and anything but blocks; the operations add blocks only; the comparison names every changed field, a changed block type and a node that is no block | `tools.test.ts`: "takes no more than blocks from the AI, and every change it makes shows in the comparison a review reads"; `node-tree.test.ts`: "shows a script smuggled deep into a prop, a changed block type and a node that is no block…", "add only blocks…" |
| Translations lost or detached | Node trees keep block ids; the `_locales` tables are not touched; the blocks column passes a translation through as it is | `node-tree-migration.test.ts` (the `_locales` rows unchanged, the English page identical); `translations.test.ts` |
| A loop over a data source that doesn't exist, or with parameters it refuses | Ready for step 7: core checks an Each's literal source against the registry of data sources (`eachSourceIssues`, wired into the blocks field's checks); until then the block profile refuses every Each before it is reached | `sources.test.ts`: "checks the loops of a node tree over its data sources" (the check itself); `node-tree.test.ts`: "refuses what is not a block: …, loops, …" (no Each is stored now) |

Not covered here: what a binding may compute and what a renderer outputs for node trees (0061, 0063: no binding or
non-block node reaches the blocks field yet), and who may lift a lock (C6).

## Revisit when
- Website editing (platform step 7) saves more than blocks: lift the block profile for its trees, passing the
  expression checker, the embed permission and the component library; the Each source check is in place.
- Editor plan C9 rebuilds the site: the block view, the adapters in `shade/blocks/tree`, the old form on input and
  the `{ bind }` values go, and the other languages' text moves into the tree (0060, point 4) with a migration.
- A schema version after 2: the blocks column's default and its stored trees follow (`migrateTree` on read, a
  migration to store them).
