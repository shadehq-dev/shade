/*
 * The plugin SDK, browser-safe part (`@shadestack/plugin-sdk/shared`, decision 0009): what a plugin's `shared/` and
 * `admin/` parts may use from core. Types and input schemas only; the server part re-exports all of it.
 */
// What a plugin's entry panels and settings sections get (decision 0009).
export type { PluginPanelProps, PluginSettingsProps } from '../features/plugin-manager/shared/admin-parts'
// Whether a plugin is trusted or untrusted (decision 0007); a plugin asks about what it may do through `hasCapability`.
export type { PluginTrustLevel } from '../kernel/plugins/trust'
// A node tree, as the website plugin keeps one in a json field (decision 0014).
export type { NodeTree, TreeNode } from '@shadestack/tree'
export { Id, ListQuery, Timestamp, type Paginated } from '../kernel/common'
export { ConsentText, GivenConsent } from '../features/consent/shared/consent'
export type { DataItem, ItemField } from '../features/data/shared/sources'
export { defineCollection, type CollectionAction } from '../features/entries/shared'
export { ImageValue, RichTextValue } from '../fields'
// The read API's shapes SHADE's renderers read, and the canvas protocol's messages (decisions 0013, 0021): a plugin
// that keeps a website gives them, its editor speaks the protocol.
export { FooterContent, NavigationContent, NavigationItem, PublishedComponent, PublishedLayout, PublishedMedia, PublishedPage, PublishedPageSummary, PublishedPart, PublishedSiteData } from '../features/publishing/shared'
export { CANVAS_PROTOCOL_VERSION, CanvasOperation, CanvasRenderBody, CanvasToEditorMessage, EditorToCanvasMessage, PreviewLink, PreviewTokenPayload, type BridgePayload } from '../features/preview/shared'
export { DEFAULT_THEME, ThemeTokens, WebFont } from '../features/settings/shared/theme'
export { settingsIn, type SiteSettings } from '../features/settings/shared/settings'
export type { DataSourceInfo } from '../features/data/shared/sources'
export { bindableValues, fieldExpressionType, fieldsExpressionType, SITE_EXPRESSION_TYPE, sourceItemType, sourceItemValue, VISITOR_EXPRESSION_TYPE } from '../features/data/shared/types'
export { RedirectPath, RedirectTarget } from '../features/paths/shared'
export { fontFacesCss, themeToCss, themeToCssVariables } from '../features/settings/shared/theme'
export { getCollection, LinkValue, toTranslation, type CollectionConfig } from '../features/entries/shared'
// A plugin's settings' values, by kind (`getPluginSettings<InferSettings<typeof SETTINGS_FIELDS>>(ctx, name)`), and
// what a field is (`const SETTINGS_FIELDS = [...] as const satisfies readonly FieldDescriptor[]`), and a json field's typed value
// (`valueType: jsonValueType<Layout>('Layout', '../shared/layout')`).
export type { InferSettings } from '../features/entries/shared/infer'
export { jsonValueType, type FieldDescriptor, type JsonValueType } from '../fields'
export { Slug } from '../kernel/common'
export { Payment, PaymentStatus } from '../features/payments/shared/payments'
export { Calendar, CalendarSettings, type TimeSlot } from '../features/calendars/shared/calendars'
/** The permission names. A plugin adds its own: `declare module '@shadestack/plugin-sdk/shared' { interface ActionRegistry { 'my-plugin.read': true } }`. */export type { ActionRegistry } from '../kernel/actions'
