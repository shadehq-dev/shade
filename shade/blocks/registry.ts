import type { BlockDefinition } from './define'
import { builtinBlocks } from './definitions'

// Any concrete definition is assignable here; the registry does not need prop-level typing.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBlockDefinition = BlockDefinition<any, any>

/**
 * Registered block types. Starts with the built-in blocks, so they exist wherever the registry is imported: a
 * module-level registration loop elsewhere is dropped by bundlers that tree-shake side effects (the admin's server
 * build did, leaving the API without its blocks).
 */
const builtins = (): [string, BlockDefinition][] => builtinBlocks.map(block => [block.type, block as unknown as BlockDefinition])
const registry = new Map<string, BlockDefinition>(builtins())

/** Adds a block type. Throws when the type name is already registered (modules must namespace). */
export function registerBlock(definition: AnyBlockDefinition): void {
  if (registry.has(definition.type)) {
    throw new Error(`Block type "${definition.type}" is already registered`)
  }
  registry.set(definition.type, definition as BlockDefinition)
}

export function getBlock(type: string): BlockDefinition | undefined {
  return registry.get(type)
}

/** All registered definitions in registration order. */
export function listBlocks(): BlockDefinition[] {
  return [...registry.values()]
}

/** Test helper: back to the built-in blocks only. */
export function clearBlocks(): void {
  registry.clear()
  for (const [type, block] of builtins()) registry.set(type, block)
}
