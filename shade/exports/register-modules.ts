/*
 * Tells the kernel which modules exist and which of them have a switch (decision 0003, point 20.5; decision 0019,
 * points 2 and 3), from `exports/modules.ts`. Loaded with the manifest parts (`manifest-parts.ts`), so every entry that
 * loads plugins has it.
 */
import { registerModules } from '../kernel/module-switch.ts'
import { MODULES } from './modules.ts'

registerModules(MODULES)
