/** How long the editor waits before it opens an entry's stream again after the browser gave up on it: doubling to the maximum. */
export const FIRST_RETRY_MS = 500
export const MAX_RETRY_MS = 10_000

/**
 * An entry's presence stream (`GET <path>` as server-sent events). The browser opens a dropped stream again by itself;
 * when it gives up (the server answered something that is no stream, such as a 502 or 503 while a container restarts)
 * this opens it again after about 500 ms, then twice as long each time up to 10 s (each wait drawn from half to one and
 * a half times that), starting over once it opens. Each new stream begins with who is there now, so nothing is asked
 * again. Returns the function that closes it for good.
 */
export function openPresenceStream(path: string, listeners: Record<string, (event: MessageEvent<string>) => void>): () => void {
  let source: EventSource | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let wait = FIRST_RETRY_MS
  const connect = () => {
    const current = new EventSource(path)
    source = current
    for (const [name, listener] of Object.entries(listeners)) current.addEventListener(name, event => listener(event as MessageEvent<string>))
    current.addEventListener('open', () => {
      wait = FIRST_RETRY_MS
    })
    current.addEventListener('error', () => {
      // Still connecting: the browser tries again by itself. Closed: it will not.
      if (stopped || current.readyState !== 2) return
      current.close()
      timer = setTimeout(connect, wait * (0.5 + Math.random()))
      wait = Math.min(MAX_RETRY_MS, wait * 2)
    })
  }
  connect()
  return () => {
    stopped = true
    clearTimeout(timer)
    source?.close()
  }
}
