import { describe, expect, it } from 'vitest'
import { capabilityDataWords } from '../../../../../features/plugin-manager/admin/composables/capabilityDataWords.ts'

const t = (key: string, values?: Record<string, unknown>) => `${key}${values ? ` ${JSON.stringify(values)}` : ''}`

describe('capabilityDataWords', () => {
  it('says nothing for a capability that keeps no data', () => {
    expect(capabilityDataWords(t, { data: null })).toBeNull()
  })

  it('says what is kept and why, with the retention when there is one', () => {
    const data = { purpose: 'Orders', personal: 'yes', retention: 'orders' } as never
    expect(capabilityDataWords(t, { data })).toBe('pluginManager.capabilities.keepsData {"purpose":"Orders","personal":"pluginManager.capabilities.personal.yes, pluginManager.capabilities.retention {\\"kind\\":\\"orders\\"}"}')
    expect(capabilityDataWords(t, { data: { purpose: 'Orders', personal: 'no' } as never })).toBe('pluginManager.capabilities.keepsData {"purpose":"Orders","personal":"pluginManager.capabilities.personal.no"}')
  })
})
