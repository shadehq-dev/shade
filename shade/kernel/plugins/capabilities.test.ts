import { describe, it } from 'vitest'

/*
 * The capabilities declaration (decision 0008; plugin platform design §3, §8). Scaffold (Phase 3): the cases as
 * `it.todo`, filled in with `capabilities.ts`.
 */

describe('validateCapabilities: trust, optional and skipped (decision 0008)', () => {
  it.todo('refuses a required capability its trust does not allow, in one sentence: readme-cards requires the process capability, which needs a trusted plugin')
  it.todo('skips an optional capability its trust does not allow, and says why (trust)')
  // TODO(Dimitri): an `it.each` over required/optional × untrusted/trusted × allowed for untrusted/trusted/both.
  it.todo('gives {need} {capability} to an {trust} plugin: {expected}')
  it.todo('refuses a capability or parameter this SHADE does not know')
  it.todo('refuses user or token routes in http for an untrusted plugin, and keeps public and session routes')
  it.todo('refuses schedule, process, queue, files, webhooks, live, notify, payments, users, rebuild and forms in a sandbox package')
  it.todo('lets an untrusted plugin read content and email the instance\'s admins, and nothing more of either')
  it.todo('skips an optional capability this SHADE does not offer yet, and refuses a required one')
})

describe('asksForMore: what an update asks again (decision 0008)', () => {
  it.todo('asks again for a new capability, a new host, more memory, a higher quota, per-instance replacing singleton, and an optional one made required')
  it.todo('asks nothing when an update takes something away, or adds admin places')
})

describe('data declarations (decision 0018)', () => {
  it.todo('needs a data declaration with a retention kind of the plugin\'s own for kv, files, queue and webhooks')
})

describe('old packages and manifests', () => {
  it.todo('reads an old package\'s abilities and an old sandbox package\'s capabilities as the same capabilities')
  it.todo('refuses a manifest with services, naming the email, payments or users capability instead')
})
