import { describe, expect, it } from 'vitest'
import { isRenumbered, mainsOf, readMap, renumberLine, renumberText } from '../../scripts/decisions-renumber.mjs'
import type { DecisionsMap } from '../../scripts/decisions-renumber.mjs'

/* The one-off renumbering of the decision records (decisions-renumber.mjs). */
describe('the renumbering of the decision records', () => {
  // Numbers built here, so the renumbering and the citations check leave this file alone.
  const n = (number: number) => String(number).padStart(4, '0')
  const [a, b, c, d, e] = [n(40), n(41), n(42), n(43), n(44)]
  // a: points 1–3 to record 1, points 4–5 to record 2 (split, mostly record 2); b: whole to record 3; c: to a module.
  const map: DecisionsMap = {
    records: {
      [n(1)]: { file: `${n(1)}-one.md`, title: 'One' },
      [n(2)]: { file: `${n(2)}-two.md`, title: 'Two' },
      [n(3)]: { file: `${n(3)}-three.md`, title: 'Three' },
      'probe:0001': { file: '0001-site.md', title: 'Site', repository: 'shade-plugin-probe' }
    },
    old: {
      [a]: { record: n(2), split: true, points: { 1: `${n(1)} 4`, 2: `${n(1)} 5`, 3: `${n(1)} 6`, 4: `${n(2)} 1`, 5: `${n(2)} 3` } },
      [b]: { record: n(3), split: false, points: { 1: `${n(3)} 7`, 2: `${n(3)} 8` } },
      [c]: { record: 'probe:0001', split: false, points: { 1: 'probe:0001 1' } }
    }
  }
  const line = (text: string) => renumberLine(text, map)

  it('maps each point to its new record and number, keeping the sub-points', () => {
    expect(line(`decision ${a} point 2.3, ${b}'s points 1 and 2, and ${a} points 1 to 3`)).toEqual({
      text: `decision ${n(1)} point 5.3, ${n(3)}'s points 7 and 8, and ${n(1)} points 4 to 6`, changed: 3, review: []
    })
  })

  it('rewrites links and paths, and leads a plugin\'s record to its repository', () => {
    const { text } = line(`[${b}](${b}-old.md#x) point 1; [${b}](../decisions/${b}-old.md); docs/decisions/${b}-old.md; [${c}](${c}-old.md) point 1`)
    expect(text).toBe(`[${n(3)}](${n(3)}-three.md#x) point 7; [${n(3)}](../decisions/${n(3)}-three.md); docs/decisions/${n(3)}-three.md; `
      + '[probe:0001](https://github.com/shadehq-dev/shade-plugin-probe/blob/main/docs/decisions/0001-site.md) point 1')
  })

  it('leaves for a person what it cannot decide', () => {
    const result = line(`${a} points 3 and 4; ${a} points 3 to 5; ${a}–${b}; ${e} point 2; ${a} point 9`)
    expect(result.text).toBe(`${a} points 3 and 4; ${a} points 3 to 5; ${a}–${b}; ${e} point 2; ${a} point 9`)
    expect(result.review).toEqual([
      `points in different records: ${a} points 3 and 4`,
      `points in different records: ${a} points 3 to 5`,
      `a range of records, left: ${a}`,
      `a range of records, left: ${b}`,
      `folded or unknown record: ${e} point 2`,
      `point not in the map: ${a} point 9`
    ])
  })

  it('sends a split record cited without a point to its main record, and lists it', () => {
    expect(line(`As decided (decision ${a}).`)).toEqual({ text: `As decided (decision ${n(2)}).`, changed: 1, review: [`record split, sent to ${n(2)}: ${a}`] })
  })

  it('leaves the earlier records\' numbers and migrations alone', () => {
    expect(line(`old ${a} and old records ${b}; migration ${b}; ${d}`)).toEqual({ text: `old ${a} and old records ${b}; migration ${b}; ${d}`, changed: 0, review: [`folded or unknown record: ${d}`] })
  })

  it('sends a split record cited without a point where the file\'s own points lead, or to the plugin\'s own record', () => {
    expect(renumberText('x.md', `${a} point 1, and ${a} again.`, map).text).toBe(`${n(1)} point 4, and ${n(1)} again.`)
    expect(renumberText('x.md', `${a} point 1, and ${a} again.`, map).review).toEqual([`x.md:1: record split, sent to ${n(1)} by the file's own points: ${a}`])
    expect(mainsOf(`${a} points 1 and 4.`, map)).toEqual({})
    const plugin: DecisionsMap = { ...map, old: { ...map.old, [b]: { record: n(3), split: true, points: { 1: `${n(3)} 7`, 2: 'probe:0001 1' } } } }
    expect(renumberText('x.md', `In ${b}.`, plugin, undefined, 'probe')).toEqual({ text: 'In probe:0001.', changed: 1, review: [] })
  })

  it('rewrites a citation wrapped over two lines, in prose and in comments', () => {
    expect(renumberText('x.md', `see [${b}](${b}-old.md)\n   point 2). Then`, map).text).toBe(`see [${n(3)}](${n(3)}-three.md)\n   point 8). Then`)
    expect(renumberText('x.ts', `// as decision ${a}\n// points 4 and 5, and ${b} point 1`, map).text)
      .toBe(`// as decision ${n(2)}\n// points 1 and 3, and ${n(3)} point 7`)
  })

  it('leaves a path into a plugin\'s repository alone', () => {
    const url = `https://github.com/shadehq-dev/shade-plugin-probe/blob/main/docs/decisions/${b}-old.md`
    expect(line(url).text).toBe(url)
  })

  it('rewrites only the lines asked for', () => {
    expect(renumberText('x.md', `${b}\n${b}\n`, map, new Set([2])).text).toBe(`${b}\n${n(3)}\n`)
  })

  it('leaves its map, itself and the records\' history alone', () => {
    expect(isRenumbered('scripts/decisions-map.json')).toBe(false)
    expect(isRenumbered('scripts/decisions-renumber.mjs')).toBe(false)
    expect(isRenumbered('scripts/decision-points.mjs')).toBe(false)
    expect(isRenumbered('docs/decisions/history/0019.md')).toBe(false)
    expect(isRenumbered('docs/decisions/index.md')).toBe(false)
    expect(isRenumbered(`docs/decisions/${n(1)}-one.md`)).toBe(false)
    expect(isRenumbered('test/scripts/decisions.test.ts')).toBe(false)
    expect(isRenumbered('e2e/fixtures/dev-probe-0.0.1.shade-module.json')).toBe(false)
    expect(isRenumbered('shade/modules/team/team/README.md')).toBe(true)
  })

  it('has a map whose every point leads to a record it lists, and whose main records are their own', () => {
    const real = readMap()
    for (const [old, entry] of Object.entries(real.old)) {
      const targets = new Set(Object.values(entry.points).map(point => point.split(' ')[0]))
      for (const target of targets) expect(real.records[target], `${old} → ${target}`).toBeDefined()
      expect(targets.has(entry.record), old).toBe(true)
      expect(entry.split, old).toBe(targets.size > 1)
    }
  })
})
