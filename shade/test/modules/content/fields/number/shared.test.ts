import { describe, expect, it } from 'vitest'
import { numberField } from '../../../../../modules/content/fields/number/shared.ts'

const valueOf = (field: Parameters<typeof numberField.schema>[0]) => {
  const schema = numberField.schema(field, {} as never)
  if (!('value' in schema)) throw new Error('a number field checks its value')
  return schema.value
}

describe('the number field', () => {
  it('keeps whole numbers within an integer column (codebase review F4)', () => {
    const value = valueOf({ kind: 'number', name: 'rank', label: 'Rank' })
    expect(value.safeParse(2_147_483_647).success).toBe(true)
    expect(value.safeParse(-2_147_483_648).success).toBe(true)
    expect(value.safeParse(2_147_483_648).success).toBe(false)
    expect(value.safeParse(-2_147_483_649).success).toBe(false)
  })

  it('keeps decimals within a numeric(15, decimals) column (codebase review F4)', () => {
    const value = valueOf({ kind: 'number', name: 'score', label: 'Score', decimals: 2 })
    expect(value.safeParse(9_999_999_999_999.99).success).toBe(true)
    expect(value.safeParse(10_000_000_000_000).success).toBe(false)
    expect(value.safeParse(-10_000_000_000_000).success).toBe(false)
    expect(value.safeParse(1.234).success).toBe(false)
  })
})
