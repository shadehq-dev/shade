import type { ServiceContext } from '../../../kernel/context'

/*
 * kv (decision 0010; decision 0003 point 4): every plugin's own key-value storage with atomic counters, stored in
 * Postgres (`plugin_kv`), behind the `kv` capability. A foundation provider; the plugin is the one core made the
 * context for (`pluginOfContext`), never `ctx.plugin`.
 *
 * Scaffold (plugin platform, Phase 3): the types and the signature. Untrusted plugins' storage stays in
 * `uploaded_plugin_data` until the kv pull request moves it here.
 */

/** A kv value: anything JSON can hold. */
export type KvValue = string | number | boolean | null | KvValue[] | { [key: string]: KvValue }

/** One plugin's kv, as `pluginKv(ctx)` gives it (the SDK's `PluginKv`). */
export interface PluginKv {
  get<T extends KvValue = KvValue>(key: string): Promise<T | null>
  /** Sets a value; `ttlMs` makes it expire. */
  set(key: string, value: KvValue, options?: { ttlMs?: number }): Promise<void>
  delete(key: string): Promise<void>
  /** Keys starting with `prefix`, in key order, at most `limit` (default 100), after `cursor`. */
  list(options?: { prefix?: string, limit?: number, cursor?: string }): Promise<{ keys: { key: string, updatedAt: string }[], cursor: string | null }>
  /** Adds `by` (default 1) to a counter atomically and returns the new count. */
  increment(key: string, by?: number): Promise<number>
  /** The same kv scoped to one user account: found, exported and erased with it (`personal: 'user'`). */
  forUser(userId: string): PluginKv
}

/** Today's sandbox limits, the `kv` capability's defaults (decision 0010). */
export const KV_DEFAULT_MAX_KEYS = 10_000
export const KV_MAX_MAX_KEYS = 100_000
export const KV_DEFAULT_MAX_VALUE_BYTES = 256 * 1024
export const KV_MAX_MAX_VALUE_BYTES = 1024 * 1024

/** The kv of the plugin core made `ctx` for; FORBIDDEN without the `kv` capability. */
export function pluginKv(ctx: ServiceContext): PluginKv {
  void ctx
  // TODO(Dimitri): `pluginOfContext`; quotas in the transaction; atomic increment; capability check (plugin platform
  // design §4.9 kv, §3.5). Foundation can't import the plugin manager's `assertCapability`: reach it through a kernel
  // registry or port.
  throw new Error('Not built yet: pluginKv')
}
