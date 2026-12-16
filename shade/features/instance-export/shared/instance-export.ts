/*
 * Exporting an instance (decision 0007 point 11, Part 1): one readable `.tar` of its content, beside the encrypted backup. What
 * the admin sends and gets back.
 */
import type { PersonalDataKind } from '../../../kernel/entities/index.ts'

/**
 * The export's format, in its `manifest.json`. RS5d: `shade-export/2` writes each registered entity from its
 * declaration (`entities/<module>/<entity>.ndjson`, references by id, personal fields marked in the manifest); there is
 * no reader for `shade-export/1` (nothing in production).
 */
export const INSTANCE_EXPORT_FORMAT = 'shade-export/2'

/**
 * What an export holds: the whole instance (`instance`, the admin's download, points 11.1 to 11.6), or its content and
 * settings without any person (`content`, the console's `export --content`, point 11.12).
 */
export type InstanceExportScope = 'instance' | 'content'

/** One file of the export, as `manifest.json` lists it. */
export interface InstanceExportFile {
  path: string
  bytes: number
  /** The lines of an NDJSON file (one row each); null for any other file. */
  rows: number | null
  sha256: string
}

/** One file's personal fields, marked in the manifest (RS5d): the file and each field's name and kind of personal data. */
export interface InstanceExportPersonalFile {
  path: string
  fields: { name: string, kind: PersonalDataKind }[]
}

/** The export's `manifest.json`. */
export interface InstanceExportManifest {
  format: typeof INSTANCE_EXPORT_FORMAT
  /** What it holds; the import takes only a content export (point 11.12). */
  scope: InstanceExportScope
  shadeVersion: string
  /** The instance's own address (the admin's), and the site's. */
  address: string | null
  siteUrl: string
  languages: { default: string, others: string[] }
  createdAt: string
  plugins: { name: string, version: string, trusted: boolean, enabled: boolean }[]
  /** Media whose original was not in storage when the export was made: in `media/media.ndjson`, without a file. */
  missingMedia: string[]
  /** The personal fields each entity file holds, by the declaration's `personal` marks (RS5d; empty for a content export). */
  personal: InstanceExportPersonalFile[]
  /** Every other file of the export, in the order they are in it. */
  files: InstanceExportFile[]
}
