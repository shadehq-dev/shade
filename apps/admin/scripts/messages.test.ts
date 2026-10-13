import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { serverMessages } from './messages'

const dutch = JSON.parse(readFileSync(new URL('../i18n/labels/errors.nl.json', import.meta.url), 'utf8')) as Record<string, string>

describe('API error messages in Dutch (known issue 3.3)', () => {
  it('every fixed message the API sends has a Dutch translation', () => {
    expect(serverMessages().filter(message => !dutch[message])).toEqual([])
  })

  it('has no translations left for messages that no longer exist', () => {
    const used = new Set(serverMessages())
    expect(Object.keys(dutch).filter(message => !used.has(message))).toEqual([])
  })
})
