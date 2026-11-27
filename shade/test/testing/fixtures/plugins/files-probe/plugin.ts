import { definePlugin, pluginFiles, type ServiceContext } from '@shadestack/plugin-sdk/server'

/**
 * A fixture of core's tests (decision 0002 point 2, decision 0013): private files as a shop keeps its invoices. Each
 * invoice's PDF is stored under its year, never served, and read back for the customer's download route. No instance
 * ever has it.
 */
export default definePlugin({
  name: 'files-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin with private files.',
  capabilities: { files: { maxBytes: 1_000_000, data: { purpose: 'The invoices it made', personal: 'none' } } }
})

/** Keeps an invoice's PDF. */
export async function keepInvoice(ctx: ServiceContext, year: string, number: string, pdf: Uint8Array): Promise<void> {
  await pluginFiles(ctx).put(`invoices/${year}/${number}.pdf`, pdf, { contentType: 'application/pdf' })
}

/** The invoices of a year, by key. */
export async function invoicesOf(ctx: ServiceContext, year: string): Promise<string[]> {
  return (await pluginFiles(ctx).list({ prefix: `invoices/${year}/` })).files.map(file => file.key)
}
