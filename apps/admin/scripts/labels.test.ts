import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { definitionTexts } from './labels'

const dutch = JSON.parse(readFileSync(new URL('../i18n/labels/nl.json', import.meta.url), 'utf8')) as Record<string, string>

describe('content labels in Dutch (known issue 3.3)', () => {
  it('every text a core or catalog definition shows in the admin has a Dutch translation', () => {
    expect(definitionTexts().filter(text => !dutch[text])).toEqual([])
  })

  it('has no translations left for texts that no longer exist', () => {
    const used = new Set(definitionTexts())
    expect(Object.keys(dutch).filter(text => !used.has(text))).toEqual([])
  })
})
