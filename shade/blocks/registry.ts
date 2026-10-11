import type { BlockDefinition } from './define'

// Any concrete definition is assignable here; the registry does not need prop-level typing.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBlockDefinition = BlockDefinition<any, any>

const registry = new Map<string, BlockDefinition>()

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

/** Test helper: removes every registration. */
export function clearBlocks(): void {
  registry.clear()
}
