import { describe, expect, it } from 'vitest'
import { TOKEN_PRESETS, presetActions } from '../../../../../../modules/team/team/admin/utils/token-presets.ts'

const offered = ['media.read', 'media.upload', 'media.delete', 'collections.blog-pages.read', 'collections.blog-pages.update', 'collections.blog-pages.delete', 'settings.read', 'settings.update', 'rebuild.trigger', 'rebuild.read', 'acme.submissions.read', 'packages.read']
const preset = (key: string) => TOKEN_PRESETS.find(item => item.key === key)!

describe('token presets', () => {
  it('site seed takes content, media and settings without deleting anything', () => {
    expect(presetActions(preset('siteSeed'), offered)).toEqual(['media.read', 'media.upload', 'collections.blog-pages.read', 'collections.blog-pages.update', 'settings.read', 'settings.update', 'packages.read'])
  })

  it('build takes only what asks for a rebuild', () => {
    expect(presetActions(preset('build'), offered)).toEqual(['rebuild.trigger', 'rebuild.read'])
  })

  it('read only takes every reading action', () => {
    expect(presetActions(preset('readOnly'), offered)).toEqual(['media.read', 'collections.blog-pages.read', 'settings.read', 'rebuild.read', 'acme.submissions.read', 'packages.read'])
  })

  it('never picks what is not offered', () => {
    expect(presetActions(preset('build'), ['media.read'])).toEqual([])
  })
})
