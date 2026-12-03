import { createRegistry } from '../../../kernel/registry.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * "Who uses this?" (decision 0003). A part low on the map sometimes has to know what refers to its data: media, which
 * entries use an image; settings, whether there is any content before the default language may change. The parts that
 * hold those references (entries, for every collection, plugins' own included) sit above them, so they answer here:
 * each registers its answer when it loads, and the asking part reads them all without importing the answering one.
 * Registering a name again replaces its answer (a module evaluated again in development).
 */

/**
 * What uses a media item: an entry (in its working copy, `latest`, its published version, or both), or the site's
 * settings (the default social image), each answered by the part that keeps it.
 */
export interface MediaUser {
  /** Default `entry`. */
  kind?: 'entry' | 'settings'
  /** The entry's collection; null for the settings. */
  collection: string | null
  id: string
  title: string
  in: ('latest' | 'published')[]
  /** Field paths holding the reference. */
  locations: string[]
  /**
   * The entry is in the trash (decision 0008 point 14): it doesn't keep the item out of the trash, but does keep it from
   * being deleted forever.
   */
  trashed?: true
}

const mediaUsers = createRegistry<(db: DbOrTx, mediaId: string) => Promise<MediaUser[]>>('media users answer')

/** Adds an answer to "which entries use this media item?". */
export function registerMediaUsers(name: string, find: (db: DbOrTx, mediaId: string) => Promise<MediaUser[]>): void {
  mediaUsers.register(name, find)
}

/** Every registered answer's media users, in registration order. */
export async function findMediaUsers(ctx: DataContext, mediaId: string): Promise<MediaUser[]> {
  const accounts: MediaUser[] = []
  for (const find of mediaUsers.values()) accounts.push(...await find(db(ctx), mediaId))
  return accounts
}

const contentChecks = createRegistry<(db: DbOrTx) => Promise<boolean>>('content check')

/** Adds an answer to "is there any content?" (stored entries, whatever their language). */
export function registerContentCheck(name: string, check: (db: DbOrTx) => Promise<boolean>): void {
  contentChecks.register(name, check)
}

/** Whether any registered check finds content. */
export async function hasContent(ctx: DataContext): Promise<boolean> {
  for (const check of contentChecks.values()) if (await check(db(ctx))) return true
  return false
}

/** The names of the registered answers, for checking that SHADE's own are there once it has loaded. */
export function referenceSources(): { mediaUsers: string[], contentChecks: string[] } {
  return { mediaUsers: mediaUsers.names(), contentChecks: contentChecks.names() }
}
