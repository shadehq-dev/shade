import type { BlockDefinition } from './define'
import { builtinBlocks } from './definitions'
import { setBlockFields } from '../fields'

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
/** Blocks registered while the API runs: those of untrusted plugins, replaced as a whole when they change (0007). */
let runtime = new Map<string, BlockDefinition>()

/** Adds a block type. Throws when the type name is already registered (modules must namespace). */
export function registerBlock(definition: AnyBlockDefinition): void {
  if (registry.has(definition.type)) {
    throw new Error(`Block type "${definition.type}" is already registered`)
  }
  registry.set(definition.type, definition as BlockDefinition)
}

/**
 * Replaces the blocks registered at runtime (untrusted plugins' blocks built from existing blocks, decision 0007).
 * Throws when a type is already registered by a built-in block or a trusted plugin.
 */
export function setRuntimeBlocks(definitions: readonly AnyBlockDefinition[]): void {
  const next = new Map<string, BlockDefinition>()
  for (const definition of definitions) {
    if (registry.has(definition.type) || next.has(definition.type)) throw new Error(`Block type "${definition.type}" is already registered`)
    next.set(definition.type, definition as BlockDefinition)
  }
  runtime = next
}

/** Forgets a block type a plugin registered (the plugin loader's reset before it loads again). */
export function unregisterBlock(type: string): void {
  registry.delete(type)
}

export function getBlock(type: string): BlockDefinition | undefined {
  return registry.get(type) ?? runtime.get(type)
}

/** All registered definitions in registration order, runtime blocks last. */
export function listBlocks(): BlockDefinition[] {
  return [...registry.values(), ...runtime.values()]
}

// The blocks field finds paths inside block trees through the registry (decision 0005): fields sit below blocks.
setBlockFields(type => getBlock(type)?.fields)
