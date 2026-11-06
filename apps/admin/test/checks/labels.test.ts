import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { builtinCollections } from '@shadestack/core/collections'
import { definitionTexts as textsOf } from '../../../../shade/plugin-sdk/tools/texts'

/** Every text a core definition shows in the admin, except translation keys. */
const definitionTexts = () => textsOf(builtinCollections)

// Every feature's labels (useLabel reads the same files).
const features = fileURLToPath(new URL('../../../../shade/features', import.meta.url))
const dutch = Object.assign({}, ...readdirSync(features)
  .map(feature => join(features, feature, 'admin/locales/labels.nl.json'))
  .filter(file => existsSync(file))
  .map(file => JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)) as Record<string, string>

describe('content labels in Dutch (known issue 3.3)', () => {
  it('every text a core definition shows in the admin has a Dutch translation', () => {
    expect(definitionTexts().filter(text => !dutch[text])).toEqual([])
  })

  it('has no translations left for texts that no longer exist', () => {
    const used = new Set(definitionTexts())
    expect(Object.keys(dutch).filter(text => !used.has(text))).toEqual([])
  })
})
