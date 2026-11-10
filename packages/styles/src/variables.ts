import { MODES, type Mode, type StyleSheet, type Variable, type VariableCollection } from './model.ts'
import type { StyleValue } from './values.ts'

/*
 * Reading variables: finding one by name, its value in a mode, and what it comes to after following the variables
 * it refers to. Validation already refuses loops; the walk below stops at a fixed depth all the same.
 */

export interface FoundVariable {
  variable: Variable
  collection: VariableCollection
}

/** The variable called `name`, with its collection; null when there is none. */
export function findVariable(styles: Pick<StyleSheet, 'variables'>, name: string): FoundVariable | null {
  for (const collection of styles.variables) {
    for (const variable of collection.variables) {
      if (variable.name === name) return { variable, collection }
    }
  }
  return null
}

/** A variable's value in `mode`: its own for that mode, else its collection's default mode's. */
export function variableValue(found: FoundVariable, mode: Mode): StyleValue {
  const { variable, collection } = found
  const own = collection.modes.includes(mode) ? variable.values[mode] : undefined
  return own ?? variable.values[collection.modes[0]!]!
}

/** The modes a sheet has: every collection's, in the order of `MODES`. A sheet without collections has `light`. */
export function sheetModes(styles: Pick<StyleSheet, 'variables'>): Mode[] {
  const used = new Set(styles.variables.flatMap(collection => collection.modes))
  const modes = MODES.filter(mode => used.has(mode))
  return modes.length ? modes : ['light']
}

export interface ResolvedValue {
  /** The value at the end of the chain: never a `var`, unless the chain is broken (then null). */
  value: StyleValue | null
  /** The variables passed through, first the one referenced. */
  chain: string[]
}

/** The most variables one reference may pass through. */
const MAX_CHAIN = 32

/** What `value` comes to in `mode`, following variable references. A missing variable or a loop gives `value: null`. */
export function resolveValue(styles: Pick<StyleSheet, 'variables'>, value: StyleValue, mode: Mode): ResolvedValue {
  const chain: string[] = []
  let current = value
  while (current.kind === 'var') {
    if (chain.includes(current.name) || chain.length >= MAX_CHAIN) return { value: null, chain }
    chain.push(current.name)
    const found = findVariable(styles, current.name)
    if (!found) return { value: null, chain }
    current = variableValue(found, mode)
  }
  return { value: current, chain }
}
