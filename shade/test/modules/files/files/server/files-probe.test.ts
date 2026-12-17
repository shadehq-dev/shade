import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { moduleFiles } from '../../../../../modules/files/files/server/index.ts'
import { testInstance, type TestInstance } from '../../../../../module-sdk/testing.ts'
import probe, { invoicesOf, keepInvoice } from '../../../../testing/fixtures/modules/files-probe/module.ts'

/* The `files-probe` fixture (decision 0002 point 2): a module's private files through the public SDK. */

describe('files-probe: files a plugin keeps', () => {
  let instance: TestInstance
  beforeAll(async () => {
    instance = await testInstance([probe])
  })
  afterAll(async () => {
    await instance.close()
  })

  it('keeps an invoice and reads it back, listed by its year', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.7 factuur 2026-0001')
    await keepInvoice(instance.ctx(), '2026', '2026-0001', pdf)
    expect(await invoicesOf(instance.ctx(), '2026')).toEqual(['invoices/2026/2026-0001.pdf'])
    expect(await invoicesOf(instance.ctx(), '2025')).toEqual([])
    const file = await moduleFiles(instance.ctx()).get('invoices/2026/2026-0001.pdf')
    expect(file?.contentType).toBe('application/pdf')
    expect(new TextDecoder().decode(file?.body)).toBe('%PDF-1.7 factuur 2026-0001')
  })
})
