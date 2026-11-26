/*
 * `@shadestack/core/collections/generate`: what the API's collection generator (`generate:collections`) needs to turn
 * collection configs into Drizzle tables. Exactly the names something outside core imports through this entry point.
 */
export { planCollection } from '../features/entries/shared/plan.ts'
export { renderDrizzleSchema } from '../features/entries/server/generate/render.ts'
