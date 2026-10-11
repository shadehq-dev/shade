import { getBlock } from './registry'

/**
 * The nesting rules of `NestingRules`, in one place: `validateBlockTree` (server, on save) and `canContain`
 * (editor and MCP tree operations) both call this, so what the editor offers and what the server accepts
 * cannot drift apart.
 *
 * Returns why a block of `childType` may not be placed directly inside `parentType` (`null` = top level), or
 * `null` when it may. `ancestors` are the types above the parent, outermost first (the parent itself may be
 * included or not). Child counts are not checked here.
 */
export function nestingProblem(parentType: string | null, childType: string, ancestors: readonly string[] = []): string | null {
  const child = getBlock(childType)
  if (!child) return `Unknown block type "${childType}"`
  const rules = child.nesting ?? {}

  if (parentType === null) {
    return rules.allowTopLevel === false ? `${child.label} cannot be placed at the top level` : null
  }

  const parent = getBlock(parentType)
  if (!parent) return `Unknown block type "${parentType}"`
  const accepts = parent.nesting?.accepts ?? []
  if (accepts !== '*' && accepts.length === 0) return `${parent.label} cannot contain other blocks`
  if (accepts !== '*' && !accepts.includes(childType)) return `${parent.label} cannot contain ${child.label}`

  if (rules.allowedParents) {
    if (rules.allowedParents.length === 0) return `${child.label} can only be placed at the top level`
    if (!rules.allowedParents.includes(parentType)) {
      const names = rules.allowedParents.map(type => getBlock(type)?.label ?? type).join(', ')
      return `${child.label} can only be placed inside ${names}`
    }
  }

  if (rules.noSelfNesting && (parentType === childType || ancestors.includes(childType))) {
    return `${child.label} cannot be placed inside another ${child.label}`
  }
  return null
}
