import { describe, expect, it } from 'vitest'
import { acceptedText, withdrawalRight, withdrawalUntil } from '../../../../modules/business/terms/shared/terms.ts'

describe('terms and the right of withdrawal (decision 0002 point 21.11)', () => {
  const offered = [{ language: 'nl', text: 'Ik ga akkoord met de algemene voorwaarden.' }, { language: 'en', text: 'I agree to the terms and conditions.' }]

  it('takes only a text the business offers, in any of its languages', () => {
    expect(acceptedText(offered, ' I agree to the terms and conditions. ')).toBe('I agree to the terms and conditions.')
    expect(acceptedText(offered, 'I agree to whatever I write.')).toBeNull()
    expect(acceptedText(offered, '')).toBeNull()
    expect(acceptedText(offered, undefined)).toBeNull()
  })

  it('takes an offered text that itself has whitespace around it, such as a setting saved with a trailing newline', () => {
    expect(acceptedText([{ text: 'I agree.\n' }], 'I agree.')).toBe('I agree.\n')
    expect(acceptedText([{ text: ' I agree.' }], ' I agree.\n')).toBe(' I agree.')
  })

  it('gives goods and services 14 days, and dated leisure and what is no sale none', () => {
    expect(withdrawalRight('goods')).toEqual({ days: 14, from: 'receipt' })
    expect(withdrawalRight('services')).toEqual({ days: 14, from: 'contract' })
    expect(withdrawalRight('digital-content')).toEqual({ days: 14, from: 'contract', lostWhenSupplyStarts: true })
    expect(withdrawalRight('dated-leisure')).toEqual({ exempt: 'dated-leisure' })
    expect(withdrawalRight('none')).toEqual({ exempt: 'not-a-distance-sale' })
  })

  it('ends the period 14 days after the day it starts, across a month and a year', () => {
    expect(withdrawalUntil('services', '2026-03-01')).toBe('2026-03-15')
    expect(withdrawalUntil('goods', '2026-12-25')).toBe('2027-01-08')
    expect(withdrawalUntil('dated-leisure', '2026-03-01')).toBeNull()
  })
})
