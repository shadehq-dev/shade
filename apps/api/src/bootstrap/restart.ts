import { follow, type CoordinationClock, type Follower, type Messages } from '@shadestack/core/services'

export interface RestartFollowing {
  messages: Messages
  /** When the latest restart was asked for (`latestRestartRequest`): the row in Postgres is the request. */
  latest: () => Promise<Date | null>
  /** When this process started: a request made before it is not for it. */
  startedAt: Date
  /** Called once, for the first request made after `startedAt`. */
  onRequest: () => void
  /** The 60-second safety re-read's clock (tests: `manualClock`). */
  clock?: CoordinationClock
}

/**
 * Server packages take effect after a restart (decision 0011). An admin's request is a row in Postgres; the `restart`
 * message makes every container check it at once (decision 0007 point 3; module platform design §4.7), and each also
 * checks it every 60 seconds and after Redis comes back, so a lost message only delays the restart. A message only says
 * "check": a forged one finds no newer request and changes nothing.
 */
export function followRestartRequests(options: RestartFollowing): Follower {
  let asked = false
  return follow({
    messages: options.messages,
    channels: ['restart'],
    ...(options.clock ? { clock: options.clock } : {}),
    reread: async () => {
      if (asked) return
      const at = await options.latest()
      if (!at || at <= options.startedAt) return
      asked = true
      options.onRequest()
    },
    // A failed check (the database away) is tried again at the next message or safety re-read.
    onError: () => {}
  })
}
