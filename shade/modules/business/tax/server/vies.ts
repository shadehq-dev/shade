import type * as z from 'zod'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { parseInput } from '../../../../kernel/errors.ts'
import { guardedFetch, type OutboundSeams } from '../../../../kernel/outbound.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { isVatNumberOf, normalizeVatNumber } from '../shared/supply.ts'
import { VatNumberCheckInput, type VatNumberCheck } from '../shared/settings.ts'
import { taxSettings } from './tax.sql.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * Checking a VAT number in VIES (decision 0002 point 21.6, decision 0002 point 25): the European Commission's register of
 * EU VAT numbers. An outside call, so the business's choice (decision 0001 point 10): off by default, switched on by an
 * admin on the VAT rates screen, made through the kernel's outbound path with tax's own breaker. Only the number goes:
 * its country code and the digits. When VIES does not answer (a timeout, an error, a member state's service down, the
 * breaker open), the number's format decides, and the caller records that.
 */

/** VIES's REST service: one POST per number. */
const VIES_URL = 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number'
const VIES_HOST = new URL(VIES_URL).host
/** VIES answers slowly at times; a checkout waits this long at most before the format decides. */
const VIES_TIMEOUT_MS = 5000

let seams: OutboundSeams = {}
/** Test stand-ins for the connection (never the real VIES in a test). */
export function setTaxSeams(given: OutboundSeams): void {
  seams = given
}

/** Whether VAT numbers are checked in VIES. */
async function viesOn(db: DbOrTx): Promise<boolean> {
  const [row] = await db.select({ vies: taxSettings.vies }).from(taxSettings)
  return row?.vies ?? false
}

/** Switches the VIES check on or off. Permission `settings.update`. Audited (`tax.vies.update`). */
export async function setVatNumberCheck(ctx: ServiceContext, input: z.input<typeof VatNumberCheckInput>): Promise<{ vies: boolean }> {
  assertCan(ctx.actor, 'settings.update')
  const { vies } = parseInput(VatNumberCheckInput, input)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const values = { vies, updatedAt: new Date(), updatedBy: teamMemberIdOf(ctx) }
    await tx.insert(taxSettings).values({ id: true, ...values }).onConflictDoUpdate({ target: taxSettings.id, set: values })
    await recordAudit(withDb(ctx, tx), ctx, { action: 'tax.vies.update', targetType: 'tax-settings', targetId: 'vies', summary: vies ? 'VAT numbers are checked in VIES' : 'VAT numbers are no longer checked in VIES', meta: { vies } })
  })
  return { vies }
}

/** VIES's answer: valid, invalid, or null when it did not say (a member state's service down, too many requests). */
async function askVies(country: string, number: string): Promise<boolean | null> {
  // Greece's VAT numbers and VIES use `EL`; the number goes without its prefix.
  const countryCode = number.slice(0, 2)
  const response = await guardedFetch(VIES_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept': 'application/json' },
    body: JSON.stringify({ countryCode, vatNumber: number.slice(2) })
  }, { check: url => (url.protocol === 'https:' && url.host === VIES_HOST ? { allow: true } : { allow: false, reason: 'host' }) }, { ...seams, owner: 'tax', timeoutMs: VIES_TIMEOUT_MS, redirect: 'error' })
  if (!response.ok) return null
  const answer = await response.json() as { valid?: unknown, accountError?: unknown }
  if (answer.accountError !== undefined && answer.accountError !== 'VALID' && answer.accountError !== 'INVALID') return null
  return typeof answer.valid === 'boolean' ? answer.valid : null
}

/**
 * Whether a VAT number is a valid one of an EU country (`country`, the customer's), and what decided: VIES when it is
 * on and answers, else the number's format. A number that doesn't have the country's format is invalid without asking.
 * For trusted modules' code (the SDK's `checkVatNumber`); never throws for VIES's failures.
 */
export async function checkVatNumber(ctx: { db: DbOrTx }, country: string, vatNumber: string): Promise<VatNumberCheck> {
  const formatted = isVatNumberOf(country, vatNumber)
  if (!await viesOn(db(ctx))) return { valid: formatted, checkedBy: 'format' }
  if (!formatted) return { valid: false, checkedBy: 'format' }
  let answer: boolean | null
  try {
    answer = await askVies(country, normalizeVatNumber(vatNumber))
  } catch {
    answer = null
  }
  return answer === null ? { valid: formatted, checkedBy: 'format-vies-unanswered' } : { valid: answer, checkedBy: 'vies' }
}
