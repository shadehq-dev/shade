/*
 * The plugin SDK, browser-safe part (`@shadestack/plugin-sdk/shared`, decision 0009): what a plugin's `shared/` and
 * `admin/` parts may use from core. Types and input schemas only; the server part re-exports all of it.
 */
// What a plugin's entry panels and settings sections get (decision 0009).
export type { PluginPanelProps, PluginSettingsProps } from '../features/plugin-manager/shared/admin-parts'
// Whether a plugin is trusted or untrusted (decision 0007); a plugin asks about what it may do through `hasCapability`.
export type { PluginTrustLevel } from '../kernel/plugins/trust'
export { Id, ListQuery, Timestamp, type Paginated } from '../kernel/common'
export { ConsentText, GivenConsent } from '../features/consent/shared/consent'
export type { DataItem, ItemField } from '../features/data/shared/sources'
export { defineCollection, type CollectionAction } from '../features/entries/shared'
export { ImageValue, RichTextValue } from '../fields'
// The content API's own shapes (decision 0013; a site's pages, header and footer are the website plugin's, typed in
// `@shadestack/render` and the plugin), and preview links: a plugin that keeps a website adds to the site data.
export { PublishedMedia, PublishedPageSummary, PublishedSiteData } from '../features/publishing/shared'
export { PreviewLink, PreviewTokenPayload } from '../features/preview/shared'
export { settingsIn, type SiteSettings } from '../features/settings/shared/settings'
export type { DataSourceInfo } from '../features/data/shared/sources'
export { RedirectPath, RedirectTarget } from '../features/paths/shared'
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
