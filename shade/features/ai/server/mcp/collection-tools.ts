import type { CollectionVerb } from '../../../entries/shared'
import type { Action } from '../../../../platform/actions'
import { EntryFilter } from '../../../entries/shared/entries'
import { Id } from '../../../../platform/common'
import * as z from 'zod'
import { defineTool } from './spec'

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

export const listCollectionsTool = defineTool({
  name: 'list_collections',
  description: 'List the content types (collections) available to you, with their fields, so you can read and draft entries.',
  action: 'pages.read',
  readOnly: true,
  input: z.object({}),
  // TODO(09-collections): listCollections() filtered to `ai.read`; fields as kind/name/label/options/required.
  handler: async () => {
    throw new Error('Not implemented')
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
  // TODO(09-collections): require `ai.read`; listEntries(ctx, collection, …).
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const getEntryTool = defineTool({
  name: 'get_entry',
  description: 'Get one entry of a collection with all its fields and its current version id (needed to save a draft).',
  action: collectionAction('read'),
  readOnly: true,
  input: z.object({ collection: CollectionSlug, id: z.string().min(1).max(64) }),
  // TODO(09-collections): require `ai.read`; getEntry / getSingleton for id "1".
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const createDraftEntryTool = defineTool({
  name: 'create_draft_entry',
  description: 'Create a new, unpublished entry in a collection. A human reviews and publishes it.',
  action: collectionAction('create'),
  readOnly: false,
  input: z.object({ collection: CollectionSlug, data: z.record(z.string(), z.unknown()) }),
  // TODO(09-collections): require `ai.write`; createEntry(ctx, collection, { data, note: 'Created by AI' }).
  handler: async () => {
    throw new Error('Not implemented')
  }
})

export const updateDraftEntryTool = defineTool({
  name: 'update_draft_entry',
  description: 'Change fields of an entry as a new draft version (only the given fields change). The published version is untouched.',
  action: collectionAction('update'),
  readOnly: false,
  input: z.object({
    collection: CollectionSlug,
    id: z.string().min(1).max(64),
    data: z.record(z.string(), z.unknown()),
    baseVersionId: Id.nullable().describe('The latestVersionId from get_entry; the save fails if someone changed the entry since.')
  }),
  // TODO(09-collections): require `ai.write`; merge `data` over the current working copy, then saveEntry.
  handler: async () => {
    throw new Error('Not implemented')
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

