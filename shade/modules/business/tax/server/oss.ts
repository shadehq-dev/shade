import { asModule, type ServiceContext } from '../../../../kernel/context.ts'
import { parseInput } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import { zonedInstant } from '../../../../kernel/time.ts'
import { readSiteSettings } from '../../../../modules/settings/settings/server/index.ts'
import { money, subtractMoney, sumMoney } from '../../money/shared/index.ts'
import { isEuCountry, type EuCountry } from '../../locations/shared/index.ts'
import { Quarter, type OssLine, type OssReport } from '../shared/settings.ts'

/*
 * The One-Stop-Shop split (decision 0002 point 21.6, decision 0002 point 25): per quarter, the VAT charged at other EU
 * countries' rates to consumers there, per country and rate, as the business declares it in its One-Stop-Shop return.
 * SHADE files nothing: the report is for the business's bookkeeper. Modules that sell feed it (the manifest part
 * `taxSales`): each gives its sales and refunds of the period charged at another EU country's VAT, and the report adds
 * them up.
 */

/** One sale or refund a module charged at an EU country's VAT under One-Stop-Shop; a refund is negative. */
export interface TaxSale {
  /** The EU country whose VAT was charged. */
  country: string
  /** The rate charged, in percent. */
  rate: number
  /** Including VAT, in the currency's minor units; negative for a refund. */
  grossCents: number
  vatCents: number
  currency: string
}

/** What a module gives the report: its One-Stop-Shop sales and refunds dated from `from` (included) to `to` (excluded). */
export type TaxSalesSource = (ctx: ServiceContext, period: { from: Date, to: Date }) => Promise<TaxSale[]>

const sources = new Map<string, TaxSalesSource>()
export function registerTaxSales(plugin: string, source: TaxSalesSource): void {
  sources.set(plugin, source)
}
export function unregisterTaxSales(plugin: string): void {
  sources.delete(plugin)
}

/** A quarter's first day and the next quarter's first day, local dates (`2026-10-01`, `2027-01-01`). */
function quarterDays(quarter: string): { first: string, next: string } {
  const year = Number(quarter.slice(0, 4))
  const index = Number(quarter.slice(6)) - 1
  const pad = (month: number) => String(month).padStart(2, '0')
  const first = `${year}-${pad(index * 3 + 1)}-01`
  const next = index === 3 ? `${year + 1}-01-01` : `${year}-${pad(index * 3 + 4)}-01`
  return { first, next }
}

/** The report's currency: SHADE sells in one currency, the euro (decision 0002, Rejected alternatives). */
const CURRENCY = 'EUR'

/**
 * The One-Stop-Shop report of a quarter (`2026-Q4`, from 00:00 on its first day in the site's time zone): per EU
 * country and rate, the taxable amount (without VAT) and the VAT, from every module that is on and feeds it. Permission
 * `settings.read`. VALIDATION for a malformed quarter. A module's sale in another currency or for a country outside the
 * EU is a broken source and throws.
 */
export async function ossReport(ctx: ServiceContext, quarter: string): Promise<OssReport> {
  assertCan(ctx.actor, 'settings.read')
  const parsed = parseInput(Quarter, quarter)
  const { timeZone } = await readSiteSettings(ctx)
  const days = quarterDays(parsed)
  const period = { from: zonedInstant(days.first, '00:00', timeZone), to: zonedInstant(days.next, '00:00', timeZone) }
  const sums = new Map<string, { country: EuCountry, rate: number, gross: number[], vat: number[] }>()
  const fed: string[] = []
  for (const [plugin, source] of [...sources].sort(([a], [b]) => a.localeCompare(b))) {
    if (!isInstalledModuleOn(plugin)) continue
    fed.push(plugin)
    for (const sale of await source(asModule(ctx, plugin), period)) {
      if (sale.currency !== CURRENCY) throw new Error(`${plugin} gave a One-Stop-Shop sale in ${sale.currency}; the report is in ${CURRENCY}`)
      if (!isEuCountry(sale.country)) throw new Error(`${plugin} gave a One-Stop-Shop sale for ${sale.country}, not an EU country`)
      const key = `${sale.country} ${sale.rate}`
      const sum = sums.get(key) ?? sums.set(key, { country: sale.country, rate: sale.rate, gross: [], vat: [] }).get(key)!
      sum.gross.push(sale.grossCents)
      sum.vat.push(sale.vatCents)
    }
  }
  const total = (cents: number[]) => sumMoney(cents.map(amount => money(amount, CURRENCY)), CURRENCY)
  const lines: OssLine[] = [...sums.values()]
    .map(({ country, rate, gross, vat }) => ({ country, rate, taxableCents: subtractMoney(total(gross), total(vat)).amount, vatCents: total(vat).amount }))
    .filter(line => line.taxableCents !== 0 || line.vatCents !== 0)
    .sort((a, b) => a.country.localeCompare(b.country) || b.rate - a.rate)
  return { quarter: parsed, from: days.first, to: days.next, currency: CURRENCY, lines, sources: fed }
}

/** An amount in minor units as the CSV writes it: `1234.50`, `-12.00`. */
const decimal = (cents: number) => `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`

/** The report as CSV for the bookkeeper: country, rate, taxable amount and VAT, in euros with a point. */
export function ossCsv(report: OssReport): string {
  const rows = [['country', 'rate', 'taxable', 'vat'], ...report.lines.map(line => [line.country, String(line.rate), decimal(line.taxableCents), decimal(line.vatCents)])]
  return `${rows.map(row => row.join(',')).join('\r\n')}\r\n`
}
