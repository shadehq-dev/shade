import { describe, expect, it } from 'vitest'

import { generateModuleKeys, signModuleFile } from '../../../modules/packages/packages/server/signatures.ts'
import { verifySampleContent } from '../../../kernel/modules/sample-content.ts'

/*
 * The signed sample content (batch RS6f): the release job writes one `kind: 'sample'` file per flavour, signed by a
 * release key, holding the content export's files whole; the instance verifies the signature and the kind before it
 * reads anything — a file signed by an operator's key, a signature made for another kind of file, or bytes altered
 * after signing are refused.
 */

// The test release key (the release job's stand-in) and an operator's key, which signs packages only.
const main = generateModuleKeys()
const operator = generateModuleKeys()
const releaseKeys = [{ id: 'main', publicKey: main.publicKey, slot: 'main' as const }]

const bundle = {
  'manifest.json': { text: '{"format":"shade-export/2"}' },
  'collections/pages.ndjson': { text: '{"id":"…"}\n' },
  'media/files/abc/logo.svg': { base64: 'PHN2Zz4=' }
}

const sampleFile = (overrides: Record<string, unknown> = {}) => signModuleFile({
  kind: 'sample',
  id: 'website',
  sequence: 3,
  date: '2026-12-16',
  files: bundle,
  ...overrides
}, main.privateKeyPem, 'main')

describe('verifySampleContent', () => {
  it('reads a file a release key signed: its flavour id, sequence, files and signer', () => {
    const sample = verifySampleContent(sampleFile(), releaseKeys)
    expect(sample).toMatchObject({ id: 'website', sequence: 3, date: '2026-12-16', signedBy: 'main' })
    expect(sample.files['manifest.json']).toEqual({ text: '{"format":"shade-export/2"}' })
    expect(sample.files['media/files/abc/logo.svg']).toEqual({ base64: 'PHN2Zz4=' })
  })

  it('refuses a file signed by an operator key (only release keys sign sample content)', () => {
    const file = signModuleFile({ kind: 'sample', id: 'website', sequence: 3, date: '2026-12-16', files: bundle }, operator.privateKeyPem, 'operator')
    expect(() => verifySampleContent(file, releaseKeys)).toThrow(/not signed by a release key/)
  })

  it('refuses bytes altered after signing', () => {
    const file = { ...sampleFile(), files: { ...bundle, 'manifest.json': { text: '{"format":"shade-export/2","extra":1}' } } }
    expect(() => verifySampleContent(file, releaseKeys)).toThrow(/not signed by a release key/)
  })

  it('refuses a signed file of another kind: a signature made for a flavour list is never read as sample content', () => {
    const file = signModuleFile({ kind: 'flavour', id: 'website', sequence: 3, date: '2026-12-16', files: bundle }, main.privateKeyPem, 'main')
    expect(() => verifySampleContent(file, releaseKeys)).toThrow(/not valid/)
  })

  it('refuses a bundle path that leaves the export (`..`) or a file with neither text nor bytes', () => {
    expect(() => verifySampleContent(sampleFile({ files: { '../secret': { text: 'x' } } }), releaseKeys)).toThrow(/not valid/)
    expect(() => verifySampleContent(sampleFile({ files: { 'a.json': {} } }), releaseKeys)).toThrow(/not valid/)
  })
})
