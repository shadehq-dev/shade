import { describe, expect, it } from 'vitest'
import { citedPoints, missingPoints, pointsOf } from '../../scripts/decision-points.mjs'
import { missingPointsIn } from '../../scripts/decisions.mjs'

/* The points a file cites must be in their record (docs/decisions/index.md, "How records change"). */
describe('the points a file cites', () => {
  // Record numbers built here, so this file cites no point of a real record itself.
  const [r7, r19] = [7, 19].map(n => String(n).padStart(4, '0'))

  it('finds no point cited that its record does not have', () => {
    expect(missingPointsIn()).toEqual([])
  })

  it('reads a record\'s points in every way they are numbered, only in its points section', () => {
    const record = [
      '## Context',
      '1. Not a point: the context.',
      '## Decision',
      '1. **One.** Text.',
      '   1. **A sub-point.**',
      '   2. **Another**, with a list:',
      '      1. A sub-sub-point.',
      '2. **Two.**',
      '    - 2.7. **Labelled in full.**',
      '    - **2.9 Labelled in bold.**',
      '   6.1 **Labelled, no dot.**',
      '## What it decides',
      '3. **Three**, in the short shape.',
      '## Rejected alternatives',
      '4. Not a point.'
    ].join('\n')
    expect([...pointsOf(record)].sort()).toEqual(['1', '1.1', '1.2', '1.2.1', '2', '2.7', '2.9', '3', '6.1'])
  })

  it('reads every form a citation takes, and leaves dates, old records and other numbers alone', () => {
    const text = [
      `As decided (decision ${r19} point 13.10).`,
      `See [${r19}](${r19}-errors.md) point 11.6, ${r7}'s point 3 and Record ${r7}, point 9.`,
      `${r19} points 6 and 7; ${r7} points 9 to 11.`,
      `Built (decision ${r7} point 2, 14 November 2026); old ${r19} point 4 was folded.`
    ].join('\n')
    expect(citedPoints(text).map(({ record, point, line }) => `${line}:${record}/${point}`)).toEqual([
      `1:${r19}/13.10`, `2:${r19}/11.6`, `2:${r7}/3`, `2:${r7}/9`, `3:${r19}/6`, `3:${r19}/7`, `3:${r7}/9`, `3:${r7}/11`,
      `4:${r7}/2`
    ])
  })

  it('reports a point its record no longer has, and leaves numbers without a record to the citations check', () => {
    const points = new Map([[r7, new Set(['1', '3', '3.1'])]])
    const text = `${r7} point 3.1 and ${r7} point 3.5; ${r19} point 99.`
    expect(missingPoints('shade/example.ts', text, points)).toEqual([`shade/example.ts:1: ${r7} point 3.5`])
  })
})
