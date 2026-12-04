import * as z from 'zod'
import type { ServiceContext } from '../context.ts'

/*
 * Calls between modules (decision 0012 point 25, D8; experimental, decision 0012 point 6): a module offers typed
 * functions in its manifest part `provides`, each with a Zod input and answer, and a module that `requires` it calls
 * them by name (`callModule`, in the loader). The contract (the schemas) is plain data both sides can import: the
 * offering module publishes it from a browser-safe entry of its package, the caller imports only that. Trusted modules
 * only (decision 0012 point 20): an untrusted module neither offers nor calls.
 */

/** One call's contract: what it takes and what it answers. */
export interface ModuleCallSpec<I extends z.ZodType = z.ZodType, A extends z.ZodType = z.ZodType> {
  input: I
  answer: A
  /** What it does, for the developer reading the manifest. */
  description?: string
}

/** A module's calls by name: what a `/shared` entry of the offering module exports. */
export type ModuleCallContract = Readonly<Record<string, ModuleCallSpec>>

/** Who called: the calling module's name, so the offering module keeps each caller to its own records. */
export interface ModuleCaller {
  caller: string
}

/**
 * A call's handler: the offering module's code, run with the caller's context made its own (`forModule`: for whoever
 * caused the call, in the caller's transaction), with the input its schema parsed.
 */
export type ModuleCallHandler<S extends ModuleCallSpec = ModuleCallSpec> = (ctx: ServiceContext, input: z.output<S['input']>, call: ModuleCaller) => Promise<z.input<S['answer']>>

/** One offered call: its contract and its handler. */
export type ModuleCall<S extends ModuleCallSpec = ModuleCallSpec> = S & { handler: ModuleCallHandler<S> }

/** The manifest part `provides`: the calls a module offers the modules that require it. */
export type ModuleProvides = Readonly<Record<string, ModuleCall>>

/**
 * The manifest part from a contract and a handler for each of its calls, typed by the contract: the offering module
 * writes `provides: defineModuleCalls(PAYMENTS_CALLS, { start: ..., refund: ... })`.
 */
export function defineModuleCalls<C extends ModuleCallContract>(contract: C, handlers: { [K in keyof C]: ModuleCallHandler<C[K]> }): ModuleProvides {
  return Object.fromEntries(Object.entries(contract).map(([name, spec]) => [name, { ...spec, handler: handlers[name] as ModuleCallHandler }]))
}

/** A call's name: lowercase camelCase, as an SDK function's. */
const CALL_NAME = /^[a-z][a-zA-Z0-9]{0,63}$/

/** What is wrong with a manifest's `provides` on its own (validateModule). */
export function providesShapeProblems(plugin: { provides?: unknown, sandbox?: unknown }): string[] {
  const provides = plugin.provides
  if (provides === undefined) return []
  if (plugin.sandbox !== undefined) return ['an untrusted plugin offers no calls (provides; decision 0012 point 25)']
  if (!provides || typeof provides !== 'object' || Array.isArray(provides)) return ['provides must be { <call>: { input, answer, handler } }']
  const problems: string[] = []
  for (const [name, call] of Object.entries(provides as Record<string, unknown>)) {
    if (!CALL_NAME.test(name)) problems.push(`provides "${name}": a call's name is camelCase (start, refund)`)
    const spec = call as Partial<ModuleCall> | null
    if (!spec || typeof spec !== 'object') {
      problems.push(`provides "${name}" must be { input, answer, handler }`)
      continue
    }
    if (!(spec.input instanceof z.ZodType)) problems.push(`provides "${name}": input must be a zod schema`)
    if (!(spec.answer instanceof z.ZodType)) problems.push(`provides "${name}": answer must be a zod schema`)
    if (typeof spec.handler !== 'function') problems.push(`provides "${name}": handler must be a function`)
  }
  return problems
}
