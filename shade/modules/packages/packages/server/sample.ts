import * as z from 'zod'

import { recordAudit } from '../../../../kernel/events/index.ts'

import { parseInput, validation } from '../../../../kernel/errors.ts'

import { assertCan } from '../../../../kernel/permissions.ts'

import { inTransaction, withDb, type ServiceContext } from '../../../../kernel/context.ts'

import { verifyCatalogueIndex } from '../../../../kernel/modules/catalogue-index.ts'

import { verifySampleContent, type SampleBundleFile, type SampleContent } from '../../../../kernel/modules/sample-content.ts'

import type { OutboundSeams } from '../../../../kernel/outbound.ts'

import { importSampleBundle, type ContentImportResult, type ContentImportSource } from '../../../../features/instance-export/server/index.ts'

import { BARE_FLAVOUR, FLAVOUR_IDS, FlavourManifest } from '../shared/flavour.ts'

import { catalogueSourceOf, defaultCatalogueSource, fetchCatalogueIndex, fetchSampleContent } from './catalogue-fetch.ts'

import { db } from './data.ts'

/*
 * A flavour's sample content (batch RS6f): the catalogue holds it as one signed file per flavour (`sample/<id>.json`,
 * `kind: 'sample'`, signed by a release key — `kernel/modules/sample-content.ts`), holding the content export's files
 * whole. Choosing to take it fetches the signed index (the flavour's manifest must offer sample content), then the
 * sample file, verifies both, and imports the bundle through the instance import's path, which lists every imported
 * row in `sample_items` for "Remove sample content". Optional and off by default: nothing is fetched until the owner
 * ticks the box. Permission: `packages.manage`, as the flavour install.
 */

/** The flavour whose sample content to import, as the first run sends it. */
export const ImportSampleInput = z.object({ flavour: z.enum(FLAVOUR_IDS) }).strict()

/** What the API passes from its configuration: the same as the flavour install's. */
export type { FlavourConfig } from './flavour.ts'

/** What importing a flavour's sample content did. */
export interface SampleImportReport {
  flavour: string
  /** The release key id whose signature verified the sample file. */
  signedBy: string
  sequence: number
  date: string
  /** What the import loaded, and how many rows it marked in `sample_items`. */
  imported: ContentImportResult
}

/** The sample bundle as a content import's source: every file's bytes in memory (the sample is small). */
const sourceOf = (files: SampleContent['files']): ContentImportSource => {
  const bytes = new Map<string, Buffer>()
  for (const [path, file] of Object.entries(files)) bytes.set(path, 'text' in file ? Buffer.from(file.text, 'utf8') : Buffer.from(file.base64, 'base64'))
  return {
    paths: [...bytes.keys()],
    size: path => bytes.get(path)!.length,
    read: async path => new Uint8Array(bytes.get(path)!),
    stream: async function* (path) {
      const file = bytes.get(path)!
      for (let at = 0; at < file.length; at += 65536) yield new Uint8Array(file.subarray(at, at + 65536))
    }
  }
}

/**
 * Imports a flavour's sample content: the signed index checked (RS6b), the manifest must offer it, the sample file
 * verified (a release key's signature, `kind: 'sample'`, the flavour's own id), then the bundle imported through the
 * instance import's path with every row marked in `sample_items`. Errors: VALIDATION for an unknown flavour, one whose
 * manifest offers no sample content, or a sample file that fails its checks — before anything is written.
 */
export async function importSampleContent(ctx: ServiceContext, input: unknown, config: { catalogue: string | null }, options: { seams?: OutboundSeams } = {}): Promise<SampleImportReport> {
  assertCan(ctx.actor, 'packages.manage')
  const { flavour } = parseInput(ImportSampleInput, input)
  if (flavour === BARE_FLAVOUR) throw validation({ key: 'packages.errors.noSample', params: { flavour } }, `The bare flavour has no sample content`)
  const source = catalogueSourceOf(config.catalogue) ?? defaultCatalogueSource()
  const releaseKeys = ctx.releaseKeys ?? []
  const index = verifyCatalogueIndex(await fetchCatalogueIndex(source, options.seams), releaseKeys)
  const manifestRaw = index.flavours.find(candidate => candidate && typeof candidate === 'object' && (candidate as { id?: unknown }).id === flavour)
  const manifest = FlavourManifest.safeParse(manifestRaw)
  if (!manifest.success || !manifest.data.sampleContent) throw validation({ key: 'packages.errors.noSample', params: { flavour } }, `The "${flavour}" flavour offers no sample content`)
  const sample = verifySampleContent(await fetchSampleContent(source, flavour, options.seams), releaseKeys)
  if (sample.id !== flavour) throw validation({ key: 'packages.errors.sampleFlavour', params: { flavour, id: sample.id } }, `The sample file is for the flavour "${sample.id}", not "${flavour}"`)
  const imported = await importSampleBundle(ctx, sourceOf(sample.files), flavour)
  await inTransaction(ctx, async (inTx) => {
    await recordAudit(withDb(ctx, db(inTx)), ctx, {
      action: 'packages.sample',
      targetType: 'package',
      targetId: flavour,
      summary: `Imported the ${flavour} flavour's sample content (${imported.sample?.items ?? 0} rows marked)`,
      meta: { flavour, sequence: sample.sequence, signedBy: sample.signedBy, entries: imported.entries, media: imported.media, entityRows: imported.entityRows }
    })
  })
  return { flavour, signedBy: sample.signedBy, sequence: sample.sequence, date: sample.date, imported }
}

/** Re-exported for the tests: the bundle's file shape. */
export type { SampleBundleFile }
