/*
 * The SHADE versions a plugin works with (decision 0011), as npm writes them, without a dependency: `^1.2.0`,
 * `~1.2.0`, `1.2.3`, comparisons (`>=1.2.0 <2.0.0`), alternatives (`^1.0.0 || ^2.0.0`) and `*`. A pre-release is
 * compared by its version number, and comes before its release, as in npm: 1.2.0-beta.1 is not `^1.2.0` yet, so a
 * plugin that needs 1.2.0 does not take its beta (1.3.0-beta.1 still is `^1.2.0`).
 */

type Version = [number, number, number, string?]

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/
const COMPARATOR = /^(\^|~|>=|<=|>|<|=)?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/

function parse(version: string): Version | null {
  const match = VERSION.exec(version)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3]), match[4]] : null
}

function compare(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number)
  return comparePrerelease(a[3], b[3])
}

/** No pre-release comes after any: `1.2.0` > `1.2.0-rc.1` > `1.2.0-beta.2` > `1.2.0-beta.1`; numbers by value. */
function comparePrerelease(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0
  if (a === undefined) return 1
  if (b === undefined) return -1
  const [x, y] = [a.split('.'), b.split('.')]
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue
    const [m, n] = [/^\d+$/.test(x[i]!), /^\d+$/.test(y[i]!)]
    if (m && n) return Number(x[i]) - Number(y[i])
    if (m !== n) return m ? -1 : 1
    return x[i]! < y[i]! ? -1 : 1
  }
  return x.length - y.length
}

/** The lowest version a caret or tilde range no longer allows (its pre-releases neither: `^1.2.0` stops before 2.0.0-beta). */
function ceiling(operator: '^' | '~', [major, minor, patch]: Version): Version {
  if (operator === '~') return [major, minor + 1, 0, '0']
  if (major > 0) return [major + 1, 0, 0, '0']
  if (minor > 0) return [0, minor + 1, 0, '0']
  return [0, 0, patch + 1, '0']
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

/** A range bounded within one major version: an exact version, a caret or a tilde range, nothing else. */
const WITHIN_MAJOR = /^[\^~]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/**
 * Whether `range` is one a plugin may require another plugin with (decision 0012, `requires`): bounded within one
 * major version of it, so a patch or minor release of the required plugin needs no new release of the plugin that
 * requires it, and a new major version is never taken without one. An exact version (`1.2.0`), a caret range
 * (`^1.2.0`: from 1.2.0 below 2.0.0; for 0.x, npm's meaning: `^0.2.3` below 0.3.0, `^0.0.3` only 0.0.3) or a tilde
 * range (`~1.2.0`: below 1.3.0). Not `*`, `x`, an open end (`>=1.0.0`, `>1.0.0`) or a range across major versions
 * (`>=1.0.0 <3.0.0`, `1.x || 2.x`), though `isVersionRange` reads some of them. The `shade` range keeps
 * `isVersionRange`'s forms: that is SHADE's own promise, kept per major version by the SDK's contract (0012).
 */
export function isRangeWithinMajor(range: string): boolean {
  return WITHIN_MAJOR.test(range) && isVersionRange(range)
}

/** How two versions order, as npm orders them (negative when `a` comes first). Throws for one that is no version. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parse(a), parse(b)]
  if (!x || !y) throw new Error(`Not a version: ${x ? b : a}`)
  return compare(x, y)
}

/** Whether `version` (SHADE's) lies in `range` (a plugin's `shade`). False for a range `isVersionRange` refuses. */
export function satisfiesVersion(version: string, range: string): boolean {
  const parsed = parse(version)
  if (!parsed || !isVersionRange(range)) return false
  return sets(range).some(set => set.every(part => matches(parsed, part)))
}

/** The lowest version a comparator allows, and whether it is allowed itself; null for one with no floor (`<`, `<=`, `*`). */
function floor(comparator: string): { version: Version, inclusive: boolean } | null {
  if (comparator === '*') return null
  const [, operator = '=', bound] = COMPARATOR.exec(comparator)!
  if (operator === '<' || operator === '<=') return null
  return { version: parse(bound!)!, inclusive: operator !== '>' }
}

/**
 * Whether `range` (a plugin's `shade`) allows only versions after `version` (SHADE's running one): a package made for a
 * later SHADE, which is staged until SHADE starts on a version it fits (decision 0004 point 6, batch UP2). Every
 * alternative needs a floor above `version`; a range with no floor, or one `version` lies in, is not later.
 */
export function onlyLaterThan(range: string, version: string): boolean {
  const parsed = parse(version)
  if (!parsed || !isVersionRange(range)) return false
  return sets(range).every((set) => {
    const floors = set.map(floor).filter(found => found !== null)
    return floors.some(({ version: bound, inclusive }) => inclusive ? compare(bound, parsed) > 0 : compare(bound, parsed) >= 0)
  })
}
