// Browser-safe imports only, as the kernel's `permissions.ts`: the admin registers collections' actions too (`useCan`).
import type { ActionClass } from '../../../../kernel/actions.ts'
import type { Actor, GrantableRole } from '../../../../kernel/actor.ts'
import { defineModulePermissions } from '../../../../kernel/module.ts'
import { actionClassesProblem, conditionOf, isRegistered, registerModuleActions, type EntryLimit, type FieldRule, type ModuleAction } from '../../../../kernel/permissions.ts'

/** A collection's action: its slug and its verb. */
const COLLECTION_ACTION = /^collections\.([a-z][a-z0-9-]*)\.(read|create|update|publish|delete)$/

/**
 * The content module's permissions (decision 0010). Entries are `collections.<slug>.*`, registered per collection
 * (`registerCollectionActions`).
 */
export const contentPermissions = defineModulePermissions('content', {
  namespaces: ['content', 'collections'],
  actions: {
    /**
     * Read the site's published content and its shared parts: settings, languages, data sources, and what
     * modules add to the read API (read tokens, editors, the ai role).
     */
    'content.read': []
  },
  grants: { editor: ['content.read'], ai: ['content.read'] },
  // Reading the site's public addresses and their titles.
  system: ['content.read'],
  // Reading published content is checked wherever it is served or read on someone's behalf.
  shared: ['content.read'],
  /** Making a preview link of entries (with `content.read`), as a person signed in. */
  steps: { 'content.preview.make': ['in-person', 'never-ai'] },
  // Each collection's actions, registered with the content model (`registerCollectionActions`).
  registers: COLLECTION_ACTION
})

/** A collection's verbs, each an action `collections.<slug>.<verb>`. */
const VERBS = ['read', 'create', 'update', 'publish', 'delete'] as const

/**
 * What every collection's verb carries (decision 0010 point 4): nobody but a person publishes or deletes entries. The
 * one exception is the delete of a collection that says `aiDeletes`, lifted over the AI's MCP token only (restoring and
 * purging stay a person's, `features/entries/server/trash.ts`).
 */
const VERB_CLASSES: Readonly<Partial<Record<(typeof VERBS)[number], readonly ActionClass[]>>> = { publish: ['never-ai'], delete: ['never-ai'] }

/**
 * Where the AI deletes an `aiDeletes` collection's entries (decision 0010 point 4 as amended on 27 November 2026): over
 * its MCP token, where entries' `can()` then asks for a context core made for the module that owns the collection. On
 * every other route (a data token, the admin's API) `never-ai` holds. Publishing's always does.
 */
const AI_DELETES_LIFT = { class: 'never-ai', surface: 'mcp' } as const

/** The verbs core's own work holds on every collection (decision 0010 point 16): reading the site's public addresses. */
const SYSTEM_VERBS: ReadonlySet<string> = new Set(['read'])

/** A collection's action as its slug and verb, or null for any other action. */
export function collectionActionOf(action: string): { slug: string, verb: string } | null {
  const match = COLLECTION_ACTION.exec(action)
  return match ? { slug: match[1]!, verb: match[2]! } : null
}

/** The classes a collection's action carries by its verb, whether or not the collection is registered; none for another action. */
export function collectionVerbClasses(action: string): readonly ActionClass[] {
  const verb = collectionActionOf(action)?.verb as (typeof VERBS)[number] | undefined
  return verb ? VERB_CLASSES[verb] ?? [] : []
}

/**
 * What a team member may do with one field of a collection's entries (decision 0010 point 18): change it (`edit`), only
 * see it (`read`) or not see it at all (`hidden`). Set per top-level field; the fields inside a group, repeater or blocks
 * field follow it.
 */
export type FieldAccess = 'edit' | FieldRule
/** A custom role's field rules: per collection slug, its top-level fields that are read only or hidden. */
export type FieldRules = Record<string, Record<string, FieldRule>>

/**
 * A custom role's entry limits (decision 0010 point 19): per collection slug, `group` or `own`; a collection not listed
 * is unlimited. It limits editing, deleting (the trash too) and publishing; viewing and creating stay as the collection
 * allows.
 */
export type EntryLimits = Record<string, EntryLimit>
/** The verbs an entry limit holds to the member's entries: editing, deleting and publishing (unpublishing). */
export const LIMITED_VERBS: ReadonlySet<string> = new Set(['update', 'delete', 'publish'])

const NO_FIELD_RULES: Readonly<Record<string, FieldRule>> = Object.freeze({})

/**
 * The fields of `collection` the actor may only read or may not see (decision 0010 point 18), by top-level field name:
 * the `fields` condition of their role's grants on the collection (`conditionOf`); a field not listed follows the
 * collection's own permission. Only an editor with a custom role has any, and every token of theirs (read, data,
 * automation) the same, since a token acts within its owner's role. Admins, editors with the defaults, AI team members,
 * modules, services and core's own work have none. The first verb's rules stand for all: a role's conditions are the
 * same on each of the collection's grants (the role service's `checkGrants` refuses others).
 */
export function fieldRulesOf(actor: Pick<Actor, 'role' | 'customRole'> | null | undefined, collection: string): Readonly<Record<string, FieldRule>> {
  for (const verb of VERBS) {
    const fields = conditionOf(actor, `collections.${collection}.${verb}`)?.fields
    if (fields) return fields
  }
  return NO_FIELD_RULES
}

/**
 * How far the actor's changes to the entries of `collection` reach (decision 0010 point 19): the `entries` condition of
 * their role's update, delete or publish grant on it (`conditionOf`), `group`, `own`, or null for every entry. Only an
 * editor with a custom role has a limit, and every token of theirs the same, since a token acts within its owner's
 * role. Admins, editors with the defaults, AI team members, modules, services and core's own work have none. The first
 * limited verb's limit stands for all: a role's conditions are the same on each of the collection's grants (the role
 * service's `checkGrants` refuses others).
 */
export function entryLimitOf(actor: Pick<Actor, 'role' | 'customRole'> | null | undefined, collection: string): EntryLimit | null {
  for (const verb of VERBS) {
    const entries = LIMITED_VERBS.has(verb) ? conditionOf(actor, `collections.${collection}.${verb}`)?.entries : undefined
    if (entries) return entries
  }
  return null
}

/** Each registered collection's top-level field names (`registerCollectionActions`), for checking field rules. */
const collectionFields = new Map<string, readonly string[]>()
/** Each registered collection's title field: its `titleField`, else its first text field, as the entries take it. */
const collectionTitles = new Map<string, string>()
/** The registered collections that hold one entry (singletons): they have no entry limits. */
const singletonCollections = new Set<string>()
/** Collections whose entries are the site's pages (`linkable`), set with their actions: no data token may be granted them. */
const pageCollections = new Set<string>()

/** Whether `collection` is registered now: what is kept of it above counts only then (a reset of the permissions forgets it). */
const isRegisteredCollection = (collection: string): boolean => isRegistered(`collections.${collection}.read`)

/**
 * What is wrong with a custom role's field rules, or null: each names a registered collection and one of its top-level
 * fields, and never hides the collection's title field, which shows in pickers, the trash and the audit log (it may
 * be read only).
 */
export function fieldRuleProblem(rules: Readonly<FieldRules>): string | null {
  for (const [collection, fields] of Object.entries(rules)) {
    const known = isRegisteredCollection(collection) ? collectionFields.get(collection) : undefined
    if (!known) return `"${collection}" is not a collection`
    const unknown = Object.keys(fields).filter(field => !known.includes(field))
    if (unknown.length) return `Not a field of ${collection}: ${unknown.join(', ')}`
    const title = collectionTitles.get(collection)
    if (title && fields[title] === 'hidden') return `"${title}" is the title field of ${collection}: it can be read only, not hidden`
  }
  return null
}

/** What is wrong with a custom role's entry limits, or null: each names a registered collection that is no singleton. */
export function entryLimitProblem(limits: Readonly<EntryLimits>): string | null {
  for (const collection of Object.keys(limits)) {
    if (!isRegisteredCollection(collection) || !collectionFields.has(collection)) return `"${collection}" is not a collection`
    if (singletonCollections.has(collection)) return `"${collection}" is a single entry, which nobody owns: it has no limit`
  }
  return null
}

/** A collection's title field, as field rules see it (`registerCollectionActions`), or null when it has none. */
export function titleFieldOf(collection: string): string | null {
  return isRegisteredCollection(collection) ? collectionTitles.get(collection) ?? null : null
}

/** Whether a data token may be granted this collection (decision 0010: no pages). Its actions must exist too. */
export const isDataTokenCollection = (slug: string): boolean => !(pageCollections.has(slug) && isRegisteredCollection(slug))

/** A data token's own actions from its collections (decision 0010): `read`, or every verb for `write`. */
export function dataTokenActions(grants: Readonly<Record<string, 'read' | 'write'>>): string[] {
  return Object.entries(grants).flatMap(([slug, access]) => (access === 'write' ? [...VERBS] : ['read']).map(verb => `collections.${slug}.${verb}`))
}

/**
 * Registers `collections.<slug>.<verb>` for every collection with its default grants (API at startup, admin SPA at
 * load), as content's actions (`registerModuleActions`): each with its verb's classes and those its definition adds;
 * the delete of a collection that says `aiDeletes` with its `never-ai` lifted over MCP; reading held by core's own
 * work; and owned by the module that declares the collection (`plugin`), or by content. Admins get everything; a collection without `access` grants editors every verb; AI team members get nothing
 * here — their access goes through the collection's `ai` option and MCP (read and drafts only).
 */
export function registerCollectionActions(
  collections: readonly { slug: string, plugin?: string, access?: Partial<Record<GrantableRole, readonly string[]>>, classes?: readonly ActionClass[], aiDeletes?: boolean, linkable?: boolean, singleton?: boolean, titleField?: string, fields?: readonly { name: string, kind: string }[] }[]
): void {
  for (const collection of collections) {
    const problem = collection.classes === undefined ? null : actionClassesProblem(`collections.${collection.slug}`, collection.classes)
    if (problem) throw new Error(problem)
  }
  const actions: Record<string, ModuleAction> = {}
  const roleGrants: Partial<Record<GrantableRole, string[]>> = { editor: [], ai: [] }
  for (const collection of collections) {
    for (const verb of VERBS) {
      const action = `collections.${collection.slug}.${verb}`
      actions[action] = {
        classes: [...VERB_CLASSES[verb] ?? [], ...collection.classes ?? []],
        ...(verb === 'delete' && collection.aiDeletes === true ? { lift: AI_DELETES_LIFT } : {}),
        ...(SYSTEM_VERBS.has(verb) ? { system: true } : {}),
        ...(collection.plugin === undefined ? {} : { plugin: collection.plugin })
      }
    }
    const access = collection.access ?? { editor: VERBS }
    for (const [role, granted] of Object.entries(access) as [GrantableRole, readonly string[]][]) {
      roleGrants[role]?.push(...granted.map(verb => `collections.${collection.slug}.${verb}`))
    }
  }
  registerModuleActions('content', actions, roleGrants)
  // The site's pages (entries with an address of their own) are never a data token's (decision 0010).
  for (const collection of collections) {
    if (collection.linkable) pageCollections.add(collection.slug)
    else pageCollections.delete(collection.slug)
    collectionFields.set(collection.slug, (collection.fields ?? []).map(field => field.name))
    if (collection.singleton) singletonCollections.add(collection.slug)
    else singletonCollections.delete(collection.slug)
    const title = collection.titleField ?? collection.fields?.find(field => field.kind === 'text')?.name
    if (title) collectionTitles.set(collection.slug, title)
    else collectionTitles.delete(collection.slug)
  }
}
