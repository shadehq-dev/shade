import { describe, expect, it } from 'vitest'
import { highlightCode } from '../src/code.ts'
import Prism from '../src/prism.ts'

/*
 * Code samples highlighted on the server (code.ts). Prism's core is global before its languages load (prism.ts): a
 * Vite server build of a site (Rolldown) otherwise ran the languages first and stopped with "Prism is not defined".
 */

describe('code samples', () => {
  it('makes Prism global for its languages, which then highlight', () => {
    expect((globalThis as { Prism?: unknown }).Prism).toBe(Prism)
    expect(Prism.languages.typescript).toBeDefined()
    expect(highlightCode('const a = 1', 'typescript')).toContainEqual({ kind: 'element', tag: 'span', attributes: { class: 'shade-token shade-token--keyword' }, children: [{ kind: 'text', text: 'const' }] })
  })

  it('writes a language it doesn\'t know as text', () => {
    expect(highlightCode('x', 'plain')).toEqual([{ kind: 'text', text: 'x' }])
  })
})
