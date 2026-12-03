import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { templateName, templatePrefix } from '../../../kernel/db/testing.ts'
import { registerCoreTables } from '../../../kernel/upgrades/row-security.ts'

const migrations = fileURLToPath(new URL('../../../kernel/db/migrations', import.meta.url))

describe('the migrated template\'s name (kernel/db/testing.ts)', () => {
  // The name hashes core's row-level declarations too; which they are doesn't matter here, only that they're registered.
  beforeAll(() => registerCoreTables([]))
  const copies: string[] = []
  afterEach(() => copies.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true })))
  /** A copy of the migrations to change. */
  const copy = () => {
    const dir = mkdtempSync(join(tmpdir(), 'shade-migrations-'))
    copies.push(dir)
    cpSync(migrations, dir, { recursive: true })
    return dir
  }

  it('keeps the slot\'s prefix', () => {
    expect(templatePrefix(0)).toBe('shade_test_template_')
    expect(templatePrefix(8)).toBe('shade_test_template_s8_')
    expect(templateName(templatePrefix(8), migrations)).toMatch(/^shade_test_template_s8_[0-9a-f]{16}$/)
  })

  it('stays the same while the migrations do, so later runs and servers reuse the template', () => {
    expect(templateName('p_', copy())).toBe(templateName('p_', migrations))
  })

  it('changes with a changed or added migration, or a changed journal', () => {
    const before = templateName('p_', migrations)
    const changed = copy()
    writeFileSync(join(changed, '0000_changed.sql'), 'select 1;')
    const changedAgain = copy()
    writeFileSync(join(changedAgain, '0000_changed.sql'), 'select 2;')
    const journal = copy()
    writeFileSync(join(journal, 'meta', '_journal.json'), '{}')
    const names = [before, templateName('p_', changed), templateName('p_', changedAgain), templateName('p_', journal)]
    expect(new Set(names).size).toBe(4)
  })
})
