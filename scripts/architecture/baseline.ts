import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { check, NO_DOOR_LINES, NO_TABLE_LINES, shrink, type Baseline } from './check.ts'
import { PARTS } from './map.ts'
import { fileReader, readGraph, SHADE_ROOT } from './graph.ts'

/*
 * Keeps baseline.json in step with the code (decision 0003):
 *   pnpm architecture:baseline          → removes what was fixed; never adds anything
 *   pnpm architecture:baseline --init   → writes every current finding (only when the rules themselves change)
 * Imports past a front door (decision 0003, point 20.1) and imports of another part's table (point 2) are never written:
 * not even with --init, and the run refuses while there is one.
 * A new violation is not accepted by running this: fix it, or change the map (map.ts) in review.
 */
const file = fileURLToPath(new URL('./baseline.json', import.meta.url))
const findings = check(readGraph(SHADE_ROOT), PARTS, fileReader(SHADE_ROOT))
if (findings.unmapped.length) {
  console.error(`Parts missing from scripts/architecture/map.ts:\n${findings.unmapped.map(path => `  ${path}`).join('\n')}`)
  process.exit(1)
}
if (findings.door.length) {
  console.error([NO_DOOR_LINES, ...findings.door.map(key => `  ${key}`)].join('\n'))
  process.exit(1)
}
if (findings.table.length) {
  console.error([NO_TABLE_LINES, ...findings.table.map(key => `  ${key}`)].join('\n'))
  process.exit(1)
}
const before = JSON.parse(readFileSync(file, 'utf8')) as Baseline
const after: Baseline = process.argv.includes('--init') ? { layer: findings.layer, door: [], table: [], cycle: findings.cycle } : shrink(findings, before)
writeFileSync(file, `${JSON.stringify(after, null, 2)}\n`)
const count = (b: Baseline) => b.layer.length + b.door.length + b.table.length + b.cycle.length
console.info(`[architecture] baseline: ${count(before)} → ${count(after)} (layer ${after.layer.length}, door ${after.door.length}, table ${after.table.length}, cycle ${after.cycle.length})`)
