import type { ServiceContext } from '../../../../kernel/context.ts'
import { recordAuditAlone } from '../../../../kernel/events/index.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { compareVersions, satisfiesVersion } from '../../../../kernel/modules/compat.ts'
import { appliedStamps, CORE_MIGRATIONS_TABLE } from '../../../../kernel/upgrades/migrations.ts'
import { upgradePlan, type UpgradeState } from '../../../../kernel/upgrades/plan.ts'
import { dataMigrationRecords } from '../../../../kernel/upgrades/data-migration-runner.ts'
import { installedPackagesForPlan, stagedPackagesForPlan } from '../../../../modules/packages/packages/server/index.ts'
import type { ReleaseFile, UpdatePreview } from '../shared/release.ts'
import { readReleaseFile } from './release-file.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * The update preview (decision 0004 point 6, batch UP1): what moving this instance to a release file's version means,
 * before anything changes. It reads the instance (core's applied migrations, the installed server packages and those
 * staged for a later SHADE, the data migrations' rows) and hands both to the kernel's `upgradePlan`; the operator steps are the release file's for the
 * versions after the running one, up to the target, that apply here. Nothing is stored and nothing runs; the preview is
 * audited (`upgrades.preview`), naming the admin who looked.
 */

/** Where the instance is, for the plan: read from its database. Sandbox packages have no SHADE range and no migrations, so they are not in it. */
export async function upgradeState(ctx: DataContext): Promise<UpgradeState> {
  const [core, modules, dataMigrations] = await Promise.all([appliedStamps(db(ctx), CORE_MIGRATIONS_TABLE), installedPackagesForPlan(ctx), dataMigrationRecords(db(ctx))])
  return { modules, applied: { core: [...core], modules: {} }, dataMigrations }
}

/** The operator steps of the releases after `from`, up to `to`, for every instance or one running a module they name, oldest first. */
export function stepsBetween(file: ReleaseFile, from: string, to: string, installed: ReadonlySet<string>): UpdatePreview['steps'] {
  return file.steps
    .filter(release => compareVersions(release.version, from) > 0 && compareVersions(release.version, to) <= 0)
    .sort((a, b) => compareVersions(a.version, b.version))
    .flatMap(release => release.steps
      .filter(step => !step.modules || step.modules.some(name => installed.has(name)))
      .map(step => ({ version: release.version, text: step.text, modules: step.modules ?? [] })))
}

/**
 * What updating from `current` (SHADE's running version) to the release file's means for the instance in `db`.
 * Infrastructure, with no actor, permission check or audit entry: the console's `update-preview` runs it as the
 * operator; the admin's is `previewUpdate`.
 */
export async function planUpdate(ctx: DataContext, file: ReleaseFile, current: string): Promise<UpdatePreview> {
  const [state, staged] = await Promise.all([upgradeState(ctx), stagedPackagesForPlan(ctx)])
  // The packages staged for a later SHADE replace the installed ones where the target fits them, as its start switches them in (batch UP2).
  const plan = upgradePlan({ shade: file.shade, journal: file.migrations, modules: staged.filter(pkg => satisfiesVersion(file.shade, pkg.shade)) }, state)
  const order = compareVersions(file.shade, current)
  const notes = new Map(file.migrations.map(migration => [migration.tag, migration.note]))
  return {
    from: current,
    to: file.shade,
    direction: order > 0 ? 'newer' : order === 0 ? 'same' : 'older',
    steps: stepsBetween(file, current, file.shade, new Set(state.modules.map(plugin => plugin.name))),
    migrations: plan.migrations.core.map(tag => ({ tag, note: notes.get(tag) ?? '' })),
    modules: plan.modules,
    openDataMigrations: plan.openDataMigrations,
    blocking: plan.blocking,
    ready: plan.ready
  }
}

/**
 * The update preview on Settings, Updates (`planUpdate`) from the text of a release file an admin uploaded, read as
 * untrusted data (`readReleaseFile`) only after the check; audited as `upgrades.preview`. Permission: `upgrades.preview`.
 */
export async function previewUpdate(ctx: ServiceContext, text: string, current: string): Promise<UpdatePreview> {
  assertCan(ctx.actor, 'upgrades.preview')
  const file = readReleaseFile(text)
  const preview = await planUpdate(ctx, file, current)
  await recordAuditAlone(ctx, ctx, {
    action: 'upgrades.preview',
    targetType: 'upgrade',
    targetId: file.shade,
    summary: `Previewed the update from SHADE ${current} to ${file.shade}`,
    meta: { from: current, to: file.shade, migrations: preview.migrations.length, leftOut: preview.modules.map(plugin => plugin.name), ready: preview.ready }
  })
  return preview
}
