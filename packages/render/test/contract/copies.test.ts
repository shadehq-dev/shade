import { FORBIDDEN_NAMES } from '@shadestack/expressions'
import { OBJECT_MEMBERS } from '@shadestack/styles'
import { TAGS, textIn } from '@shadestack/tree'
import { describe, expect, it } from 'vitest'
import { translatedText } from '../../src/attributes.ts'
import { HTML_VOID_ELEMENTS, VOID_TAGS } from '../../src/names.ts'

/*
 * What the islands' runtime keeps of the tree's rules in a copy of its own (it loads in the browser without the tree's
 * schemas), held to the tree's here, so neither changes alone (review rendering 9).
 */

describe('void tags', () => {
  it('are the tree\'s tags without content, every one of them', () => {
    const tree = Object.entries(TAGS).filter(([, spec]) => spec.content === 'none').map(([tag]) => tag).sort()
    expect([...VOID_TAGS].sort()).toEqual(tree)
  })

  it('are all void in HTML too', () => {
    for (const tag of VOID_TAGS) expect(HTML_VOID_ELEMENTS.has(tag), tag).toBe(true)
  })
})

describe('text per language', () => {
  it('reads as the tree\'s textIn: the language, else the fallback, else nothing', () => {
    const text = { nl: 'Hallo', en: 'Hello' }
    for (const [language, fallback] of [['nl', 'en'], ['de', 'en'], ['de', 'fr'], ['de', undefined], ['constructor', undefined]] as const) {
      expect(translatedText(text, language, fallback), `${language}/${fallback}`).toBe(textIn(text, language, fallback))
    }
  })
})

describe('reserved object members', () => {
  // Styles imports nothing, so it keeps its own list of the names that would reach an object's prototype.
  it('are the same in styles as in the expressions (and the tree, which takes theirs)', () => {
    expect([...OBJECT_MEMBERS].sort()).toEqual([...FORBIDDEN_NAMES].sort())
  })
})
