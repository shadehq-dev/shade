import { describe, expect, it } from 'vitest'
import { pluginTitle, type PluginTitleTexts } from '../../../app/composables/usePluginTitle.ts'

const dictionary: Record<string, string> = { 'giftCards.plugin.title': 'Gift cards', 'loyalty.plugin.title': 'Rewards' }
const texts: PluginTitleTexts = { has: key => key in dictionary, text: key => dictionary[key]! }

describe('a plugin’s title', () => {
  it('is the plugin’s own text, found under its camelCase name', () => {
    expect(pluginTitle('loyalty', texts)).toBe('Rewards')
    expect(pluginTitle('gift-cards', texts)).toBe('Gift cards')
  })

  it('without a text of its own, is its name in words rather than the bare package name', () => {
    expect(pluginTitle('greeter', texts)).toBe('Greeter')
    expect(pluginTitle('opening-hours-sync', texts)).toBe('Opening hours sync')
  })
})
