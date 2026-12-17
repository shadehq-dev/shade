import { describe, expect, it } from 'vitest'
import { CODE_ALPHABET, normalizeChosenCode, normalizeCode } from '../../../../modules/business/codes/shared/codes.ts'

describe('the readable alphabet of typed codes (decision 0002 point 21.8)', () => {
  it('has 32 characters without I, L, O and U', () => {
    expect(CODE_ALPHABET).toHaveLength(32)
    expect(new Set(CODE_ALPHABET).size).toBe(32)
    for (const char of 'ILOU') expect(CODE_ALPHABET).not.toContain(char)
  })

  it('reads a typed code back: capitals, no spaces or hyphens, O as 0 and I or L as 1', () => {
    expect(normalizeCode(' ab-cd ef ')).toBe('ABCDEF')
    expect(normalizeCode('o1il')).toBe('0111')
    expect(normalizeCode('abcu')).toBeNull()
    expect(normalizeCode('ab!')).toBeNull()
    expect(normalizeCode(' - ')).toBeNull()
  })

  it('reads a chosen code back by case only', () => {
    expect(normalizeChosenCode(' Summer25 ')).toBe('SUMMER25')
    expect(normalizeChosenCode('wolu')).toBe('WOLU')
    expect(normalizeChosenCode('SUMMER-25')).toBeNull()
    expect(normalizeChosenCode('abc')).toBeNull()
  })
})
