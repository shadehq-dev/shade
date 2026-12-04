import { defineModule, setInstalledModuleSwitch } from '@shadestack/core/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { apiDocument } from '../../src/http/openapi.ts'
import { testConfig } from '../testing/runtime.ts'

const config = testConfig()
const plugin = (name: string) => defineModule({
  name,
  version: '1.0.0',
  description: 'Test only',
  server: { routes: [{ method: 'GET', path: '/ping', auth: 'public', rateLimit: { limit: 60, windowMs: 60_000, key: 'ip' }, handler: async () => null }] }
})

describe('the OpenAPI document (decision 0009)', () => {
  afterEach(() => setInstalledModuleSwitch([], []))

  it('is built once and kept until a plugin is switched, or other plugins are loaded', () => {
    const plugins = [plugin('pinger'), plugin('ponger')]
    setInstalledModuleSwitch(['pinger', 'ponger'], ['pinger', 'ponger'])
    const first = apiDocument(config, plugins)
    expect(apiDocument(config, plugins)).toBe(first)
    expect(Object.keys(first.paths as object)).toEqual(expect.arrayContaining(['/api/v1/account/pinger/ping', '/api/v1/account/ponger/ping']))

    // Every tag an operation uses is declared in the document's tags (the user routes use `User`, which was never declared).
    const declared = new Set((first.tags as { name: string }[]).map(tag => tag.name))
    const used = Object.values(first.paths as Record<string, Record<string, { tags: string[] }>>).flatMap(operations => Object.values(operations).flatMap(operation => operation.tags))
    expect(used).toContain('Account')
    expect(used.filter(tag => !declared.has(tag))).toEqual([])

    // Switched off: its routes leave the document at once.
    setInstalledModuleSwitch(['pinger', 'ponger'], ['pinger'])
    const off = apiDocument(config, plugins)
    expect(off).not.toBe(first)
    expect(Object.keys(off.paths as object)).not.toContain('/api/v1/account/ponger/ping')
    expect(apiDocument(config, plugins)).toBe(off)

    // Another load of the modules (a test, a reload) is another document.
    expect(apiDocument(config, [...plugins])).not.toBe(off)
  })
})
