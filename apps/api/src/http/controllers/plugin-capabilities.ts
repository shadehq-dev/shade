import { capabilityStates, setOptionalCapability } from '@shadestack/core/services'
import { SetOptionalCapabilityInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

/*
 * Each plugin's capabilities (routes/api.ts: /api/plugins/capabilities; decision 0008): their states for the Plugins
 * page, and an admin's switch of an optional one. `capabilities` is a reserved plugin name, so this never meets
 * `/api/plugins/<name>/*`, where the plugins' own routes live.
 */

/** A plugin's capabilities, active or skipped with the reason. */
export const show = async (c: Ctx) => c.json(await capabilityStates(c.var.ctx, param(c, 'name')))

/** Switches an optional capability on or off. */
export const update = async (c: Ctx) => c.json(await setOptionalCapability(c.var.ctx, param(c, 'name'), param(c, 'capability'), await body(c, SetOptionalCapabilityInput)))
