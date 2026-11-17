import { timingSafeEqual } from 'node:crypto'

/**
 * A count as the form sent it: a whole number from 0 up to SHADE's integer column's top, or null for anything else
 * (empty, a fraction, letters, below zero). SHADE checks it again against the field's own `min` and `max`.
 */
export function parseCount(value: FormDataEntryValue | null): number | null {
  if (typeof value !== 'string' || !/^\d{1,10}$/.test(value.trim())) return null
  const count = Number(value.trim())
  return count <= 2_147_483_647 ? count : null
}

/**
 * Whether an `Authorization` header holds `password` (HTTP Basic, any user name), compared in constant time. False
 * for no header, another scheme, or a header that does not decode.
 */
export function holdsPassword(header: string | null, password: string): boolean {
  const match = header?.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i)
  if (!match || !password) return false
  const decoded = Buffer.from(match[1]!, 'base64').toString('utf8')
  const colon = decoded.indexOf(':')
  if (colon < 0) return false
  const given = Buffer.from(decoded.slice(colon + 1))
  const wanted = Buffer.from(password)
  return given.length === wanted.length && timingSafeEqual(given, wanted)
}
