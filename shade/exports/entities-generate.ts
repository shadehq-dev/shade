/*
 * `@shadestack/core/entities/generate`: what the entity table generators need to turn entity declarations into
 * Drizzle tables — `pnpm db:entities` for core's modules and `shade-module entities` for a module's. Exactly the
 * names something outside core imports through this entry point. Collections generate through
 * `./collections/generate` as they always did (byte-identical), from the same `planEntity`.
 */
export { contentEntity } from '../modules/content/entries/shared/define.ts'
export { planCollection, planEntity, type CollectionPlan, type EntityPlan } from '../modules/content/entries/shared/plan.ts'
export { renderEntityTables, type RenderEntityOptions } from '../modules/content/entries/server/generate/render-entities.ts'
