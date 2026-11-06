import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { serverMessageKeys, serverMessages } from '../../scripts/messages'

describe('API error messages in English and Dutch (known issue 3.3, decision 0029)', () => {
  it('sends no fixed sentence without its key', () => {
    expect(serverMessages()).toEqual([])
  })

  it('has every error key the API sends in English and Dutch (decision 0029)', () => {
    const root = fileURLToPath(new URL('../../../../', import.meta.url))
    const dirs = [join(root, 'apps/admin/i18n/locales'), ...readdirSync(join(root, 'shade/features')).map(feature => join(root, 'shade/features', feature, 'admin/locales'))]
      .filter(dir => existsSync(dir))
    const texts = Object.fromEntries(['en', 'nl'].map(language => [language, dirs.map(dir => JSON.parse(readFileSync(join(dir, `${language}.json`), 'utf8')) as unknown)]))
    const has = (language: string, key: string) => texts[language]!.some((file) => {
      let value = file
      for (const part of key.split('.')) value = (value as Record<string, unknown> | undefined)?.[part]
      return typeof value === 'string'
    })
    const keys = serverMessageKeys()
    expect(keys.length).toBeGreaterThan(0)
    for (const language of ['en', 'nl']) expect(keys.filter(key => !has(language, key)), language).toEqual([])
  })
})
