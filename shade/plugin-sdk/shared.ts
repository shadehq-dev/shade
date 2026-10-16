/*
 * The plugin SDK, browser-safe part (`@shadecms/shade/plugin/shared`, decision 0031): what a plugin's `shared/` and
 * `admin/` parts may use from core. Types and input schemas only; the server part re-exports all of it.
 */
export { defineBlock } from '../blocks/define'
export { displayValue, itemContext, type BlockComponentProps, type RenderContext } from '../blocks/render'
export type { BlockNode, BlockTree } from '../blocks/types'
export { Id, ListQuery, Timestamp, type Paginated } from '../platform/common'
export { ConsentText, GivenConsent } from '../features/consent/shared/consent'
export type { DataItem, ItemField } from '../features/data/shared/sources'
export { defineCollection, type CollectionAction } from '../features/entries/shared'
export { ImageValue, RichTextValue } from '../features/entries/shared/values'
export { Payment, PaymentStatus } from '../features/payments/shared/payments'
export { Calendar, CalendarSettings, type Slot } from '../features/scheduling/shared/scheduling'
/** The permission names. A plugin adds its own: `declare module '@shadecms/plugin-sdk/shared' { interface ActionRegistry { 'my-plugin.read': true } }`. */export type { ActionRegistry } from '../platform/actions'
