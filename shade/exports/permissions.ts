/*
 * Every module's permissions (decision 0010, decision 0019 point 1.3), gathered from the browser-safe
 * `shared/permissions.ts` each module declares them in (`defineModulePermissions`, `kernel/module.ts`). The server
 * registers them at start with the modules (`register-modules.ts`), before any module loads; the admin registers them
 * beside the modules' (`apps/admin/app/plugins/module-permissions.ts`), as `@shadestack/core/module-permissions`.
 * Browser-safe: no server code.
 */
import { accountsPermissions } from '../modules/accounts/accounts/shared/permissions.ts'
import { aiPermissions } from '../modules/ai/ai/shared/permissions.ts'
import { auditPermissions } from '../modules/audit/audit/shared/permissions.ts'
import { backupsPermissions } from '../modules/backups/backups/shared/permissions.ts'
import { deliveryPermissions } from '../modules/delivery/content-delivery/shared/permissions.ts'
import { emailPermissions } from '../modules/email/email/shared/permissions.ts'
import { contentPermissions } from '../modules/content/entries/shared/permissions.ts'
import { errorsPermissions } from '../modules/errors/errors/shared/permissions.ts'
import { exportPermissions } from '../features/instance-export/shared/permissions.ts'
import { mediaPermissions } from '../modules/media/media/shared/permissions.ts'
import { modulesPermissions } from '../modules/packages/packages/shared/permissions.ts'
import { privacyPermissions } from '../features/privacy/shared/permissions.ts'
import { programsPermissions } from '../modules/programs/programs/shared/permissions.ts'
import { settingsPermissions } from '../modules/settings/settings/shared/permissions.ts'
import { teamPermissions } from '../modules/team/team/shared/permissions.ts'
import { operationsPermissions } from '../modules/operations/upgrades/shared/permissions.ts'

/** In the order they register: the order the Roles screen lists their actions in. */
export const MODULE_PERMISSIONS = [
  contentPermissions,
  mediaPermissions,
  settingsPermissions,
  privacyPermissions,
  accountsPermissions,
  teamPermissions,
  auditPermissions,
  errorsPermissions,
  deliveryPermissions,
  emailPermissions,
  modulesPermissions,
  operationsPermissions,
  programsPermissions,
  backupsPermissions,
  exportPermissions,
  aiPermissions
] as const

type Declared = (typeof MODULE_PERMISSIONS)[number]
type ActionsOf<D> = D extends { actions: infer A } ? keyof A & string : never
type StepsOf<D> = D extends { steps?: infer S } ? keyof NonNullable<S> & string : never

/** Every action a module declares: a new one fails to compile until its classes are decided in its declaration. */
export type CoreAction = ActionsOf<Declared>

/** Every step a module declares. */
export type CoreStep = StepsOf<Declared>

/** Registers collections' actions as content declares them, beside the modules' (the admin, `module-permissions.ts`). */
export { registerCollectionActions } from '../modules/content/entries/shared/permissions.ts'

declare module '../kernel/actions.ts' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ActionRegistry extends Record<CoreAction | CoreStep, true> {}
}
