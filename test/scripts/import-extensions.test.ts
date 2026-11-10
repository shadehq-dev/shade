import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RuleTester } from 'eslint'
import { afterAll, describe, expect, it } from 'vitest'
import { findExtensionless, importExtensionsPlugin, isExtensionless } from '../../scripts/import-extensions.mjs'

/* Node runs the TypeScript source and resolves no extensionless path: relative imports name their file. */
describe('relative imports with their extension', () => {
  it('tells an extensionless relative specifier from one with its file', () => {
    for (const specifier of ['.', '..', './context', '../kernel/db/', './features/index', '../x.config/y', './collection-columns.sql']) expect(isExtensionless(specifier), specifier).toBe(true)
    for (const specifier of ['./context.ts', './Card.tsx', './index.ts', '../theme.css', './data.json', './App.vue', 'zod', '@shadestack/core/schema', 'node:fs']) expect(isExtensionless(specifier), specifier).toBe(false)
  })

  RuleTester.describe = describe
  RuleTester.it = it
  new RuleTester().run('import-extensions', importExtensionsPlugin.rules['import-extensions'] as never, {
    valid: [
      'import { a } from \'./a.ts\'',
      'export * from \'../b/index.ts\'',
      'const c = await import(\'./c.ts\')',
      'import zod from \'zod\'',
      'const text = "import x from \'./x\'"'
    ],
    invalid: [
      { code: 'import { a } from \'./a\'', errors: [{ messageId: 'extensionless' }] },
      { code: 'export { b } from \'../b\'', errors: [{ messageId: 'extensionless' }] },
      { code: 'export * from \'./c/\'', errors: [{ messageId: 'extensionless' }] },
      { code: 'const d = await import(\'./d\')', errors: [{ messageId: 'extensionless' }] }
    ]
  })

  const dir = mkdtempSync(join(tmpdir(), 'import-extensions-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('lists the extensionless imports of a folder\'s .ts files, and skips node_modules', () => {
    mkdirSync(join(dir, 'src'), { recursive: true })
    mkdirSync(join(dir, 'node_modules/x'), { recursive: true })
    writeFileSync(join(dir, 'src/a.ts'), 'import { b } from \'./b.ts\'\nimport type { C } from \'./c\'\nexport const a = () => import(\'../d\')\n')
    writeFileSync(join(dir, 'src/b.ts'), '// import { a } from \'./a\'\nexport const b = 1\n')
    writeFileSync(join(dir, 'node_modules/x/index.ts'), 'export * from \'./y\'\n')
    const found = findExtensionless([dir]).map(line => line.replace(/^.*import-extensions-[^/\\]+[/\\]/, '').replaceAll('\\', '/'))
    expect(found).toEqual(['src/a.ts:2 ./c', 'src/a.ts:3 ../d'])
  })
})
