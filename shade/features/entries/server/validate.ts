import { createExpressionChecker, editProblems, SCHEMA_VERSION, validateTree, walkNodes, type EditorRole, type NodeTree, type ValidateTreeOptions } from '@shadestack/tree'
import { buildEntrySchema, columnName } from '../shared'
import { and, eq, ne } from 'drizzle-orm'
import type * as z from 'zod'
import type { Action } from '../../../kernel/actions'
import type { ValidationIssue } from '../../../kernel/common'
import type { ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { fromZodError, INVALID_INPUT, validation } from '../../../kernel/errors'
import { can as checkCan } from '../../../kernel/permissions'
import { findVisitorRoute } from '../../../kernel/plugins/loader'
import { holdsJson, type FieldDescriptor } from '../../../fields'
import { readLanguages } from '../../settings/server'
import type { Data } from './mapping'
import { idColumn, type Key } from './entry-rows'
import type { Model } from './model'
import { collectReferences, missingReferenceIssues } from './refs'
import { saveCheckIssues } from './save-checks'
import { treeComponentsOf, treeEmbedsActionOf, treeInteractionsOf, treeRolesOf } from './tree-components'
import { treeDataChecks, treeForms } from './outside'
import { runFieldCheck, type FieldCheckContext } from './field-checks'
import { column } from './model'

/*
 * What an entry's data must satisfy before it is saved or published: the collection's schema, every tree field, every
 * json field's check, the owner's save checks, the references that must exist and a published slug that is free.
 */

/** A Zod error's issues with their paths under `data.`, as they appear in the request body; keys carried (decision 0029). */
export const underData = (error: z.ZodError): ValidationIssue[] =>
  (fromZodError(error).issues ?? []).map(issue => ({ ...issue, path: issue.path ? `data.${issue.path}` : 'data' }))

/** An issue's key and values (decision 0029), when it has them: kept when the issue moves under another path. */
const keyedIssue = (issue: object): Pick<ValidationIssue, 'key' | 'params'> => {
  const { key, params } = issue as Pick<ValidationIssue, 'key' | 'params'>
  return { ...(typeof key === 'string' ? { key } : {}), ...(params ? { params } : {}) }
}

/**
 * Which raw HTML embeds a save's tree fields may hold (editor plan rule 1: a separate permission): `'any'`, only the
 * ones `kept` as they are stored (by node id, with the same HTML), or none (undefined: the collection's owner names no
 * action for embeds, `treeEmbeds`).
 */
type EmbedRule = 'any' | { kept: ReadonlyMap<string, string> } | undefined

/**
 * What a save may change in the entry's tree fields: which embeds they may hold (`embeds`), and, for a builder or a
 * content editor (editor plan C6, decision 0022: the collection's owner names a designer's and a builder's actions,
 * `treeRoles`), their `role` with the entry as it is stored, to compare each tree with. Undefined fields: no limit.
 */
export interface TreeRights {
  embeds?: EmbedRule
  role?: Exclude<EditorRole, 'design'>
  stored?: unknown
  /** The entry's id, whose interactions its trees may play (C7); absent or null: a new entry, which has none. */
  entryId?: string | null
  /** The entry's data as it is stored, which a json field's check may read (absent: a new entry, or a publish). */
  storedData?: () => Promise<unknown>
}

/**
 * The tree rights of `ctx`'s actor saving in `model`: any embed with the collection's embed action, else only the
 * embeds of what is stored now, unchanged; and their editor role, with what is stored (`stored`, read only when needed).
 */
export async function treeRights(ctx: ServiceContext, model: Model, stored: () => Promise<unknown>): Promise<TreeRights> {
  const embedAction = treeEmbedsActionOf(model.slug)
  const roles = treeRolesOf(model.slug)
  const role: EditorRole | undefined = !roles || checkCan(ctx.actor, roles.design as Action) ? undefined : checkCan(ctx.actor, roles.build as Action) ? 'build' : 'content'
  const mayEmbed = !embedAction || checkCan(ctx.actor, embedAction as Action)
  const data = role || !mayEmbed ? await stored() : undefined
  return {
    ...(embedAction ? { embeds: mayEmbed ? 'any' as const : { kept: embedsIn(data) } } : {}),
    ...(role ? { role, stored: data ?? null } : {})
  }
}

/** The embeds anywhere in stored entry data, by node id: their HTML. */
function embedsIn(value: unknown): Map<string, string> {
  const found = new Map<string, string>()
  const stack: unknown[] = [value]
  while (stack.length) {
    const next = stack.pop()
    if (!next || typeof next !== 'object') continue
    if (Array.isArray(next)) {
      stack.push(...next)
      continue
    }
    const node = next as Record<string, unknown>
    if (node.type === 'embed' && typeof node.id === 'string' && typeof node.html === 'string') found.set(node.id, node.html)
    stack.push(...Object.values(node))
  }
  return found
}

/**
 * Validates entry data: the collection's Zod schema in `mode`, then every tree field with `validateTree` (decision
 * 0014) and every json field with its plugin's check (decision 0005): the value each gives back replaces the input.
 * Tree fields hold the embeds `embeds` lets them. `ctx` is the caller's; `db` is where to read (a publish's
 * transaction). Throws VALIDATION with every issue.
 */
export async function validateData(ctx: ServiceContext, db: DbOrTx, model: Model, data: unknown, mode: 'draft' | 'publish', rights: TreeRights = {}): Promise<Data> {
  const { embeds } = rights
  const parsed = buildEntrySchema(model.config, mode).safeParse(data)
  if (!parsed.success) throw validation(INVALID_INPUT, 'Invalid input', underData(parsed.error))
  const value = parsed.data as Data
  // An item template (decision 0013) binds its content to the items of the collection it is the template for.
  const templateFor = model.config.templates ? value[model.config.templates.collection] : undefined
  const rootSource = typeof templateFor === 'string' && templateFor ? `collection:${templateFor}` : undefined
  const languages = holdsTree(model.fields) ? await readLanguages(db) : undefined
  // A tree's bindings read the entry's own fields (an item template's item instead, decision 0013), the site, the data
  // sources' items and, in a server island, the visitor; a client island's route calls name visitor routes of plugins
  // that are on (editor plan C4); its component instances name components of the collection owner's library (C5);
  // its forms are sent to published forms of the form builder (C5c).
  const components = languages ? await treeComponentsOf(db, model.slug) : undefined
  const forms = languages ? await treeForms()(db, value) : undefined
  // Its islands play the entry's own interactions (C7).
  const interactions = languages ? await treeInteractionsOf(db, model.slug, rights.entryId ?? null) : undefined
  const trees: TreeChecks = languages
    ? {
        languages: { default: languages.default, others: languages.others.map(other => other.code) },
        expressions: createExpressionChecker(treeDataChecks().treeTypes(model.fields, rootSource)),
        visitorRoutes: findVisitorRoute,
        ...(forms ? { forms } : {}),
        ...(components ? { components } : {}),
        ...(interactions ? { interactions } : {}),
        ...(embeds ? { embeds: true, ...(embeds === 'any' ? {} : { kept: embeds.kept }) } : {}),
        ...(rights.role ? { role: rights.role, stored: rights.stored } : {})
      }
    : {}
  const issues = validateTrees(model.fields, value, 'data', trees)
  if (holdsJson(model.fields)) {
    // A publish (no stored data given) checks the version going live again; anything else is someone's change.
    const read = rights.storedData
    let stored: Promise<unknown> | undefined
    const storedData = read ? () => (stored ??= read()) : async () => undefined
    const context = { ctx, db, collection: model.slug, entryId: rights.entryId ?? null, mode, stage: read ? 'save' as const : 'publish' as const }
    issues.push(...await checkJsonFields(model.fields, value, 'data', context, storedData))
  }
  if (issues.length) throw validation({ key: 'entries.errors.invalidContent' }, 'Invalid content', issues)
  return value
}

/**
 * How an entry's tree fields are checked: the site's languages, the checker of its bindings, the routes it may call, its
 * components, whether it may hold embeds, and, for someone who may not add or change them, the ones it may keep; for a
 * builder or a content editor, their `role` and the stored value of the same fields (`stored`).
 */
type TreeChecks = Pick<ValidateTreeOptions, 'languages' | 'expressions' | 'visitorRoutes' | 'forms' | 'components' | 'interactions' | 'embeds'> & {
  kept?: ReadonlyMap<string, string>
  role?: Exclude<EditorRole, 'design'>
  stored?: unknown
}

/** The stored value of field `name` of `stored` (entry data, a group's or a repeater item's), or undefined. */
const storedField = (stored: unknown, name: string): unknown => (stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>)[name] : undefined)

/** A stored tree field's tree, or an empty one (a new entry, a field that was empty). */
const storedTree = (value: unknown): NodeTree => (value && typeof value === 'object' && Array.isArray((value as NodeTree).nodes) ? value as NodeTree : { version: SCHEMA_VERSION, nodes: [] })

/**
 * The entry's tree fields, in groups and repeaters too: `validateTree` with `trees`' lookups, and their Each nodes'
 * data sources; the roles and locks (C6) and the embeds kept against what is stored.
 */
function validateTrees(fields: readonly FieldDescriptor[], data: Data, base: string, trees: TreeChecks = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  for (const field of fields) {
    const value = data[field.name]
    const at = `${base}.${field.name}`
    if (field.kind === 'tree') {
      // Elements, text in the site's languages, logic, components, embeds and bindings to what `treeTypes` gives
      // (decision 0014, editor plan C3–C5); what the collection's owner gives no lookup for is refused.
      const { kept, role, stored, ...options } = trees
      const result = validateTree(value, options)
      if (result.ok) {
        data[field.name] = result.tree
        issues.push(...treeDataChecks().eachIssues(result.tree, at))
        if (kept) {
          walkNodes(result.tree, (node) => {
            if (node.type === 'embed' && kept.get(node.id) !== node.html) issues.push({ path: at, message: 'Only someone who may embed HTML adds or changes an embed', key: 'entries.errors.embedRight' })
          })
        }
        // A builder or a content editor changes only what their role may, and nothing a lock keeps (C6).
        if (role) issues.push(...editProblems(storedTree(storedField(stored, field.name)), result.tree, role).map(problem => ({ path: at, message: problem.message, ...keyedIssue(problem) })))
      } else issues.push(...result.issues.map(issue => ({ path: issue.path ? `${at}.${issue.path}` : at, message: issue.message, ...keyedIssue(issue) })))
    } else if (field.kind === 'group' && value) {
      issues.push(...validateTrees(field.fields, value as Data, at, { ...trees, stored: storedField(trees.stored, field.name) }))
    } else if (field.kind === 'repeater' && Array.isArray(value)) {
      const items = storedField(trees.stored, field.name)
      value.forEach((item, index) => issues.push(...validateTrees(field.fields, item as Data, `${at}.${index}`, { ...trees, stored: Array.isArray(items) ? items[index] : undefined })))
    }
  }
  return issues
}

/**
 * The entry's json fields, in groups and repeaters too: each value through its plugin's check (`field-checks.ts`), the
 * value it gives back in its place. `stored` reads the stored value of the same place (`storedField`).
 */
async function checkJsonFields(fields: readonly FieldDescriptor[], data: Data, base: string, context: Omit<FieldCheckContext, 'path'>, stored: () => Promise<unknown>): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = []
  for (const field of fields) {
    const value = data[field.name]
    const at = `${base}.${field.name}`
    const storedHere = async () => storedField(await stored(), field.name)
    if (field.kind === 'json') {
      const result = await runFieldCheck(field.check, value, { ...context, path: at }, storedHere)
      if (result.ok) data[field.name] = result.value
      else issues.push(...result.issues)
    } else if (field.kind === 'group' && value) {
      issues.push(...await checkJsonFields(field.fields, value as Data, at, context, storedHere))
    } else if (field.kind === 'repeater' && Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        const storedItem = async () => {
          const items = await storedHere()
          return Array.isArray(items) ? items[index] : undefined
        }
        issues.push(...await checkJsonFields(field.fields, item as Data, `${at}.${index}`, context, storedItem))
      }
    }
  }
  return issues
}

/** Whether `fields` (or the members of their groups and repeaters) hold a tree field, whose text needs the site's languages. */
function holdsTree(fields: readonly FieldDescriptor[]): boolean {
  return fields.some(field => field.kind === 'tree' || ((field.kind === 'group' || field.kind === 'repeater') && holdsTree(field.fields)))
}

export async function assertReferencesExist(db: DbOrTx, model: Model, data: Data): Promise<void> {
  const issues = await missingReferenceIssues(db, collectReferences(model.fields, data))
  if (issues.length) throw validation({ key: 'entries.errors.referencesGone' }, 'Some referenced items no longer exist', issues)
}
/** The collection owner's save checks (`save-checks.ts`): VALIDATION with their issues under `data.`. */
export async function assertSaveChecks(ctx: ServiceContext, tx: DbOrTx, model: Model, key: Key | null, data: Data): Promise<void> {
  const issues = await saveCheckIssues(tx, model.slug, { id: key === null ? null : String(key), data }, ctx)
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues.map(issue => ({ ...issue, path: issue.path ? `data.${issue.path}` : 'data' })))
}
/**
 * The slug must be free among what is live, not only among the latest versions: a page renamed in a draft keeps its old
 * slug live until it is published, and another page publishing that slug would give two pages one address.
 */
export async function publishedSlugIssues(tx: DbOrTx, model: Model, key: Key, data: Record<string, unknown>): Promise<ValidationIssue[]> {
  const field = model.config.slugField
  const value = field ? data[field] : undefined
  if (!field || !model.versions || typeof value !== 'string' || !value) return []
  const main = model.main.table
  const versions = model.versions.table
  const [other] = await tx.select({ id: idColumn(model) }).from(main)
    .innerJoin(versions, eq(column(main, 'published_version_id'), column(versions, 'id')))
    .where(and(eq(column(versions, columnName(field)), value), ne(idColumn(model), key)))
    .limit(1)
  return other ? [{ path: `data.${field}`, message: `Another published ${model.config.labels.singular.toLowerCase()} has the address "${value}": change one of the two first` }] : []
}
