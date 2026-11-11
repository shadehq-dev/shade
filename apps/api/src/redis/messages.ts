import type { Redis } from 'ioredis'
import { readMessage, type Messages, type ShadeChannel, type ShadeMessage } from '@shadestack/core/services'

interface Subscriber { handler: (message: ShadeMessage) => void, onReconnect?: (() => void) | undefined }

/**
 * The messages port on Redis: publish/subscribe on the channels `<prefix>msg:<channel>`. Subscribing takes a second
 * connection, made on first use; `connection()` is that connection (once made), for the driver to close.
 */
export function createMessages(client: Redis, prefix: string, name: string, onError: (error: Error) => void): { messages: Messages, connection(): Redis | undefined } {
  // Subscriptions are made again by hand after a reconnect, so `onReconnect` runs only once they are back.
  let subscriber: Redis | undefined
  const subscribers = new Map<string, Set<Subscriber>>()
  const channelKey = (channel: ShadeChannel) => `${prefix}msg:${channel}`
  function subscriberConnection(): Redis {
    if (subscriber) return subscriber
    const connection = client.duplicate({ autoResubscribe: false, connectionName: `${name}-messages` })
    let opened = false
    connection.on('error', onError)
    connection.on('message', (channel: string, raw: string) => {
      let message: ShadeMessage | null = null
      try {
        message = readMessage(JSON.parse(raw))
      } catch {
        // Not JSON: dropped, as anything that is not { kind, version? } is.
      }
      if (!message) return
      for (const { handler } of [...subscribers.get(channel) ?? []]) {
        try {
          handler({ ...message })
        } catch (error) {
          onError(error instanceof Error ? error : new Error(String(error)))
        }
      }
    })
    connection.on('ready', () => {
      if (!opened) {
        opened = true
        return
      }
      // Back after a lost connection: subscribe again, then tell each subscriber to re-read what it missed.
      const channels = [...subscribers.keys()]
      void (channels.length ? connection.subscribe(...channels) : Promise.resolve()).then(() => {
        for (const set of subscribers.values()) {
          for (const { onReconnect } of set) {
            try {
              onReconnect?.()
            } catch (error) {
              onError(error instanceof Error ? error : new Error(String(error)))
            }
          }
        }
      }, onError)
    })
    subscriber = connection
    return connection
  }

  const messages: Messages = {
    async publish(channel, message) {
      const sent = readMessage(message)
      if (!sent) throw new Error('A message is { kind, version?, data? }: it says "re-read", never the truth (a socket topic carries data)')
      await client.publish(channelKey(channel), JSON.stringify(sent))
    },
    async subscribe(channel, handler, onReconnect) {
      const channelName = channelKey(channel)
      const entry: Subscriber = { handler, onReconnect }
      let set = subscribers.get(channelName)
      if (!set) {
        subscribers.set(channelName, set = new Set())
        set.add(entry)
        await subscriberConnection().subscribe(channelName)
      } else {
        set.add(entry)
      }
      return async () => {
        const current = subscribers.get(channelName)
        if (!current?.delete(entry) || current.size) return
        subscribers.delete(channelName)
        await subscriber?.unsubscribe(channelName)
      }
    }
  }
  return { messages, connection: () => subscriber }
}
