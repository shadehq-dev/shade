import type { ServiceContext } from '../../../../kernel/context.ts'
import { requireModuleOfContext } from '../../../../kernel/context.ts'
import { rebuildPortNow } from './rebuild-port.ts'
import { forbidden, unauthorized } from '../../../../kernel/errors.ts'
import { can } from '../../../../kernel/permissions.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'

/*
 * Rebuilds (decision 0012): core's rebuild trigger gathers every request for a rebuild of the frontends into one burst
 * (rebuild-trigger.ts); what a burst rebuilds besides the other frontends' webhooks (decision 0016) is a module's business. A
 * module adds a rebuild target with the manifest's `rebuild` (the website module calls the site's own build hook
 * and keeps its builds), and asks for a rebuild after a change of its own with `requestRebuild`.
 */

/** What one rebuild is for: the reasons of every request gathered into it, and the first editor who asked. */
export interface RebuildBurst {
  reasons: readonly string[]
  requestedById: string | null
}

/**
 * A module's part of a rebuild: called once per burst while the module is on, with a context of the system made for
 * the module (it reads its own settings, a webhook's secret among them). Its errors are reported, never thrown on.
 */
export type RebuildTarget = (ctx: ServiceContext, burst: RebuildBurst) => Promise<void>

const targets = new Map<string, RebuildTarget>()

/** Adds a module's rebuild target (the `rebuild` feature part); registering the module again replaces it. */
export function registerRebuildTarget(plugin: string, run: RebuildTarget): void {
  targets.set(plugin, run)
}

/** Forgets every module's rebuild target (the feature part's reset). */
export function clearRebuildTargets(): void {
  targets.clear()
}

/** The rebuild targets of the modules that are on, in load order. */
export function rebuildTargets(): { plugin: string, run: RebuildTarget }[] {
  return [...targets].filter(([plugin]) => isInstalledModuleOn(plugin)).map(([plugin, run]) => ({ plugin, run }))
}

/** A reason as a rebuild keeps it: one line, at most 200 characters, named after the module that asked. */
const reasonOf = (plugin: string, reason: string) => `${plugin}: ${String(reason).replace(/\s+/g, ' ').trim().slice(0, 200) || 'rebuild'}`

/**
 * Asks for a rebuild of the frontends after a change of the module's own that the sites show (decision 0012;
 * `@shadestack/module-sdk/server`): the theme, a redirect. Gathered with every other request (one rebuild per burst,
 * at most one every two minutes under a steady stream), so it never rebuilds more often than publishing does.
 * - Only from the module's own code, with the context SHADE gave it: the reason the rebuild keeps names the module.
 * - UNAUTHORIZED without an actor. An editor's change may ask; a read token may not, since it changes nothing. The
 *   module's own actor (its schedules, public and user routes) needs `rebuild.request` in the manifest's `uses`, shown on
 *   the consent screen, so a route anyone can call never rebuilds the site unless the module said so. A program's token
 *   (decision 0006 point 2) calling such a route likewise needs `rebuild.request` in its declaration's `uses`.
 */
export function requestRebuild(ctx: ServiceContext, reason: string): void {
  const plugin = requireModuleOfContext(ctx, 'requestRebuild')
  const { actor } = ctx
  if (!actor) throw unauthorized()
  if (actor.role === 'package' || actor.role === 'program' ? !can(actor, 'rebuild.request') : actor.token?.kind === 'read' || actor.token?.kind === 'build') {
    throw forbidden(actor.role === 'package'
      ? `Module "${plugin}" may not ask for a rebuild: rebuild.request is not in the manifest's uses`
      : actor.role === 'program'
        ? `Program "${actor.program ?? ''}" may not ask for a rebuild: rebuild.request is not in its declaration's uses`
        : 'A read token changes nothing, so it asks for no rebuild')
  }
  // RS10f: the kernel's context names no module; the trigger is the port the API registered with the kernel, read
  // through this module's front door (the no-op one while a rebuild target runs, so rebuilds never loop).
  rebuildPortNow(ctx).request(reasonOf(plugin, reason), actor.id)
}
