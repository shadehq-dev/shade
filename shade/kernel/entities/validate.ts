import type { EntityDeclaration, EntityField } from './define.ts'

/*
 * What a whole model of entity declarations must hold before it is planned or generated (RS5a): the names, and
 * that a declaration names only its own module's tables — a `refersTo` names an entity of the same module or a
 * table the kernel or core owns, never another module's. Throws one Error listing every problem.
 */

/** kebab-case, like a collection's slug. */
const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
/** camelCase, like a field's name. */
const CAMEL = /^[a-z][a-zA-Z0-9]*$/

/**
 * Tables the kernel and core's always-on parts own, which an entity of any module may refer to. A module's own
 * entities cover the rest: a declaration never names another module's table. `contacts` is core's (decision 0002
 * point 24): modules' tables refer to it (`contactReference`), so an entity may too.
 */
const KERNEL_AND_CORE_TABLES = new Set(['team_members', 'accounts', 'contacts'])

/** Every field of `fields`, and of their groups and repeaters (whose nested fields sit under `fields`). */
function* allFields(fields: readonly EntityField[]): Generator<EntityField> {
  for (const field of fields) {
    yield field
    const nested = (field as { fields?: unknown }).fields
    if (Array.isArray(nested)) yield* allFields(nested as EntityField[])
  }
}

/**
 * Checks a module's entity declarations: names kebab-case and unique, modules named, and every `refersTo` naming
 * an entity of the same module or a kernel/core table. Throws one Error listing every problem.
 */
export function validateEntities(entities: readonly EntityDeclaration[]): void {
  const problems: string[] = []
  const names = new Set<string>()
  for (const entity of entities) {
    const where = `Entity "${entity.name}"`
    if (!KEBAB.test(entity.name)) problems.push(`${where}: name must be kebab-case`)
    if (names.has(entity.name)) problems.push(`${where}: duplicate name`)
    names.add(entity.name)
    if (!entity.module) problems.push(`${where}: module is missing`)
    if (entity.behaviour !== 'record' && entity.behaviour !== 'content') problems.push(`${where}: behaviour must be "record" or "content"`)
    if (entity.behaviour === 'content' && entity.events) problems.push(`${where}: a content entity keeps the entries' events; it declares none`)
    const fieldNames = new Set<string>()
    for (const field of allFields(entity.fields)) {
      if (!CAMEL.test(field.name)) problems.push(`${where}, field "${field.name}": name must be camelCase`)
      if (fieldNames.has(field.name)) problems.push(`${where}, field "${field.name}": duplicate name`)
      fieldNames.add(field.name)
      if (field.refersTo && !KERNEL_AND_CORE_TABLES.has(field.refersTo) && !sameModule(entities, entity, field.refersTo)) {
        problems.push(`${where}, field "${field.name}": refersTo "${field.refersTo}" is not an entity of module "${entity.module}" nor a kernel/core table`)
      }
      if (field.refersTo && field.kind === 'relation') problems.push(`${where}, field "${field.name}": a relation names its target in "to"; refersTo is for the other field kinds`)
    }
  }
  if (problems.length) throw new Error(`Invalid entity declarations:\n${problems.map(problem => `- ${problem}`).join('\n')}`)
}

/** Whether `target` is an entity declared by the same module as `entity` (checked across the whole model). */
function sameModule(entities: readonly EntityDeclaration[], entity: EntityDeclaration, target: string): boolean {
  return entities.some(other => other !== entity && other.module === entity.module && other.name === target)
}
