/**
 * The record entity of core's tests (RS5b), re-exported from core's test entry point so the API's test-only hook
 * (`src/testing/test-entities.ts`, run when SHADE_TEST_ENTITIES is set — the browser tests' servers set it) registers
 * the same `test-entities.widgets` the unit tests use. The API's sources never import `@shadestack/core/testing`
 * themselves; this file is in `test/`, where it is allowed.
 */
export { CREATE_WIDGETS_TABLE, widgetsEntity, widgetsTable } from '@shadestack/core/testing'
