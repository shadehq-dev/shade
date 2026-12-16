import { describe, expect, it } from 'vitest'
import { moneyField, toCents, toEuros } from '../../../../../modules/content/fields/money/shared.ts'

describe('the money field', () => {
  it('keeps whole cents within its bounds', () => {
    const schema = moneyField.schema({ kind: 'money', name: 'price', label: 'Price', min: 0, max: 100_000 }, {} as never)
    if (!('value' in schema)) throw new Error('a money field checks its value')
    const { value } = schema
    expect(value.safeParse(1250).success).toBe(true)
    expect(value.safeParse(12.5).success).toBe(false)
    expect(value.safeParse(-1).success).toBe(false)
    expect(value.safeParse(100_001).success).toBe(false)
  })

  it('keeps cents within the integer column without bounds of its own (codebase review F4)', () => {
    const schema = moneyField.schema({ kind: 'money', name: 'price', label: 'Price' }, {} as never)
    if (!('value' in schema)) throw new Error('a money field checks its value')
    expect(schema.value.safeParse(2_147_483_647).success).toBe(true)
    expect(schema.value.safeParse(3_000_000_000).success).toBe(false)
    expect(schema.value.safeParse(-2_147_483_649).success).toBe(false)
  })

  it('turns euros typed in the admin into cents and back, to the cent', () => {
    expect(toCents(12.5)).toBe(1250)
    expect(toCents(0.1 + 0.2)).toBe(30)
    expect(toCents(19.999)).toBe(2000)
    expect(toCents(null)).toBeNull()
    expect(toEuros(495)).toBe(4.95)
    expect(toEuros(undefined)).toBeNull()
  })

  it('shows euros in the admin language, English the European way', () => {
    // Intl puts a no-break space between the sign and the amount.
    const plain = (text: string) => text.replace(/\s/g, ' ')
    const cell = (cents: number, locale: string) => moneyField.cell!({ kind: 'money', name: 'price', label: 'Price' }, cents, key => key, locale)
    expect(plain(cell(1250, 'nl'))).toBe('€ 12,50')
    expect(cell(1250, 'en')).toBe('€12.50')
    expect(plain(moneyField.cell!({ kind: 'money', name: 'price', label: 'Price' }, 495, key => key, 'nl'))).toBe('€ 4,95')
  })
})
