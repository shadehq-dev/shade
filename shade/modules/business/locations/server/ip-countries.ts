import { gunzipSync, gzipSync } from 'node:zlib'
import { IP_COUNTRY_DATA } from './ip-countries.data.ts'

/*
 * Country from an IP address, looked up on the instance (decision 0002 point 21.3; moved from the analytics module, AN5,
 * in EB4): DB-IP's "IP to Country Lite" (https://db-ip.com, CC BY 4.0), shipped with SHADE in `ip-countries.data.ts`,
 * which `pnpm data:countries` writes from the month's file. No outside service is asked, and only the two-letter code
 * leaves this module: the address is never kept. Analytics counts visits per country with it; a sale of digital
 * services can take it as a piece of evidence of where the customer is.
 *
 * The data is compact so the module's package stays small: the ranges' starts in order, adjacent ranges of one country
 * merged and gaps (and what follows the last) filled with `ZZ` (unknown), so each start runs to the next. IPv4 starts
 * are kept whole, IPv6 starts by their first 64 bits (a /64 network), enough for a country. Each list is its starts as
 * differences (LEB128 varints), then one byte per range naming its country in `countries`, gzipped and in base64.
 */

/** What `ip-countries.data.ts` holds: which month's file it was made from (null: none yet, no countries known). */
export interface IpCountryData { month: string | null, countries: string, v4: string, v6: string }

/** The country's code, such as `NL`, or null where the address is unknown, reserved or not an address. */
/** The data the lookup reads: what SHADE ships, or a test's own (`stubIpCountries` in the module SDK's testing entry). */
let current: IpCountryData = IP_COUNTRY_DATA

/** Makes the lookup read `data` instead of the shipped data, or the shipped data again with null. For tests. */
export function useIpCountryData(data: IpCountryData | null): void {
  current = data ?? IP_COUNTRY_DATA
}

export function countryOfIp(ip: string | null | undefined, data: IpCountryData = current): string | null {
  if (!ip || !data.month) return null
  const tables = decoded(data)
  const v4 = ipv4Number(ip)
  const v6 = v4 === null ? ipv6Number(ip) : null
  if (v4 === null && v6 === null) return null
  const ranges = v4 !== null ? tables.v4 : tables.v6
  const found = search(ranges, v4 !== null ? BigInt(v4) : v6! >> 64n)
  const code = found < 0 ? undefined : tables.countries[ranges.codes[found]!]
  return code && code !== 'ZZ' ? code : null
}

/** The month of DB-IP's file the shipped data was made from (`2026-11`), or null without data: credit it where countries are shown. */
export const ipCountriesMonth = (): string | null => current.month

interface Ranges { starts: bigint[], codes: Uint8Array }
interface Tables { countries: string[], v4: Ranges, v6: Ranges }

let cache: { data: IpCountryData, tables: Tables } | null = null

/** The data unpacked once, on the first lookup. */
function decoded(data: IpCountryData): Tables {
  if (cache?.data === data) return cache.tables
  const tables = { countries: data.countries.match(/../g) ?? [], v4: unpack(data.v4), v6: unpack(data.v6) }
  cache = { data, tables }
  return tables
}

/** The index of the last range starting at or before `value`, or -1. */
function search(ranges: Ranges, value: bigint): number {
  let low = 0
  let high = ranges.starts.length - 1
  let found = -1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (ranges.starts[middle]! <= value) {
      found = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  return found
}

/** An IPv4 address (also written as `::ffff:a.b.c.d`) as a number, or null when it isn't one. */
function ipv4Number(ip: string): number | null {
  const parts = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(ip)?.slice(1).map(Number)
  if (!parts || parts.some(part => part > 255)) return null
  return parts.reduce((sum, part) => sum * 256 + part, 0)
}

/** An IPv6 address as a 128-bit number, or null when it isn't one (a zone, `%eth0`, is left out). */
function ipv6Number(ip: string): bigint | null {
  let text = ip.toLowerCase().split('%')[0]!
  // An IPv4 tail (`::1.2.3.4`) becomes two groups.
  const tail = /:(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (tail) {
    const v4 = ipv4Number(tail[1]!)
    if (v4 === null) return null
    text = text.slice(0, -tail[1]!.length) + `${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves[1] ? halves[1].split(':') : []
  const missing = 8 - left.length - right.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const groups = [...left, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...right]
  if (!groups.every(group => /^[0-9a-f]{1,4}$/.test(group))) return null
  return groups.reduce((sum, group) => (sum << 16n) + BigInt(Number.parseInt(group, 16)), 0n)
}

function unpack(base64: string): Ranges {
  if (!base64) return { starts: [], codes: new Uint8Array() }
  const bytes = gunzipSync(Buffer.from(base64, 'base64'))
  let offset = 0
  const read = (): bigint => {
    let value = 0n
    let shift = 0n
    for (;;) {
      const byte = bytes[offset++]!
      value |= BigInt(byte & 0x7f) << shift
      if (byte < 0x80) return value
      shift += 7n
    }
  }
  const count = Number(read())
  const starts: bigint[] = []
  let start = 0n
  for (let index = 0; index < count; index++) {
    start += read()
    starts.push(start)
  }
  return { starts, codes: bytes.subarray(offset, offset + count) }
}

// ── Making the data (`pnpm data:countries` in SHADE) ─────────────────────────────────────────────────────────────────────

/**
 * `IpCountryData` from DB-IP's country CSV (`start,end,country` per line, IPv4 and IPv6 ranges in order), for `month`.
 * Throws on a line it can't read, so a changed format is noticed when the data is made, not on the instance.
 */
export function packIpCountries(csv: string, month: string): IpCountryData {
  const v4: [bigint, bigint, string][] = []
  const v6: [bigint, bigint, string][] = []
  for (const [number, line] of csv.split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    const [start = '', end = '', country = ''] = line.split(',').map(cell => cell.replace(/^"|"$/g, '').trim())
    const [from4, to4, from6, to6] = [ipv4Number(start), ipv4Number(end), ipv6Number(start), ipv6Number(end)]
    if (country && /^[A-Z]{2}$/.test(country) && from4 !== null && to4 !== null) v4.push([BigInt(from4), BigInt(to4), country])
    else if (country && /^[A-Z]{2}$/.test(country) && from4 === null && from6 !== null && to6 !== null) v6.push([from6, to6, country])
    else throw new Error(`Line ${number + 1} is not "start,end,country": ${line}`)
  }
  const countries = [...new Set([...v4, ...v6].map(row => row[2]).concat('ZZ'))].sort()
  const pack = (rows: [bigint, bigint, string][], shift: bigint, bits: bigint) => {
    // Merged and gap-filled, then keyed by `shift`ed starts; two ranges in one key keep the first.
    const merged: [bigint, string][] = []
    let next = 0n
    for (const [start, end, country] of rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
      if (start > next) merged.push([next, 'ZZ'])
      if (merged.at(-1)?.[1] !== country) merged.push([start, country])
      if (end + 1n > next) next = end + 1n
    }
    // Past the last range: unknown.
    if (next < 1n << bits) merged.push([next, 'ZZ'])
    const keyed: [bigint, string][] = []
    for (const [start, country] of merged) {
      const key = start >> shift
      if (keyed.at(-1)?.[0] === key) continue
      if (keyed.at(-1)?.[1] !== country) keyed.push([key, country])
    }
    const bytes: number[] = []
    const write = (value: bigint) => {
      do {
        const low = Number(value & 0x7fn)
        value >>= 7n
        bytes.push(value > 0n ? low | 0x80 : low)
      } while (value > 0n)
    }
    write(BigInt(keyed.length))
    let previous = 0n
    for (const [key] of keyed) {
      write(key - previous)
      previous = key
    }
    for (const [, country] of keyed) bytes.push(countries.indexOf(country))
    const packed = gzipSync(Buffer.from(bytes), { level: 9 })
    // The gzip header's OS byte is the machine's (0x0a on Windows, 0x03 on Linux): fixed, so every machine makes the same data.
    packed[9] = 0x0a
    return packed.toString('base64')
  }
  return { month, countries: countries.join(''), v4: pack(v4, 0n, 32n), v6: pack(v6, 64n, 128n) }
}
