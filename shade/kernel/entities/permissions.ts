import type { ActionClass } from '../actions.ts'
import type { EntityDeclaration, EntityVerb } from './define.ts'

/*
 * The permission names a record entity's routes and service check (RS5b, RS2a's shape): `<module>.<entity>.read`,
 * `.create`, `.update`, `.delete`. A module renames or merges them in the declaration (`permissions`), so two verbs may
 * share one action. The names are gathered with the hand-written ones in `shade/exports/permissions.ts` — a module
 * spreads `entityActionsOf` into its `defineModulePermissions` actions — and registered as the module's actions at
 * start. Pure configuration: browser-safe imports only.
 */

/** The verbs every record entity has, in the order the routes and the service list them. */
export const ENTITY_VERBS: readonly EntityVerb[] = ['read', 'create', 'update', 'delete']

/** The action a verb of `entity` checks, as the declaration names it: `<module>.<entity>.<verb>` by default. */
export function entityActionOf(entity: Pick<EntityDeclaration, 'module' | 'name' | 'permissions'>, verb: EntityVerb): string {
  return entity.permissions?.[verb] ?? `${entity.module}.${entity.name}.${verb}`
}

/** Every action of `entity`, by verb, with the declaration's renames and merges applied. */
export function entityActionNames(entity: Pick<EntityDeclaration, 'module' | 'name' | 'permissions'>): Record<EntityVerb, string> {
  return Object.fromEntries(ENTITY_VERBS.map(verb => [verb, entityActionOf(entity, verb)])) as Record<EntityVerb, string>
}

/**
 * What a module declares for its record entities, to spread into its `defineModulePermissions` actions (gathered in
 * `shade/exports/permissions.ts` like the hand-written ones): every action of every entity, with its classes. Merged
 * names carry the union of their verbs' classes, so a merged `delete` stays `never-ai`.
 */
export function entityActionsOf(entities: readonly Pick<EntityDeclaration, 'module' | 'name' | 'permissions'>[]): Record<string, readonly ActionClass[]> {
  const actions = new Map<string, Set<ActionClass>>()
  for (const entity of entities) {
    for (const verb of ENTITY_VERBS) {
      const action = entityActionOf(entity, verb)
      const classes = actions.get(action) ?? new Set<ActionClass>()
      // Deleting a record is a person's, as deleting an entry is (decision 0010 point 4).
      if (verb === 'delete') classes.add('never-ai')
      actions.set(action, classes)
    }
  }
  return Object.fromEntries([...actions].map(([action, classes]) => [action, [...classes]]))
}
