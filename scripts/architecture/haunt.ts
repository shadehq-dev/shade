import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { boundaryFindings, check, type Baseline } from './check.ts'
import { manifestNeeds, MODULE_LIST, moduleOfParts, parseModules } from './features.ts'
import { fileReader, partOf as corePartOf, readGraph } from './graph.ts'
import { ENTRY_POINTS, KERNEL, PARTS } from './map.ts'

/*
 * SHADE's module map for Haunt (razerghost/haunt), which draws the code in bands of parts and shows the imports between
 * parts. haunt.config.json at the root names this file; Haunt runs it only once its user trusts the folder. Its bands
 * are the entry points, each module of `shade/exports/modules.ts` and the kernel; it returns which part a file is in,
 * each part's needs (its `feature.ts`), and every import between parts as the architecture test sees it (graph.ts,
 * check.ts), with the breaks baseline.json accepts for now marked `known`. Paths are relative to the repository. Files
 * outside `shade/` (the apps, the packages) are left to Haunt, which draws them by workspace package.
 */

type Rule = 'boundary' | 'door'

export default function architecture({ root }: { root: string, files: string[] }) {
  const core = join(root, 'shade')
  const graph = readGraph(core)
  const read = fileReader(core)
  const findings = check(graph)
  const modules = parseModules(read(MODULE_LIST))
  if (typeof modules === 'string') throw new Error(`shade/${MODULE_LIST}: ${modules}`)
  const needsOf = manifestNeeds(graph, read)
  const baseline = JSON.parse(readFileSync(join(root, 'scripts/architecture/baseline.json'), 'utf8')) as Partial<Baseline>
  const known = new Set(baseline.door ?? [])
  const breaks = new Map<string, Rule[]>()
  const add = (key: string, rule: Rule) => breaks.set(key, [...breaks.get(key) ?? [], rule])
  for (const line of boundaryFindings(graph)) add(line.slice(0, line.indexOf(': ')), 'boundary')
  for (const key of findings.door) add(key, 'door')
  const bandOf = (part: string) => part === KERNEL ? KERNEL : ENTRY_POINTS.includes(part) ? 'entry' : modules.find(module => module.parts.includes(part))?.name ?? 'entry'
  // A ported part's folder is `shade/modules/<module>/<part>/` (RS9a): the module comes from the folder map.
  const moduleMap = moduleOfParts(graph, read)
  const folderOf = (part: string) => {
    const folder = PARTS[part]!.folder
    if (folder === 'root') return `shade/${part}`
    if (folder === 'modules') return `shade/modules/${moduleMap.get(part) ?? part}/${part}`
    return `shade/${folder}/${part}`
  }

  return {
    // Top to bottom, as Haunt draws them: the entry points, the modules as modules.ts lists them, the kernel.
    layers: [
      { id: 'entry', note: 'the package\'s entry points and the SDKs' },
      ...modules.map(module => ({ id: module.name, note: `${module.always ? 'always on' : 'switched'}: ${module.parts.join(', ')}` })),
      { id: KERNEL, note: 'the kernel and its runtime library' }
    ],
    parts: Object.entries(PARTS).map(([name, part]) => ({ name, layer: bandOf(name), role: part.role, uses: [...needsOf(name)], folder: folderOf(name) })),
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
