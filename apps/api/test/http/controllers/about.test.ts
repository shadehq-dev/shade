import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { aboutShade } from '@shadestack/core/services'
import { readAboutFiles, THIRD_PARTY_FILE } from '../../../src/http/controllers/about.ts'

/*
 * The About screen's files (decision 0020, amended 28 October 2026): the NOTICE and the third-party list beside the
 * built server, else the repository's NOTICE, found from where the code runs.
 */
const repoNotice = readFileSync(fileURLToPath(new URL('../../../../../NOTICE', import.meta.url)), 'utf8').replace(/\r\n/g, '\n').trimEnd()
const folder = mkdtempSync(join(tmpdir(), 'shade-about-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

describe('the About screen\'s files', () => {
  it('serves the repository\'s NOTICE in development, without a third-party list', async () => {
    const files = await readAboutFiles()
    expect(files).toEqual({ notice: repoNotice, thirdParty: null })
    expect(files.notice).toMatch(/^SHADE\nCopyright 2026 RG Digital \(rg-digital\.dev\)\n\nThis product is based on SHADE \(https:\/\/shadehq\.dev\)\./)
    // What the API answers a signed-in team member, and refuses anyone else.
    const editor = { actor: { id: 'e', role: 'editor', name: 'Editor' } } as Parameters<typeof aboutShade>[0]
    expect(aboutShade(editor, files)).toMatchObject({ licence: 'Apache-2.0', notice: repoNotice, thirdParty: null, version: expect.stringMatching(/^\d+\.\d+\.\d+/) })
    expect(() => aboutShade({ actor: null } as unknown as Parameters<typeof aboutShade>[0], files)).toThrow()
  })

  it('reads the build\'s NOTICE and third-party list beside the server, whichever folder below it runs', async () => {
    const built = join(folder, 'app')
    mkdirSync(join(built, 'chunks'), { recursive: true })
    writeFileSync(join(built, 'NOTICE'), 'SHADE fork\r\nCopyright 2027 Someone\r\n\r\n')
    writeFileSync(join(built, THIRD_PARTY_FILE), JSON.stringify([
      { name: 'zod', versions: ['4.6.7'], license: 'MIT' },
      { name: 'broken', versions: 'all', license: 'MIT' },
      { name: 'sharp', versions: ['0.35.5'], license: 'Apache-2.0' }
    ]))
    expect(await readAboutFiles(join(built, 'chunks'))).toEqual({
      notice: 'SHADE fork\nCopyright 2027 Someone',
      thirdParty: [{ name: 'zod', versions: ['4.6.7'], license: 'MIT' }, { name: 'sharp', versions: ['0.35.5'], license: 'Apache-2.0' }]
    })
  })

  it('says there is none when a build has no NOTICE', async () => {
    // A filesystem root has nothing above it to find.
    expect(await readAboutFiles(join(folder, 'nowhere').split(/[\\/]/)[0] + '/')).toEqual({ notice: null, thirdParty: null })
  })
})
