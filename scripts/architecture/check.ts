import { partOf, pathInPart, type Graph } from './graph.ts'
import { edgeImportsOnlyTables, tableImports } from './tables.ts'
import { ASSEMBLERS, CLOSED_PART_FILES, ENTRY_POINTS, FRONT_DOORS, INTENDED_CYCLES, KERNEL, KERNEL_TEAM_DOOR_USES, KERNEL_TEAM_FILES, OPEN_PARTS, PARTS, MOVED_PARTS, RUNTIME_LIBRARY, RUNTIME_LIBRARY_TYPE_IMPORTS, SEPARATE_PARTS, type Part } from './map.ts'

/*
 * The architecture rules (decisions 0003 and 0019) as checks on an import graph. Each finding has a stable key, so the
 * baseline (baseline.json) can list what breaks the rules today and the test can see what is new or fixed.
 */

export interface Findings {
  /** Files in a part the map doesn't know: never accepted, add the part to map.ts. */
  unmapped: string[]
  /** `from -> to`: an import of another part's internal file instead of its front door. */
  door: string[]
  /** `file -> table (owner)`: an import of another part's table (by name, through any path) outside a `*.sql.ts` (decision 0003, point 20.2). */
  table: string[]
  /** The files of a runtime import cycle, sorted and joined by ` | `. */
  cycle: string[]
}

export type Baseline = Omit<Findings, 'unmapped'>

/**
 * Whether part `from` may import part `to` at all (different parts): the kernel imports only the kernel, and nothing but
 * an entry point imports an entry point. Which module parts may import each other is their `feature.ts` needs'
 * (features.ts).
 */
export function mayUse(parts: Record<string, Part>, from: string, to: string): boolean {
  if (!parts[from] || !parts[to]) return false
  if (from === KERNEL) return to === KERNEL
  return !ENTRY_POINTS.includes(to) || ENTRY_POINTS.includes(from)
}

/**
 * Whether the edge is the kernel importing one of the team's files where `KERNEL_TEAM_DOOR_USES` (map.ts) lists the
 * importing file (RS9b): the team's two tables live in the team, so the kernel's `*.sql.ts` holds its foreign keys to
 * a team member through them. Any other kernel-to-team import is a finding.
 */
export function kernelTeamUse(from: string, to: string): boolean {
  return partOf(from) === KERNEL && partOf(to) === 'team' && KERNEL_TEAM_FILES.includes(to) && !!KERNEL_TEAM_DOOR_USES[from]
}

/** The runtime import cycles (strongly connected components of two or more files), as sorted file lists. */
export function runtimeCycles(graph: Graph): string[][] {
  const next = new Map<string, string[]>()
  for (const file of graph.files) next.set(file, [])
  for (const edge of graph.imports) if (!edge.typeOnly) next.get(edge.from)?.push(edge.to)
  // Tarjan's algorithm, iterative so a deep graph can't overflow the stack.
  const index = new Map<string, number>(), low = new Map<string, number>(), onStack = new Set<string>()
  const stack: string[] = [], cycles: string[][] = []
  let counter = 0
  const enter = (node: string) => {
    index.set(node, counter)
    low.set(node, counter)
    counter++
    stack.push(node)
    onStack.add(node)
  }
  for (const start of graph.files) {
    if (index.has(start)) continue
    const work: { node: string, edge: number }[] = [{ node: start, edge: 0 }]
    enter(start)
    while (work.length) {
      const frame = work[work.length - 1]!
      const edges = next.get(frame.node) ?? []
      if (frame.edge < edges.length) {
        const to = edges[frame.edge++]!
        if (!index.has(to)) {
          enter(to)
          work.push({ node: to, edge: 0 })
        } else if (onStack.has(to)) {
          low.set(frame.node, Math.min(low.get(frame.node)!, index.get(to)!))
        }
        continue
      }
      work.pop()
      if (work.length) {
        const parent = work[work.length - 1]!.node
        low.set(parent, Math.min(low.get(parent)!, low.get(frame.node)!))
      }
      if (low.get(frame.node) === index.get(frame.node)) {
        const component: string[] = []
        let member: string
        do {
          member = stack.pop()!
          onStack.delete(member)
          component.push(member)
        } while (member !== frame.node)
        if (component.length > 1) cycles.push(component.sort())
      }
    }
  }
  return cycles
}

/**
 * Every finding in `graph` against the map (`parts`), each list sorted and without duplicates. The table check reads
 * the files with `read` (the graph holds imports only); without it, there are none.
 */
export function check(graph: Graph, parts: Record<string, Part> = PARTS, read?: (file: string) => string): Findings {
  const unmapped = new Set<string>(), door = new Set<string>()
  for (const file of graph.files) if (!parts[partOf(file)]) unmapped.add(file)
  for (const edge of graph.imports) {
    const from = partOf(edge.from), to = partOf(edge.to)
    if (from === to || !parts[from] || !parts[to]) continue
    const key = `${edge.from} -> ${edge.to}`
    // The admin's auto-imports are its way into a part's admin screens: held to `needs`, not to the front doors.
    // RS9b: the kernel's listed files may reach the team's table file for a foreign key (kernelTeamUse).
    if (!edge.auto && !kernelTeamUse(edge.from, edge.to) && !ASSEMBLERS.includes(from) && !OPEN_PARTS.includes(to) && !(FRONT_DOORS as readonly string[]).includes(pathInPart(edge.to))) door.add(key)
  }
  const cycle = runtimeCycles(graph)
    .filter(files => !INTENDED_CYCLES.some(intended => intended(files)))
    .map(files => files.join(' | '))
  const table = read ? tableImports(graph, read, parts, (from, to) => mayUse(parts, from, to)) : []
  return { unmapped: [...unmapped].sort(), door: [...door].sort(), table, cycle: cycle.sort() }
}

/**
 * Imports across the kernel's boundaries (decision 0019 point 1), as readable lines, sorted. Never accepted, never in
 * the baseline:
 * - the kernel imports nothing outside the kernel, not even a type: it names no module;
 * - the runtime library (`RUNTIME_LIBRARY`) imports only the runtime library, apart from the type-only imports of the
 *   files `RUNTIME_LIBRARY_TYPE_IMPORTS` names;
 * - no module imports an entry point (the entry points assemble the modules, never the other way).
 */
export function boundaryFindings(graph: Graph, parts: Record<string, Part> = PARTS, library: readonly string[] = RUNTIME_LIBRARY, typeImports: readonly string[] = RUNTIME_LIBRARY_TYPE_IMPORTS): string[] {
  const found = new Set<string>()
  for (const edge of graph.imports) {
    const from = partOf(edge.from), to = partOf(edge.to)
    const key = `${edge.from} -> ${edge.to}`
    if (from !== to && parts[from] && parts[to] && !mayUse(parts, from, to)) {
      // RS9b: the kernel imports the team's files where KERNEL_TEAM_DOOR_USES lists the importing file (the team's two
      // tables live in the team since RS9b; the kernel's *.sql.ts holds foreign keys to a team member through them).
      if (!kernelTeamUse(edge.from, edge.to)) found.add(from === KERNEL ? `${key}: the kernel imports no module (nor an entry point)` : `${key}: a module imports no entry point`)
    }
    if (library.includes(edge.from) && !library.includes(edge.to) && !(edge.typeOnly && typeImports.includes(edge.from))) found.add(`${key}: the runtime library loads only the runtime library`)
  }
  return [...found].sort()
}

/**
 * Entry points of the package's export map (`shade/package.json` "exports") that point past a front door:
 * `./entry -> target`. Every target is a front door of its part, an entry point (`ASSEMBLERS`) or the kernel's.
 */
export function exportMapFindings(exportMap: Readonly<Record<string, unknown>>, parts: Record<string, Part> = PARTS): string[] {
  const found: string[] = []
  const targets = (value: unknown): string[] => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(targets) : []
  for (const [entry, value] of Object.entries(exportMap)) {
    for (const target of targets(value)) {
      const file = target.replace(/^\.\//, ''), part = partOf(file)
      const open = !!parts[part] && (ASSEMBLERS.includes(part) || OPEN_PARTS.includes(part) || (FRONT_DOORS as readonly string[]).includes(pathInPart(file)))
      if (!open) found.push(`${entry} -> ${target}`)
    }
  }
  return found.sort()
}

/**
 * Files of core in one of the website's parts, and imports of one (decision 0012): `file` or `from -> to`. Never
 * accepted, never in the baseline: those parts are the website module's.
 */
export function movedParts(graph: Graph, parts: readonly string[] = MOVED_PARTS): string[] {
  const found = new Set<string>()
  for (const file of graph.files) if (parts.includes(partOf(file))) found.add(file)
  for (const edge of graph.imports) if (parts.includes(partOf(edge.to)) && partOf(edge.from) !== partOf(edge.to)) found.add(`${edge.from} -> ${edge.to}`)
  return [...found].sort()
}

/**
 * Imports between two parts that stand on opposite sides of the wall (`SEPARATE_PARTS`: the team and the accounts), in
 * either direction, and a `feature.ts` that lists the other side in `needs` (`needsOf`): `from -> to`. Never accepted,
 * never in the baseline.
 */
export function crossedSides(graph: Graph, pairs: readonly (readonly [string, string])[] = SEPARATE_PARTS, needsOf: (part: string) => readonly string[] = () => [], read?: (file: string) => string): string[] {
  const found = new Set<string>()
  for (const [a, b] of pairs) {
    for (const edge of graph.imports) {
      const from = partOf(edge.from), to = partOf(edge.to)
      if ((from !== a || to !== b) && (from !== b || to !== a)) continue
      // A foreign key in a *.sql.ts is allowed across the wall (decision 0003 point 20.2): the edge carries only
      // tables, no code. Since RS9b the team's tables live in the team, so the accounts' side holds its two foreign
      // keys to a team member through the team's front door this way.
      if (read && edgeImportsOnlyTables(graph, read, edge.from, edge.to)) continue
      found.add(`${edge.from} -> ${edge.to}`)
    }
    for (const [x, y] of [[a, b], [b, a]] as const) if (needsOf(x).includes(y)) found.add(`feature.ts: ${x} needs ${y}`)
  }
  return [...found].sort()
}

/**
 * Imports of a part's closed file (map.ts, CLOSED_PART_FILES) from outside its part, as `from -> to` lines, sorted.
 * Never accepted, never in the baseline.
 */
export function closedFileImports(graph: Graph, closed: Readonly<Record<string, string>> = CLOSED_PART_FILES): string[] {
  const found = new Set<string>()
  for (const edge of graph.imports) {
    if (!(edge.to in closed)) continue
    if (partOf(edge.from) === partOf(edge.to)) continue
    found.add(`${edge.from} -> ${edge.to}`)
  }
  return [...found].sort()
}

/** A cycle in the baseline that `current` is the same as or a part of (the cycle shrank). */
const coveringCycle = (baseline: readonly string[], current: string) => {
  const files = new Set(current.split(' | '))
  return baseline.find(listed => [...files].every(file => listed.split(' | ').includes(file)))
}

/** What is new against the baseline (fails the test) and what the baseline still lists but is gone (also fails). */
export function compare(findings: Findings, baseline: Baseline): { added: Baseline, fixed: Baseline } {
  const added: Baseline = { door: [], table: [], cycle: [] }, fixed: Baseline = { door: [], table: [], cycle: [] }
  for (const kind of ['door', 'table'] as const) {
    const listed = new Set(baseline[kind]), now = new Set(findings[kind])
    added[kind] = findings[kind].filter(key => !listed.has(key))
    fixed[kind] = baseline[kind].filter(key => !now.has(key))
  }
  added.cycle = findings.cycle.filter(cycle => !coveringCycle(baseline.cycle, cycle))
  // A listed cycle is fixed when it is gone, or shrank (then the smaller one replaces it).
  fixed.cycle = baseline.cycle.filter(listed => !findings.cycle.includes(listed))
  return { added, fixed }
}

/** The baseline after fixes: what is gone leaves it, a shrunk cycle replaces the bigger one; nothing new is added. */
export function shrink(findings: Findings, baseline: Baseline): Baseline {
  const keep = (kind: 'door' | 'table') => baseline[kind].filter(key => findings[kind].includes(key))
  const cycle = findings.cycle.filter(current => coveringCycle(baseline.cycle, current))
  return { door: keep('door'), table: keep('table'), cycle: cycle.sort() }
}

/** Why the baseline may not list an import past a front door (decision 0003 point 20.1): fix the import instead. */
export const NO_DOOR_LINES = 'The baseline lists no imports past a front door and never will again (decision 0003, point 20.1): enter the part through its front door (index.ts, shared/index.ts, server/index.ts) or give it one.'

/** Why the baseline may not list an import of another part's table (decision 0003 point 20.2): ask the owner's services instead. */
export const NO_TABLE_LINES = 'The baseline lists no imports of another part\'s table and never will again (decision 0003, point 20.2): ask the owner\'s services through its front door instead (a foreign key in a *.sql.ts stays fine).'
