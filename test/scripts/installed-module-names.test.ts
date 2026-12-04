import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RuleTester } from 'eslint'
import { describe, expect, it } from 'vitest'
import { EVERYDAY_WORDS, PATH_ONLY_WORDS, files, namedInFiles, installedModuleNames, installedModuleNamesPlugin } from '../../scripts/installed-module-names.mjs'

/* Core never knows a module (decision 0011): the rule itself, and core as it is now. */
describe('the plugin names rule', () => {
  const name = installedModuleNames()[0]!
  const word = [...EVERYDAY_WORDS][0]!
  const keyword = [...PATH_ONLY_WORDS][0]!
  // The one that is a language code too.
  const dutch = [...PATH_ONLY_WORDS].find(only => only.length === 2)!
  const pathOnlyHere = ['discord', 'project'].filter(each => installedModuleNames().includes(each))

  // A module's name in strings, template strings and names is flagged; in comments it is not.
  RuleTester.describe = describe
  RuleTester.it = it
  new RuleTester().run('no-installed-module-names', installedModuleNamesPlugin.rules['no-installed-module-names'] as never, {
    valid: [
      `// The ${name} plugin uses this slot.\nconst slot = 'example'`,
      `/* like ${name} */ export const x = 1`,
      // A name that is an everyday word, as the word (decision 0012).
      `const meta = { property: 'og:type', content: '${word}' }`,
      `const help = 'The ${word}. Its address.'`,
      // A name that is a word of the language itself (batch E5): core's own files and actions keep it.
      `const file = './${keyword}-rows.ts'`,
      `const action = 'instance.${keyword}'`,
      `const key = '${keyword}.errors.empty'`,
      // `nl` is also the Dutch language code and sits inside everyday words: only its folder is flagged.
      `const locale = 'nl-NL'`,
      `const text = 'only online, nl.json'`,
      // `project` is a word of Docker Compose and of CDNs (a Pages project's id), in English and Dutch.
      `const env = 'COMPOSE_PROJECT_NAME=shade'`,
      `const label = 'com.docker.compose.project.working_dir'`,
      `const field = 'Project-ID'`,
      // `discord` is one of core's own channel kinds (decision 0013), by the service's name.
      `const kind = 'discord'`,
      `const body = discordBody(message)`,
      `const host = 'https://discord.com/api/webhooks/1'`,
      `const nl = 'een Slack- of Discord-kanaal'`
    ],
    invalid: [
      { code: `const source = '${name}'`, errors: [{ messageId: 'named' }] },
      { code: `const path = \`/api/packages/${name}/x\``, errors: [{ messageId: 'named' }] },
      { code: `const ${name}Table = 1`, errors: [{ messageId: 'named' }] },
      // As the module names itself: its collections, tables, actions and folder.
      { code: `const slug = '${word}-pages'`, errors: [{ messageId: 'named' }] },
      { code: `const table = '${word}_redirects'`, errors: [{ messageId: 'named' }] },
      { code: `const action = '${word}.theme.read'`, errors: [{ messageId: 'named' }] },
      { code: `const dir = '../plugins/${word}'`, errors: [{ messageId: 'named' }] },
      // Its paths: its folder, its API and its admin pages.
      { code: `const dir = '../plugins/${keyword}'`, errors: [{ messageId: 'named' }] },
      { code: `const dir = '../plugins/${dutch}'`, errors: [{ messageId: 'named' }] },
      { code: `const url = '/api/packages/${keyword}/check'`, errors: [{ messageId: 'named' }] },
      // The workspace's own modules that are words too, when they are beside it.
      ...pathOnlyHere.map(each => ({ code: `const dir = '../plugins/${each}'`, errors: [{ messageId: 'named' }] }))
    ]
  })

  it('treats the workspace plugins whose names are words of core\'s as path-only names', () => {
    expect([...PATH_ONLY_WORDS]).toEqual(expect.arrayContaining(['discord', 'project']))
  })

  it('finds no plugin’s name in core’s other files', () => {
    expect(namedInFiles()).toEqual([])
  })

  it('reads the files git knows, never what it ignores, so a file the dev server writes never fails it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shade-installed-module-names-'))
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
