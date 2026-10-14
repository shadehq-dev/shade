import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * The fixed error messages the API sends (known issue 3.3): `conflict('…')`, `validation('…')`, `notFound('…')`,
 * `forbidden('…')`, `unauthorized('…')` and `message: '…'` in issues, written in English in the server code. The
 * admin shows them in Dutch through `i18n/labels/errors.nl.json` (apiErrorMessage). Messages with values filled in
 * (template strings) are not collected; they stay English.
 */

const root = fileURLToPath(new URL('../../../', import.meta.url))
const PATTERNS = [
  /\b(?:conflict|validation|notFound|forbidden|unauthorized)\('((?:[^'\\]|\\.)*)'/g,
  /\bmessage: '((?:[^'\\]|\\.)*)'/g
]

function serverFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return ['node_modules', 'admin', 'site', 'locales', '.output', '.nuxt'].includes(entry.name) ? [] : serverFiles(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
  })
}

/** Every fixed error message in the server code of core, plugins and the API. */
export function serverMessages(): string[] {
  const out = new Set<string>()
  for (const file of [...serverFiles(join(root, 'shade')), ...serverFiles(join(root, 'apps/api/src')), ...serverFiles(join(root, 'apps/admin/server'))]) {
    const text = readFileSync(file, 'utf8')
    for (const pattern of PATTERNS) for (const match of text.matchAll(pattern)) out.add(match[1]!.replace(/\\'/g, '\''))
  }
  return [...out].filter(message => message.trim()).sort()
}
