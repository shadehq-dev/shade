/*
 * JSON text with object keys sorted at every level, so equal data gives equal bytes whatever order it was written in
 * (step 5, batch 1). Two exports because two jobs need two rules for `undefined`:
 * - `canonicalJson` drops members that are `undefined`: what is signed and hashed in a plugin package.
 * - `stableJson` turns `undefined` into `null`: comparisons and the fingerprints stored with entries, imports and texts.
 * Neither can change without changing stored bytes. Both sort keys by code unit (the default sort), never by locale.
 */

const byCodeUnit = ([a]: [string, unknown], [b]: [string, unknown]) => (a < b ? -1 : a > b ? 1 : 0)

/** JSON with object keys sorted at every level: the same bytes for the same value, whatever order it was written in. Members that are `undefined` are left out. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, member]) => member !== undefined).sort(byCodeUnit)
    return `{${entries.map(([key, member]) => `${JSON.stringify(key)}:${canonicalJson(member)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** JSON with object keys sorted at every level, `undefined` written as `null`: equal data gives equal text. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}
