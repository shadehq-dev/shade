import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { check, compare, NO_DOOR_LINES, mayUse, runtimeCycles, shrink, movedParts, type Baseline } from '../../../scripts/architecture/check.ts'
import { importsIn, readGraph, SHADE_ROOT, type Graph } from '../../../scripts/architecture/graph.ts'
import { PARTS, MOVED_PARTS } from '../../../scripts/architecture/map.ts'

/*
 * SHADE's architecture rules (decision 0004, scripts/architecture/map.ts) held against every import in `shade/`.
 * What breaks them today is in baseline.json and may only shrink (imports past a front door: none, never; decision 0032):
 * - a new violation fails: fix it, or change the map in review;
 * - a fixed one that the baseline still lists fails too: run `pnpm architecture:baseline` to remove it.
 */

const baseline = JSON.parse(readFileSync(new URL('../../../scripts/architecture/baseline.json', import.meta.url), 'utf8')) as Baseline
const graph = readGraph(SHADE_ROOT)
const findings = check(graph)
const list = (keys: readonly string[]) => keys.map(key => `  ${key}`).join('\n')

describe('SHADE’s architecture', () => {
  it('maps every part of the core to a layer', () => {
    expect(findings.unmapped, `Add these parts to scripts/architecture/map.ts:\n${list(findings.unmapped)}`).toEqual([])
  })

  it('adds no import against the layer map, into another part’s internals, or into a cycle', () => {
    const { added } = compare(findings, baseline)
    const message = [
      added.layer.length ? `Imports the map doesn't allow (a higher layer, or a part of the same layer not in its \`uses\`):\n${list(added.layer)}` : '',
      added.door.length ? `Imports of another part's internals; use its front door (index.ts, shared/index.ts, server/index.ts):\n${list(added.door)}` : '',
      added.cycle.length ? `New runtime import cycles:\n${list(added.cycle)}` : ''
    ].filter(Boolean).join('\n\n')
    expect(added, message).toEqual({ layer: [], door: [], cycle: [] })
  })

  // Decision 0013: website editing is an official plugin; core keeps none of its parts and imports none.
  it('has none of the website’s parts and imports none', () => {
    const found = movedParts(graph)
    expect(found, `The website's parts (${MOVED_PARTS.join(', ')}) are the website plugin's:\n${list(found)}`).toEqual([])
    for (const part of MOVED_PARTS) expect(PARTS[part], `map.ts maps "${part}"`).toBeUndefined()
  })

  // Decision 0032 point 1: the front-door baseline is zero and stays there, even if the rules change.
  it('lists no import past a front door in the baseline', () => {
    expect(baseline.door, [NO_DOOR_LINES, list(baseline.door)].join('\n')).toEqual([])
    expect(findings.door, [NO_DOOR_LINES, list(findings.door)].join('\n')).toEqual([])
  })

  it('lists only what still breaks the rules in the baseline', () => {
    const { fixed } = compare(findings, baseline)
    const count = fixed.layer.length + fixed.door.length + fixed.cycle.length
    expect(count, `${count} baseline entries are fixed. Run \`pnpm architecture:baseline\` to take them out.`).toBe(0)
  })
})

describe('the architecture checks', () => {
  const graph = (imports: [string, string, boolean?][]): Graph => ({
    files: [...new Set(imports.flatMap(([from, to]) => [from, to]))].sort(),
    imports: imports.map(([from, to, typeOnly]) => ({ from, to, typeOnly: !!typeOnly }))
  })

  it('reads imports, re-exports and dynamic imports, and tells type-only ones apart', () => {
    const source = [
      'import { a } from \'./a\'',
      'import type { B } from \'./b\'',
      'import { type C } from \'./c\'',
      'import { type D, e } from \'./d\'',
      'export { f } from \'./f\'',
      'export type { G } from \'./g\'',
      'const h = await import(\'./h\')',
      'const text = "import x from \'./not-an-import\'"'
    ].join('\n')
    expect(importsIn(source)).toEqual([
      { specifier: './a', typeOnly: false },
      { specifier: './b', typeOnly: true },
      { specifier: './c', typeOnly: true },
      { specifier: './d', typeOnly: false },
      { specifier: './f', typeOnly: false },
      { specifier: './g', typeOnly: true },
      { specifier: './h', typeOnly: false }
    ])
  })

  it('allows lower layers and listed parts of the same layer, nothing else', () => {
    expect(mayUse(PARTS, 'entries', 'kernel')).toBe(true)
    expect(mayUse(PARTS, 'data', 'entries')).toBe(true)
    expect(mayUse(PARTS, 'kernel', 'entries')).toBe(false)
    expect(mayUse(PARTS, 'entries', 'publishing')).toBe(false)
    expect(mayUse(PARTS, 'entries', 'data')).toBe(false)
  })

  it('finds a website part in core and every import of one (decision 0013)', () => {
    expect(movedParts(graph([
      ['features/ai/server/mcp/tools.ts', 'features/pages/server/index.ts'],
      ['features/publishing/server/public.ts', 'features/layout/server/index.ts', true],
      ['features/plugin-manager/server/plugins.ts', 'features/redirects/server/index.ts'],
      ['features/entries/server/collections.ts', 'features/data/server/index.ts']
    ]))).toEqual([
      'features/ai/server/mcp/tools.ts -> features/pages/server/index.ts',
      'features/layout/server/index.ts',
      'features/pages/server/index.ts',
      'features/plugin-manager/server/plugins.ts -> features/redirects/server/index.ts',
      'features/publishing/server/public.ts -> features/layout/server/index.ts',
      'features/redirects/server/index.ts'
    ])
  })

  it('finds an upward import, a deep import and a runtime cycle, and ignores type-only cycles', () => {
    const found = check(graph([
      ['kernel/hooks.ts', 'features/forms/server/forms.ts'],
      ['features/forms/server/forms.ts', 'features/entries/server/collections.ts'],
      ['features/entries/server/collections.ts', 'features/forms/server/forms.ts'],
      ['features/data/server/index.ts', 'features/fields/shared/index.ts', true],
      ['features/fields/shared/index.ts', 'features/data/server/index.ts', true]
    ]))
    // Type-only imports count for the direction (fields may not know data), not for cycles.
    expect(found.layer).toEqual([
      'features/entries/server/collections.ts -> features/forms/server/forms.ts',
      'features/fields/shared/index.ts -> features/data/server/index.ts',
      'kernel/hooks.ts -> features/forms/server/forms.ts'
    ])
    expect(found.door).toContain('features/forms/server/forms.ts -> features/entries/server/collections.ts')
    expect(found.cycle).toEqual(['features/entries/server/collections.ts | features/forms/server/forms.ts'])
    expect(runtimeCycles(graph([['a/x.ts', 'b/y.ts', true], ['b/y.ts', 'a/x.ts', true]]))).toEqual([])
  })

  it('lets the baseline only shrink: new findings fail, fixed ones must leave it, a shrunk cycle replaces the bigger one', () => {
    const before: Baseline = { layer: ['a -> b', 'c -> d'], door: [], cycle: ['x | y | z'] }
    const now = { unmapped: [], layer: ['a -> b', 'e -> f'], door: [], cycle: ['x | y'] }
    expect(compare(now, before)).toEqual({
      added: { layer: ['e -> f'], door: [], cycle: [] },
      fixed: { layer: ['c -> d'], door: [], cycle: ['x | y | z'] }
    })
    expect(shrink(now, before)).toEqual({ layer: ['a -> b'], door: [], cycle: ['x | y'] })
  })
})
