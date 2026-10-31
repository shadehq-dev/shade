// Every feature's manifest part, and with them the capabilities' definitions (decision 0008).
import '../../exports/manifest-parts'
import { afterAll, describe, expect, it } from 'vitest'
import { abilitiesOfCapabilities, asksForMore, capabilityWords, capabilitiesFromAbilities, capabilitiesFromLegacyFile, capabilityDeclarationProblems, capabilityDefinition, capabilityRefusal, dataProblems, derivedCapabilities, LEGACY_KV_PARAMS, registerCapability, resolveCapabilities, validateCapabilities, type CapabilityDefinition, type CapabilityName, type ResolvedCapabilities } from './capabilities'
import type { ShadePlugin } from './define'
import { validatePlugin } from './loader'

/*
 * The capabilities declaration (decision 0008; plugin platform design §3, §8): what each capability is allowed for,
 * optional and skipped, what an update asks again, the data declarations, and packages built before.
 */

const required = (params: Record<string, unknown> = {}, lines: string[] = []) => ({ need: 'required' as const, params, lines })
const optional = (params: Record<string, unknown> = {}, lines: string[] = []) => ({ need: 'optional' as const, params, lines })
const presence = { processes: { presence: { mode: 'singleton' } } }
const plugin = (extra: Partial<ShadePlugin> = {}): ShadePlugin => ({ name: 'readme-cards', version: '1.0.0', description: 'Test', ...extra })

describe('validateCapabilities: trust, optional and skipped (decision 0008)', () => {
  it('refuses a required capability its trust does not allow, in one sentence: readme-cards requires the process capability, which needs a trusted plugin', () => {
    expect(validateCapabilities({ process: required(presence, ['presence']) }, 'untrusted', { orchestrator: 'none' }, 'readme-cards')).toEqual({
      refused: ['readme-cards requires the process capability, which needs a trusted plugin'],
      skipped: [],
      active: []
    })
    // In Dutch too, and the other way round.
    expect(capabilityRefusal('readme-cards', 'process', 'trusted-only', 'nl')).toBe('readme-cards vraagt de mogelijkheid process, die alleen een vertrouwde plugin krijgt')
    expect(validateCapabilities({ adminPages: required({}, ['Cards']) }, 'trusted', { orchestrator: 'none' }, 'readme-cards').refused).toEqual(['readme-cards requires the adminPages capability, which only untrusted plugins have'])
  })

  it('skips an optional capability its trust does not allow, and says why (trust)', () => {
    expect(validateCapabilities({ http: required({}, ['GET /card.svg (public)']), process: optional(presence) }, 'untrusted', { orchestrator: 'none' }, 'readme-cards')).toEqual({
      refused: [],
      skipped: [{ name: 'process', reason: 'trust' }],
      active: ['http']
    })
  })

  describe('the matrix of need, trust and allowed for', () => {
    // A definition of each kind that may be optional: email (both), payments (trusted), and adminPages made optional for the
    // test (untrusted only; its own definition may not be optional).
    const adminPages = capabilityDefinition('adminPages')!
    registerCapability({ ...adminPages, canBeOptional: true } as CapabilityDefinition)
    afterAll(() => registerCapability(adminPages))
    const byAllowed: Record<string, CapabilityName> = { both: 'email', trusted: 'payments', untrusted: 'adminPages' }
    const cases = (['required', 'optional'] as const).flatMap(need => (['untrusted', 'trusted'] as const).flatMap(trust => (['untrusted', 'trusted', 'both'] as const).map((allowed) => {
      const fits = allowed === 'both' || allowed === trust
      return { need, trust, capability: byAllowed[allowed]!, expected: fits ? 'active' : need === 'required' ? 'refused' : 'skipped (trust)' }
    })))
    it.each(cases)('gives $need $capability to an $trust plugin: $expected', ({ need, trust, capability, expected }) => {
      const result = validateCapabilities({ [capability]: { need, params: {}, lines: [] } }, trust)
      const outcome = result.active.includes(capability) ? 'active' : result.refused.length ? 'refused' : `skipped (${result.skipped[0]?.reason})`
      expect(outcome).toBe(expected)
    })
  })

  it('gives kv to trusted and untrusted plugins alike, with its quotas, and keeps untrusted ones from keeping data about a person in it (decision 0010 point 18)', () => {
    const kv = (data: Record<string, unknown>, quotas: Record<string, unknown> = {}) => ({ kv: required({ data, ...quotas }) })
    const none = { purpose: 'labels.cards', personal: 'none' }
    for (const trust of ['trusted', 'untrusted'] as const) {
      expect(validateCapabilities(kv(none, { maxKeys: 100_000, maxValueBytes: 1024 * 1024 }), trust)).toEqual({ refused: [], skipped: [], active: ['kv'] })
    }
    // At most 100 000 keys of at most 1 MB each.
    expect(capabilityDeclarationProblems({ kv: { data: none, maxKeys: 100_001 } })[0]).toMatch(/^capabilities\.kv\.maxKeys/)
    expect(capabilityDeclarationProblems({ kv: { data: none, maxValueBytes: 1024 * 1024 + 1 } })[0]).toMatch(/^capabilities\.kv\.maxValueBytes/)
    // A user's keys or other personal data: trusted plugins only (no user routes, retention or personal data parts in the sandbox).
    const user = { purpose: 'labels.carts', personal: 'user', retention: 'carts' }
    expect(validateCapabilities(kv(user), 'trusted').active).toEqual(['kv'])
    expect(validateCapabilities(kv(user), 'untrusted', { orchestrator: 'none' }, 'readme-cards').refused).toEqual(['readme-cards: an untrusted plugin keeps nothing about a person in kv (data.personal must be none)'])
    expect(capabilityWords('kv', { data: none, maxKeys: 500 })).toEqual(['at most 500 keys', 'values of at most 256 KB'])
  })

  it('refuses a capability or parameter this SHADE does not know', () => {
    expect(capabilityDeclarationProblems({ telepathy: {} })).toEqual(['capabilities.telepathy is not a capability this SHADE knows'])
    expect(capabilityDeclarationProblems({ network: { hosts: ['api.example.com'], port: 443 } })[0]).toMatch(/^capabilities\.network: Unrecognized key/)
    expect(capabilityDeclarationProblems({ http: { need: 'sometimes' } })).toEqual(['capabilities.http.need must be required or optional'])
    expect(capabilityDeclarationProblems({ forms: { need: 'optional' } })).toEqual(['capabilities.forms cannot be optional: what needs it always runs'])
    expect(capabilityDeclarationProblems(['http'])).toEqual(['capabilities must be { <capability>: { need, …parameters } }'])
    // Signed into a package, a capability or parameter it does not know is refused as well, never ignored.
    expect(validateCapabilities({ telepathy: required() } as ResolvedCapabilities, 'trusted', { orchestrator: 'none' }, 'readme-cards').refused).toEqual(['readme-cards asks for "telepathy", a capability this SHADE does not know'])
    expect(validateCapabilities({ email: required({ to: 'everyone' }) }, 'trusted').refused[0]).toMatch(/email capability with parameters this SHADE does not know/)
    // A manifest declaring one is refused at load.
    expect(() => validatePlugin(plugin({ capabilities: { telepathy: {} } as never }))).toThrow(/capabilities\.telepathy is not a capability this SHADE knows/)
  })

  it('refuses user or token routes in http for an untrusted plugin, and keeps public and session routes', () => {
    const lines = ['GET /card.svg (public)', 'POST /refresh (session)']
    expect(validateCapabilities({ http: required({}, lines) }, 'untrusted').active).toEqual(['http'])
    for (const route of ['GET /mine (user)', 'GET /tasks (user: tasks.read)', 'GET /export (token)']) {
      expect(validateCapabilities({ http: required({}, [...lines, route]) }, 'untrusted', { orchestrator: 'none' }, 'readme-cards').refused, route).toEqual([`readme-cards: user and token routes need a trusted plugin: ${route}`])
      expect(validateCapabilities({ http: required({}, [...lines, route]) }, 'trusted').active).toEqual(['http'])
    }
  })

  it('refuses schedule, process, queue, files, webhooks, live, notify, payments, users, rebuild and forms in a sandbox package', () => {
    const data = { purpose: 'labels.cache', personal: 'none' }
    const params: Partial<Record<CapabilityName, Record<string, unknown>>> = {
      process: presence,
      queue: { queues: { mail: { retries: 3, backoffMs: 1000, concurrency: 1 } }, data },
      files: { maxBytes: 1024, data },
      webhooks: { events: { 'card.made': 'A card was made' } },
      notify: { channels: ['email'] }
    }
    for (const name of ['schedule', 'process', 'queue', 'files', 'webhooks', 'live', 'notify', 'payments', 'users', 'rebuild', 'forms'] as const) {
      expect(validateCapabilities({ [name]: required(params[name] ?? {}) }, 'untrusted', { orchestrator: 'none' }, 'readme-cards').refused, name).toEqual([`readme-cards requires the ${name} capability, which needs a trusted plugin`])
    }
    // So are the entries carried from the trusted plugins' manifest parts.
    for (const name of ['personalData', 'allowedSources', 'sharedCollections', 'adminPlaces'] as const) {
      expect(validateCapabilities({ [name]: required() }, 'untrusted').refused, name).toHaveLength(1)
    }
  })

  it('lets an untrusted plugin read content and email the instance\'s admins, and nothing more of either', () => {
    expect(validateCapabilities({ content: required(), email: required() }, 'untrusted')).toEqual({ refused: [], skipped: [], active: ['content', 'email'] })
    // Serving read models or site data is for trusted plugins.
    expect(validateCapabilities({ content: required({}, ['GET /api/v1/content/readme-cards/cards']) }, 'untrusted', { orchestrator: 'none' }, 'readme-cards').refused).toEqual(['readme-cards: an untrusted plugin may only read content, not serve it: GET /api/v1/content/readme-cards/cards'])
    // Named public hosts only: no wildcard, no host from a setting.
    expect(validateCapabilities({ network: required({ hosts: ['*.example.com'] }) }, 'untrusted').refused[0]).toMatch(/hosts with a wildcard need a trusted plugin/)
    expect(validateCapabilities({ network: required({ hosts: [], fromSettings: ['apiUrl'] }) }, 'untrusted').refused[0]).toMatch(/hosts from settings need a trusted plugin/)
    expect(validateCapabilities({ network: required({ hosts: ['*.example.com'], fromSettings: ['apiUrl'] }) }, 'trusted').active).toEqual(['network'])
    // An IP address or a local name is no host at all.
    expect(capabilityDeclarationProblems({ network: { hosts: ['10.0.0.1'] } })).not.toEqual([])
    expect(capabilityDeclarationProblems({ network: { hosts: ['redis.internal'] } })).not.toEqual([])
  })

  it('skips an optional capability this SHADE does not offer yet, and refuses a required one', () => {
    // A plugin's own queues wait for a plugin that needs them (decision 0010 point 19): core's queues only so far.
    const queue = { queues: { mail: { retries: 3, backoffMs: 1000, concurrency: 1 } }, data: { purpose: 'labels.mail', personal: 'none' } }
    expect(validateCapabilities({ queue: optional(queue) }, 'trusted')).toEqual({ refused: [], skipped: [{ name: 'queue', reason: 'unavailable' }], active: [] })
    expect(validateCapabilities({ queue: required(queue) }, 'trusted', { orchestrator: 'none' }, 'readme-cards').refused).toEqual(['readme-cards requires queue, which this SHADE does not offer yet'])
    // Processes are offered (decision 0010 point 16): to trusted plugins only.
    expect(validateCapabilities({ process: required(presence, ['presence']) }, 'trusted')).toEqual({ refused: [], skipped: [], active: ['process'] })
    const image = `ghcr.io/example/chrome@sha256:${'a'.repeat(64)}`
    expect(validateCapabilities({ sideContainer: required({ containers: { chrome: { image, memoryMb: 512, cpus: 1 } } }) }, 'trusted', { orchestrator: 'none' }, 'readme-cards').refused).toEqual([`readme-cards requires sideContainer, which this SHADE does not offer yet: run its container by hand: ${image}`])
  })
})

describe('capability settings (plugin platform design §3.4)', () => {
  it('refuses a required users capability while user accounts are off and skips an optional one, both active once they are on', () => {
    const off = { orchestrator: 'none' as const, usersOn: false }
    expect(validateCapabilities({ users: required({}, ['route GET /mine']) }, 'trusted', off, 'bookings').refused).toEqual(['bookings requires the users capability, which needs setting up first: switch user accounts on'])
    expect(capabilityRefusal('bookings', 'users', 'not-set-up', 'nl')).toBe('bookings vraagt de mogelijkheid users, die eerst ingesteld moet zijn: zet gebruikersaccounts aan')
    expect(validateCapabilities({ users: optional() }, 'trusted', off)).toEqual({ refused: [], skipped: [{ name: 'users', reason: 'unavailable' }], active: [] })
    for (const need of [required(), optional()]) expect(validateCapabilities({ users: need }, 'trusted', { orchestrator: 'none', usersOn: true }).active).toEqual(['users'])
    // At load nothing is read from the instance: a plugin with either loads.
    expect(() => validatePlugin(plugin({ capabilities: { users: {} } }))).not.toThrow()
    expect(() => validatePlugin(plugin({ capabilities: { users: { need: 'optional' } } }))).not.toThrow()
  })
})

describe('asksForMore: what an update asks again (decision 0008)', () => {
  const kv = (maxKeys: number) => required({ maxKeys, data: { purpose: 'labels.cards', personal: 'none' } })
  const before: ResolvedCapabilities = {
    http: required({}, ['GET /card.svg (public)']),
    network: required({ hosts: ['api.github.com'] }, ['api.github.com']),
    process: optional({ processes: { presence: { mode: 'singleton', memoryMb: 64 } } }, ['presence']),
    kv: kv(1000)
  }

  it('asks again for a new capability, a new host, more memory, a higher quota, per-instance replacing singleton, and an optional one made required', () => {
    expect(asksForMore(before, before)).toEqual([])
    expect(asksForMore(before, { ...before, email: required() })).toEqual(['email: new'])
    expect(asksForMore(before, { ...before, network: required({ hosts: ['api.github.com', 'discord.com'] }, ['api.github.com', 'discord.com']) })).toEqual(['network: discord.com'])
    expect(asksForMore(before, { ...before, process: optional({ processes: { presence: { mode: 'singleton', memoryMb: 128 } } }, ['presence']) })).toEqual(['process: presence memoryMb 64 → 128'])
    expect(asksForMore(before, { ...before, kv: kv(5000) })).toEqual(['kv: maxKeys 1000 → 5000'])
    expect(asksForMore(before, { ...before, process: optional({ processes: { presence: { mode: 'per-instance', memoryMb: 64 } } }, ['presence']) })).toEqual(['process: presence runs on every worker (per-instance)'])
    // A new process is a new line.
    expect(asksForMore(before, { ...before, process: optional({ processes: { presence: { mode: 'singleton', memoryMb: 64 }, sync: { mode: 'singleton' } } }, ['presence', 'sync']) })).toEqual(['process: sync'])
    expect(asksForMore(before, { ...before, process: required(before.process!.params, before.process!.lines) })).toEqual(['process: now required'])
    // Keeping data about a person where it kept none asks again too (decision 0018).
    expect(asksForMore(before, { ...before, kv: required({ maxKeys: 1000, data: { purpose: 'labels.cards', personal: 'user', retention: 'cards' } }) })).toEqual(['kv: keeps data about a person (user)', 'kv: kept under the retention kind cards'])
  })

  it('asks nothing when an update takes something away, or adds admin places', () => {
    const { process: _process, ...less } = before
    expect(asksForMore(before, { ...less, network: required({ hosts: [] }, []), kv: kv(500) })).toEqual([])
    expect(asksForMore(before, { ...before, adminPlaces: required({}, ['widgets cards', 'settings general']) })).toEqual([])
    expect(asksForMore({ ...before, adminPlaces: required({}, ['widgets cards']) }, { ...before, adminPlaces: required({}, ['widgets cards', 'widgets more']) })).toEqual([])
  })
})

describe('schedule lines (decision 0010 point 17)', () => {
  it('writes each schedule\'s line from its declaration: its interval, or its cron expression and time zone, and asks again when one changes', () => {
    const run = async () => {}
    const manifest = (schedules: ShadePlugin['schedules']) => plugin({ schedules, capabilities: { schedule: {} } })
    const first = manifest([
      { name: 'tidy', intervalMs: 60_000, run },
      { name: 'nightly', cron: '0  3 * * *', timeZone: 'Europe/Amsterdam', run },
      { name: 'weekdays', cron: '30 8 * * mon-fri', run }
    ])
    expect(derivedCapabilities(first).schedule).toEqual(required({}, ['nightly (cron 0 3 * * * in Europe/Amsterdam)', 'tidy (every 60 s)', 'weekdays (cron 30 8 * * mon-fri in the site\'s time zone)']))
    expect(resolveCapabilities(first).schedule?.lines).toEqual(derivedCapabilities(first).schedule?.lines)
    // A new expression or time zone is a new line: the update asks again.
    const moved = manifest([{ name: 'tidy', intervalMs: 60_000, run }, { name: 'nightly', cron: '0 4 * * *', timeZone: 'Europe/Amsterdam', run }, { name: 'weekdays', cron: '30 8 * * mon-fri', run }])
    expect(asksForMore(resolveCapabilities(first), resolveCapabilities(moved))).toEqual(['schedule: nightly (cron 0 4 * * * in Europe/Amsterdam)'])
    // A cron schedule's line reads back as the old `jobs` kind's name.
    expect(abilitiesOfCapabilities(resolveCapabilities(first))).toEqual({ jobs: ['nightly', 'tidy', 'weekdays'] })
  })
})

describe('http lines (decision 0010 point 22)', () => {
  it('shows a public route\'s cache in its http line, so a changed cache asks again', () => {
    const handler = async () => null
    const rateLimit = { limit: 60, windowMs: 60_000, key: 'ip' } as const
    const manifest = (cache: { maxAgeSeconds: number, staleWhileRevalidateSeconds?: number } | undefined) => plugin({
      capabilities: { http: {} },
      server: { routes: [{ method: 'GET', path: '/card.svg', auth: 'public', rateLimit, ...(cache ? { cache } : {}), handler }, { method: 'GET', path: '/stats', auth: 'public', rateLimit, handler }] }
    })
    const cached = manifest({ maxAgeSeconds: 300, staleWhileRevalidateSeconds: 60 })
    expect(derivedCapabilities(cached).http?.lines).toEqual(['GET /card.svg (public, cached 300 s, stale 60 s)', 'GET /stats (public)'])
    expect(resolveCapabilities(cached).http?.lines).toEqual(derivedCapabilities(cached).http?.lines)
    expect(derivedCapabilities(manifest({ maxAgeSeconds: 300 })).http?.lines).toContain('GET /card.svg (public, cached 300 s)')
    // A longer cache, or a cache where there was none, is a new line: the update asks again.
    expect(asksForMore(resolveCapabilities(manifest(undefined)), resolveCapabilities(cached))).toEqual(['http: GET /card.svg (public, cached 300 s, stale 60 s)'])
    expect(asksForMore(resolveCapabilities(cached), resolveCapabilities(manifest({ maxAgeSeconds: 3600, staleWhileRevalidateSeconds: 60 })))).toEqual(['http: GET /card.svg (public, cached 3600 s, stale 60 s)'])
  })
})

describe('data declarations (decision 0018)', () => {
  it('needs a data declaration with a retention kind of the plugin\'s own for kv, files and queue', () => {
    // Without one, the declaration is refused.
    expect(capabilityDeclarationProblems({ kv: {} })).toEqual(['capabilities.kv.data: Invalid input: expected object, received undefined'])
    expect(capabilityDeclarationProblems({ files: { maxBytes: 1024 } })[0]).toMatch(/^capabilities\.files\.data/)
    expect(capabilityDeclarationProblems({ queue: { queues: {} } })[0]).toMatch(/^capabilities\.queue\.data/)
    // Webhooks keep nothing of the plugin's own (core's delivery log has its own retention); they list their events.
    expect(capabilityDeclarationProblems({ webhooks: { events: {} } })[0]).toMatch(/^capabilities\.webhooks\.events/)
    expect(capabilityDeclarationProblems({ webhooks: { events: { 'Order Paid': 'x' } } })[0]).toMatch(/^capabilities\.webhooks\.events/)
    expect(capabilityDeclarationProblems({ webhooks: { events: { 'order.paid': 'An order was paid' } } })).toEqual([])
    // Data about a person needs a retention kind, and that kind must be the plugin's own.
    const retention = [{ key: 'cards', label: 'Cards', defaultDays: 30, minDays: 1, purge: async () => 0 }]
    const keeping = (data: Record<string, unknown>, extra: Partial<ShadePlugin> = {}) => {
      const declared = plugin({ capabilities: { kv: { data } } as never, ...extra })
      return dataProblems(declared, resolveCapabilities(declared))
    }
    expect(keeping({ purpose: 'labels.cards', personal: 'none' })).toEqual([])
    expect(keeping({ purpose: 'labels.cards', personal: 'user' })).toEqual(['capabilities.kv.data keeps something about a person: name one of the plugin\'s own retention kinds'])
    expect(keeping({ purpose: 'labels.cards', personal: 'user', retention: 'cards' })).toEqual(['capabilities.kv.data.retention "cards" is not one of the plugin\'s own retention kinds'])
    expect(keeping({ purpose: 'labels.cards', personal: 'user', retention: 'cards' }, { retention } as never)).toEqual([])
    // Other personal data needs a personal data source named after the capability.
    expect(keeping({ purpose: 'labels.cards', personal: 'person', retention: 'cards' }, { retention } as never)).toEqual(['capabilities.kv.data keeps personal data: the plugin\'s personalData needs a source named "kv"'])
    expect(keeping({ purpose: 'labels.cards', personal: 'person', retention: 'cards' }, { retention, personalData: [{ key: 'kv' }] } as never)).toEqual([])
  })
})

describe('old packages and manifests', () => {
  it('reads an old package\'s abilities and an old sandbox package\'s capabilities as the same capabilities', () => {
    const abilities = {
      publicRoutes: ['GET /count'],
      visitorRoutes: ['GET /mine', 'GET /tasks (tasks.read)'],
      visitorGroups: ['staff', 'staff: tasks.read'],
      visitorTables: ['wish_list_items'],
      sharedVisitorGroups: ['staff'],
      personalData: ['wishes'],
      formSubmissions: ['onSubmission'],
      readRoutes: ['GET /api/v1/content/wish-list/top'],
      rebuilds: ['rebuild'],
      outsideSources: ['site img https://img.example.com'],
      jobs: ['tidy'],
      sharedCollections: ['wish-list-items']
    }
    const read = capabilitiesFromAbilities({ ...abilities, uses: ['media.read'] })
    expect(read).toEqual({
      http: required({}, ['GET /count (public)', 'GET /mine (user)', 'GET /tasks (user: tasks.read)']),
      schedule: required({}, ['tidy']),
      users: required({}, ['role staff', 'role staff: tasks.read', 'route GET /mine', 'route GET /tasks (tasks.read)', 'shared role staff', 'table wish_list_items']),
      content: required({}, ['GET /api/v1/content/wish-list/top']),
      rebuild: required({}, ['rebuild']),
      forms: required({}, ['onSubmission']),
      personalData: required({}, ['wishes']),
      allowedSources: required({}, ['site img https://img.example.com']),
      sharedCollections: required({}, ['wish-list-items'])
    })
    // Read back into the old kinds, nothing is lost: a package built before is compared in the terms it was agreed to.
    expect(abilitiesOfCapabilities(read)).toEqual(abilities)

    // A manifest's parts give the same lines: the routes of a plugin built before are what its abilities listed.
    const handler = async () => null
    const limit = { limit: 60, windowMs: 60_000, key: 'ip' as const }
    const manifest = plugin({ server: { routes: [{ method: 'GET', path: '/count', auth: 'public', rateLimit: limit, handler }, { method: 'GET', path: '/mine', auth: 'user', handler }] } })
    expect(derivedCapabilities(manifest)).toEqual(capabilitiesFromAbilities({ publicRoutes: ['GET /count'], visitorRoutes: ['GET /mine'] }))

    // An old sandbox package's list, and the same declared: the same capabilities, kv always with today's limits.
    const routes = [{ method: 'GET' as const, path: '/forecast', auth: 'public' as const, rateLimit: { limit: 60, windowMs: 60_000 } }]
    const legacy = capabilitiesFromLegacyFile({ capabilities: ['content:read', 'email:send', 'network:request'], network: { hosts: ['api.open-meteo.com'] }, routes })
    const declared = resolveCapabilities(
      plugin({ server: { routes: routes.map(route => ({ ...route, rateLimit: { ...route.rateLimit, key: 'ip' as const }, handler })) } }),
      { http: {}, kv: LEGACY_KV_PARAMS, network: { hosts: ['api.open-meteo.com'] }, email: {}, content: {} }
    )
    expect(legacy).toEqual(declared)
    expect(Object.keys(legacy)).toEqual(['http', 'kv', 'network', 'email', 'content'])
    expect(legacy.kv).toEqual(required({ data: { personal: 'none', purpose: 'Its own data' }, maxKeys: 10_000, maxValueBytes: 262_144 }))
    expect(capabilityWords('kv', legacy.kv!.params)).toEqual(['at most 10000 keys', 'values of at most 256 KB'])
    // A package that asked for nothing still keeps its kv.
    expect(capabilitiesFromLegacyFile({ capabilities: [] })).toEqual({ kv: legacy.kv })
  })

  it('refuses a manifest with services, naming the email, payments or users capability instead', () => {
    for (const services of [['email'], ['payments'], ['user-accounts']]) {
      expect(() => validatePlugin(plugin({ services } as never))).toThrow(/services is gone: declare the email, payments or users capability instead/)
    }
    // Declared as capabilities, they load.
    expect(() => validatePlugin(plugin({ capabilities: { email: {}, payments: {} } }))).not.toThrow()
  })
})
