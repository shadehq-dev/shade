import { type FieldDescriptor, getCollection, listCollections, type CollectionConfig, type CollectionVerb, EntryFilter, type Entry } from '../../../../modules/content/entries/shared/index.ts'
import { toTranslation } from '../../../../modules/content/entries/shared/index.ts'
import type { Action } from '../../../../kernel/actions.ts'
import { createEntry, getEntry, getSingleton, listEntries, saveEntry } from '../../../../modules/content/entries/server/index.ts'
import { Id } from '../../../../kernel/common.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { forbidden, notFound, validation } from '../../../../kernel/errors.ts'
import { can } from '../../../../kernel/permissions.ts'
import * as z from 'zod'
import { defineTool } from './spec.ts'

const CollectionSlug = z.string().regex(/^[a-z][a-z0-9-]*$/).max(64)
const collectionAction = (verb: CollectionVerb) => (input: { collection: string }) =>
  `collections.${input.collection}.${verb}` as Action

/*
 * Generic tools for collections that opt in with `ai: { read, write }`. Every handler must first check the
 * collection's `ai` option (FORBIDDEN "This collection is not available to AI" when off) — permission alone is
 * not enough, because ai users never get `collections.*` grants by default: give the ai user the action
 * explicitly in the collection's `access` when enabling `ai`.
 * Writes are drafts only: there is no publish or delete tool, and `saveEntry` never touches the published version.
 */

/**
 * The collection, when its `ai` option allows `need`. Writes also require drafts: `validateCollections` already
 * refuses `ai.write` without them, checked again because a save without drafts would go live at once.
 */
function aiCollection(slug: string, need: 'read' | 'write'): CollectionConfig {
  const config = getCollection(slug)
  if (!config) throw notFound(`Unknown collection "${slug}". Call list_collections for the available ones.`)
  if (!config.ai || !config.ai[need]) throw forbidden({ key: 'ai.errors.collectionNotForAi' }, 'This collection is not available to AI')
  if (need === 'write' && config.drafts === false) throw forbidden({ key: 'ai.errors.collectionNotForAi' }, 'This collection is not available to AI')
  return config
}

/**
 * The working copy; singletons have the single id "1". With `locale` (one of the site's other languages, decision
 * 0008): the text in that language, the default language's where there is none (listed in `meta.missing`).
 */
async function readEntry(ctx: ServiceContext, config: CollectionConfig, id: string, locale?: string): Promise<Entry> {
  if (!config.singleton) return getEntry(ctx, config.slug, id, locale ? { locale } : {})
  if (id !== '1') throw validation(`${config.labels.singular} is a single entry: use id "1"`)
  return getSingleton(ctx, config.slug, locale ? { locale } : {})
}

const Locale = z.string().max(10).optional().describe('One of the site\'s other languages: read or write the text in that language')

interface FieldSummary {
  kind: string
  name: string
  label: string
  required: boolean
  help?: string
  options?: unknown
  to?: string
  fields?: FieldSummary[]
}

/** A field as the model needs it to write valid data: nested fields (groups, repeaters) included. */
function describeField(field: FieldDescriptor): FieldSummary {
  const extra = field as { options?: unknown, to?: string, fields?: readonly FieldDescriptor[] }
  return {
    kind: field.kind,
    name: field.name,
    label: field.label,
    required: !!field.required,
    ...(field.help ? { help: field.help } : {}),
    ...(extra.options !== undefined ? { options: extra.options } : {}),
    ...(extra.to !== undefined ? { to: extra.to } : {}),
    ...(extra.fields ? { fields: extra.fields.map(describeField) } : {})
  }
}

export const listCollectionsTool = defineTool({
  name: 'list_collections',
  description: 'List the content types (collections) available to you, with their fields, so you can read and draft entries.',
  action: 'content.read',
  readOnly: true,
  input: z.object({}),
  handler: async (ctx) => {
    // Only what this ai user can actually read: the `ai` option and the permission (which also hides collections
    // of modules that are off).
    return listCollections()
      .filter(config => config.ai && config.ai.read && can(ctx.actor, `collections.${config.slug}.read` as Action))
      .map(config => ({
        slug: config.slug,
        labels: config.labels,
        ...(config.description ? { description: config.description } : {}),
        singleton: !!config.singleton,
        canWrite: !!(config.ai && config.ai.write) && can(ctx.actor, `collections.${config.slug}.update` as Action),
        fields: config.fields.map(describeField)
      }))
  }
})

export const listEntriesTool = defineTool({
  name: 'list_entries',
  description: 'List entries of a collection (working copies, including drafts). Filter with `where` like {"field":{"eq":"value"}}.',
  action: collectionAction('read'),
  readOnly: true,
  input: z.object({
    collection: CollectionSlug,
    where: EntryFilter.optional(),
    search: z.string().max(200).optional(),
    page: z.number().int().min(1).default(1),
    perPage: z.number().int().min(1).max(50).default(20)
  }),
  handler: async (ctx, input) => {
    aiCollection(input.collection, 'read')
    const { collection, ...query } = input
    return listEntries(ctx, collection, query)
  }
})

export const getEntryTool = defineTool({
  name: 'get_entry',
  description: 'Get one entry of a collection with all its fields and its current version id (needed to save a draft). With `locale`, the text is in that language and `meta.missing` lists the paths that still show the default language\'s text.',
  action: collectionAction('read'),
  readOnly: true,
  input: z.object({ collection: CollectionSlug, id: z.string().min(1).max(64), locale: Locale }),
  handler: async (ctx, input) => readEntry(ctx, aiCollection(input.collection, 'read'), input.id, input.locale)
})

export const createDraftEntryTool = defineTool({
  name: 'create_draft_entry',
  description: 'Create a new, unpublished entry in a collection. A human reviews and publishes it.',
  action: collectionAction('create'),
  readOnly: false,
  input: z.object({ collection: CollectionSlug, data: z.record(z.string(), z.unknown()) }),
  handler: async (ctx, input) => {
    aiCollection(input.collection, 'write')
    return createEntry(ctx, input.collection, { data: input.data, note: 'Created by AI' })
  }
})

export const updateDraftEntryTool = defineTool({
  name: 'update_draft_entry',
  description: 'Change fields of an entry as a new draft version (only the given fields change). The published version is untouched. With `locale`, only text that can be translated changes, in that language (read it with get_entry and the same `locale` first).',
  action: collectionAction('update'),
  readOnly: false,
  input: z.object({
    collection: CollectionSlug,
    id: z.string().min(1).max(64),
    data: z.record(z.string(), z.unknown()),
    baseVersionId: Id.nullable().describe('The latestVersionId from get_entry; the save fails if someone changed the entry since.'),
    locale: Locale
  }),
  handler: async (ctx, input) => {
    const config = aiCollection(input.collection, 'write')
    const current = await readEntry(ctx, config, input.id, input.locale)
    if (input.locale) {
      // A save replaces the language's text: what the AI did not change keeps its translation (or keeps falling back).
      const merged = { ...current.data, ...input.data }
      return saveEntry(ctx, input.collection, current.id, {
        data: toTranslation(config.fields, merged, current.data, new Set(current.meta.missing ?? [])),
        baseVersionId: input.baseVersionId,
        locale: input.locale,
        note: `Translated by AI (${input.locale})`
      })
    }
    return saveEntry(ctx, input.collection, current.id, {
      data: { ...current.data, ...input.data },
      baseVersionId: input.baseVersionId,
      note: 'Updated by AI'
    })
  }
})

/** Generic collection tools, registered after MCP_TOOLS. */
export const COLLECTION_TOOLS = [
  listCollectionsTool,
  listEntriesTool,
  getEntryTool,
  createDraftEntryTool,
  updateDraftEntryTool
] as const
