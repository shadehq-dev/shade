/**
 * `work`, run for one call at a time, in the order of the calls: a call waits until the one before it has settled, and
 * a call that fails does not stop the next. `queuedMs` is how long the call waited for the ones before it.
 */
export function oneAtATime<A, R>(work: (arg: A, queuedMs: number) => Promise<R>): (arg: A) => Promise<R> {
  let last: Promise<unknown> = Promise.resolve()
  return (arg) => {
    const queuedAt = Date.now()
    const run = () => work(arg, Date.now() - queuedAt)
    const done = last.then(run, run)
    last = done.catch(() => {})
    return done
  }
}
