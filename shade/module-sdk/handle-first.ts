import type { DataContext } from '../kernel/data/module-data.ts'
import type { DbOrTx } from '../kernel/db/index.ts'

/** Each handle-first wrapper and the core function it hands on to, so a test can tell the two are one function. */
const wrapped = new WeakMap<(...args: never[]) => unknown, (...args: never[]) => unknown>()

/*
 * Core's functions run their statements as their own module, so they take the caller's context (decision 0019 point
 * 8.1); the SDK keeps the handle-first form modules call them with, and hands the handle on as the context.
 */
export function handleFirst<A extends unknown[], R>(fn: (ctx: DataContext, ...rest: A) => R): (db: DbOrTx, ...rest: A) => R {
  const wrapper = (db: DbOrTx, ...rest: A) => fn({ db }, ...rest)
  wrapped.set(wrapper, fn)
  return wrapper
}

/** The core function a handle-first wrapper hands on to, or undefined when `fn` is no such wrapper. */
export function wrappedBy(fn: unknown): unknown {
  return typeof fn === 'function' ? wrapped.get(fn as (...args: never[]) => unknown) : undefined
}
