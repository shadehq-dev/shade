import { describe, expect, it } from 'vitest'
import { moduleTitle, type ModuleTitleTexts } from '../../../app/composables/useModuleTitle.ts'

const dictionary: Record<string, string> = { 'giftCards.plugin.title': 'Gift cards', 'loyalty.plugin.title': 'Rewards' }
const texts: ModuleTitleTexts = { has: key => key in dictionary, text: key => dictionary[key]! }

describe('a plugin’s title', () => {
  it('is the plugin’s own text, found under its camelCase name', () => {
    expect(moduleTitle('loyalty', texts)).toBe('Rewards')
    expect(moduleTitle('gift-cards', texts)).toBe('Gift cards')
  })

  it('without a text of its own, is its name in words rather than the bare package name', () => {
    expect(moduleTitle('greeter', texts)).toBe('Greeter')
    expect(moduleTitle('opening-hours-sync', texts)).toBe('Opening hours sync')
  })
})
