/**
 * `/.well-known/security.txt` (RFC 9116; decision 0071, point 3): where whoever finds a hole in this instance reports
 * it. The contact is the instance's own (`SHADE_SECURITY_CONTACT`, RG Digital's by default); the file expires a year
 * after the day it is asked for, so it is never out of date however long the instance runs; the languages are Dutch
 * and English.
 */

/** RG Digital's address, for an instance that sets no contact of its own. */
export const DEFAULT_SECURITY_CONTACT = 'mailto:info@rg-digital.dev'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The contacts of `SHADE_SECURITY_CONTACT`: comma-separated `mailto:`, `https:` or `tel:` URIs (RFC 9116, 2.5.3), or
 * a plain email address, which becomes a `mailto:` URI. Throws for anything else, so a wrong value stops the start.
 */
export function securityContacts(value: string): string[] {
  const contacts = value.split(',').map(part => part.trim()).filter(Boolean).map(part => /^[^\s:@/]+@[^\s@/]+\.[^\s@/]+$/.test(part) ? `mailto:${part}` : part)
  if (!contacts.length) return [DEFAULT_SECURITY_CONTACT]
  for (const contact of contacts) {
    const ok = /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) || /^tel:\+?[0-9-]+$/.test(contact) || /^https:\/\/[^\s]+$/.test(contact)
    if (!ok) throw new Error(`"${contact}" is not a mailto:, https: or tel: address`)
  }
  return contacts
}

/**
 * The file's text for these contacts on the day of `now` (it expires a year after that day), canonical at the admin's
 * address (`PUBLIC_URL`). Not at the visitors' address: that is the site's domain, whose proxy passes on the visitor
 * routes only.
 */
export function securityTxt(contacts: readonly string[], now: Date, publicUrl: string): string {
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const expires = new Date(day + 365 * DAY_MS).toISOString().replace(/\.\d{3}Z$/, 'Z')
  return [
    ...contacts.map(contact => `Contact: ${contact}`),
    `Expires: ${expires}`,
    'Preferred-Languages: nl, en',
    `Canonical: ${new URL(publicUrl).origin}/.well-known/security.txt`,
    ''
  ].join('\n')
}
