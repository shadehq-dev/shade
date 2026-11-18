import { createHmac } from 'node:crypto'
import { count, eq, inArray } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { lockProviderSettings, readProviderSecrets, readProviderSettings, writeProviderSettings } from '../../providers/server/index.ts'
import { emailObjections } from './email.sql.ts'

/*
 * An erased person's objection to list mail (GDPR Art. 21(3); decision 0010 point 31.6, decision 0018 point 3).
 * Erasing a person removes their subscriptions, and with them the record that they left. So that no list mails them
 * again through an import, erasing someone who had unsubscribed or complained keeps one row: a keyed hash of the
 * normalised address, nothing else. It is checked before every bulk send and on every import, and lifted only when the
 * person confirms a new sign-up themselves (fresh consent).
 *
 * The key: 32 bytes derived from APP_SECRET through the vault's HKDF hash key under the purpose label
 * `shade:email-objections` the first time it is needed, then kept sealed in core's state (`provider_settings`, row
 * `email-objections`). A one-way hash cannot be computed again under a new key without the address, so the key does not
 * follow APP_SECRET: it is a sealed secret like a provider's, and `rotate-secrets` seals it again with the providers'
 * secrets. The hashes stay valid across a rotation, and APP_SECRET_PREVIOUS can go as usual.
 */

/** Core's state row that holds the sealed key. */
export const OBJECTIONS_ROW = 'email-objections'
const KEY_SECRET = 'hashKey'
/** The purpose label the key is derived under. */
export const OBJECTIONS_PURPOSE = 'shade:email-objections'

interface KeyContext { db: DbOrTx, vault?: ServiceContext['vault'] }

const normal = (address: string) => address.trim().toLowerCase()
const keyedHash = (key: Buffer, address: string) => createHmac('sha256', key).update(normal(address)).digest('hex')

/** The stored key, or null when none was made yet. Throws when one is stored that no key of the vault opens. */
async function storedKey(ctx: KeyContext): Promise<Buffer | null> {
  if (!(await readProviderSettings(ctx.db, OBJECTIONS_ROW)).secrets[KEY_SECRET]) return null
  const opened = (await readProviderSecrets(ctx, OBJECTIONS_ROW, [KEY_SECRET]))[KEY_SECRET]
  if (!opened) throw new Error('The key of erased people\'s objections is sealed with an APP_SECRET this instance does not have: put that secret in APP_SECRET_PREVIOUS')
  return Buffer.from(opened, 'hex')
}

/** The key, made and stored the first time (under the row's lock, so two erasures at once make one). */
async function keyToWrite(ctx: ServiceContext): Promise<Buffer> {
  const found = await storedKey(ctx)
  if (found) return found
  if (!ctx.vault) throw new Error('Keeping an erased person\'s objection needs the vault')
  const vault = ctx.vault
  return ctx.db.transaction(async (tx) => {
    await lockProviderSettings(tx, OBJECTIONS_ROW)
    const again = await storedKey({ db: tx, vault })
    if (again) return again
    const derived = vault.hash(OBJECTIONS_PURPOSE)
    await writeProviderSettings(tx, ctx, OBJECTIONS_ROW, {}, { [KEY_SECRET]: derived })
    return Buffer.from(derived, 'hex')
  })
}

/** Keeps the objection of an address that is being erased: its keyed hash only. Idempotent. */
export async function keepObjection(ctx: ServiceContext, address: string, now = new Date()): Promise<void> {
  const key = await keyToWrite(ctx)
  await ctx.db.insert(emailObjections).values({ addressHash: keyedHash(key, address), since: now }).onConflictDoNothing()
}

/** The addresses among `addresses` (lower case) an erased person objected with. No key yet means none. */
export async function objectedAmong(ctx: KeyContext, addresses: readonly string[]): Promise<Set<string>> {
  const wanted = [...new Set(addresses.map(normal))]
  if (!wanted.length) return new Set()
  const key = await storedKey(ctx)
  if (!key) return new Set()
  const byHash = new Map(wanted.map(address => [keyedHash(key, address), address]))
  const rows = await ctx.db.select({ addressHash: emailObjections.addressHash }).from(emailObjections).where(inArray(emailObjections.addressHash, [...byHash.keys()]))
  return new Set(rows.map(row => byHash.get(row.addressHash)!))
}

/** When the address's objection was kept, or null: for the person's lookup (the hash itself is never shown). */
export async function objectionSince(ctx: KeyContext, address: string): Promise<Date | null> {
  const key = await storedKey(ctx)
  if (!key) return null
  const [row] = await ctx.db.select({ since: emailObjections.since }).from(emailObjections).where(eq(emailObjections.addressHash, keyedHash(key, address)))
  return row?.since ?? null
}

/** The person confirmed a new sign-up themselves: their objection is lifted (fresh consent). */
export async function liftObjection(ctx: KeyContext, address: string): Promise<void> {
  const key = await storedKey(ctx)
  if (key) await ctx.db.delete(emailObjections).where(eq(emailObjections.addressHash, keyedHash(key, address)))
}

/** How many objections are kept, for the Lists screen. */
export async function countObjections(db: DbOrTx): Promise<number> {
  const [row] = await db.select({ value: count() }).from(emailObjections)
  return row?.value ?? 0
}
