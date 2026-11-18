import { createHmac, randomBytes } from 'node:crypto'
import { and, eq, gt, lt, lte, or, sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { pluginOfContext } from '../../../kernel/context.ts'
import { parseInput } from '../../../kernel/errors.ts'
import { confirmContact } from '../../contacts/server/index.ts'
import { lockProviderSettings, readProviderSecrets, readProviderSettings, writeProviderSettings } from '../../../features/providers/server/index.ts'
import { registerRetention } from '../../../features/retention/server/index.ts'
import {
  CODE_ALPHABET, IssueCodeInput, IssueTypedCodeInput, normalizeCode, RedeemCodeInput,
  type PeekedCode, type RedeemedCode
} from '../shared/codes.ts'
import { codes } from './codes.sql.ts'

/*
 * Codes and signed links (decision 0055 point 7.8). An owner (a plugin, or core's own parts) issues a secret for one
 * purpose and one subject, with an expiry and a use limit. Redeeming is one conditional update, so two redeems at once
 * never pass the limit. A refusal never says why: wrong, expired, used up and another owner's are all the same `null`.
 * - A link carries a token of 256 random bits (`issueLink`), in base64url.
 * - A typed code (`issueCode`) uses the readable alphabet (`CODE_ALPHABET`), 10 characters (50 bits) by default; the
 *   owner's route limits how often it can be tried.
 * A link that names the contact it was sent to confirms that contact when it is redeemed (decision 0053 point 6.3).
 *
 * Only a keyed hash of the secret is kept (HMAC-SHA256): a short typed code has too little entropy for a plain hash,
 * and with the key out of the database a dump cannot be used to check guesses. The key is derived once from APP_SECRET
 * through the vault (purpose `shade:codes`) and kept sealed in core's state (`provider_settings`, row `codes`), as the
 * erased people's objections keep theirs: `rotate-secrets` seals it again with the providers' secrets, so every code
 * keeps working across a rotation and APP_SECRET_PREVIOUS can go as usual.
 */

/** Core's state row that holds the sealed key, and the purpose label it is derived under. */
export const CODES_ROW = 'codes'
export const CODES_PURPOSE = 'shade:codes'
const KEY_SECRET = 'hashKey'

interface KeyContext { db: DbOrTx, vault?: ServiceContext['vault'] }

/** The stored key, or null when none was made yet. Throws when one is stored that no key of the vault opens. */
async function storedKey(ctx: KeyContext): Promise<Buffer | null> {
  if (!(await readProviderSettings(ctx.db, CODES_ROW)).secrets[KEY_SECRET]) return null
  const opened = (await readProviderSecrets(ctx, CODES_ROW, [KEY_SECRET]))[KEY_SECRET]
  if (!opened) throw new Error('The key of codes and signed links is sealed with an APP_SECRET this instance does not have: put that secret in APP_SECRET_PREVIOUS')
  return Buffer.from(opened, 'hex')
}

/** The key, made and stored the first time (under the row's lock, so two first issues at once make one). */
async function keyToWrite(ctx: ServiceContext): Promise<Buffer> {
  const found = await storedKey(ctx)
  if (found) return found
  if (!ctx.vault) throw new Error('Issuing a code needs the vault')
  const vault = ctx.vault
  return ctx.db.transaction(async (tx) => {
    await lockProviderSettings(tx, CODES_ROW)
    const again = await storedKey({ db: tx, vault })
    if (again) return again
    const derived = vault.hash(CODES_PURPOSE)
    await writeProviderSettings(tx, ctx, CODES_ROW, {}, { [KEY_SECRET]: derived })
    return Buffer.from(derived, 'hex')
  })
}

const keyedHash = (key: Buffer, secret: string) => createHmac('sha256', key).update(secret).digest('hex')

/** Who issues and redeems: the plugin of the context, or core. */
const ownerOf = (ctx: ServiceContext) => pluginOfContext(ctx) ?? 'core'

async function store(ctx: ServiceContext, input: ReturnType<typeof IssueCodeInput.parse>, secret: string, now: Date): Promise<void> {
  const key = await keyToWrite(ctx)
  await ctx.db.insert(codes).values({
    owner: ownerOf(ctx),
    purpose: input.purpose,
    subject: input.subject,
    hash: keyedHash(key, secret),
    contactId: input.contactId ?? null,
    expiresAt: new Date(now.getTime() + input.expiresInMs),
    maxUses: input.maxUses,
    createdAt: now
  })
}

/**
 * A signed link's token for `purpose` and `subject`: shown once and kept only as a keyed hash. `linkUrl` (links.ts)
 * makes the address it goes in.
 */
export async function issueToken(ctx: ServiceContext, input: IssueCodeInput, now = new Date()): Promise<string> {
  const parsed = parseInput(IssueCodeInput, input)
  const token = randomBytes(32).toString('base64url')
  await store(ctx, parsed, token, now)
  return token
}

/** A random code in the readable alphabet, for a person to type (a ticket's, an invite's). */
export function randomCode(length: number): string {
  // 256 is a multiple of 32: every byte gives one character without bias.
  return [...randomBytes(length)].map(byte => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('')
}

/** A code people type, for `purpose` and `subject`: shown once and kept only as a keyed hash. */
export async function issueCode(ctx: ServiceContext, input: IssueTypedCodeInput, now = new Date()): Promise<string> {
  const { length, ...parsed } = parseInput(IssueTypedCodeInput, input)
  const code = randomCode(length)
  await store(ctx, parsed, code, now)
  return code
}

/** The secret's hash as stored: a link's token as it is, a typed code normalised; null when it cannot be one or no code was ever issued. */
async function hashOf(ctx: KeyContext, secret: string, typed: boolean): Promise<string | null> {
  const text = typed ? normalizeCode(secret) : secret
  if (!text) return null
  const key = await storedKey(ctx)
  return key ? keyedHash(key, text) : null
}

/** The row a secret opens now: this owner's, this purpose, not expired. */
function current(ctx: ServiceContext, purpose: string, hash: string, now: Date) {
  return and(eq(codes.owner, ownerOf(ctx)), eq(codes.purpose, purpose), eq(codes.hash, hash), gt(codes.expiresAt, now))
}

async function peek(ctx: ServiceContext, input: RedeemCodeInput, typed: boolean, now: Date): Promise<PeekedCode | null> {
  const { purpose, secret } = parseInput(RedeemCodeInput, input)
  const hash = await hashOf(ctx, secret, typed)
  if (!hash) return null
  const [row] = await ctx.db.select({ subject: codes.subject, uses: codes.uses, maxUses: codes.maxUses }).from(codes).where(current(ctx, purpose, hash, now))
  return row ? { subject: row.subject, left: Math.max(0, row.maxUses - row.uses) } : null
}

async function redeem(ctx: ServiceContext, input: RedeemCodeInput, typed: boolean, now: Date): Promise<RedeemedCode | null> {
  const { purpose, secret } = parseInput(RedeemCodeInput, input)
  const hash = await hashOf(ctx, secret, typed)
  if (!hash) return null
  // One statement: the row is locked while it is counted, so a second redeem at once sees the new count.
  const [row] = await ctx.db.update(codes).set({ uses: sql`${codes.uses} + 1`, lastUsedAt: now })
    .where(and(current(ctx, purpose, hash, now), lt(codes.uses, codes.maxUses)))
    .returning({ subject: codes.subject, contactId: codes.contactId })
  if (!row) return null
  if (row.contactId) await confirmContact(ctx, row.contactId)
  return { subject: row.subject }
}

/**
 * What a link opens and how many uses it has left, without using it (the page that asks before the button is
 * pressed, which can then say "done already" to the person holding it); null when it is wrong or expired.
 */
export const peekToken = (ctx: ServiceContext, input: RedeemCodeInput, now = new Date()) => peek(ctx, input, false, now)
/** Uses a link once, atomically under its limit: what it opens, or null when it does not work (never why). */
export const redeemToken = (ctx: ServiceContext, input: RedeemCodeInput, now = new Date()) => redeem(ctx, input, false, now)
/** What a typed code opens and how many uses it has left, without using it; null when it is wrong or expired. */
export const peekCode = (ctx: ServiceContext, input: RedeemCodeInput, now = new Date()) => peek(ctx, input, true, now)
/** Uses a typed code once, atomically under its limit: what it opens, or null when it does not work (never why). */
export const redeemCode = (ctx: ServiceContext, input: RedeemCodeInput, now = new Date()) => redeem(ctx, input, true, now)

// Codes that no longer work are kept a while (a person who follows an old link is told it does not work, either way),
// then deleted: the expired ones, and the used-up ones after their last use.
registerRetention({
  key: 'codes',
  label: 'retention.kinds.codes',
  defaultDays: 30,
  minDays: 1,
  purge: async (db, before) => (await db.delete(codes)
    .where(or(lte(codes.expiresAt, before), and(sql`${codes.uses} >= ${codes.maxUses}`, lte(codes.lastUsedAt, before))))
    .returning({ id: codes.id })).length
})
