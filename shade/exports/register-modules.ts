/*
 * Tells the kernel which modules exist and which of them have a switch (decision 0003, point 20.5; decision 0019,
 * points 2 and 3), from `exports/modules.ts`, and registers their permissions (`exports/permissions.ts`, decision 0019
 * point 1.3) before any module's, and core's tables with their owners for row-level security (`row-security.ts`). Loaded with the manifest parts (`manifest-parts.ts`), so every entry that loads
 * modules has it.
 */
import { registerModules } from '../kernel/module-switch.ts'
import { registerModulePermissions } from '../kernel/permissions.ts'
import { registerCoreTables } from '../kernel/upgrades/row-security.ts'
import { MODULES } from './modules.ts'
import { MODULE_PERMISSIONS } from './permissions.ts'
import { coreRowTables } from './row-security.ts'

registerModules(MODULES)
registerModulePermissions(MODULE_PERMISSIONS)
registerCoreTables(coreRowTables())
