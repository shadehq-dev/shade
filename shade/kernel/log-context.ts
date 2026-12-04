import type { AsyncLocalStorage } from 'node:async_hooks'
import type { ServiceContext } from './context.ts'

/*
 * The request id of what is running (decision 0018 point 11.1): kept in Node's async context, so code deep down (the
 * logger, the error log, a queue's `enqueue`, an outgoing webhook) reads it without every call passing it on. A request
 * runs in its id (`runWithRequestId`, the API's middleware); a queued job runs in the id of the request that queued it
 * (`causedBy`, stored with the job: the async context does not cross processes); a schedule run or a process starts
 * one of its own. Work on the `ServiceContext` carries it as `ctx.requestId` too.
 */

// Made on first use and without a static import: the admin's browser bundle reaches this file through `context.ts`, and
// a bundler stops on `node:async_hooks` there (Vite's dev server fails the import itself). Nothing in the browser runs a
// request, so only Node ever makes the store (`process.getBuiltinModule`, Node 22.3 and later).
let storage: AsyncLocalStorage<{ requestId: string }> | undefined
const requests = () => (storage ??= new (process.getBuiltinModule('node:async_hooks').AsyncLocalStorage)<{ requestId: string }>())

/** An id that may be kept: letters, digits, `-` and `_`, at most 64 (decision 0018 point 11.1). */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/** A new request id. */
export const newRequestId = (): string => globalThis.crypto.randomUUID()

/**
 * The id a request is logged under: the incoming `X-Request-Id` only when the operator said the proxy in front is theirs
 * (`trust`, `SHADE_TRUST_PROXY_IDS`) and it is a valid id; otherwise a new one, so a visitor can't choose the id their
 * request is logged under (nor put anything else in the log through it).
 */
export function acceptRequestId(incoming: string | null | undefined, trust: boolean): string {
  return trust && incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : newRequestId()
}

/** Runs `work` (and everything it starts) in the request id `requestId`. */
export function runWithRequestId<T>(requestId: string, work: () => T): T {
  return requests().run({ requestId }, work)
}

/** The request id of what is running, or undefined outside any (start-up, a script). */
export function currentRequestId(): string | undefined {
  return storage?.getStore()?.requestId
}

/**
 * `ctx` for the request `requestId`: a context derived from it (the lazy parts stay lazy, and a module's context stays
 * the module's, like `withDb`).
 */
export function withRequestId<C extends ServiceContext>(ctx: C, requestId: string): C {
  return Object.create(ctx, { requestId: { value: requestId, enumerable: true } }) as C
}
