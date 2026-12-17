import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { packIpCountries } from '../shade/modules/business/locations/server/ip-countries.ts'

/*
 * `pnpm data:countries [file]`: writes shade/modules/business/locations/server/ip-countries.data.ts from DB-IP's "IP to Country
 * Lite" (CC BY 4.0), the country lookup SHADE ships with (decision 0002 point 21.3). Run before each release, and at least once a month: DB-IP publishes a
 * new file at the start of every month. Without a file it downloads this month's
 * (https://download.db-ip.com/free/dbip-country-lite-<yyyy-mm>.csv.gz), or last month's while this month's isn't out.
 * Given a file (`.csv` or `.csv.gz`, its name holding the month), it reads that instead. Never run by the instance.
 */

const month = (offset: number) => {
  const date = new Date()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() - offset)
  return date.toISOString().slice(0, 7)
}

async function download(): Promise<{ bytes: Buffer, month: string }> {
  for (const candidate of [month(0), month(1)]) {
    const url = `https://download.db-ip.com/free/dbip-country-lite-${candidate}.csv.gz`
    const response = await fetch(url)
    if (response.ok) return { bytes: Buffer.from(await response.arrayBuffer()), month: candidate }
    console.log(`${url}: ${response.status}`)
  }
  throw new Error('No DB-IP country file for this month or the last')
}

const [file] = process.argv.slice(2)
const source = file
  ? { bytes: readFileSync(file), month: /(\d{4}-\d{2})/.exec(file)?.[1] ?? '' }
  : await download()
if (!/^\d{4}-\d{2}$/.test(source.month)) throw new Error('Name the file with its month, as DB-IP does: dbip-country-lite-2026-11.csv.gz')
const csv = (source.bytes[0] === 0x1f && source.bytes[1] === 0x8b ? gunzipSync(source.bytes) : source.bytes).toString('utf8')
const data = packIpCountries(csv, source.month)

writeFileSync(new URL('../shade/modules/business/locations/server/ip-countries.data.ts', import.meta.url), [
  '// Written by `pnpm data:countries`: DB-IP\'s "IP to Country Lite" (https://db-ip.com), licensed CC BY 4.0. Don\'t edit.',
  'import type { IpCountryData } from \'./ip-countries.ts\'',
  '',
  `export const IP_COUNTRY_DATA: IpCountryData = ${JSON.stringify(data)}`,
  ''
].join('\n'))
console.log(`ip-countries.data.ts: ${source.month}, ${data.countries.length / 2} countries, ${Math.round((data.v4.length + data.v6.length) / 1024)} KB`)
