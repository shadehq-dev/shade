import { listVatRates, ossCsv, ossReport, setVatNumberCheck, setVatRate } from '@shadestack/core/services'
import { VatNumberCheckInput, VatRateChange } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { attachmentHeaders } from '../download.ts'
import { body } from '../input.ts'

/** The VAT rates screen (routes/api.ts: /api/tax; decision 0002 point 21.6): the rates, the VIES switch and the One-Stop-Shop report. */
export const rates = async (c: Ctx) => c.json(await listVatRates(c.var.ctx))
export const setRate = async (c: Ctx) => c.json(await setVatRate(c.var.ctx, await body(c, VatRateChange)))
export const setVies = async (c: Ctx) => c.json(await setVatNumberCheck(c.var.ctx, await body(c, VatNumberCheckInput)))
export const oss = async (c: Ctx) => {
  const report = await ossReport(c.var.ctx, c.req.query('quarter') ?? '')
  if (c.req.query('format') !== 'csv') return c.json(report)
  return c.body(ossCsv(report), 200, { 'content-type': 'text/csv; charset=utf-8', ...attachmentHeaders(`one-stop-shop-${report.quarter}.csv`) })
}
