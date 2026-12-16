import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * A console command runs itself when its module is the one being run (`import.meta.url === argv[1]`). Bundled, a
 * module another command imports is inlined into that command's file, where the check is true too: `install.mjs`
 * once ran `new-env-file`'s main as well. So nothing that ends up in a bundle imports a module that runs itself: no
 * bundled command (scripts/build.mjs) and no module outside console/. Commands only run from the source (`api-contract`)
 * may.
 */

const src = fileURLToPath(new URL('../../src', import.meta.url))
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : [])
const SELF_RUNNING = /import\.meta\.url === pathToFileURL\(process\.argv\[1\]/
const bundled = new Set([...readFileSync(fileURLToPath(new URL('../../scripts/build.mjs', import.meta.url)), 'utf8').matchAll(/src\/console\/([\w-]+)\.ts/g)]
  .map(match => join(src, 'console', `${match[1]!}.ts`)))
const consoleDir = join(src, 'console')

describe('the console commands', () => {
  it('are imported by nothing a bundle holds', () => {
    const all = files(src)
    const commands = new Set(all.filter(file => SELF_RUNNING.test(readFileSync(file, 'utf8'))))
    expect(commands.size).toBeGreaterThan(5)
    expect(bundled.has(join(src, 'console', 'install.ts'))).toBe(true)
    // `shade module install <file>` (batch RS6e) runs from the image's layout too: console/module.mjs is bundled.
    expect(bundled.has(join(src, 'console', 'module.ts'))).toBe(true)
    const inBundles = all.filter(file => bundled.has(file) || !file.startsWith(consoleDir))
    const importers = inBundles.flatMap(file => [...readFileSync(file, 'utf8').matchAll(/from '(\.{1,2}\/[^']+)'/g)]
      .map(match => resolve(dirname(file), match[1]!))
      .filter(target => commands.has(target))
      .map(target => `${relative(src, file)} imports ${relative(src, target)}`.replaceAll('\\', '/')))
    expect(importers).toEqual([])
  })
})
