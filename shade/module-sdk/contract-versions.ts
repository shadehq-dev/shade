// Version arithmetic for the SDK contract (decision 0012): used by the module warnings in `contract.ts` and SHADE's own
// release guards in `contract-guards.ts`. Not an entry point.

export type Version = [number, number, number]

export function parseVersion(version: string): Version | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

export function compareVersions(a: string, b: string): number {
  const [x, y] = [parseVersion(a) ?? [0, 0, 0], parseVersion(b) ?? [0, 0, 0]]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!
  return 0
}

/**
 * The first version a name deprecated in `version` may be gone in: the next minor; from 1.0 the next major, but the
 * next minor still for an experimental name (decision 0012 point 6).
 */
export function earliestRemoval(version: string, experimental = false): string {
  const [major, minor] = parseVersion(version) ?? [0, 0, 0]
  return major >= 1 && !experimental ? `${major + 1}.0.0` : `${major}.${minor + 1}.0`
}
