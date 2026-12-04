import { z } from 'zod'

/*
 * The release file and the update preview (decision 0004 point 6, batch UP1). Each release ships one release file,
 * `shade-<version>.release.json`: its version, core's migrations with what each does, and the steps an operator takes
 * before or after updating. An admin uploads it on Settings, Updates, to see what updating this instance to it means;
 * nothing is fetched and nothing runs. The file comes from outside, so it is read as untrusted data: capped and checked.
 */

/** The largest release file read, in bytes. */
export const MAX_RELEASE_FILE_BYTES = 512 * 1024

/** A SHADE or module version: 0.2.0, 1.0.0-beta.1. */
export const Version = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'Use a version such as 0.2.0').max(40)
const ModuleName = z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/).max(40)

/** One step an operator takes for a release: in English, as the changelog; for every instance, or only those running one of `plugins`. */
export const OperatorStep = z.object({
  text: z.string().min(1).max(2000),
  plugins: z.array(ModuleName).min(1).max(50).optional()
}).strict()
export type OperatorStep = z.infer<typeof OperatorStep>

/**
 * The operator steps of every release (`docs/releases/operator-steps.json`), one entry per version that has any or needs
 * maintenance: `needsMaintenance` marks a breaking release, whose migrations the previous release's code cannot run
 * beside; `shade update` refuses it without `--maintenance` and then runs it under maintenance (decision 0004 point 6).
 */
export const OperatorSteps = z.object({
  releases: z.array(z.object({ version: Version, steps: z.array(OperatorStep).max(100), needsMaintenance: z.literal(true).optional() }).strict()).max(1000)
}).strict()
export type OperatorSteps = z.infer<typeof OperatorSteps>

/** A release file (format 1). */
export const ReleaseFile = z.object({
  format: z.literal(1),
  shade: Version,
  /** Core's migrations in the release, in order: drizzle's journal entry and the README's line on what it changes. */
  migrations: z.array(z.object({
    tag: z.string().regex(/^\d{4}_[a-z0-9_]+$/).max(120),
    when: z.number().int().nonnegative(),
    note: z.string().max(2000)
  }).strict()).max(5000),
  /** The operator steps of this release and every earlier one: the preview keeps those after the running version. */
  steps: OperatorSteps.shape.releases
}).strict()
export type ReleaseFile = z.infer<typeof ReleaseFile>

/** What the admin sends to preview an update: the release file's text, which the service reads (`readReleaseFile`). */
export const PreviewUpdateInput = z.object({ text: z.string().min(1).max(MAX_RELEASE_FILE_BYTES) }).strict()

/** The update preview, as Settings and the console show it. */
export interface UpdatePreview {
  /** The version this instance runs, and the release file's. */
  from: string
  to: string
  /** `newer`: an update; `same`: this version runs already; `older`: going back, which the preview does not cover. */
  direction: 'newer' | 'same' | 'older'
  /** The steps of the releases after `from`, up to `to`, that apply to this instance. */
  steps: { version: string, text: string, plugins: string[] }[]
  /** Core's migrations the database lacks, with what each changes. */
  migrations: { tag: string, note: string }[]
  /** Installed modules that won't run after it, and why (in English, shown as is). */
  plugins: { name: string, version: string, problem: string }[]
  /** Background data migrations not done yet. */
  openDataMigrations: { id: string, version: number, state: string | null }[]
  /** Modules whose `contractAfter` marks are not met. */
  blocking: { plugin: string, version: string, problem: string }[]
  /** True when no module would be left out and nothing blocks. */
  ready: boolean
}

/** A row of the update history, as the Updates card shows it. */
export interface UpgradeView {
  id: string
  shadeFrom: string | null
  shadeTo: string
  /** Modules whose version changed: installed (`from` null), updated, or removed (`to` null). */
  plugins: { name: string, from: string | null, to: string | null }[]
  migrations: { core: string[], modules: Record<string, string[]> }
  /** The backup taken before its migrations, or null. */
  backupId: string | null
  ranBy: string
  ranAt: string
}
