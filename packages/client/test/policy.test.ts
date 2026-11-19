import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { policyDirectives, policyText } from '../src/policy.ts'

const sha = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

describe('the policy a site\'s pages share (decision 0017 point 6)', () => {
  it('allows the site, SHADE\'s account API and its media, with the given scripts and styles and nothing inline else', () => {
    const directives = policyDirectives({ accountApiUrl: 'https://shade.example/api/', mediaBaseUrl: 'https://media.example/uploads', scripts: ['\'nonce-abc\''], styles: [sha('x')] })
    expect(policyText(directives)).toBe([
      'default-src \'self\'',
      `script-src 'self' 'wasm-unsafe-eval' 'nonce-abc'`,
      `style-src 'self' ${sha('x')}`,
      'img-src \'self\' data: https://media.example',
      'font-src \'self\' data: https://media.example',
      'connect-src \'self\' https://shade.example',
      'form-action \'self\' https://shade.example',
      'base-uri \'self\'',
      'object-src \'none\''
    ].join('; '))
    expect(policyText(policyDirectives({ accountApiUrl: 'https://shade.example', scripts: [], styles: [] }))).toContain('img-src \'self\' data:;')
  })

  it('writes a source given twice once', () => {
    expect(policyText([['script-src', '\'self\'', 'a', 'a']])).toBe('script-src \'self\' a')
  })
})
