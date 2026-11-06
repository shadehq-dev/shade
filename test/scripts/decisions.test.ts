import { describe, expect, it } from 'vitest'
import { isChecked, missingFromIndex, records, unknownCitations, unknownCitationsIn } from '../../scripts/decisions.mjs'

/* The decision records and what cites them (docs/decisions/index.md, "How records change"). */
describe('the decision records', () => {
  // Numbers with no record, built here so this file cites none of them itself.
  const [d5, d8, d16, d31, d35, d36, d38, d44, d50, d69] = [5, 8, 16, 31, 35, 36, 38, 44, 50, 69]
    .map(n => String(n).padStart(4, '0'))
  const known = new Map([['0001', '0001-what-shade-is.md'], ['0007', '0007-trusted-and-untrusted-plugins.md']])
  const record = 'docs/decisions/0007-trusted-and-untrusted-plugins.md'

  it('has a record for every decision a file cites', () => {
    expect(unknownCitationsIn()).toEqual([])
  })

  it('has a row in the index for every record', () => {
    expect(records().size).toBeGreaterThan(0)
    expect(missingFromIndex()).toEqual([])
  })

  it('finds a decision cited without a record, in every form a citation takes', () => {
    const text = [
      'Trusted plugins (decision 0007).',
      `As decided (decisions 0001, ${d44}).`,
      `See ${d50}, point 2, and **${d31}**: unchanged.`,
      `The table: | ${d35}–${d38} |, and 0001-${d69}.`,
      `[the record](../decisions/${d44}-installed-plugins.md)`,
      '[the record](../decisions/0007-trusted-and-untrusted-plugins.md)'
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
})
