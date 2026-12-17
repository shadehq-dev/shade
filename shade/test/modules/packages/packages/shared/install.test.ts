import { describe, expect, it } from 'vitest'
import type { CapabilityConsent, CapabilityConsentItem } from '../../../../../modules/packages/packages/shared/capabilities.ts'
import { acceptedCapabilities, optionalSwitches, packageInstallConsent, sandboxInstallConsent } from '../../../../../modules/packages/packages/shared/install.ts'
import type { ModulePackageSummary } from '../../../../../modules/packages/packages/shared/packages.ts'
import type { ModuleConsent } from '../../../../../modules/packages/packages/shared/untrusted.ts'

/*
 * One install screen for every way a module arrives (decision 0011 point 12, batch B4b of decision 0002): a server
 * package signed by a trusted key, one an admin approves, and a sandbox package read as one consent.
 */

const item = (name: CapabilityConsentItem['name'], need: 'required' | 'optional', on = false): CapabilityConsentItem => ({
  name, need, lines: [], newLines: [], words: [], data: null, asksAgain: true, more: [], refusal: null, skipped: null, on
})
const capabilities = (trust: 'trusted' | 'untrusted'): CapabilityConsent => ({
  plugin: 'readme-cards', version: '1.1.0', trust, capabilities: [item('http', 'required'), item('kv', 'optional', true), item('network', 'optional')], refused: [], asksForMore: true
})

const summary: ModulePackageSummary = {
  name: 'readme-cards',
  version: '1.1.0',
  description: 'Cards',
  shade: '^0.1.0',
  staged: false,
  signedBy: 'rg-digital',
  official: false,
  replaces: 'development',
  previousVersion: '1.0.0',
  capabilities: {},
  consent: capabilities('trusted'),
  uses: ['media.read'],
  newUses: ['media.read'],
  asksForMore: true,
  adminPlaces: { widgets: ['cards'] },
  newAdminPlaces: { widgets: ['cards'] },
  requires: [{ name: 'shelf', range: '^1.0.0', installed: '1.2.0' }],
  sharedUses: [],
  changelog: [{ version: '1.1.0', notes: 'Cards for posts.' }]
}

const sandbox: ModuleConsent = {
  name: 'readme-cards',
  version: '1.1.0',
  description: 'Cards',
  author: 'Ann',
  capabilities: [],
  hosts: [],
  routes: [],
  on: ['entries.entry.published'],
  adminPages: [],
  installed: null,
  asksForMore: true,
  consent: capabilities('untrusted'),
  signature: { status: 'unknown', key: 'stranger' },
  losesSignature: true,
  changelog: []
}

describe('the one install screen\'s consent', () => {
  it('reads a server package as signed by its key, or as approved, with its uses, requirements and admin places', () => {
    expect(packageInstallConsent(summary, 'package')).toMatchObject({
      path: 'package',
      signer: { status: 'trusted', key: 'rg-digital' },
      previousVersion: '1.0.0',
      replacesDevelopment: true,
      uses: ['media.read'],
      requires: [{ name: 'shelf' }],
      adminPlaces: { widgets: ['cards'] },
      changelog: [{ version: '1.1.0', notes: 'Cards for posts.' }]
    })
    expect(packageInstallConsent({ ...summary, signedBy: null }, 'approval').signer).toEqual({ status: 'approval', key: null })
    // An official package (a release key signed it, decision 0019 point 6.1): the screen labels the signer "Official".
    expect(packageInstallConsent({ ...summary, official: true, signedBy: 'main' }, 'package').signer).toEqual({ status: 'official', key: 'main' })
  })

  it('reads a sandbox package as untrusted, with who signed it and nothing a trusted plugin has', () => {
    expect(sandboxInstallConsent(sandbox)).toMatchObject({
      path: 'sandbox',
      author: 'Ann',
      previousVersion: null,
      signer: { status: 'unknown', key: 'stranger' },
      losesSignature: true,
      uses: [],
      requires: [],
      adminPlaces: null
    })
    expect(sandboxInstallConsent({ ...sandbox, installed: { version: '1.0.0', capabilities: [], hosts: [], adminPages: [] } }).previousVersion).toBe('1.0.0')
  })

  it('starts each optional switch where it was, and agrees to every required capability and the optional ones switched on', () => {
    const consent = packageInstallConsent(summary, 'package')
    expect(optionalSwitches(consent)).toEqual({ kv: true, network: false })
    expect(acceptedCapabilities(consent, { kv: false, network: true })).toEqual({ http: { on: true }, kv: { on: false }, network: { on: true } })
  })
})
