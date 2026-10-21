import type { ComponentInterface, ComponentLookup, ComponentProperty, TreeRules } from '@shadestack/tree'
import { BLOCK_SLOT } from '../fields'
import type { BlockDefinition } from './define'
import { getBlock } from './registry'

/*
 * The registry's node types (decision 0014): every registered block type (core's 17 standard blocks, a plugin's own,
 * an untrusted plugin's built from existing ones) is a component a node tree may name, as `@shadestack/tree` sees it.
 * Its props are `data` properties (plain JSON the block's own Zod schema checks, `validateBlocksValue`), its child
 * blocks stand in the slot `children` (when it takes children), and its variants are its own. It renders with its own
 * code (the Astro components, `html.ts`) until editor plan C9, so the tree sees it as a plain flow element: the
 * blocks' own nesting rules (`nesting.ts`) say where it may stand.
 */

const DATA: ComponentProperty = { type: 'data' }

/** Interfaces by definition, so a lookup on every node of every save builds each once. */
const interfaces = new WeakMap<BlockDefinition, ComponentInterface>()

function interfaceOf(definition: BlockDefinition): ComponentInterface {
  let found = interfaces.get(definition)
  if (!found) {
    const accepts = definition.nesting?.accepts
    const takesChildren = accepts === '*' || (accepts?.length ?? 0) > 0
    found = {
      props: Object.fromEntries(Object.keys(definition.props.shape).map(name => [name, DATA])),
      slots: takesChildren ? { [BLOCK_SLOT]: {} } : {},
      variants: definition.variants.map(variant => variant.value)
    }
    interfaces.set(definition, found)
  }
  return found
}

/** A registered block type as a component of the node tree, or undefined for a name that is none (deny by default). */
export const blockComponent: ComponentLookup = (name) => {
  // The registry is a Map: a name such as `constructor` finds nothing.
  const definition = getBlock(name)
  return definition ? interfaceOf(definition) : undefined
}

/** The rules the blocks field's trees are checked and changed with (`validateTree`, the tree operations). */
export function blockTreeRules(): TreeRules {
  return { kind: 'page', components: blockComponent }
}
