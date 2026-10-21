import type * as z from 'zod'
import type { Database } from '../../../kernel/db'
import type { CapabilityData, CapabilityDefinition, CapabilityEntry } from '../../../kernel/plugins/capabilities'

/*
 * The `kv` capability's definition, its privacy entry and its retention purge (decision 0010; decision 0018). Each
 * provider registers the capability it gives from its own `manifest.ts`.
 *
 * Scaffold (plugin platform, Phase 3): signatures only, and nothing registers at import. Not listed in
 * `exports/manifest-parts.ts` until it is built.
 */

/** The `kv` capability's parameters. */
export type KvParams = Omit<CapabilityEntry, 'need'> & { maxKeys?: number, maxValueBytes?: number, data: CapabilityData }

/** The `kv` capability's strict parameter schema: `maxKeys` (max 100 000), `maxValueBytes` (max 1 MB), `data`. */
export function kvParamsSchema(): z.ZodType<KvParams> {
  // TODO(Dimitri): `data` rules of §3.6 (plugin platform design §3.2 kv, §3.6).
  throw new Error('Not built yet: kvParamsSchema')
}

/** How SHADE knows the `kv` capability: allowed for both kinds, optional, with its data declaration. */
export function kvCapability(): CapabilityDefinition<KvParams> {
  // TODO(Dimitri): `data` rules of §3.6 (plugin platform design §3.2 kv, §3.6): the kv definition, registered with
  // `registerCapability` from this file once it is listed in `exports/manifest-parts.ts`.
  throw new Error('Not built yet: kvCapability')
}

/** Registers kv's privacy entry: a user's keys (`personal: 'user'`) are found, exported and erased with the account. */
export function registerKvPrivacy(): void {
  // TODO(Dimitri): `data` rules of §3.6 (plugin platform design §3.6: the privacy entry for `personal: 'user'`).
  throw new Error('Not built yet: registerKvPrivacy')
}

/** Deletes a plugin's kv rows older than its retention kind's period (by `updated_at`); returns how many. */
export async function purgeKv(db: Database, plugin: string, before: Date): Promise<number> {
  void [db, plugin, before]
  // TODO(Dimitri): `data` rules of §3.6 (plugin platform design §3.6: the retention purge, kv rows by `updated_at`).
  throw new Error('Not built yet: purgeKv')
}
