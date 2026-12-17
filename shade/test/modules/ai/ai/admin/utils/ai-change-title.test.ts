import { describe, expect, it } from 'vitest'
import { aiChangeTitle } from '../../../../../../modules/ai/ai/admin/utils/ai-change-title.ts'

describe('aiChangeTitle', () => {
  it('shows the collection\'s label in the admin\'s language for a change the server titled with its label', () => {
    expect(aiChangeTitle({ title: 'Menu', titleFromLabel: true }, 'Menu (nl)')).toBe('Menu (nl)')
  })

  it('keeps the entry\'s own title, even when it matches a label', () => {
    expect(aiChangeTitle({ title: 'Contact', titleFromLabel: false }, 'Menu (nl)')).toBe('Contact')
  })

  it('falls back to the server\'s title when the collection is not known to the admin', () => {
    expect(aiChangeTitle({ title: 'Menu', titleFromLabel: true }, undefined)).toBe('Menu')
  })
})
