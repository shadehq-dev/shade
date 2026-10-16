import { RuleTester } from 'eslint'
import { describe, expect, it } from 'vitest'
import { namedInFiles, pluginNames, pluginNamesPlugin } from './plugin-names.mjs'

/* Core never knows a plugin (decision 0044, point 9): the rule itself, and core as it is now. */
describe('the plugin names rule', () => {
  const name = pluginNames()[0]!

  // A plugin's name in strings, template strings and names is flagged; in comments it is not.
  RuleTester.describe = describe
  RuleTester.it = it
  new RuleTester().run('no-plugin-names', pluginNamesPlugin.rules['no-plugin-names'] as never, {
    valid: [
      `// The ${name} plugin uses this slot.\nconst slot = 'example'`,
      `/* like ${name} */ export const x = 1`
    ],
    invalid: [
      { code: `const source = '${name}'`, errors: [{ messageId: 'named' }] },
      { code: `const path = \`/api/plugins/${name}/x\``, errors: [{ messageId: 'named' }] },
      { code: `const ${name}Table = 1`, errors: [{ messageId: 'named' }] }
    ]
  })

  it('finds no plugin’s name in core’s other files', () => {
    expect(namedInFiles()).toEqual([])
  })
})
