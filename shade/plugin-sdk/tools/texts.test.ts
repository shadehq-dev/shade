import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { loadDevPlugins } from '../../platform/plugins/dev'
import { createPluginRepository } from './template'
import { checkPluginTexts, definitionTexts, serverMessages } from './texts'

const probe = fileURLToPath(new URL('../../platform/plugins/fixtures/package-probe', import.meta.url))
const scratch = fileURLToPath(new URL('../../.data/texts-test', import.meta.url))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const check = async (dir: string) => {
  const [loaded] = await loadDevPlugins([dir])
  return checkPluginTexts(loaded!.plugin, dir)
}

describe('a plugin’s texts in both admin languages', () => {
  it('collects definition texts, not translation keys, and fixed server messages, not filled-in ones', () => {
    const block = { label: 'Hello', description: 'appointments.blocks.hello', variants: [{ value: 'a', label: 'Plain' }], fields: [{ label: 'Text', options: [{ label: 'One' }] }] }
    expect(definitionTexts([block], [{ labels: { singular: 'Note', plural: 'Notes' }, fields: [] }])).toEqual(['Hello', 'Note', 'Notes', 'One', 'Plain', 'Text'])
    mkdirSync(join(scratch, 'messages', 'server'), { recursive: true })
    writeFileSync(join(scratch, 'messages', 'server', 'x.ts'), 'throw notFound(\'Note not found\')\nthrow validation(`Too many: ${n}`)\nconst issue = { message: \'Use a date\' }\n')
    writeFileSync(join(scratch, 'messages', 'server', 'x.test.ts'), 'throw notFound(\'Only in a test\')\n')
    expect(serverMessages([join(scratch, 'messages')])).toEqual(['Note not found', 'Use a date'])
  })

  it('passes for core’s fixture plugin and a new plugin from the template', async () => {
    expect(await check(probe)).toEqual([])
    const fresh = join(scratch, 'fresh')
    createPluginRepository('opening-times', fresh)
    expect(await check(fresh)).toEqual([])
  })

  it('says what is missing or left over', async () => {
    const copy = join(scratch, 'broken')
    cpSync(probe, copy, { recursive: true })
    writeFileSync(join(copy, 'admin', 'locales', 'labels.nl.json'), JSON.stringify({ Hello: 'Hallo', Plain: 'Gewoon', Text: 'Tekst', Gone: 'Weg' }))
    writeFileSync(join(copy, 'admin', 'locales', 'nl.json'), JSON.stringify({ devProbe: { sidebar: 'Proef' } }))
    writeFileSync(join(copy, 'server', 'refuse.ts'), 'export const refuse = () => notFound(\'Note not found\')\n')
    const problems = await check(copy)
    expect(problems).toEqual(expect.arrayContaining([
      'nl.json lacks devProbe.title',
      'labels.nl.json lacks "One line of text."',
      'labels.nl.json has "Gone", which no definition shows',
      'errors.nl.json lacks "Note not found"'
    ]))
  })
})
