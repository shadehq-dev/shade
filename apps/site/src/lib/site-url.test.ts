import { describe, expect, it } from 'vitest'
import { siteUrlMismatch } from './site-url'

describe('siteUrlMismatch', () => {
  it('is quiet when both addresses agree, trailing slashes aside', () => {
    expect(siteUrlMismatch('https://example.org/', 'https://example.org')).toBeNull()
    expect(siteUrlMismatch(undefined, 'https://example.org')).toBeNull()
  })

  it('warns when they differ', () => {
    expect(siteUrlMismatch('https://www.example.org', 'https://example.org')).toMatch(/SITE_URL \(https:\/\/www\.example\.org\) differs/)
  })
})
