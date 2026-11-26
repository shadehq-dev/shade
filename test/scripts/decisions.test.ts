import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isChecked, missingFromIndex, missingPointsIn, records, unknownCitations, unknownCitationsIn, unknownPluginCitations } from '../../scripts/decisions.mjs'

/* The decision records and what cites them (docs/decisions/index.md, "How records change"). */
describe('the decision records', () => {
  // Numbers with no record, built here so this file cites none of them itself.
  const [d5, d8, d16, d31, d35, d36, d38, d44, d50, d69] = [5, 8, 16, 31, 35, 36, 38, 44, 50, 69]
    .map(n => String(n).padStart(4, '0'))
  const known = new Map([['0001', '0001-what-shade-is.md'], ['0011', '0011-trusted-and-untrusted-plugins.md']])
  const record = 'docs/decisions/0011-trusted-and-untrusted-plugins.md'

  it('has a record for every decision a file cites', () => {
    expect(unknownCitationsIn()).toEqual([])
  })

  it('has a row in the index for every record', () => {
    expect(records().size).toBeGreaterThan(0)
    expect(missingFromIndex()).toEqual([])
  })

  it('finds a decision cited without a record, in every form a citation takes', () => {
    const text = [
      'Trusted plugins (decision 0011).',
      `As decided (decisions 0001, ${d44}).`,
      `See ${d50}, point 2, and **${d31}**: unchanged.`,
      `The table: | ${d35}–${d38} |, and 0001-${d69}.`,
      `[the record](../decisions/${d44}-installed-plugins.md)`,
      '[the record](../decisions/0011-trusted-and-untrusted-plugins.md)'
    ].join('\n')
    expect(unknownCitations('shade/example.ts', text, known)).toEqual([
      `shade/example.ts:5: ${d44}-installed-plugins.md`,
      `shade/example.ts:2: ${d44}`,
      `shade/example.ts:3: ${d50}`,
      `shade/example.ts:3: ${d31}`,
      `shade/example.ts:4: ${d35}`,
      `shade/example.ts:4: ${d38}`,
      `shade/example.ts:4: ${d69}`
    ])
  })

  it('leaves the workspace\'s plans alone: they cite the earlier records', () => {
    expect(isChecked('plans/platform-plan-2026-10-18.md')).toBe(false)
    expect(isChecked('plans/roadmap-history.md')).toBe(false)
    expect(isChecked('docs/decisions/index.md')).toBe(true)
    expect(isChecked('content/7.project/1.roadmap.md')).toBe(true)
    expect(isChecked('shade/plans.ts')).toBe(true)
  })

  it('leaves numbers alone that are not decisions: migrations, ids, escapes, colours, versions', () => {
    const text = [
      `Migration ${d5} marks them; migration \`${d36}\` keeps the key.`,
      `It folded 0000-${d8} into one, with ${d8}'s timestamp, so a database that ran ${d8} takes it as applied.`,
      `The file 0001_locations.sql, the id 00000000-0000-0000-0000-0000000000${d44.slice(2)}, \\u${d44}, #ff${d44}, 1.${d44}.`
    ].join('\n')
    expect(unknownCitations('docs/example.md', text, known)).toEqual([])
  })

  it('checks links between records inside docs/decisions, and lets them name the earlier records', () => {
    const text = `Consolidates old records ${d16} and ${d69}. See [0001](0001-what-shade-is.md) and [${d44}](${d44}-installed-plugins.md).`
    expect(unknownCitations(record, text, known)).toEqual([`${record}:1: ${d44}-installed-plugins.md`])
  })

  it('leaves a path into a plugin\'s repository to the plugin pass', () => {
    const text = `[probe:0001](https://github.com/shadehq-dev/shade-plugin-probe/blob/main/docs/decisions/0001-probe-editing.md)`
    expect(unknownCitations('shade/example.ts', text, known)).toEqual([])
  })

  it('checks a plugin checkout\'s own records: links between them, and paths to them', () => {
    const own = new Map([['0001', '0001-probe-editing.md']])
    // Built here, so this file holds no path to a record that is not SHADE's.
    const folder = ['docs', 'decisions'].join('/')
    const own2 = `${folder}/0001-probe-editing.md`
    expect(unknownCitations(own2, 'See [probe:0002](0002-roles.md) and [probe:0001](0001-probe-editing.md).', known, own))
      .toEqual([`${own2}:1: 0002-roles.md`])
    expect(unknownCitations('README.md', `In ${own2}.`, known, own)).toEqual([])
  })

  it('leaves the records\' history appendices to cite the points of their day', () => {
    const checkout = mkdtempSync(join(tmpdir(), 'decisions-'))
    try {
      execFileSync('git', ['init', '-q', checkout])
      mkdirSync(join(checkout, 'docs/decisions/history'), { recursive: true })
      writeFileSync(join(checkout, 'docs/decisions/history/0001.md'), `Was ${d5} point 9.\n`)
      writeFileSync(join(checkout, 'notes.md'), `See ${d5} point 9.\n`)
      expect(missingPointsIn(checkout, new Map([[d5, new Set(['1'])]]))).toEqual([`notes.md:1: ${d5} point 9`])
    } finally {
      rmSync(checkout, { recursive: true, force: true })
    }
  })

  it('finds what a file cites of a plugin\'s records that is not there', () => {
    const plugins = new Map([
      ['probe', new Map([['0001', { file: '0001-probe-editing.md', points: new Set(['1', '5', '5.2']) }]])],
      ['quiz', new Map()]
    ])
    const text = [
      'As probe:0001 point 5.2 says, and [probe:0001](https://example.org/x.md) points 1 and 5.',
      'Not probe:0001 point 6, nor probe:0002, nor quiz:0001.',
      'Other words with a colon: v:0001, at 12:0005, and zz:0001 of a plugin with no checkout here.'
    ].join('\n')
    expect(unknownPluginCitations('shade/example.ts', text, plugins)).toEqual([
      'shade/example.ts:2: probe:0001 point 6',
      'shade/example.ts:2: probe:0002',
      'shade/example.ts:2: quiz:0001'
    ])
  })
})
