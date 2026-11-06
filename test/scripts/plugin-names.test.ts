import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RuleTester } from 'eslint'
import { describe, expect, it } from 'vitest'
import { EVERYDAY_WORDS, files, namedInFiles, pluginNames, pluginNamesPlugin } from '../../scripts/plugin-names.mjs'

/* Core never knows a plugin (decision 0007): the rule itself, and core as it is now. */
describe('the plugin names rule', () => {
  const name = pluginNames()[0]!
  const word = [...EVERYDAY_WORDS][0]!

  // A plugin's name in strings, template strings and names is flagged; in comments it is not.
  RuleTester.describe = describe
  RuleTester.it = it
  new RuleTester().run('no-plugin-names', pluginNamesPlugin.rules['no-plugin-names'] as never, {
    valid: [
      `// The ${name} plugin uses this slot.\nconst slot = 'example'`,
      `/* like ${name} */ export const x = 1`,
      // A name that is an everyday word, as the word (decision 0013).
      `const meta = { property: 'og:type', content: '${word}' }`,
      `const help = 'The ${word}. Its address.'`
    ],
    invalid: [
      { code: `const source = '${name}'`, errors: [{ messageId: 'named' }] },
      { code: `const path = \`/api/plugins/${name}/x\``, errors: [{ messageId: 'named' }] },
      { code: `const ${name}Table = 1`, errors: [{ messageId: 'named' }] },
      // As the plugin names itself: its collections, tables, actions and folder.
      { code: `const slug = '${word}-pages'`, errors: [{ messageId: 'named' }] },
      { code: `const table = '${word}_redirects'`, errors: [{ messageId: 'named' }] },
      { code: `const action = '${word}.theme.read'`, errors: [{ messageId: 'named' }] },
      { code: `const dir = '../plugins/${word}'`, errors: [{ messageId: 'named' }] }
    ]
  })

  it('finds no plugin’s name in core’s other files', () => {
    expect(namedInFiles()).toEqual([])
  })

  it('reads the files git knows, never what it ignores, so a file the dev server writes never fails it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shade-plugin-names-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: dir })
      mkdirSync(join(dir, 'css'))
      writeFileSync(join(dir, '.gitignore'), 'css/generated.css\n')
      writeFileSync(join(dir, 'css', 'generated.css'), `@source "../plugins/${name}";\n`)
      writeFileSync(join(dir, 'css', 'main.css'), 'body {}\n')
      writeFileSync(join(dir, 'tracked.yml'), 'a: 1\n')
      execFileSync('git', ['add', 'tracked.yml'], { cwd: dir })
      // Tracked and new files are checked; the ignored one and code ESLint checks are not.
      writeFileSync(join(dir, 'code.ts'), 'export {}\n')
      expect(files(dir)).toEqual(['.gitignore', 'css/main.css', 'tracked.yml'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
