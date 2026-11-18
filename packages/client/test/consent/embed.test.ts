import { describe, expect, it } from 'vitest'
import { FIXTURES, normalizeHtml } from '@shadestack/render/conformance'
import type { PublishedConsentCategory } from '@shadestack/core/schema'
import { SITE_WORDS_FIXTURE } from '../../src/consent/conformance.ts'
import { consentEmbedHtml, embedOrigin } from '../../src/consent/embed.ts'

const words = SITE_WORDS_FIXTURE.embed

const category = (key: string, label: string, host: string, privacyUrl: string | null): PublishedConsentCategory => ({
  key, label, description: label, purpose: 'Play it on the page.', hosts: [host], cookies: [], privacyUrl, needsProof: false, head: false, version: '0123456789abcdef'
})
const youtube = category('videos.youtube', 'YouTube & clips', 'https://www.youtube-nocookie.com', 'https://policies.google.com/privacy')
const vimeo = category('videos.vimeo', 'Vimeo', 'https://player.vimeo.com', 'https://vimeo.com/privacy')

describe('an embed behind consent, written by hand (decision 0018 point 6)', () => {
  it('gives the same markup as the rendering core\'s shade:embed widget (its conformance fixture)', () => {
    const fixture = FIXTURES.find(candidate => candidate.name === 'consent embed')!
    const html = consentEmbedHtml({ category: 'videos.youtube', url: 'https://www.youtube-nocookie.com/embed/abc?start=5&a="b"', title: 'Our <shop> in 2 minutes', ratio: '4:3' }, [youtube], fixture.input.words!.embed)
    expect(normalizeHtml(html)).toBe(normalizeHtml(fixture.html))
  })

  it('renders nothing for a category no plugin has, an address outside its hosts, or no title', () => {
    expect(consentEmbedHtml({ category: 'gone.video', url: 'https://www.youtube-nocookie.com/embed/abc', title: 'A' }, [youtube], words)).toBe('')
    expect(consentEmbedHtml({ category: 'videos.youtube', url: 'https://player.vimeo.com/video/1', title: 'A' }, [youtube, vimeo], words)).toBe('')
    expect(consentEmbedHtml({ category: 'videos.vimeo', url: 'https://player.vimeo.com/video/1', title: '' }, [vimeo], words)).toBe('')
  })

  it('says the words it is given (a German site data\'s) and links its provider\'s privacy statement, when it has one', () => {
    const html = consentEmbedHtml({ category: 'videos.vimeo', url: 'https://player.vimeo.com/video/1', title: 'Rundgang' }, [vimeo], words)
    expect(html).toContain('Dies lädt von player.vimeo.com, erst wenn Sie es erlauben.')
    expect(html).toContain('<a href="https://vimeo.com/privacy" rel="noopener noreferrer" target="_blank">Datenschutzerklärung</a>')
    expect(html).toContain('>Nur dieses laden<')
    expect(html).toContain('>Immer erlauben: Vimeo<')
    // A word is text: escaped like the rest.
    expect(consentEmbedHtml({ category: 'videos.vimeo', url: 'https://player.vimeo.com/video/1', title: 'A' }, [vimeo], { ...words, load: '<b>Load</b>' })).toContain('>&lt;b&gt;Load&lt;/b&gt;<')
    expect(html).toContain('shade-embed--16x9')
    expect(consentEmbedHtml({ category: 'videos.vimeo', url: 'https://player.vimeo.com/video/1', title: 'A' }, [{ ...vimeo, privacyUrl: null }], words)).not.toContain('shade-embed__privacy')
  })

  it('loads only over https from one of the category\'s hosts, wildcards for subdomains', () => {
    expect(embedOrigin('https://player.vimeo.com/video/1', vimeo.hosts)).toBe('https://player.vimeo.com')
    for (const url of ['http://player.vimeo.com/video/1', 'https://player.vimeo.com.evil.org/x', 'https://user:pw@player.vimeo.com/x', 'javascript:alert(1)', 'not a url']) expect(embedOrigin(url, vimeo.hosts), url).toBeNull()
    expect(embedOrigin('https://tile.cdn.example.org/x', ['https://*.cdn.example.org'])).toBe('https://tile.cdn.example.org')
    expect(embedOrigin('https://cdn.example.org/x', ['https://*.cdn.example.org'])).toBeNull()
  })
})
