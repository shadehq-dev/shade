import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadDevPlugins } from '../../../kernel/plugins/dev.ts'
import { createPluginRepository } from '../../tools/template.ts'
import { checkPluginTexts, definitionTexts, serverMessages } from '../../tools/texts.ts'

const probe = fileURLToPath(new URL('../../../test/testing/fixtures/plugins/package-probe', import.meta.url))
const scratch = fileURLToPath(new URL('../../../.data/texts-test', import.meta.url))
// Cleared before too: a run stopped part way (a timeout) leaves it, and the template refuses a folder that exists.
beforeAll(() => rmSync(scratch, { recursive: true, force: true }))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const check = async (dir: string) => {
  const [loaded] = await loadDevPlugins([dir])
  return checkPluginTexts(loaded!.plugin, dir)
}

describe('a plugin’s texts in both admin languages', () => {
  it('collects definition texts, not translation keys, and fixed server messages, not filled-in ones', () => {
    const collection = { labels: { singular: 'Note', plural: 'Notes' }, admin: { group: 'bookings.group' }, fields: [{ label: 'Text', options: [{ label: 'One' }] }] }
    expect(definitionTexts([collection])).toEqual(['Note', 'Notes', 'One', 'Text'])
    mkdirSync(join(scratch, 'messages', 'server'), { recursive: true })
    writeFileSync(join(scratch, 'messages', 'server', 'x.ts'), 'throw notFound(\'Note not found\')\nthrow validation(`Too many: ${n}`)\nconst issue = { message: \'Use a date\' }\n')
    writeFileSync(join(scratch, 'messages', 'server', 'x.test.ts'), 'throw notFound(\'Only in a test\')\n')
    expect(serverMessages([join(scratch, 'messages')])).toEqual(['Note not found', 'Use a date'])
  })

  // Two plugins loaded and their sources read: about 2 seconds alone, past 5 while the whole suite runs at once.
  it('passes for core’s fixture plugin and a new plugin from the template', async () => {
    expect(await check(probe)).toEqual([])
    const fresh = join(scratch, 'fresh')
    createPluginRepository('opening-times', fresh)
    expect(await check(fresh)).toEqual([])
  }, 30_000)

  it('says what is missing or left over', async () => {
    const copy = join(scratch, 'broken')
    cpSync(probe, copy, { recursive: true })
    writeFileSync(join(copy, 'admin', 'locales', 'labels.nl.json'), JSON.stringify({ 'Probe': 'Proef', 'Probe item': 'Proefitem', 'Probe items': 'Proefitems', 'Title': 'Titel', 'Gone': 'Weg' }))
    writeFileSync(join(copy, 'admin', 'locales', 'nl.json'), JSON.stringify({ devProbe: { sidebar: 'Proef <naam>', help: 'Mail naam@voorbeeld.test', note: 'Mail naam{\'@\'}voorbeeld.test' } }))
    writeFileSync(join(copy, 'server', 'refuse.ts'), [
      'export const refuse = () => notFound(\'Note not found\')',
      // By key (decision 0004 point 19): the plugin's own key, in its admin texts; another's is refused.
      'export const gone = (id: string) => notFound({ key: \'devProbe.errors.gone\', params: { id } }, `Note ${id} is gone`)',
      'export const borrowed = () => conflict({ key: \'otherProbe.errors.full\' }, \'Full\')'
    ].join('\n'))
    const problems = await check(copy)
    expect(problems).toEqual(expect.arrayContaining([
      'nl.json lacks devProbe.title',
      // Text like HTML: the admin's i18n refuses the whole file, and every text of the language shows as its key.
      'nl.json\'s devProbe.sidebar looks like HTML (<n…): the admin refuses the whole file, so write it without angle brackets',
      // A bare @ is a link to another text there: refused the same way. Written {'@'}, it is fine.
      'nl.json\'s devProbe.help has a bare @: the admin refuses the whole file, so write it {\'@\'}',
      'labels.nl.json lacks "Body"',
      'labels.nl.json has "Gone", which no definition shows',
      'errors.nl.json lacks "Note not found"',
      'en.json lacks devProbe.errors.gone (an error\'s key)',
      'the error key otherProbe.errors.full is not the plugin\'s own: start it with devProbe.'
    ]))
    expect(problems.filter(problem => problem.includes('devProbe.note '))).toEqual([])
  })
})
