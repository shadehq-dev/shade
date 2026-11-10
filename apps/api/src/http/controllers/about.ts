import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { aboutShade, type AboutFiles } from '@shadestack/core/services'
import type { ThirdPartyLicence } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'

/*
 * What the About screen shows of the build (decision 0020, amended 28 October 2026): the NOTICE file and the list of
 * the third-party packages' licences. `scripts/build.mjs` puts both next to the built server (`/app` in the image),
 * so a fork that keeps the NOTICE keeps the screen right; in development, the NOTICE is the repository's and there is
 * no list.
 */

/** The list `scripts/build.mjs` writes beside the NOTICE. */
export const THIRD_PARTY_FILE = 'third-party-licences.json'

/** How far up from this module the NOTICE is looked for: the built server's folder, else the repository's root. */
const MAX_LEVELS = 6

/** The folder nearest `from` (itself or above) that holds a NOTICE, or null. */
export function noticeFolder(from: string): string | null {
  let folder = from
  for (let level = 0; level <= MAX_LEVELS; level++) {
    if (existsSync(join(folder, 'NOTICE'))) return folder
    const parent = dirname(folder)
    if (parent === folder) break
    folder = parent
  }
  return null
}

/** A list entry that is what `pnpm licenses list` gives, or null. */
function entry(value: unknown): ThirdPartyLicence | null {
  if (!value || typeof value !== 'object') return null
  const { name, versions, license } = value as Record<string, unknown>
  if (typeof name !== 'string' || typeof license !== 'string' || !Array.isArray(versions) || !versions.every(version => typeof version === 'string')) return null
  return { name, versions: versions as string[], license }
}

/** The NOTICE text and the third-party list from the folder nearest `from` that has a NOTICE. */
export async function readAboutFiles(from = dirname(fileURLToPath(import.meta.url))): Promise<AboutFiles> {
  const folder = noticeFolder(from)
  if (!folder) return { notice: null, thirdParty: null }
  const notice = await readFile(join(folder, 'NOTICE'), 'utf8')
  const list = join(folder, THIRD_PARTY_FILE)
  let thirdParty: ThirdPartyLicence[] | null = null
  if (existsSync(list)) {
    const parsed = JSON.parse(await readFile(list, 'utf8')) as unknown
    thirdParty = Array.isArray(parsed) ? parsed.map(entry).filter((item): item is ThirdPartyLicence => item !== null) : null
  }
  return { notice: notice.replace(/\r\n/g, '\n').trimEnd(), thirdParty }
}

let read: Promise<AboutFiles> | null = null

/** The build's About files, read once. */
export const aboutFiles = (): Promise<AboutFiles> => (read ??= readAboutFiles())

/** SHADE's version, licence, NOTICE and third-party licences, for the About screen (routes/api.ts: /api/about; decision 0020): every signed-in team member. */
export const show = async (c: Ctx) => c.json(aboutShade(c.var.ctx, await aboutFiles()))
