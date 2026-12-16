import { describe, expect, it } from 'vitest'
import { publishButtonOf, publishStateOf } from '../../../../../modules/content/entries/shared/publish-state.ts'

describe('an entry\'s publish state (UI review 5d)', () => {
  it('works the state out from what the editor knows', () => {
    expect(publishStateOf({ isNew: true, dirty: true })).toBe('new')
    expect(publishStateOf({ isNew: false, dirty: false, status: 'draft' })).toBe('draft')
    expect(publishStateOf({ isNew: false, dirty: true, status: 'draft' })).toBe('draft')
    expect(publishStateOf({ isNew: false, dirty: false, status: 'published', hasUnpublishedChanges: false })).toBe('published')
    expect(publishStateOf({ isNew: false, dirty: false, status: 'published', hasUnpublishedChanges: true })).toBe('changed')
    // Typed but not saved: publishing saves first, then puts it live.
    expect(publishStateOf({ isNew: false, dirty: true, status: 'published', hasUnpublishedChanges: false })).toBe('changed')
  })

  it('says Published, and offers nothing, only when everything is live', () => {
    expect(publishButtonOf('published', false)).toEqual({ label: 'published', enabled: false })
    expect(publishButtonOf('changed', true)).toEqual({ label: 'publishChanges', enabled: true })
    expect(publishButtonOf('draft', false)).toEqual({ label: 'publish', enabled: true })
    // A new entry has something to publish once something is typed.
    expect(publishButtonOf('new', false)).toEqual({ label: 'publish', enabled: false })
    expect(publishButtonOf('new', true)).toEqual({ label: 'publish', enabled: true })
  })
})
