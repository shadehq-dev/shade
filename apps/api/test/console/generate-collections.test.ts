import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { builtinCollections } from '@shadestack/core/collections'
import { planCollection, renderDrizzleSchema } from '@shadestack/core/collections/generate'

describe('the generated collection schema', () => {
  it('matches the built-in collections, the only ones core has tables for (run `pnpm db:collections` when it does not)', () => {
    const golden = readFileSync(new URL('../../../../shade/features/entries/server/collections.generated.sql.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    expect(renderDrizzleSchema(builtinCollections.map(planCollection))).toBe(golden)
  })
})
