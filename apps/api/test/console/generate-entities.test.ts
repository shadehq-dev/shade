import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { builtinCollections } from '@shadestack/core/collections'
import { collectionPlanOf, contentEntity, planEntity, renderDrizzleSchema } from '@shadestack/core/collections/generate'

describe('the generated collection schema', () => {
  it('matches the built-in collections, planned as the content entities they are (run `pnpm db:entities` when it does not)', () => {
    const golden = readFileSync(new URL('../../../../shade/modules/content/entries/server/collections.generated.sql.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    // A collection is a content entity (RS5a): it is planned through planEntity, and the golden file is
    // byte-identical to what the collections' renderer always wrote.
    const plans = builtinCollections.map(collection => collectionPlanOf(planEntity(contentEntity(collection, 'content'))))
    expect(renderDrizzleSchema(plans)).toBe(golden)
  })
})
