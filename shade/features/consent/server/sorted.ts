/**
 * The value with the keys of every object sorted, for hashing (`JSON.stringify` of it). Kept as an object, not text:
 * the consent hashes are stored (configurations, category versions in receipts), and an object built from sorted
 * entries orders integer-like keys numerically and `JSON.stringify` writes `undefined` in an array as `null`, neither of
 * which `canonicalJson` or `stableJson` does. Same bytes as before, so no stored hash changes.
 */
export function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortedKeys((value as Record<string, unknown>)[key])]))
  return value
}
