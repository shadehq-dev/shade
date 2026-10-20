/*
 * The plugin SDK, browser-safe part (`@shadestack/plugin-sdk/shared`, decision 0031): what a plugin's `shared/` and
 * `admin/` parts may use from core. Types and input schemas only; the server part re-exports all of it.
 */
export { defineBlock } from '../blocks/define'
// What a plugin's entry panels and settings sections get (decision 0056).
export type { PluginPanelProps, PluginSettingsProps } from '../features/plugin-manager/shared/admin-parts'
export { displayValue, itemContext, type BlockComponentProps, type RenderContext } from '../features/rendering/shared'
export type { BlockNode, BlockTree } from '../blocks/types'
// A blocks field's stored value (decision 0058): a node tree whose nodes are blocks; `BlockTree` is its block view.
export type { NodeTree, TreeNode } from '@shadestack/tree'
export { Id, ListQuery, Timestamp, type Paginated } from '../platform/common'
export { ConsentText, GivenConsent } from '../features/consent/shared/consent'
export type { DataItem, ItemField } from '../features/data/shared/sources'
export { defineCollection, type CollectionAction } from '../features/entries/shared'
export { ImageValue, RichTextValue } from '../fields'
export { Payment, PaymentStatus } from '../features/payments/shared/payments'
export { Calendar, CalendarSettings, type Slot } from '../features/scheduling/shared/scheduling'
/** The permission names. A plugin adds its own: `declare module '@shadestack/plugin-sdk/shared' { interface ActionRegistry { 'my-plugin.read': true } }`. */export type { ActionRegistry } from '../platform/actions'
