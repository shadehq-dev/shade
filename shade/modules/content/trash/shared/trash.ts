import * as z from 'zod'
import { ListQuery } from '../../../../kernel/common.ts'

/*
 * The trash (decision 0008 point 14): the entries and media deleted, until they are restored, deleted forever, or
 * retention deletes them after the trash's period. One list for both, on the Trash screen.
 */

/** What is in the trash: an entry of a collection, or a media item. */
export const TrashType = z.enum(['entry', 'media'])
export type TrashType = z.infer<typeof TrashType>

/** The Trash screen's list: both types, most recently deleted first, or one `type`. */
export const TrashQuery = ListQuery.pick({ page: true, perPage: true }).extend({ type: TrashType.optional() })
export type TrashQuery = z.infer<typeof TrashQuery>

/** An item in the trash. */
export interface TrashItem {
  type: TrashType
  /** The entry's collection; null for media. */
  collection: string | null
  /** The collection's singular name; null for media. */
  collectionLabel: string | null
  id: string
  /** The entry's title when it was deleted, or the file's name. */
  title: string
  deletedAt: string
  /** Who deleted it, by name; null when unknown (the system, or an account since removed). */
  deletedBy: string | null
  /** When retention deletes it forever. */
  purgeAt: string
  /**
   * Set on an entry the reader's custom role may not restore or delete forever: its limit on the collection reaches only
   * their own or their groups' entries (decision 0010 point 19).
   */
  limited?: true
}

/** What emptying the trash did: how many went, and how many stay (still used, or more than one request takes). */
export interface EmptyTrashResult {
  deleted: number
  kept: number
}
