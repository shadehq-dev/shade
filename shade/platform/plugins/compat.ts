/*
 * The SHADE versions a plugin works with (decision 0044), as npm writes them, without a dependency: `^1.2.0`,
 * `~1.2.0`, `1.2.3`, comparisons (`>=1.2.0 <2.0.0`), alternatives (`^1.0.0 || ^2.0.0`) and `*`. A pre-release is
 * compared by its version number.
 */

type Version = [number, number, number]

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/
const COMPARATOR = /^(\^|~|>=|<=|>|<|=)?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/

function parse(version: string): Version | null {
  const match = VERSION.exec(version)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

function compare(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! - b[i]!
  return 0
}

/** The lowest version a caret or tilde range no longer allows. */
function ceiling(operator: '^' | '~', [major, minor, patch]: Version): Version {
  if (operator === '~') return [major, minor + 1, 0]
  if (major > 0) return [major + 1, 0, 0]
  if (minor > 0) return [0, minor + 1, 0]
  return [0, 0, patch + 1]
}

function matches(version: Version, comparator: string): boolean {
  if (comparator === '*') return true
  const [, operator = '=', bound] = COMPARATOR.exec(comparator)!
  const target = parse(bound!)!
  const order = compare(version, target)
  switch (operator) {
    case '^':
    case '~': return order >= 0 && compare(version, ceiling(operator, target)) < 0
    case '>=': return order >= 0
    case '>': return order > 0
    case '<=': return order <= 0
    case '<': return order < 0
    default: return order === 0
  }
}

const sets = (range: string) => range.split('||').map(set => set.trim().split(/\s+/))

/** Whether `range` is one of the forms above. */
export function isVersionRange(range: string): boolean {
  if (!range.trim()) return false
  return sets(range).every(set => set.every(part => part === '*' || COMPARATOR.test(part)))
}

/** Whether `version` (SHADE's) lies in `range` (a plugin's `shade`). False for a range `isVersionRange` refuses. */
export function satisfiesVersion(version: string, range: string): boolean {
  const parsed = parse(version)
  if (!parsed || !isVersionRange(range)) return false
  return sets(range).some(set => set.every(part => matches(parsed, part)))
}
