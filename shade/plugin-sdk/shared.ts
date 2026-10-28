/*
 * The plugin SDK, browser-safe part (`@shadestack/plugin-sdk/shared`, decision 0009): what a plugin's `shared/` and
 * `admin/` parts may use from core. Types and input schemas only; the server part re-exports all of it.
 */
export { defineBlock } from '../blocks/define'
// What a plugin's entry panels and settings sections get (decision 0009).
export type { PluginPanelProps, PluginSettingsProps } from '../features/plugin-manager/shared/admin-parts'
// Whether a plugin is trusted or untrusted (decision 0007); a plugin reads its own only through `hasCapability` (to be built).
export type { PluginTrustLevel } from '../kernel/plugins/trust'
export { displayValue, itemContext, type BlockComponentProps, type RenderContext } from '../features/rendering/shared'
export type { BlockNode, BlockTree } from '../blocks/types'
// A block's id and type as the blocks field takes them, for a plugin's tool inputs (decision 0013).
export { BlockId, BlockType } from '../blocks/types'
// A blocks field's stored value (decision 0014): a node tree whose nodes are blocks; `BlockTree` is its block view.
export type { NodeTree, TreeNode } from '@shadestack/tree'
export { Id, ListQuery, Timestamp, type Paginated } from '../kernel/common'
export { ConsentText, GivenConsent } from '../features/consent/shared/consent'
export type { DataItem, ItemField } from '../features/data/shared/sources'
export { defineCollection, type CollectionAction } from '../features/entries/shared'
export { ImageValue, RichTextValue } from '../fields'
// The read API's shapes SHADE's renderers read, and the preview bridge's messages (decision 0013): a plugin that
// keeps a website gives them, its editor speaks the bridge.
export { FooterContent, NavigationContent, NavigationItem, PreviewLayoutBody, PublishedComponent, PublishedMedia, PublishedPage, PublishedPageSummary, PublishedSiteData } from '../features/publishing/shared'
export { AdminToPreviewMessage, BRIDGE_PROTOCOL_VERSION, CANVAS_PROTOCOL_VERSION, CanvasOperation, CanvasRenderBody, CanvasToEditorMessage, EditorToCanvasMessage, PreviewFragmentBody, PreviewLink, PreviewToAdminMessage, PreviewTokenPayload, type BridgePayload } from '../features/preview/shared'
export { DEFAULT_THEME, ThemeTokens, WebFont } from '../features/settings/shared/theme'
export { settingsIn, type SiteSettings } from '../features/settings/shared/settings'
export type { DataSourceInfo } from '../features/data/shared/sources'
export { bindableValues, fieldExpressionType, fieldsExpressionType, SITE_EXPRESSION_TYPE, sourceItemType, sourceItemValue, VISITOR_EXPRESSION_TYPE } from '../features/data/shared/types'
export { RedirectPath, RedirectTarget } from '../features/paths/shared'
export { fontFacesCss, themeToCss, themeToCssVariables } from '../blocks/theme'
export { bindTemplate } from '../features/rendering/shared'
export { getCollection, LinkValue, toTranslation, type CollectionConfig } from '../features/entries/shared'
export { Slug } from '../kernel/common'
export { Payment, PaymentStatus } from '../features/payments/shared/payments'
export { Calendar, CalendarSettings, type TimeSlot } from '../features/calendars/shared/calendars'
/** The permission names. A plugin adds its own: `declare module '@shadestack/plugin-sdk/shared' { interface ActionRegistry { 'my-plugin.read': true } }`. */export type { ActionRegistry } from '../kernel/actions'
