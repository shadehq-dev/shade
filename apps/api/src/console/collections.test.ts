import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { planCollection, renderDrizzleSchema } from '@shadecms/shade/collections/generate'
import { allCollections } from '../bootstrap/content'

describe('the generated collection schema', () => {
  it('matches the content model: built-ins and the catalog\'s collections (run `pnpm db:collections` when it does not)', () => {
    const golden = readFileSync(new URL('../../../../shade/features/entries/server/collections.generated.sql.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    expect(renderDrizzleSchema(allCollections().map(planCollection))).toBe(golden)
  })
})
