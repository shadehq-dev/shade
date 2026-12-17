import { describe, expect, it } from 'vitest'
import { linkPage } from '../../../../modules/business/codes/server/landing.ts'

const form = { action: 'links', hidden: { owner: 'bookings', purpose: 'booking-cancel', token: 't"<' } }

describe('SHADE\'s page for a signed link (decision 0002 point 21.8)', () => {
  it('renders the owner\'s words only, escaped, with one form that posts the link back in hidden fields', async () => {
    const response = linkPage({ status: 'open', language: 'nl', title: 'Afspraak <annuleren>', text: ['Wil je "dit" annuleren?'], action: { button: 'Annuleren' } }, form)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    const html = await response.text()
    expect(html).toContain('<html lang="nl">')
    expect(html).toContain('<meta name="robots" content="noindex">')
    expect(html).toContain('<h1>Afspraak &lt;annuleren&gt;</h1>')
    expect(html).toContain('<p>Wil je &quot;dit&quot; annuleren?</p>')
    expect(html).toContain('<form method="post" action="links"><input type="hidden" name="owner" value="bookings"><input type="hidden" name="purpose" value="booking-cancel"><input type="hidden" name="token" value="t&quot;&lt;"><button type="submit">Annuleren</button></form>')
    expect(html).not.toContain('<script')
  })

  it('asks for one choice before the button, the first chosen; no form once closed; 404 for a link that does not work', async () => {
    const html = await linkPage({ status: 'open', language: 'en', title: 'Move', text: [], action: { button: 'Move', choose: { legend: 'New time', options: [{ value: '2026-11-20T09:00:00Z', label: 'Fri 09:00' }, { value: '2026-11-20T10:00:00Z', label: 'Fri <10:00>' }] } } }, form).text()
    expect(html).toContain('<fieldset><legend>New time</legend><p><label><input type="radio" name="choice" value="2026-11-20T09:00:00Z" checked required> Fri 09:00</label></p>')
    expect(html).toContain('Fri &lt;10:00&gt;')
    expect(await linkPage({ status: 'closed', language: 'en', title: 'Done', text: ['Done.'], action: { button: 'x' } }, form).text()).not.toContain('<form')
    const gone = linkPage({ status: 'invalid', language: '"><x', title: 'Gone', text: ['This link does not work.'] }, form)
    expect(gone.status).toBe(404)
    expect(await gone.text()).toContain('<html lang="en">')
  })

  it('styles itself on the site\'s theme variables, allowed by the stylesheet\'s hash and nothing else', async () => {
    const response = linkPage({ status: 'closed', language: 'en', title: 'x', text: [] }, form, ':root{--color-primary:#c00}</style><script>')
    const html = await response.text()
    expect(html).toContain(':root{--color-primary:#c00}')
    expect(html).toContain('var(--color-primary,')
    // SHADE's design language: a pill button, 44 px to touch, the focus ring 3 px off, the panel at the theme's radius.
    expect(html).toContain('border-radius:9999px')
    expect(html).toContain('min-height:44px')
    expect(html).toContain('outline-offset:3px')
    expect(html).toContain('border-radius:var(--radius,16px)')
    const policy = response.headers.get('content-security-policy')!
    expect(policy).toMatch(/^default-src 'none'; style-src 'sha256-[\w+/=]+'; /)
    expect(policy).toContain('form-action \'self\'')
    expect(policy).not.toContain('script-src')
  })
})
