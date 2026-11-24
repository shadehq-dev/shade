import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, type Baseline } from './check.ts'
import { PART_FOLDERS, partOf as corePartOf, readGraph } from './graph.ts'
import { LAYERS, PARTS, type Layer } from './map.ts'

/*
 * SHADE's layer map for Haunt (razerghost/haunt), which draws the code by layer and part and shows the
 * imports between parts. haunt.config.json at the root names this file; Haunt runs it only once its user trusts
 * the folder. It returns the map's layers and parts (map.ts), which part a file is in, and every import between parts
 * as the architecture test sees it (graph.ts, check.ts), with the breaks baseline.json accepts for now marked `known`.
 * Paths are relative to the repository. Files outside `shade/` (the apps, the packages) are left to Haunt, which
 * draws them by workspace package.
 */

/** What each layer holds, for Haunt's bands. */
const NOTES: Record<Layer, string> = {
  'entry': 'the package\'s entry points and the SDKs',
  'management': 'plugins, AI, bookings, visitors',
  'content-delivery': 'delivery and rendering',
  'business': 'facts several plugins must agree on: contacts, money, time, tax, numbering',
  'content': 'collections, fields, trees, data sources',
  'foundation': 'audit, settings, team, email, media, privacy',
  'kernel': 'database, context, errors, permissions, plugins'
}

type Rule = 'layer' | 'door'

export default function architecture({ root }: { root: string, files: string[] }) {
  const core = join(root, 'shade')
  const graph = readGraph(core)
  const findings = check(graph)
  const baseline = JSON.parse(readFileSync(join(root, 'scripts/architecture/baseline.json'), 'utf8')) as Partial<Baseline>
  const known = new Set([...baseline.layer ?? [], ...baseline.door ?? []])
  const breaks = new Map<string, Rule[]>()
  for (const rule of ['layer', 'door'] as const) {
    for (const key of findings[rule]) breaks.set(key, [...breaks.get(key) ?? [], rule])
  }
  const folderOf = (part: string) => {
    const folder = PART_FOLDERS.find(folder => existsSync(join(core, folder, part)))
    return folder ? `shade/${folder}/${part}` : `shade/${part}`
  }

  return {
    // Top to bottom, as Haunt draws them: map.ts lists the kernel first.
    layers: [...LAYERS].reverse().map(id => ({ id, note: NOTES[id] })),
    parts: Object.entries(PARTS).map(([name, part]) => ({ name, layer: part.layer, role: part.role, uses: [...part.uses ?? []], folder: folderOf(name) })),
    partOf(path: string): string | null {
      if (!path.startsWith('shade/')) return null
      const part = corePartOf(path.slice('shade/'.length))
      return PARTS[part] ? part : null
    },
    imports: graph.imports
      .filter(edge => corePartOf(edge.from) !== corePartOf(edge.to))
      .map((edge) => {
        const key = `${edge.from} -> ${edge.to}`
        return { from: `shade/${edge.from}`, to: `shade/${edge.to}`, typeOnly: edge.typeOnly, breaks: breaks.get(key) ?? [], known: known.has(key) }
      }),
    cycles: findings.cycle.map(cycle => cycle.split(' | ').map(file => `shade/${file}`))
  }
}
