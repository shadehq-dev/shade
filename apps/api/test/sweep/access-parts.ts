/*
 * The route sweep's parts (access-sweep.ts), taken from its test files rather than a number kept by hand: the first part
 * is access.test.ts, the n-th access-<n>.test.ts, each calling `accessSweep(import.meta.url)`. Another file is another
 * part: the routes are split again over all of them.
 */

/** A part's file name, with its number (none: the first). */
const PART_FILE = /^access(?:-(\d+))?\.test\.ts$/

const fileOf = (part: number) => (part === 0 ? 'access.test.ts' : `access-${part + 1}.test.ts`)

/** The part (from 0) a test file of the sweep runs. */
export function accessPart(file: string): number {
  const match = PART_FILE.exec(file)
  if (!match) throw new Error(`${file} is not a part of the route sweep (access.test.ts, access-<n>.test.ts)`)
  return match[1] ? Number(match[1]) - 1 : 0
}

/** How many parts the sweep runs in, from the file names of its folder: access.test.ts and access-2.test.ts on, no gaps. */
export function accessParts(files: readonly string[]): number {
  const parts = new Set(files.filter(file => PART_FILE.test(file)).map(accessPart))
  const count = Math.max(0, ...parts) + 1
  for (let part = 0; part < count; part++) {
    if (!parts.has(part)) throw new Error(`The route sweep's parts are access.test.ts and access-2.test.ts on, without gaps: ${fileOf(part)} is missing`)
  }
  return count
}
