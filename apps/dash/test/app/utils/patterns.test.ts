import { describe, expect, it } from 'vitest'
import { barsSummary, shareOf, shownRows, statChange, toneOf } from '../../../app/utils/patterns.ts'

describe('the admin patterns’ figures (plan admin-patterns, AP1)', () => {
  it('gives a stat’s change on the period before as a direction and a whole percentage', () => {
    expect(statChange(120, 100)).toEqual({ direction: 'up', percent: 20 })
    expect(statChange(75, 100)).toEqual({ direction: 'down', percent: 25 })
    expect(statChange(100, 100)).toEqual({ direction: 'same', percent: 0 })
    // Rounded, never "0 % more" for a small rise.
    expect(statChange(1001, 1000)).toEqual({ direction: 'up', percent: 1 })
    expect(statChange(999, 1000)).toEqual({ direction: 'down', percent: 1 })
  })

  it('says “new” rather than an endless percentage when the period before had none, and nothing without one', () => {
    expect(statChange(5, 0)).toEqual({ direction: 'new' })
    expect(statChange(0, 0)).toEqual({ direction: 'same', percent: 0 })
    expect(statChange(5, null)).toBeNull()
    expect(statChange(5, undefined)).toBeNull()
  })

  it('sizes a bar as its share of the largest, with a visible sliver for a value above zero', () => {
    expect(shareOf(50, 200)).toBe(25)
    expect(shareOf(200, 200)).toBe(100)
    expect(shareOf(1, 10_000)).toBe(2)
    expect(shareOf(0, 10)).toBe(0)
    expect(shareOf(0, 0)).toBe(0)
  })

  it('sums a chart’s values and names its highest, the first of equals', () => {
    expect(barsSummary([{ label: 'Mon', value: 3 }, { label: 'Tue', value: 7 }, { label: 'Wed', value: 7 }])).toEqual({ total: 17, highest: { label: 'Tue', value: 7 } })
    expect(barsSummary([{ label: 'Mon', value: 0 }])).toEqual({ total: 0, highest: null })
    expect(barsSummary([])).toEqual({ total: 0, highest: null })
  })

  it('gives a state the tone its screen maps it to, and neutral for one the map doesn’t name (AP2)', () => {
    const tones = { paid: 'success', pending: 'warning' } as const
    expect(toneOf('paid', tones)).toBe('success')
    expect(toneOf('expired', tones)).toBe('neutral')
  })

  it('leaves out the key-value rows without a value, unless a slot draws theirs (AP2)', () => {
    const items = [
      { key: 'placed', label: 'Placed', value: '1 May' },
      { key: 'paid', label: 'Paid', value: null },
      { key: 'note', label: 'Note', value: '' },
      { key: 'count', label: 'Count', value: 0 },
      { key: 'status', label: 'Status' }
    ]
    expect(shownRows(items, () => false).map(item => item.key)).toEqual(['placed', 'count'])
    expect(shownRows(items, key => key === 'status').map(item => item.key)).toEqual(['placed', 'count', 'status'])
  })
})
