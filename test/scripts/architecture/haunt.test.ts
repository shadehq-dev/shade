import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import architecture from '../../../scripts/architecture/haunt.ts'
import { boundaryFindings, check, type Baseline } from '../../../scripts/architecture/check.ts'
import { MODULE_LIST, parseModules, type ModuleManifest } from '../../../scripts/architecture/features.ts'
import { readGraph, SHADE_ROOT } from '../../../scripts/architecture/graph.ts'
import { PARTS } from '../../../scripts/architecture/map.ts'

/*
 * The module map Haunt draws (haunt.ts) is the one the architecture test holds the code to: the same modules and
 * parts, and the same imports breaking the same rules, with baseline.json's marked known.
 */

const root = fileURLToPath(new URL('../../..', import.meta.url))
const map = architecture({ root, files: [] })
const graph = readGraph(SHADE_ROOT)
const findings = check(graph)
const modules = parseModules(readFileSync(`${SHADE_ROOT}/${MODULE_LIST}`, 'utf8')) as ModuleManifest[]
const baseline = JSON.parse(readFileSync(new URL('../../../scripts/architecture/baseline.json', import.meta.url), 'utf8')) as Baseline

describe('SHADE’s module map for Haunt', () => {
  it('has the entry points, the modules and the kernel, top to bottom, and the parts with their modules and folders', () => {
    expect(map.layers.map(layer => layer.id)).toEqual(['entry', ...modules.map(module => module.name), 'kernel'])
    expect(map.parts.map(part => part.name).sort()).toEqual(Object.keys(PARTS).sort())
    expect(map.parts.find(part => part.name === 'kernel')).toMatchObject({ layer: 'kernel', folder: 'shade/kernel' })
    expect(map.parts.find(part => part.name === 'exports')).toMatchObject({ layer: 'entry', folder: 'shade/exports' })
    expect(map.parts.find(part => part.name === 'fields')).toMatchObject({ layer: 'content', folder: 'shade/modules/content/fields' })
    expect(map.parts.find(part => part.name === 'money')).toMatchObject({ layer: 'business', folder: 'shade/modules/business/money', uses: [] })
    expect(map.parts.find(part => part.name === 'entries')).toMatchObject({ layer: 'content', folder: 'shade/modules/content/entries' })
    expect(map.parts.find(part => part.name === 'entries')!.uses).toContain('fields')
    // A ported part lives in its module's folder (RS9a): the part-to-module map is read from there.
    expect(map.parts.find(part => part.name === 'team')).toMatchObject({ layer: 'team', folder: 'shade/modules/team/team' })
    expect(map.parts.find(part => part.name === 'dashboard')).toMatchObject({ layer: 'admin-shell', folder: 'shade/modules/admin-shell/dashboard' })
  })

  it('places core’s files in their parts and leaves the rest to Haunt', () => {
    expect(map.partOf('shade/kernel/errors.ts')).toBe('kernel')
    expect(map.partOf('shade/modules/content/entries/server/model.ts')).toBe('entries')
    expect(map.partOf('shade/modules/team/team/server/team.ts')).toBe('team')
    expect(map.partOf('apps/api/src/server.ts')).toBeNull()
    expect(map.partOf('packages/svg/src/index.ts')).toBeNull()
  })

  it('judges imports as the architecture test does, with the baseline’s breaks known', () => {
    const key = (edge: { from: string, to: string }) => `${edge.from.slice('shade/'.length)} -> ${edge.to.slice('shade/'.length)}`
    const broken = (rule: 'boundary' | 'door') => map.imports.filter(edge => edge.breaks.includes(rule)).map(key).sort()
    // Only imports between parts are drawn: the runtime library's rule holds inside the kernel.
    const crossing = boundaryFindings(graph).map(line => line.slice(0, line.indexOf(': '))).filter(edge => !edge.startsWith('kernel/') || !edge.includes(' -> kernel/'))
    expect(broken('boundary')).toEqual(crossing.sort())
    expect(broken('door')).toEqual([...findings.door].sort())
    const accepted = new Set(baseline.door)
    for (const edge of map.imports) expect(edge.known, key(edge)).toBe(accepted.has(key(edge)))
    expect(map.cycles.map(cycle => cycle.map(file => file.slice('shade/'.length)).join(' | '))).toEqual(findings.cycle)
  })
})
