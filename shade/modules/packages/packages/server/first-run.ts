import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { inTransaction, withDb, type ServiceContext } from '../../../../kernel/context.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { conflict, parseInput } from '../../../../kernel/errors.ts'
import { log } from '../../../../kernel/log.ts'
import type { OutboundSeams } from '../../../../kernel/outbound.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { readLanguages, updateSettings } from '../../../settings/settings/server/index.ts'
import { BARE_PRESET, PRESET_IDS, type PresetId, type PresetManifest } from '../shared/preset.ts'
import { FIRST_RUN_LANGUAGES, FirstRunChoice, type FirstRunPreset, type FirstRunOverview, type FirstRunResult } from '../shared/first-run.ts'
import { catalogueSourceOf } from './catalogue-fetch.ts'
import { moduleSetupOpen, readModuleCatalogue, type CatalogueConfig } from './catalogue.ts'
import { db } from './data.ts'
import { moduleSetup } from './catalogue.sql.ts'
import { installPreset, type PresetConfig } from './preset.ts'

/*
 * The first run on the owner link (decision 0019 point 5.5, batch RS6d): after the owner is made, the admin's first
 * run sets the site's language first — before any package is fetched or installed (audit A4) — then installs one
 * preset through RS6c's pipeline (the bare preset fetches nothing), with the optional sample content (RS6f) and
 * the catalogue's fetch address shown in plain words (decision 0001 point 10). Permission: `packages.manage`; the
 * step is open only while it has not been gone through and no module is installed.
 *
 * `SHADE_PRESET` makes the same choice at the owner's first sign-in, without the screen, never adding sample
 * content: blank means "ask" (the screen), an unknown value stops the start in the config, and on an instance
 * already set up it does nothing. A failed fetch there changes nothing and is logged: the screen asks instead.
 */

/** What the API passes from its configuration. */
export interface FirstRunConfig extends Pick<CatalogueConfig, 'catalogue'>, PresetConfig {
  /** `SHADE_PRESET`, or null when it is blank ("ask"); the config checks it against the preset ids, so it is one. */
  preset: PresetId | null
}

/** Writes the step's "gone through" row (adds only, as `finishModuleSetup`): once. */
async function finishStep(ctx: ServiceContext): Promise<void> {
  await inTransaction(ctx, async (inTx) => {
    await db(inTx).insert(moduleSetup).values({ id: 1, finishedBy: teamMemberIdOf(ctx) }).onConflictDoNothing()
  })
}

/** Sets the site's default language, keeping the other languages; the first thing the first run does (audit A4). */
async function setLanguageFirst(ctx: ServiceContext, language: string): Promise<void> {
  const current = await readLanguages(ctx)
  if (current.default === language) return
  await updateSettings(ctx, { languages: { default: language, others: current.others } })
}

/**
 * What the first run shows (`GET /api/packages/first-run`): every preset — its manifest, or "coming" when the
 * catalogue ships no such one (shop and bookings until RS8), the bare one always — the catalogue's fetch address in
 * plain words, `SHADE_PRESET` when set, and the languages the owner may choose. Null when the step is not open.
 * Permission: `packages.manage`.
 */
export async function firstRunOverview(ctx: ServiceContext, config: FirstRunConfig, seams?: OutboundSeams): Promise<FirstRunOverview | null> {
  assertCan(ctx.actor, 'packages.manage')
  if (!await moduleSetupOpen(ctx)) return null
  const catalogue = await readModuleCatalogue(ctx, config, seams)
  const shipped = new Set<string>((catalogue?.presets ?? []).map(preset => preset.id))
  const presets: FirstRunPreset[] = PRESET_IDS.map(id => ({
    id,
    manifest: catalogue?.presets.find(preset => preset.id === id) ?? null,
    bare: id === BARE_PRESET
  }))
  // Shop and bookings ship no manifest yet (RS8): the screen marks them "coming".
  for (const preset of presets) if (!preset.bare && !shipped.has(preset.id)) preset.manifest = null
  const source = catalogueSourceOf(config.catalogue)
  return {
    presets,
    catalogue: source ? { kind: source.kind, label: source.kind === 'address' ? source.url.origin : source.dir } : null,
    envPreset: config.preset,
    languages: FIRST_RUN_LANGUAGES.map(language => ({ code: language.code, name: language.name }))
  }
}

/**
 * The first run's choice (`POST /api/packages/first-run`): the language set first, then the preset installed
 * through RS6c's pipeline, then the step marked gone through. CONFLICT when the step is no longer open (someone
 * went through it meanwhile). Permission: `packages.manage`.
 */
export async function chooseFirstRun(ctx: ServiceContext, input: unknown, config: FirstRunConfig, options: { seams?: OutboundSeams } = {}): Promise<FirstRunResult> {
  assertCan(ctx.actor, 'packages.manage')
  const { language, preset, sampleContent } = parseInput(FirstRunChoice, input)
  if (!await moduleSetupOpen(ctx)) throw conflict({ key: 'packages.errors.firstRunClosed' }, 'The first run is already done')
  // The language first, before any package (audit A4): the preset's packages read it at install.
  await setLanguageFirst(ctx, language)
  const report = await installPreset(ctx, { preset }, config, options)
  await finishStep(ctx)
  await inTransaction(ctx, async (inTx) => {
    await recordAudit(withDb(ctx, db(inTx)), ctx, {
      action: 'packages.preset',
      targetType: 'package',
      targetId: preset,
      summary: `The first run chose the ${preset} preset in ${language}${sampleContent ? ' with sample content' : ''}: ${report.installed.length ? report.installed.map(item => `${item.name}@${item.version}`).join(', ') : 'no package'}, switched on ${report.switchedOn.join(', ') || 'nothing'}`,
      meta: { firstRun: true, language, sampleContent, preset, installed: report.installed, switchedOn: report.switchedOn }
    })
  })
  return { ...report, language, sampleContent }
}

/**
 * `SHADE_PRESET`: the same choice at the owner's first sign-in, without the screen, never adding sample content.
 * Null (blank) means "ask"; on an instance already set up it does nothing. A preset the catalogue does not ship,
 * or a failed fetch, changes nothing and is logged — the screen asks instead. Returns the pipeline's report when
 * the choice was made, else null.
 */
export async function applyConfiguredPreset(ctx: ServiceContext, config: FirstRunConfig, options: { seams?: OutboundSeams } = {}): Promise<FirstRunResult | null> {
  assertCan(ctx.actor, 'packages.manage')
  if (!config.preset) return null
  if (!await moduleSetupOpen(ctx)) return null
  try {
    const catalogue = await readModuleCatalogue(ctx, config, options.seams)
    const manifest: PresetManifest | undefined = catalogue?.presets.find(preset => preset.id === config.preset)
    if (!manifest) throw new Error(`the catalogue lists no "${config.preset}" preset`)
    await setLanguageFirst(ctx, manifest.language)
    const report = await installPreset(ctx, { preset: config.preset }, config, options)
    await finishStep(ctx)
    await inTransaction(ctx, async (inTx) => {
      await recordAudit(withDb(ctx, db(inTx)), ctx, {
        action: 'packages.preset',
        targetType: 'package',
        targetId: config.preset,
        summary: `SHADE_PRESET=${config.preset} chose the preset at the owner's first sign-in, in ${manifest.language}, with no sample content`,
        meta: { firstRun: true, unattended: true, preset: config.preset, language: manifest.language, installed: report.installed, switchedOn: report.switchedOn }
      })
    })
    return { ...report, language: manifest.language, sampleContent: false }
  } catch (error) {
    // Trust never waits on a fetch (RS6's risk 5): a failed or absent preset changes nothing, and the screen asks.
    log.warn(`SHADE_PRESET=${config.preset} could not be applied at the first sign-in; the first run will ask`, { error })
    return null
  }
}
