import type { ServiceContext } from '../../../../kernel/context.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { inspectModulePackage, installModulePackage, type ModulePackageSummary } from './packages.ts'

/*
 * `shade module install <file>` (batch RS6e, offline): installs one package from a file on the operator's machine —
 * from the mirror's folder or any signed package file — through the same path a manual upload takes
 * (`installModulePackage`): checked against the image's release keys, the operator's keys, the approvals and the
 * revocations, its capabilities recorded, installed in its own transaction. The consent is the console's: the
 * operator chose the file, so every capability is on and every `uses` agreed to, and the audit names the console
 * (`via: 'cli'`). Permission: `packages.manage` (the console acts as an admin).
 */

/**
 * Installs one package file, consenting to everything it asks, as the console. Returns the installed package's
 * summary. Errors as the upload's path does (VALIDATION for a package it refuses, CONFLICT for one that fails its
 * check).
 */
export async function installModulePackageFromFile(ctx: ServiceContext, file: unknown, fileContents: ReadonlyMap<string, Buffer>): Promise<ModulePackageSummary> {
  assertCan(ctx.actor, 'packages.manage')
  const summary = await inspectModulePackage(ctx, file, fileContents)
  return installModulePackage(ctx, file, {
    acceptTrusted: true,
    accepted: {
      capabilities: Object.fromEntries(summary.consent.capabilities.map(item => [item.name, { on: true }])),
      uses: summary.uses
    }
  }, fileContents)
}
