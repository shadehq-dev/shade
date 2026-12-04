/**
 * What can never hold an action, whatever its grants say (decision 0010 point 4). Every action is declared with its
 * classes: a module's in its declaration (`defineModulePermissions`, `kernel/module.ts`), the kernel's below, a
 * collection's from its verb and its definition, a module's in `permissions.actions`. Which principal may hold which
 * class is `CEILINGS` (`permissions.ts`).
 * - `admin`: only the admin role (and core's own work, within its fixed set): never a custom or module role, the editor
 *   or AI role, a module or a program.
 * - `in-person`: a team member who signed in, never a token.
 * - `reauth`: every use signs in again first (`confirmIdentity`), so never a token, a module or a program.
 * - `never-module`: never a module's own actor or a program.
 * - `never-ai`: never an AI team member or MCP.
 */
export const ACTION_CLASSES = ['admin', 'in-person', 'reauth', 'never-package', 'never-ai'] as const
export type ActionClass = (typeof ACTION_CLASSES)[number]

/**
 * The kernel's own actions, with their classes (decision 0019 point 1.3): every other action of SHADE itself is a
 * module's, declared in that module's `shared/permissions.ts` and gathered in `shade/exports/permissions.ts`.
 * - `modules.manage`: switch the switchable modules on and off (decision 0003 point 20.5). Admins only, never a custom
 *   role's, a module's or MCP's.
 */
export const KERNEL_ACTIONS = {
  'modules.manage': ['admin']
} as const satisfies Readonly<Record<string, readonly ActionClass[]>>

export type KernelAction = keyof typeof KERNEL_ACTIONS

/**
 * Registry of every action name: the kernel's here, the modules' from their declarations (`shade/exports/permissions.ts`
 * widens it), and modules' by declaration merging, next to the runtime registration in their manifest
 * (`permissions.actions`):
 *
 * ```ts
 * declare module '@shadestack/core/schema' {
 *   interface ActionRegistry {
 *     'appointments.read': true
 *   }
 * }
 * ```
 *
 * `can(actor, 'appointments.raed')` then fails to compile anywhere the module is imported.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ActionRegistry extends Record<KernelAction, true> {}

/** Any registered action name (the kernel's, the modules' and augmented module actions). */
export type Action = keyof ActionRegistry & string

/** Module action names are namespaced: `<module-name>.<resource>.<verb>`. */
export type ModuleActionName<N extends string = string> = `${N}.${string}`
