import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { generateModuleCollections } from '../../tools/collections.ts'

/*
 * The golden test of a module's collections (RS5a): `shade-module collections` keeps its name and shape, and
 * inside it the collections are content entities planned through `planEntity` — the regenerated file must be
 * byte-identical to the committed one. Core's own golden test is apps/api/test/console/generate-entities.test.ts.
 */

const slotProbe = fileURLToPath(new URL('../../../test/testing/fixtures/modules/slot-probe', import.meta.url))

describe('a module’s generated collections file', () => {
  it('is byte-identical when regenerated from the fixture module’s collections', async () => {
    const file = join(slotProbe, 'server/collections.generated.sql.ts')
    const golden = readFileSync(file, 'utf8')
    const { file: written, collections } = await generateModuleCollections(slotProbe)
    const regenerated = readFileSync(written, 'utf8')
    writeFileSync(file, golden) // leave the tree exactly as it was
    expect(collections).toBeGreaterThan(0)
    expect(regenerated).toBe(golden)
  })
})
