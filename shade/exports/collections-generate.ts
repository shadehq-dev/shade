/*
 * `@shadestack/core/collections/generate`: what the API's table generator (`pnpm db:entities`, `pnpm db:collections`
 * its old alias) needs to turn collections into Drizzle tables. Exactly the names something outside core imports
 * through this entry point. The entity declaration itself and the entity renderer are `@shadestack/core/entities`
 * and `@shadestack/core/entities/generate`; a collection is planned through `planEntity` like every entity.
 */
export { contentEntity } from '../modules/content/entries/shared/define.ts'
export { collectionPlanOf, planCollection, planEntity, type CollectionPlan, type EntityPlan } from '../modules/content/entries/shared/plan.ts'
export { renderDrizzleSchema } from '../modules/content/entries/server/generate/render.ts'
