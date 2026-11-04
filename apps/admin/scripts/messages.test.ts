import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { serverMessageKeys, serverMessages } from './messages'

const dutch = JSON.parse(readFileSync(new URL('../i18n/labels/errors.nl.json', import.meta.url), 'utf8')) as Record<string, string>

describe('API error messages in Dutch (known issue 3.3)', () => {
  it('every fixed message the API sends has a Dutch translation', () => {
    expect(serverMessages().filter(message => !dutch[message])).toEqual([])
  })

  it('has no translations left for messages that no longer exist', () => {
    const used = new Set(serverMessages())
    expect(Object.keys(dutch).filter(message => !used.has(message))).toEqual([])
  })

  it('has every error key the API sends in English and Dutch (decision 0029)', () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url))
    const dirs = [join(root, 'apps/admin/i18n/locales'), ...readdirSync(join(root, 'shade/features')).map(feature => join(root, 'shade/features', feature, 'admin/locales'))]
      .filter(dir => existsSync(dir))
    const has = (language: string, key: string) => dirs.some((dir) => {
      let value: unknown = JSON.parse(readFileSync(join(dir, `${language}.json`), 'utf8'))
      for (const part of key.split('.')) value = (value as Record<string, unknown> | undefined)?.[part]
      return typeof value === 'string'
    })
    const keys = serverMessageKeys()
    expect(keys.length).toBeGreaterThan(0)
    for (const language of ['en', 'nl']) expect(keys.filter(key => !has(language, key)), language).toEqual([])
  })
})
