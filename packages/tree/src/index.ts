/**
 * `@shadecms/tree`: the website editor's page tree (decision 0060, editor plan B1). Framework-free; its types are the
 * contract the expressions (B2), styles (B3), rendering core (B4), interactions (B5), accessibility checker (B6), the
 * editor (track C) and core's blocks field (platform step 6) build on.
 *
 * - **Nodes** (`nodes.ts`): element, text, component instance, If/Else, Each, Slot, island and embed, in a versioned
 *   `NodeTree`, each with optional `locks` (C6); their strict schemas; `childLists` and friends to walk any node's lists.
 * - **Values** (`values.ts`): a literal or a binding; text per language (decision 0015); links, media images and data
 *   sources (decision 0013).
 * - **Expressions** (`expression.ts`): a PLACEHOLDER for B2's AST, the scope a binding sees, and the checker hook.
 * - **HTML** (`html.ts`): the allowed tags and attributes; **URLs** (`urls.ts`): the scheme allow-lists;
 *   **embeds** (`embed.ts`): the first check on raw HTML.
 * - **Rules** (`nesting.ts`): what may stand where, shared by validation and the operations.
 * - **Components** (`components.ts`): what an instance is checked against, and `describeComponent` to compute where a
 *   component's slots stand and what it renders from its tree.
 * - `validateTree`: the gate before a tree is stored; `migrateTree` and `readTree`: schema versions.
 * - `insertNode`, `moveNode`, `removeNode`, `duplicateNode`, `updateNode`: immutable tree operations.
 * - `diffTrees`: what changed, node by node, for reviews.
 *
 * Not in the tree yet: island actions and the events that run them (B2 defines them, editor plan C4 adds them to
 * client islands with a schema version whose migration only raises the version).
 */
export * from './names'
export * from './expression'
export * from './values'
export * from './urls'
export * from './html'
export * from './embed'
export * from './nodes'
export * from './components'
export * from './nesting'
export * from './limits'
export * from './walk'
export * from './validate'
export * from './migrations'
export * from './operations'
export * from './diff'
