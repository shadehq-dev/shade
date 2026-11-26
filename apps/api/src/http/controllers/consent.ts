import { eraseConsentReceipts, findConsentReceipts, isAccountsOn, listConsentConfigurations, resolveAccountSession, storeConsentReceipt } from '@shadestack/core/services'
import { ConsentReceiptLookup } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body } from '../input.ts'

/*
 * Proof of consent (decision 0017 point 6): a visitor's receipt on the account API (routes/account.ts), and the banner's
 * configurations and the receipts by id for admins (routes/api.ts). A receipt id travels in the body, never in a URL.
 */

/** A choice's receipt from the site's banner; with the account's account when they are signed in. Answers 204. */
export async function receipt(c: Ctx) {
  const { runtime } = c.var
  const session = await isAccountsOn(runtime.db) ? await resolveAccountSession(await runtime.accountAuth, c.req.raw.headers) : null
  await storeConsentReceipt(runtime.db, await c.req.json().catch(() => null), session?.account?.id ?? null)
  c.header('cache-control', 'no-store')
  return c.body(null, 204)
}

export const configurations = async (c: Ctx) => c.json(await listConsentConfigurations(c.var.ctx))
export const findReceipts = async (c: Ctx) => c.json(await findConsentReceipts(c.var.ctx, (await body(c, ConsentReceiptLookup)).receiptId))
export const eraseReceipts = async (c: Ctx) => c.json({ deleted: await eraseConsentReceipts(c.var.ctx, (await body(c, ConsentReceiptLookup)).receiptId) })
