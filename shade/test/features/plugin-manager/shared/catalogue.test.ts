import { describe, expect, it } from 'vitest'
import { installOrder, preselectedPlugins, PurposesFile } from '../../../../features/plugin-manager/shared/catalogue.ts'

/* The first-run step's choice (decision 0011 point 10): what purposes preselect, and the order packages install in. */

const packages = [
  { name: 'letters', requires: ['pages'] },
  { name: 'pages', requires: [] },
  { name: 'pay', requires: [] },
  { name: 'till', requires: ['pay', 'pages'] }
]

describe('the first-run step’s choice', () => {
  it('preselects the packages of the chosen purposes, in the catalogue’s order, leaving out what it lacks', () => {
    const purposes = [
      { id: 'content', title: { en: 'Content' }, plugins: ['pages', 'letters', 'absent'], preselected: true },
      { id: 'shop', title: { en: 'Shop' }, plugins: ['till', 'pay', 'pages'], preselected: false }
    ]
    expect(preselectedPlugins({ purposes, packages: packages.map(item => ({ ...item, version: '1.0.0', description: '', signer: 'trusted', path: 'package' })) }, ['content'])).toEqual(['letters', 'pages'])
    expect(preselectedPlugins({ purposes, packages: packages.map(item => ({ ...item, version: '1.0.0', description: '', signer: 'trusted', path: 'package' })) }, ['content', 'shop'])).toEqual(['letters', 'pages', 'pay', 'till'])
    expect(preselectedPlugins({ purposes, packages: [] }, [])).toEqual([])
  })

  it('installs each package after the chosen ones it requires', () => {
    expect(installOrder(packages, ['till', 'letters', 'pages', 'pay'])).toEqual(['pages', 'letters', 'pay', 'till'])
    // A requirement left unchosen is the install's own check to name.
    expect(installOrder(packages, ['letters', 'till'])).toEqual(['letters', 'till'])
    // A cycle doesn't loop.
    expect(installOrder([{ name: 'a', requires: ['b'] }, { name: 'b', requires: ['a'] }], ['a', 'b'])).toEqual(['b', 'a'])
  })

  it('refuses a purposes file without purposes, with a purpose twice, or with unknown keys', () => {
    expect(PurposesFile.safeParse({ purposes: [] }).success).toBe(false)
    const content = { id: 'content', title: { en: 'Content' }, plugins: ['pages'] }
    expect(PurposesFile.safeParse({ purposes: [content, content] }).success).toBe(false)
    expect(PurposesFile.safeParse({ purposes: [content], extra: true }).success).toBe(false)
    expect(PurposesFile.parse({ purposes: [content] })).toEqual({ purposes: [{ ...content, preselected: false }], offered: [] })
  })
})
