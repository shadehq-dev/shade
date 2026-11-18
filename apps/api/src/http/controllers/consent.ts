import { eraseConsentReceipts, findConsentReceipts, isUserAccountsOn, listConsentConfigurations, resolveUserSession, storeConsentReceipt } from '@shadestack/core/services'
import { ConsentReceiptLookup } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body } from '../input.ts'

/*
 * Proof of consent (decision 0018 point 6): a visitor's receipt on the user API (routes/user.ts), and the banner's
 * configurations and the receipts by id for admins (routes/api.ts). A receipt id travels in the body, never in a URL.
 */

/** A choice's receipt from the site's banner; with the user's account when they are signed in. Answers 204. */
export async function receipt(c: Ctx) {
  const { runtime } = c.var
  const session = await isUserAccountsOn(runtime.db) ? await resolveUserSession(await runtime.userAuth, c.req.raw.headers) : null
  await storeConsentReceipt(runtime.db, await c.req.json().catch(() => null), session?.user?.id ?? null)
  c.header('cache-control', 'no-store')
  return c.body(null, 204)
}

export const configurations = async (c: Ctx) => c.json(await listConsentConfigurations(c.var.ctx))
export const findReceipts = async (c: Ctx) => c.json(await findConsentReceipts(c.var.ctx, (await body(c, ConsentReceiptLookup)).receiptId))
export const eraseReceipts = async (c: Ctx) => c.json({ deleted: await eraseConsentReceipts(c.var.ctx, (await body(c, ConsentReceiptLookup)).receiptId) })
