import { describe, expect, it } from 'vitest'
import { DEFAULT_REPEATER_MAX } from '../../../../../modules/content/fields/repeater/shared.ts'
import { buildEntrySchema } from '../../../../../modules/content/entries/shared/zod.ts'

/*
 * The repeater's item limit (RS5i): a repeater without `max` gets the default, so one write cannot carry thousands
 * of child-table rows; a declared `max` still wins.
 */

const schemaOf = (max?: number) => buildEntrySchema({
  fields: [{ kind: 'repeater', name: 'items', label: 'Items', fields: [{ kind: 'text', name: 'label', label: 'Label' }], ...(max === undefined ? {} : { max }) }]
}, 'publish')
const itemsOf = (count: number) => Array.from({ length: count }, (_, index) => ({ label: `Item ${index}` }))

describe('the repeater field', () => {
  it('limits the items to the default when it declares no max (RS5i)', () => {
    const schema = schemaOf()
    expect(schema.safeParse({ items: itemsOf(DEFAULT_REPEATER_MAX) }).success).toBe(true)
    expect(schema.safeParse({ items: itemsOf(DEFAULT_REPEATER_MAX + 1) }).success).toBe(false)
  })

  it('keeps a declared max over the default', () => {
    const schema = schemaOf(3)
    expect(schema.safeParse({ items: itemsOf(3) }).success).toBe(true)
    expect(schema.safeParse({ items: itemsOf(4) }).success).toBe(false)
  })
})
