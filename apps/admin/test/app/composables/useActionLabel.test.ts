import { describe, expect, it } from 'vitest'
import { actionWords, nameAction, type ActionTexts } from '../../../app/composables/useActionLabel.ts'

const dictionary: Record<string, string> = {
  'app.permissions.areas.media': 'Media',
  'app.permissions.verbs.upload': 'Upload',
  'app.permissions.verbs.read': 'View',
  'app.permissions.verbs.hours.update': 'Edit opening hours',
  'app.permissions.areas.calendars': 'Calendars',
  'shop.plugin.title': 'Shop',
  'shop.actions.orders.read': 'View orders',
  'userProbe.plugin.title': 'User probe'
}
const texts: ActionTexts = {
  has: key => key in dictionary,
  text: key => dictionary[key]!,
  collection: slug => (slug === 'blog-posts' ? 'Posts' : undefined)
}
const label = (action: string) => nameAction(action, texts).label

describe('naming an action (UI review 5c)', () => {
  it('names SHADE’s own areas from the shell’s texts, nested verbs too', () => {
    expect(label('media.upload')).toBe('Media: Upload')
    expect(label('calendars.hours.update')).toBe('Calendars: Edit opening hours')
  })

  it('names a collection’s actions by the collection, grouped per collection', () => {
    expect(nameAction('collections.blog-posts.read', texts)).toEqual({ area: 'collections.blog-posts', areaLabel: 'Posts', verbLabel: 'View', label: 'Posts: View' })
    expect(label('collections.gone.read')).toBe('Gone: View')
  })

  it('names a plugin’s actions by its title and its own texts', () => {
    expect(label('shop.orders.read')).toBe('Shop: View orders')
    expect(label('user-probe.read')).toBe('User probe: View')
  })

  it('never shows a raw id: what no text names reads as words', () => {
    expect(label('shop.orders.refund')).toBe('Shop: Orders refund')
    expect(label('unknown-plugin.items.read')).toBe('Unknown plugin: Items read')
    expect(actionWords('login-failed')).toBe('Login failed')
  })
})
