/** Builds a key `<prefix><area>:<name>` (the prefix is `REDIS_PREFIX`; tests give each case its own). */
export type KeyOf = (area: string, name: string) => string

export const keyOf = (prefix: string): KeyOf => (area, name) => `${prefix}${area}:${name}`
