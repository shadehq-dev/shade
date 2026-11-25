import { createHmac, randomBytes } from 'node:crypto'
import { and, eq, gt, lt, lte, or, sql } from 'drizzle-orm'
import { isUniqueViolation } from '../../../kernel/service-helpers.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { pluginOfContext } from '../../../kernel/context.ts'
import { conflict, parseInput } from '../../../kernel/errors.ts'
import { confirmContact } from '../../contacts/server/index.ts'
import { lockProviderSettings, readProviderSecrets, readProviderSettings, writeProviderSettings } from '../../../features/providers/server/index.ts'
import { registerRetention } from '../../../features/retention/server/index.ts'
import {
  CODE_ALPHABET, IssueCodeInput, IssueTypedCodeInput, normalizeChosenCode, normalizeCode, RedeemCodeInput, ReleaseCodeInput,
  type PeekedCode, type RedeemedCode
} from '../shared/codes.ts'
import { codes } from './codes.sql.ts'

/*
 * Codes and signed links (decision 0055 point 7.8). An owner (a plugin, or core's own parts) issues a secret for one
 * purpose and one subject, with an expiry and a use limit. Redeeming is one conditional update, so two redeems at once
 * never pass the limit. A refusal never says why: wrong, expired, used up and another owner's are all the same `null`.
 * - A link carries a token of 256 random bits (`issueLink`), in base64url.
 * - A typed code (`issueCode`) uses the readable alphabet (`CODE_ALPHABET`), 10 characters (50 bits) by default; the
 *   owner's route limits how often it can be tried. Or its owner gives the text (`text`, a shop's `SUMMER25`): letters and
 *   digits, read back by case only. One text works for one subject of a purpose at a time.
 * - `releaseCode` gives a use back, for what used it and then did not happen (an order never paid).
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
function randomCode(length: number): string {
  // 256 is a multiple of 32: every byte gives one character without bias.
  return [...randomBytes(length)].map(byte => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('')
}

/**
 * A code people type, for `purpose` and `subject`: random, or the `text` its owner chose; kept only as a keyed hash.
 * A chosen text whose code for this purpose has not expired is CONFLICT, also when it is used up (a use may still be
 * given back); one that has expired is issued again.
 */
export async function issueCode(ctx: ServiceContext, input: IssueTypedCodeInput, now = new Date()): Promise<string> {
  const { length, text, ...parsed } = parseInput(IssueTypedCodeInput, input)
  if (text === undefined) {
    const code = randomCode(length ?? 10)
    await store(ctx, parsed, code, now)
    return code
  }
  const code = text.toUpperCase()
  const key = await keyToWrite(ctx)
  // An expired code of the same text goes first: its subject's uses are over.
  await ctx.db.delete(codes).where(and(eq(codes.owner, ownerOf(ctx)), eq(codes.purpose, parsed.purpose), eq(codes.hash, keyedHash(key, code)), lte(codes.expiresAt, now)))
  try {
    await store(ctx, parsed, code, now)
  } catch (error) {
    if (isUniqueViolation(error, 'codes_owner_purpose_hash_idx')) throw conflict({ key: 'codes.errors.inUse' }, 'This code is in use already')
    throw error
  }
  return code
}

/**
 * The hashes a secret may be stored as, in the order to try: a link's token as it is; a typed code as chosen (by case
 * only), then in the readable alphabet (O as 0). None when it cannot be one or no code was ever issued.
 */
async function hashesOf(ctx: KeyContext, secret: string, typed: boolean): Promise<string[]> {
  const texts = typed ? [normalizeChosenCode(secret), normalizeCode(secret)] : [secret]
  const distinct = [...new Set(texts.filter((text): text is string => Boolean(text)))]
  if (!distinct.length) return []
  const key = await storedKey(ctx)
  return key ? distinct.map(text => keyedHash(key, text)) : []
}

/** The row a secret opens now: this owner's, this purpose, not expired. */
function current(ctx: ServiceContext, purpose: string, hash: string, now: Date) {
  return and(eq(codes.owner, ownerOf(ctx)), eq(codes.purpose, purpose), eq(codes.hash, hash), gt(codes.expiresAt, now))
}

async function peek(ctx: ServiceContext, input: RedeemCodeInput, typed: boolean, now: Date): Promise<PeekedCode | null> {
  const { purpose, secret } = parseInput(RedeemCodeInput, input)
  for (const hash of await hashesOf(ctx, secret, typed)) {
    const [row] = await ctx.db.select({ subject: codes.subject, uses: codes.uses, maxUses: codes.maxUses }).from(codes).where(current(ctx, purpose, hash, now))
    if (row) return { subject: row.subject, left: Math.max(0, row.maxUses - row.uses) }
  }
  return null
}

async function redeem(ctx: ServiceContext, input: RedeemCodeInput, typed: boolean, now: Date): Promise<RedeemedCode | null> {
  const { purpose, secret } = parseInput(RedeemCodeInput, input)
  for (const hash of await hashesOf(ctx, secret, typed)) {
    // One statement: the row is locked while it is counted, so a second redeem at once sees the new count.
    const [row] = await ctx.db.update(codes).set({ uses: sql`${codes.uses} + 1`, lastUsedAt: now })
      .where(and(current(ctx, purpose, hash, now), lt(codes.uses, codes.maxUses)))
      .returning({ subject: codes.subject, contactId: codes.contactId })
    if (!row) continue
    if (row.contactId) await confirmContact(ctx, row.contactId)
    return { subject: row.subject }
  }
  return null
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

/**
 * Gives back one use of a typed code that `subject` used, when what used it did not happen (an order never paid): true
 * when a use was given back, false when none was (never used, another subject's, or purged). An expired code gets it
 * back too, and stays expired. Its owner calls it once per use, as it called `redeemCode`.
 */
export async function releaseCode(ctx: ServiceContext, input: ReleaseCodeInput): Promise<boolean> {
  const { purpose, secret, subject } = parseInput(ReleaseCodeInput, input)
  for (const hash of await hashesOf(ctx, secret, true)) {
    const [row] = await ctx.db.update(codes).set({ uses: sql`${codes.uses} - 1` })
      .where(and(eq(codes.owner, ownerOf(ctx)), eq(codes.purpose, purpose), eq(codes.hash, hash), eq(codes.subject, subject), gt(codes.uses, 0)))
      .returning({ id: codes.id })
    if (row) return true
  }
  return false
}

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
