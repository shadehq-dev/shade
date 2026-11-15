/*
 * The code SHADE adds to the sandbox (decision 0007), as text for workerd.
 *
 * - The gate: one per plugin. It is the plugin's `SHADE` binding and its `globalOutbound`, so everything the plugin
 *   sends out passes it. It adds the plugin's identity, a token the plugin never sees, and hands the request to the
 *   API's bridge: calls to `shade.bridge` go to `/rpc`, everything else (the plugin's `fetch`) to `/egress`, with the
 *   address it wanted.
 * - The inbound worker: one per plugin, in front of its socket. Only SHADE knows the secret it asks for, so no other
 *   process on the server can call the plugin's routes or hooks as some editor (second architecture review). The
 *   secret is taken off before the plugin sees the request.
 * - The `shade` module: what a plugin imports to call SHADE (`connect(env)`).
 */

export const INBOUND_SOURCE = `
export default {
  async fetch(request, env) {
    if (request.headers.get('x-shade-inbound') !== env.SECRET) return new Response('Forbidden', { status: 403 })
    const headers = new Headers(request.headers)
    headers.delete('x-shade-inbound')
    return env.PLUGIN.fetch(new Request(request, { headers }))
  }
}
`

export const GATE_SOURCE = `
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const headers = new Headers(request.headers)
    headers.set('x-shade-token', env.TOKEN)
    if (url.hostname === 'shade.bridge') {
      return env.BRIDGE.fetch('http://bridge/rpc', { method: 'POST', headers, body: request.body })
    }
    headers.set('x-shade-target', request.url)
    return env.BRIDGE.fetch('http://bridge/egress', { method: request.method, headers, body: request.body, redirect: 'manual' })
  }
}
`

export const SHADE_MODULE_SOURCE = `
/** Calls SHADE from an untrusted plugin: \`const shade = connect(env)\`. */
export function connect(env) {
  async function call(method, params = {}) {
    const response = await env.SHADE.fetch('http://shade.bridge/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method, params })
    })
    const answer = await response.json().catch(() => ({}))
    if (!response.ok) {
      const error = new Error(answer.error?.message ?? 'The call to SHADE failed')
      error.code = answer.error?.code ?? 'ERROR'
      throw error
    }
    return answer.result
  }
  return {
    kv: {
      get: key => call('kv.get', { key }),
      set: (key, value, options = {}) => call('kv.set', { key, value, ttlMs: options.ttlMs, ...('ifUnchanged' in options ? { ifUnchanged: options.ifUnchanged } : {}) }),
      delete: key => call('kv.delete', { key }),
      list: (options = {}) => call('kv.list', { prefix: options.prefix ?? '', limit: options.limit, cursor: options.cursor }),
      increment: (key, by = 1) => call('kv.increment', { key, by })
    },
    settings: () => call('settings.get'),
    content: {
      read: (path, query = {}) => call('content.read', { path, query }),
      entries: (collection, query = {}) => call('content.entries', { collection, query }),
      entry: (collection, id, locale) => call('content.entry', { collection, id, locale })
    },
    email: {
      toAdmins: (subject, text) => call('email.admins', { subject, text })
    },
    realtime: {
      send: topic => call('realtime.send', { topic })
    },
    // Its name before decision 0049 point 9.1: sandbox packages built then still call it.
    live: {
      send: topic => call('realtime.send', { topic })
    },
    notify: {
      toAdmins: (subject, text, options = {}) => call('notify.admins', { subject, text, at: options.at instanceof Date ? options.at.toISOString() : options.at, key: options.key }),
      cancel: key => call('notify.cancel', { key })
    }
  }
}
`
