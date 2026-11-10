/**
 * `@shadestack/tree`: the website editor's page tree (decision 0014, editor plan B1). Framework-free; its types are the
 * contract the expressions (B2), styles (B3), rendering core (B4), interactions (B5), accessibility checker (B6), the
 * editor (track C) and core's blocks field (platform step 6) build on.
 *
 * - **Nodes** (`nodes.ts`): element, text, component instance, If/Else, Each, Slot, island and embed, in a versioned
 *   `NodeTree`, each with optional `locks` (C6); their strict schemas; `childLists` and friends to walk any node's lists.
 * - **Values** (`values.ts`): a literal or a binding; text per language (decision 0005); links, media images and data
 *   sources (decision 0005).
 * - **Expressions** (`expression.ts`): `@shadestack/expressions`' AST in bindings (decision 0014), the scope a binding
 *   sees, the checker hook and `createExpressionChecker`, which types expressions where they stand.
 * - **Events and actions** (`events.ts`): what elements inside client islands do when clicked, typed in or submitted.
 * - **HTML** (`html.ts`): the allowed tags and attributes; **URLs** (`urls.ts`): the scheme allow-lists;
 *   **embeds** (`embed.ts`): the first check on raw HTML.
 * - **Rules** (`nesting.ts`): what may stand where, shared by validation and the operations.
 * - **Components** (`components.ts`): what an instance is checked against, and `describeComponent` to compute where a
 *   component's slots stand and what it renders from its tree.
 * - `validateTree`: the gate before a tree is stored; `migrateTree` and `readTree`: schema versions.
 * - `insertNode`, `moveNode`, `removeNode`, `duplicateNode`, `updateNode`: immutable tree operations.
 * - `diffTrees`: what changed, node by node, for reviews.
 * - `editProblems` and friends: what each editor role (designer, builder, content editor) may change, and the locks.
 */
export * from './names.ts'
export * from './expression.ts'
export * from './events.ts'
export * from './values.ts'
export * from './urls.ts'
export * from './html.ts'
export * from './embed.ts'
export * from './nodes.ts'
export * from './components.ts'
export * from './definitions.ts'
export * from './widgets.ts'
export * from './nesting.ts'
export * from './limits.ts'
export * from './walk.ts'
export * from './validate.ts'
export * from './migrations.ts'
export * from './operations.ts'
export * from './diff.ts'
export * from './rights.ts'
