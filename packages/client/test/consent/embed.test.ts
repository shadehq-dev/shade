import { describe, expect, it } from 'vitest'
import { FIXTURES, normalizeHtml } from '@shadestack/render/conformance'
import type { PublishedConsentCategory } from '@shadestack/core/schema'
import { consentEmbedHtml, embedOrigin } from '../../src/consent/embed.ts'

const category = (key: string, label: string, host: string, privacyUrl: string | null): PublishedConsentCategory => ({
  key, label, description: label, purpose: 'Play it on the page.', hosts: [host], cookies: [], privacyUrl, needsProof: false, head: false, version: '0123456789abcdef'
})
const youtube = category('videos.youtube', 'YouTube & clips', 'https://www.youtube-nocookie.com', 'https://policies.google.com/privacy')
const vimeo = category('videos.vimeo', 'Vimeo', 'https://player.vimeo.com', 'https://vimeo.com/privacy')

describe('an embed behind consent, written by hand (decision 0018 point 6)', () => {
  it('gives the same markup as the rendering core\'s shade:embed widget (its conformance fixture)', () => {
    const fixture = FIXTURES.find(candidate => candidate.name === 'consent embed')!
    const html = consentEmbedHtml({ category: 'videos.youtube', url: 'https://www.youtube-nocookie.com/embed/abc?start=5&a="b"', title: 'Our <shop> in 2 minutes', ratio: '4:3' }, [youtube], 'en')
    expect(normalizeHtml(html)).toBe(normalizeHtml(fixture.html))
  })

  it('renders nothing for a category no plugin has, an address outside its hosts, or no title', () => {
    expect(consentEmbedHtml({ category: 'gone.video', url: 'https://www.youtube-nocookie.com/embed/abc', title: 'A' }, [youtube], 'en')).toBe('')
    expect(consentEmbedHtml({ category: 'videos.youtube', url: 'https://player.vimeo.com/video/1', title: 'A' }, [youtube, vimeo], 'en')).toBe('')
    expect(consentEmbedHtml({ category: 'videos.vimeo', url: 'https://player.vimeo.com/video/1', title: '' }, [vimeo], 'en')).toBe('')
  })

  it('speaks Dutch on Dutch pages and links its provider\'s privacy statement, when it has one', () => {
    const html = consentEmbedHtml({ category: 'videos.vimeo', url: 'https://player.vimeo.com/video/1', title: 'Rondleiding' }, [vimeo], 'nl')
    expect(html).toContain('Dit laadt van player.vimeo.com, pas als je het toestaat.')
    expect(html).toContain('<a href="https://vimeo.com/privacy" rel="noopener noreferrer" target="_blank">Privacyverklaring</a>')
    expect(html).toContain('>Alleen deze laden<')
    expect(html).toContain('>Altijd toestaan: Vimeo<')
    expect(html).toContain('shade-embed--16x9')
    expect(consentEmbedHtml({ category: 'videos.vimeo', url: 'https://player.vimeo.com/video/1', title: 'A' }, [{ ...vimeo, privacyUrl: null }], 'nl')).not.toContain('shade-embed__privacy')
  })

  it('loads only over https from one of the category\'s hosts, wildcards for subdomains', () => {
    expect(embedOrigin('https://player.vimeo.com/video/1', vimeo.hosts)).toBe('https://player.vimeo.com')
    for (const url of ['http://player.vimeo.com/video/1', 'https://player.vimeo.com.evil.org/x', 'https://user:pw@player.vimeo.com/x', 'javascript:alert(1)', 'not a url']) expect(embedOrigin(url, vimeo.hosts), url).toBeNull()
    expect(embedOrigin('https://tile.cdn.example.org/x', ['https://*.cdn.example.org'])).toBe('https://tile.cdn.example.org')
    expect(embedOrigin('https://cdn.example.org/x', ['https://*.cdn.example.org'])).toBeNull()
  })
})
