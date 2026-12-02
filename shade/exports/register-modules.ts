/*
 * Tells the kernel which modules exist and which of them have a switch (decision 0003, point 20.5; decision 0019,
 * points 2 and 3), from `exports/modules.ts`, and registers their permissions (`exports/permissions.ts`, decision 0019
 * point 1.3) before any plugin's. Loaded with the manifest parts (`manifest-parts.ts`), so every entry that loads
 * plugins has it.
 */
import { registerModules } from '../kernel/module-switch.ts'
import { registerModulePermissions } from '../kernel/permissions.ts'
import { MODULES } from './modules.ts'
import { MODULE_PERMISSIONS } from './permissions.ts'

registerModules(MODULES)
registerModulePermissions(MODULE_PERMISSIONS)
