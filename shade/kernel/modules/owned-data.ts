import type { DbOrTx } from '../db/index.ts'
import { createRegistry } from '../registry.ts'

/*
 * What core keeps for a module in its own tables (review foundation 1): its kv, its private files, its holds, time rules and
 * bookings, its planned notifications, its queued jobs not finished, who has its account roles.
 * Each feature registers how that data of one module is backed up and forgotten, and uninstalling a module runs them
 * all, so the module manager never lists them by hand. A module's own tables and collections are its manifest's, which uninstall reads itself.
 *
 * Kept on purpose, not registered: a module's webhook deliveries (the delivery log, purged by its retention). They
 * outlive the module, as the audit log does.
 */

interface ModuleOwnedData {
  /** `kv`, `files`, `holds`, `time-rules`, `notifications`, `jobs`, `account-roles`. */
  key: string
  /** The module's rows, by table name, for the uninstall's backup; none when nothing is worth keeping. */
  backup?: (db: DbOrTx, plugin: string) => Promise<Record<string, unknown[]>>
  /** Deletes the module's rows in the uninstall's transaction; how many, by what was forgotten (in its audit entry). */
  forget: (tx: DbOrTx, plugin: string) => Promise<Record<string, number>>
}

const owned = createRegistry<ModuleOwnedData>('plugin data')

/** Registers a kind of data core keeps for modules (its feature, at import). */
export function registerModuleOwnedData(data: ModuleOwnedData): void {
  owned.register(data.key, data)
}

/** Every kind, in registration order. */
export function moduleOwnedData(): ModuleOwnedData[] {
  return owned.values()
}
