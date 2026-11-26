import { createLocation, deleteLocation, listLocations, updateLocation } from '@shadestack/core/services'
import { LocationInput, UpdateLocationInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

/** The Locations screen (routes/api.ts: /api/locations; decision 0002 point 21.3): the places of the business. */
export const index = async (c: Ctx) => c.json(await listLocations(c.var.ctx))
export const store = async (c: Ctx) => c.json(await createLocation(c.var.ctx, await body(c, LocationInput)), 201)
export const update = async (c: Ctx) => c.json(await updateLocation(c.var.ctx, param(c, 'id'), await body(c, UpdateLocationInput)))
export const destroy = async (c: Ctx) => {
  await deleteLocation(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}
