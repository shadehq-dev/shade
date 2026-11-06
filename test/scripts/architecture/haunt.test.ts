import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import architecture from '../../../scripts/architecture/haunt.ts'
import { check, type Baseline } from '../../../scripts/architecture/check.ts'
import { readGraph, SHADE_ROOT } from '../../../scripts/architecture/graph.ts'
import { LAYERS, PARTS } from '../../../scripts/architecture/map.ts'

/*
 * The layer map Haunt draws (haunt.ts) is the one the architecture test holds the code to: the same layers and
 * parts, and the same imports breaking the same rules, with baseline.json's marked known.
 */

const root = fileURLToPath(new URL('../../..', import.meta.url))
const map = architecture({ root, files: [] })
const findings = check(readGraph(SHADE_ROOT))
const baseline = JSON.parse(readFileSync(new URL('../../../scripts/architecture/baseline.json', import.meta.url), 'utf8')) as Baseline

describe('SHADE’s layer map for Haunt', () => {
  it('has the map’s layers, top to bottom, and its parts with their folders', () => {
    expect(map.layers.map(layer => layer.id)).toEqual([...LAYERS].reverse())
    expect(map.parts.map(part => part.name).sort()).toEqual(Object.keys(PARTS).sort())
    expect(map.parts.find(part => part.name === 'kernel')).toMatchObject({ layer: 'kernel', folder: 'shade/kernel' })
    expect(map.parts.find(part => part.name === 'entries')).toMatchObject({ layer: 'content', folder: 'shade/features/entries', uses: ['fields'] })
  })

  it('places core’s files in their parts and leaves the rest to Haunt', () => {
    expect(map.partOf('shade/kernel/errors.ts')).toBe('kernel')
    expect(map.partOf('shade/features/entries/server/model.ts')).toBe('entries')
    expect(map.partOf('apps/api/src/server.ts')).toBeNull()
    expect(map.partOf('packages/tree/src/index.ts')).toBeNull()
  })

  it('judges imports as the architecture test does, with the baseline’s breaks known', () => {
    const key = (edge: { from: string, to: string }) => `${edge.from.slice('shade/'.length)} -> ${edge.to.slice('shade/'.length)}`
    const broken = (rule: 'layer' | 'door') => map.imports.filter(edge => edge.breaks.includes(rule)).map(key).sort()
    expect(broken('layer')).toEqual([...findings.layer].sort())
    expect(broken('door')).toEqual([...findings.door].sort())
    const accepted = new Set([...baseline.layer, ...baseline.door])
    for (const edge of map.imports) expect(edge.known, key(edge)).toBe(accepted.has(key(edge)))
    expect(map.cycles.map(cycle => cycle.map(file => file.slice('shade/'.length)).join(' | '))).toEqual(findings.cycle)
  })
})
