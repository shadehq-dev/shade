import { createRegistry } from '../../../../kernel/registry.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import type { SealedCount, Vault } from '../../../../kernel/vault.ts'

/*
 * The bridges to the switched capability modules (RS9g's inversion of the `packages` pairs in
 * `ALWAYS_NEEDS_SWITCHED`): the always-on module manager needs a few things of the kv, notify, realtime, channels and
 * webhooks parts, and imports no switched module — each of those parts registers its bridge here at load (from its
 * `server/manifest.ts`), through this front door, the way the files part registers its hashes with backups (RS9f).
 * A bridge that no part registered answers nothing: the capability's part is not loaded, so there is nothing of it
 * to call (a switched module stays loaded while off, so its bridge registers regardless of its switch).
 */

/** A value a module keeps in kv (the kv part's `KvValue`, spelled out here so this part imports no switched one). */
export type BridgeKvValue = string | number | boolean | null | BridgeKvValue[] | { [key: string]: BridgeKvValue }

/** One module's kv, as the kv part's `moduleKv(ctx)` gives it (the shape the bridge calls). */
export interface BridgeModuleKv {
  get<T extends BridgeKvValue = BridgeKvValue>(key: string): Promise<T | null>
  set(key: string, value: BridgeKvValue, options?: { ttlMs?: number, ifUnchanged?: BridgeKvValue }): Promise<void>
  delete(key: string): Promise<void>
  list(options?: { prefix?: string, limit?: number, cursor?: string }): Promise<{ keys: { key: string, updatedAt: string }[], cursor: string | null }>
  increment(key: string, by?: number): Promise<number>
}

/** A stored kv row, as this part reads it (the kv part owns the table; this is the shape it uses). */
export interface KvRow {
  key: string
  value: unknown
  counter: number | null
}

/** The kv part's bridge: sandbox packages' kv calls, a removed module's keys, and the admin pages' values. */
export interface KvBridge {
  /** The module's keys as stored, for its backup before uninstalling and its export. */
  rowsOf(ctx: DataContext, plugin: string): Promise<KvRow[]>
  /** One `kv.*` call of an untrusted module, answered by kv's own service as the module itself. */
  moduleKv(ctx: ServiceContext): BridgeModuleKv
  /** What an admin page saved under `admin:<slug>`. */
  readAdminValue(ctx: DataContext, plugin: string, key: string): Promise<{ value: unknown, updatedAt: Date } | null>
  /** Saves an admin page's values under `admin:<slug>`. */
  writeAdminValue(ctx: DataContext, plugin: string, key: string, value: Record<string, unknown>, baseUpdatedAt?: string | null): Promise<void>
}

/** The notify part's bridge: a sandbox package's notifications to the admins, and cancelling them. */
export interface NotifyBridge {
  notify(ctx: ServiceContext, input: { to: { email: string }, subject: string, text: string }, options?: { key?: string, at?: Date }): Promise<void>
  cancelUnder(ctx: ServiceContext, key: string): Promise<number>
}

/** The realtime part's bridge: a sandbox package's `realtime.send`. */
export interface RealtimeBridge {
  sendUpdate(ctx: ServiceContext, topic: string): Promise<void>
}

/** What a secrets-keeping part answers when APP_SECRET rotates (the webhooks and channels parts' bridges). */
export interface SecretsBridge {
  /** Its stored secrets not sealed with the vault's current key. */
  countOldSecrets(ctx: DataContext, vault: Vault): Promise<number>
  /** Seals its stored secrets again, `batchSize` rows at a time. */
  resealSecrets(ctx: DataContext, vault: Vault, batchSize: number): Promise<SealedCount>
}

/** The webhooks part's bridge: its secrets, and a module's failed deliveries in its health. */
export interface WebhooksBridge extends SecretsBridge {
  failedDeliveriesOf(ctx: DataContext, plugin: string): Promise<number>
  /** Up to `limit` of its sealed values, for the doctor's check that they open. */
  sampleSecrets(ctx: DataContext, limit: number): Promise<string[]>
}

const KV = createRegistry<KvBridge>('kv bridge')
const NOTIFY = createRegistry<NotifyBridge>('notify bridge')
const REALTIME = createRegistry<RealtimeBridge>('realtime bridge')
const SECRETS = createRegistry<SecretsBridge>('secrets bridge')
const WEBHOOKS = createRegistry<WebhooksBridge>('webhooks bridge')

/** Registers the kv part's bridge (the kv part, at load). */
export function registerKvBridge(name: string, bridge: KvBridge): void {
  KV.register(name, bridge)
}

/** Registers the notify part's bridge (the notify part, at load). */
export function registerNotifyBridge(name: string, bridge: NotifyBridge): void {
  NOTIFY.register(name, bridge)
}

/** Registers the realtime part's bridge (the realtime part, at load). */
export function registerRealtimeBridge(name: string, bridge: RealtimeBridge): void {
  REALTIME.register(name, bridge)
}

/** Registers a part's sealed-secrets bridge, as the channels part does (at load). */
export function registerSecretsBridge(name: string, bridge: SecretsBridge): void {
  SECRETS.register(name, bridge)
}

/** Registers the webhooks part's bridge (the webhooks part, at load). */
export function registerWebhooksBridge(name: string, bridge: WebhooksBridge): void {
  WEBHOOKS.register(name, bridge)
}

/** Every registered kv bridge, or the one named. */
export function kvBridge(name?: string): KvBridge | undefined {
  return name === undefined ? KV.values()[0] : KV.get(name)
}

/** Every registered notify bridge, or the one named. */
export function notifyBridge(name?: string): NotifyBridge | undefined {
  return name === undefined ? NOTIFY.values()[0] : NOTIFY.get(name)
}

/** Every registered realtime bridge, or the one named. */
export function realtimeBridge(name?: string): RealtimeBridge | undefined {
  return name === undefined ? REALTIME.values()[0] : REALTIME.get(name)
}

/** Every registered sealed-secrets bridge, or the one named. */
export function secretsBridge(name?: string): SecretsBridge | undefined {
  return name === undefined ? SECRETS.values()[0] : SECRETS.get(name)
}

/** Every registered webhooks bridge, or the one named. */
export function webhooksBridge(name?: string): WebhooksBridge | undefined {
  return name === undefined ? WEBHOOKS.values()[0] : WEBHOOKS.get(name)
}
