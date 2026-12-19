import { describe, expect, it } from 'vitest'
import { actionWords, nameAction, type ActionTexts } from '../../../app/composables/useActionLabel.ts'

const dictionary: Record<string, string> = {
  'app.permissions.areas.media': 'Media',
  'app.permissions.verbs.upload': 'Upload',
  'app.permissions.verbs.read': 'View',
  'app.permissions.verbs.update': 'Edit',
  'app.permissions.areas.time-rules': 'Opening hours',
  'shop.plugin.title': 'Shop',
  'shop.actions.orders.read': 'View orders',
  'accountProbe.plugin.title': 'TeamMember probe'
}
const texts: ActionTexts = {
  has: key => key in dictionary,
  text: key => dictionary[key]!,
  collection: slug => (slug === 'blog-posts' ? 'Posts' : undefined)
}
const label = (action: string) => nameAction(action, texts).label

describe('naming an action (UI review 5c)', () => {
  it('keeps AI an acronym in the words of an action no text names', () => {
    expect(label('acme.ai.read')).toBe('Acme: AI read')
    expect(actionWords('ai-triage')).toBe('AI triage')
  })

  it('names SHADE’s own areas from the shell’s texts, nested verbs too', () => {
    expect(label('media.upload')).toBe('Media: Upload')
    expect(label('time-rules.update')).toBe('Opening hours: Edit')
  })

  it('names a collection’s actions by the collection, grouped per collection', () => {
    expect(nameAction('collections.blog-posts.read', texts)).toEqual({ area: 'collections.blog-posts', areaLabel: 'Posts', verbLabel: 'View', label: 'Posts: View' })
    expect(label('collections.gone.read')).toBe('Gone: View')
  })

  it('names a plugin’s actions by its title and its own texts', () => {
    expect(label('shop.orders.read')).toBe('Shop: View orders')
    expect(label('account-probe.read')).toBe('TeamMember probe: View')
  })

  it('never shows a raw id: what no text names reads as words', () => {
    expect(label('shop.orders.refund')).toBe('Shop: Orders refund')
    expect(label('unknown-plugin.items.read')).toBe('Unknown plugin: Items read')
    expect(actionWords('login-failed')).toBe('Login failed')
  })
})
