import type { DbOrTx } from '../db/index.ts'
import { createRegistry } from '../registry.ts'

/*
 * What core keeps for a plugin in its own tables (review foundation 1): its kv, its private files, its holds, time rules and
 * bookings, its planned notifications, its queued jobs not finished, who has its user roles, the forms connected to it.
 * Each feature registers how that data of one plugin is backed up and forgotten, and uninstalling a plugin runs them
 * all, so the plugin manager never lists them by hand. A plugin's own tables and collections are its manifest's, which uninstall reads itself.
 *
 * Kept on purpose, not registered: a plugin's payments (bookkeeping records, with their own legal period) and its
 * webhook deliveries (the delivery log, purged by its retention). Both outlive the plugin, as the audit log does.
 */

export interface PluginOwnedData {
  /** `kv`, `files`, `holds`, `time-rules`, `notifications`, `jobs`, `user-roles`, `forms`. */
  key: string
  /** The plugin's rows, by table name, for the uninstall's backup; none when nothing is worth keeping. */
  backup?: (db: DbOrTx, plugin: string) => Promise<Record<string, unknown[]>>
  /** Deletes the plugin's rows in the uninstall's transaction; how many, by what was forgotten (in its audit entry). */
  forget: (tx: DbOrTx, plugin: string) => Promise<Record<string, number>>
}

const owned = createRegistry<PluginOwnedData>('plugin data')

/** Registers a kind of data core keeps for plugins (its feature, at import). */
export function registerPluginOwnedData(data: PluginOwnedData): void {
  owned.register(data.key, data)
}

/** Every kind, in registration order. */
export function pluginOwnedData(): PluginOwnedData[] {
  return owned.values()
}
