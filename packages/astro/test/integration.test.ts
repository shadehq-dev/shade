import { describe, expect, it } from 'vitest'
import { shade } from '../src/integration.ts'

describe('@shadestack/astro (decision 0017)', () => {
  it('is one integration for SHADE: environment, plugin site parts, media, search and Content-Security-Policy, each optional', () => {
    expect(shade().map(integration => integration.name)).toEqual(['shade', 'shade-plugin-sites', 'shade-static-media', 'shade-search-index', 'shade-content-security'])
    expect(shade({ plugins: false, media: false, search: false, contentSecurity: false }).map(integration => integration.name)).toEqual(['shade'])
  })
})
