/**
 * `@shadestack/interactions`: the website editor's interactions (decision 0015, editor plan B5). Framework-free.
 * Interactions live beside the node trees (`@shadestack/tree`) as styles (`@shadestack/styles`) do, keyed by tree id,
 * and name the nodes of their own tree.
 *
 * - **The model** (`model.ts`): a trigger (load, hover, click, in view, scroll progress, or an island's action),
 *   target nodes, keyframes or a timeline of steps, a breakpoint scope and what reduced motion does. Values are typed
 *   as styles' are, never CSS text.
 * - `validateInteractions`: the gate before interactions are stored, against the trees and the styles.
 * - **The page** (`page.ts`): `pageInteractions` (what one page needs, or null so it loads no runtime),
 *   `serializePageInteractions` (its JSON), `interactionNodes` (the nodes a renderer marks), `interactionLookup`
 *   (for `validateTree`'s `interactions`) and `interactionReferences` (what a saved tree no longer has).
 * - **The runtime** (`@shadestack/interactions/runtime`, `runtime.ts`): one small script on the Web Animations API, with
 *   no imports, that a renderer loads only on pages with interactions; `play(id)` is `playInteraction`'s.
 */
export * from './model.ts'
export * from './validate.ts'
export * from './page.ts'
export { EASING_CURVES, ENDLESS_COUNTED_MS, FLASH_PARTS, flashing, flashSteps, FOLD_MS, HIDING, type FlashPart, type Flashing, type FlashStep } from './flashes.ts'
export type {
  BandCondition, Direction, Easing, InteractionErrorCode, PageInteraction, PageInteractions, PageKeyframe, PageStep,
  PageTrigger, ReducedMotion, TriggerName, WidthBand
} from './page-format.ts'
export {
  bandConditions, BLUR_UNITS, computedOffsets, DIRECTIONS, EASING_NAMES, EASINGS, ENDLESS_TRIGGERS, InteractionError, MOTION_EVENT,
  MOTION_STORAGE_KEY, PAGE_VERSION, PAUSE_MOTION_TAG, PLAYABLE_TRIGGERS, RANGES, readPageInteractions, REDUCED_MOTION, ROTATE_UNITS, SELF_STARTED_TRIGGERS, TRANSLATE_UNITS, TRIGGERS
} from './page-format.ts'
