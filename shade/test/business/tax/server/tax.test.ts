import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { EU_VAT_RATES_AS_OF } from '../../../../business/tax/shared/rates.ts'
import { ossCsv, ossReport, registerTaxSales, unregisterTaxSales, type TaxSale } from '../../../../business/tax/server/oss.ts'
import { listVatRates, setVatRate, vatRatesAt } from '../../../../business/tax/server/rates.ts'
import { checkVatNumber, setTaxSeams, setVatNumberCheck } from '../../../../business/tax/server/vies.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { forgetOpenBreakers } from '../../../../kernel/breaker.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { log } from '../../../../kernel/log.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { trace } from '../../../../kernel/trace.ts'

describe('tax (decision 0055 point 7.6)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    setTaxSeams({})
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.vatRates, tables.taxSettings, tables.auditLog]) await test.db.delete(table)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'Admin' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const actions = async () => (await test.db.select().from(tables.auditLog)).map(entry => [entry.action, entry.summary])
  const german = async (now?: Date) => (await listVatRates(ctx(), now)).countries.find(entry => entry.country === 'DE')!.standard

  describe('the business’s VAT rates', () => {
    it('shows the defaults with their date to the team, and lets only admins change them', async () => {
      const view = await listVatRates(ctx())
      expect(view).toMatchObject({ asOf: EU_VAT_RATES_AS_OF, timeZone: 'Europe/Amsterdam', vies: false })
      expect(view.countries).toHaveLength(27)
      expect(view.countries.find(entry => entry.country === 'FI')).toMatchObject({ standard: { default: 25.5, own: null, current: 25.5, pending: null }, reduced: { default: 13.5, current: 13.5 } })
      await expect(listVatRates(ctx('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(setVatRate(ctx('editor'), { country: 'DE', kind: 'standard', rate: 20 })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    it('charges a rate of the business’s own, audited with country and rate, and resets it', async () => {
      await setVatRate(ctx(), { country: 'DE', kind: 'standard', rate: 20 })
      expect(await german()).toEqual({ default: 19, own: 20, current: 20, pending: null })
      expect((await vatRatesAt(ctx())).DE.standard).toBe(20)
      await setVatRate(ctx(), { country: 'DE', kind: 'standard', rate: null })
      expect((await vatRatesAt(ctx())).DE.standard).toBe(19)
      // Setting the default again keeps no row of its own.
      await setVatRate(ctx(), { country: 'NL', kind: 'standard', rate: 21 })
      expect(await test.db.select().from(tables.vatRates)).toEqual([])
      expect(await actions()).toEqual([
        ['tax.vat-rates.update', 'VAT rate DE standard: 19% → 20%'],
        ['tax.vat-rates.update', 'VAT rate DE standard: back to the default 19%'],
        ['tax.vat-rates.update', 'VAT rate NL standard: 21% → 21%']
      ])
    })

    it('refuses rates outside 0–30, with more than one decimal, outside the EU, and start dates not after today', async () => {
      const now = new Date('2026-11-16T12:00:00Z')
      for (const rate of [-1, 30.5, 25.55]) {
        await expect(setVatRate(ctx(), { country: 'DE', kind: 'standard', rate }, now)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'rate' }] })
      }
      await expect(setVatRate(ctx(), { country: 'US' as 'DE', kind: 'standard', rate: 20 }, now)).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(setVatRate(ctx(), { country: 'DE', kind: 'standard', pending: { rate: 20, from: '2026-11-16' } }, now)).rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'pending.from' }] })
      await setVatRate(ctx(), { country: 'DK', kind: 'reduced', rate: 0 }, now)
      expect((await listVatRates(ctx(), now)).countries.find(entry => entry.country === 'DK')!.reduced).toMatchObject({ own: 0, current: 0 })
    })

    it('applies a pending rate from 00:00 on its date in the site’s time zone, and takes one away', async () => {
      const today = new Date('2026-11-16T12:00:00Z')
      await setVatRate(ctx(), { country: 'DE', kind: 'standard', pending: { rate: 20, from: '2027-01-01' } }, today)
      expect(await german(today)).toEqual({ default: 19, own: null, current: 19, pending: { rate: 20, from: '2027-01-01' } })
      // Midnight in Amsterdam is 23:00 UTC in winter.
      expect((await vatRatesAt(ctx(), new Date('2026-12-31T22:59:59Z'))).DE.standard).toBe(19)
      expect((await vatRatesAt(ctx(), new Date('2026-12-31T23:00:00Z'))).DE.standard).toBe(20)
      expect(await german(new Date('2027-01-02T09:00:00Z'))).toEqual({ default: 19, own: 20, current: 20, pending: null })
      await setVatRate(ctx(), { country: 'DE', kind: 'reduced', pending: { rate: 8, from: '2027-07-01' } }, today)
      await setVatRate(ctx(), { country: 'DE', kind: 'reduced', pending: null }, today)
      expect((await listVatRates(ctx(), today)).countries.find(entry => entry.country === 'DE')!.reduced).toEqual({ default: 7, own: null, current: 7, pending: null })
    })
  })

  describe('VIES', () => {
    const calls: { url: string, body: unknown }[] = []
    let answer: () => Response = () => Response.json({ valid: true })
    beforeEach(() => {
      calls.length = 0
      forgetOpenBreakers()
      setTaxSeams({
        resolve: async () => ['147.67.34.30'],
        send: async (url, request) => {
          calls.push({ url: url.href, body: JSON.parse(new TextDecoder().decode(request.body!)) })
          return answer()
        }
      })
    })

    it('decides by the format while it is off, the default, and asks nobody', async () => {
      expect(await checkVatNumber(ctx(), 'DE', 'DE123456789')).toEqual({ valid: true, checkedBy: 'format' })
      expect(await checkVatNumber(ctx(), 'DE', 'DE12')).toEqual({ valid: false, checkedBy: 'format' })
      expect(calls).toEqual([])
    })

    it('asks VIES once switched on, by admins only and audited, sending only the number', async () => {
      await expect(setVatNumberCheck(ctx('editor'), { vies: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await setVatNumberCheck(ctx(), { vies: true })
      expect((await listVatRates(ctx())).vies).toBe(true)
      expect(await checkVatNumber(ctx(), 'GR', 'el 123 456 789')).toEqual({ valid: true, checkedBy: 'vies' })
      // Greece's numbers go as EL; the number without its prefix.
      expect(calls).toEqual([{ url: 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number', body: { countryCode: 'EL', vatNumber: '123456789' } }])
      answer = () => Response.json({ valid: false, accountError: 'INVALID' })
      expect(await checkVatNumber(ctx(), 'DE', 'DE123456789')).toEqual({ valid: false, checkedBy: 'vies' })
      // A number without its country's format is invalid without asking.
      expect(await checkVatNumber(ctx(), 'DE', 'DE12')).toEqual({ valid: false, checkedBy: 'format' })
      expect(calls).toHaveLength(2)
      expect(await actions()).toEqual([['tax.vies.update', 'VAT numbers are checked in VIES']])
    })

    it('lets the format decide when VIES does not answer, and says so', async () => {
      await setVatNumberCheck(ctx(), { vies: true })
      answer = () => Response.json({ valid: false, accountError: 'MS_UNAVAILABLE' })
      expect(await checkVatNumber(ctx(), 'DE', 'DE123456789')).toEqual({ valid: true, checkedBy: 'format-vies-unanswered' })
      answer = () => new Response('busy', { status: 503 })
      expect(await checkVatNumber(ctx(), 'DE', 'DE123456789')).toEqual({ valid: true, checkedBy: 'format-vies-unanswered' })
      answer = () => {
        throw new Error('connection refused')
      }
      expect(await checkVatNumber(ctx(), 'DE', 'DE123456789')).toEqual({ valid: true, checkedBy: 'format-vies-unanswered' })
      answer = () => Response.json({ valid: true })
    })
  })

  describe('the One-Stop-Shop report', () => {
    const given: { period: { from: Date, to: Date } | null } = { period: null }
    const sale = (country: string, rate: number, grossCents: number, vatCents: number): TaxSale => ({ country, rate, grossCents, vatCents, currency: 'EUR' })
    beforeAll(() => {
      registerTaxSales('shop', async (_ctx, period) => {
        given.period = period
        return [sale('DE', 19, 11900, 1900), sale('DE', 7, 1070, 70), sale('DE', 19, 2380, 380), sale('FR', 5.5, 1055, 55), sale('DE', 19, -1190, -190)]
      })
      registerTaxSales('tickets', async () => [sale('BE', 21, 12100, 2100)])
      setPluginSwitch(['shop', 'tickets'], ['shop'])
    })
    afterAll(() => {
      setPluginSwitch([], [])
      unregisterTaxSales('shop')
      unregisterTaxSales('tickets')
    })

    it('adds up the quarter’s sales and refunds per EU country and rate, from the plugins that are on', async () => {
      const report = await ossReport(ctx(), '2026-Q4')
      // From 00:00 on 1 October in Amsterdam (22:00 UTC the day before, summer time) to 00:00 on 1 January.
      expect(given.period).toEqual({ from: new Date('2026-09-30T22:00:00Z'), to: new Date('2026-12-31T23:00:00Z') })
      expect(report).toEqual({
        quarter: '2026-Q4',
        from: '2026-10-01',
        to: '2027-01-01',
        currency: 'EUR',
        sources: ['shop'],
        lines: [
          { country: 'DE', rate: 19, taxableCents: 11000, vatCents: 2090 },
          { country: 'DE', rate: 7, taxableCents: 1000, vatCents: 70 },
          { country: 'FR', rate: 5.5, taxableCents: 1000, vatCents: 55 }
        ]
      })
      expect(ossCsv(report)).toBe('country,rate,taxable,vat\r\nDE,19,110.00,20.90\r\nDE,7,10.00,0.70\r\nFR,5.5,10.00,0.55\r\n')
    })

    it('is for the team that reads the settings, and takes quarters only', async () => {
      await expect(ossReport(ctx('editor'), '2026-Q4')).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(ossReport(ctx(), '2026-10')).rejects.toMatchObject({ code: 'VALIDATION' })
      expect((await ossReport(ctx(), '2026-Q1')).to).toBe('2026-04-01')
    })
  })
})
