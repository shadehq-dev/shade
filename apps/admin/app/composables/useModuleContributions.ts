import type { Component } from 'vue'
import type { CollectionConfig } from '@shadestack/core/collections'
import type { AdminPartKind, FieldDescriptor, ModulePackageAdmin, ModuleWidgetSize } from '@shadestack/core/schema'
import { parts as devParts } from '#build/shade-dev-plugin-parts.mjs'
import type { ClientModuleCollections, ClientModuleParts, ClientModuleSidebarEntry } from '~~/modules/shade-installed-modules'

/** One module's dashboard widget, entry panel, settings section or entry action or chip, ready to mount inside its error boundary (ModulePart). */
export interface ModulePartItem {
  plugin: string
  kind: AdminPartKind
  id: string
  /** A translation key from the module's texts, or plain text. */
  label: string
  /** The action an editor needs to see it; settings sections need `packages.manage`. */
  requires: string
  /** A widget's default size on the dashboard (decision 0012 point 22); `wide` for the others (`small` for panels and the entry editor's slots). */
  size: ModuleWidgetSize
  /** A widget's: what it shows, the sizes it may take, whether it is in the default layout, its settings' fields. */
  description?: string
  sizes?: ModuleWidgetSize[]
  inDefault?: boolean
  settings?: FieldDescriptor[]
  /** A panel's collections; an entry action's or chip's, empty for every collection with drafts. */
  collections: string[]
  /** Loads its component: a server package's compiled module, or a development module's file. */
  load: () => Promise<Component>
}

/** A server package's compiled module (the admin's host is installed before, useModulePackages). */
const importModule = (url: string) => () => import(/* @vite-ignore */ url).then((module: { default: Component }) => module.default)

/** A development module's part, from the build. */
const devPart = (plugin: string, kind: AdminPartKind, id: string) =>
  devParts[`${plugin}/${kind}/${id}`] ?? (() => Promise.reject(new Error(`No component for ${plugin}/${kind}/${id}`)))

/**
 * What the modules bring to the admin, from both places it comes from (review API 5): server packages, read from the
 * API once signed in (useModulePackages), and development modules, built into the admin (modules/shade-installed-modules.ts). A
 * package replaces the development module of the same name, everything it brings at once: this is the one place that
 * rule is kept. All of it, whether the module is on or not; who sees what is the caller's (`useCan`, the module switch).
 * Untrusted modules' pages are not here: they are read from the API by the layout.
 */
export function useModuleContributions() {
  const packages = useState<ModulePackageAdmin[] | null>(STATE_KEYS.modulePackages, () => null)
  const config = useRuntimeConfig().public
  /** The development modules' items that no package replaces. */
  const fromDevelopment = <T extends { plugin: string }>(items: T[]) => items.filter(item => !packages.value?.some(pkg => pkg.name === item.plugin))

  /** Sidebar entries, each with its module's group (if it names one). */
  const sidebar = computed<ClientModuleSidebarEntry[]>(() => [
    ...fromDevelopment(config.moduleSidebar as ClientModuleSidebarEntry[]),
    ...(packages.value ?? []).flatMap(pkg => pkg.sidebar.map(entry => ({ plugin: pkg.name, group: pkg.sidebarGroup, ...entry })))
  ])

  /** Collections, as their modules define them (labels not yet translated). */
  const collections = computed<CollectionConfig[]>(() => [
    ...fromDevelopment(config.moduleCollections as ClientModuleCollections[]).flatMap(plugin => plugin.collections as CollectionConfig[]),
    ...(packages.value ?? []).flatMap(pkg => pkg.collections as CollectionConfig[])
  ])

  /** Dashboard widgets, entry panels, contact and organisation panels and settings sections. */
  const parts = computed<ModulePartItem[]>(() => [
    ...fromDevelopment(config.moduleParts as ClientModuleParts[]).flatMap(plugin => [
      ...plugin.widgets.map(widget => ({ plugin: plugin.plugin, kind: 'widget' as const, ...widget, collections: [], load: devPart(plugin.plugin, 'widget', widget.id) })),
      ...plugin.panels.map(panel => ({ plugin: plugin.plugin, kind: 'panel' as const, ...panel, size: 'small' as const, load: devPart(plugin.plugin, 'panel', panel.id) })),
      ...plugin.contactPanels.map(panel => ({ plugin: plugin.plugin, kind: 'contact-panel' as const, ...panel, size: 'wide' as const, collections: [], load: devPart(plugin.plugin, 'contact-panel', panel.id) })),
      ...plugin.organisationPanels.map(panel => ({ plugin: plugin.plugin, kind: 'organisation-panel' as const, ...panel, size: 'wide' as const, collections: [], load: devPart(plugin.plugin, 'organisation-panel', panel.id) })),
      ...plugin.settings.map(section => ({ plugin: plugin.plugin, kind: 'settings' as const, ...section, requires: 'packages.manage', size: 'wide' as const, collections: [], load: devPart(plugin.plugin, 'settings', section.id) })),
      ...(plugin.entryActions ?? []).map(slot => ({ plugin: plugin.plugin, kind: 'entry-action' as const, ...slot, label: slot.id, size: 'small' as const, load: devPart(plugin.plugin, 'entry-action', slot.id) })),
      ...(plugin.entryChips ?? []).map(slot => ({ plugin: plugin.plugin, kind: 'entry-chip' as const, ...slot, label: slot.id, size: 'small' as const, load: devPart(plugin.plugin, 'entry-chip', slot.id) }))
    ]),
    ...(packages.value ?? []).flatMap(pkg => [
      ...pkg.widgets.map(({ module, ...widget }) => ({ plugin: pkg.name, kind: 'widget' as const, ...widget, collections: [], load: importModule(module) })),
      ...pkg.panels.map(panel => ({ plugin: pkg.name, kind: 'panel' as const, id: panel.id, label: panel.label, requires: panel.requires, size: 'small' as const, collections: panel.collections, load: importModule(panel.module) })),
      ...pkg.contactPanels.map(panel => ({ plugin: pkg.name, kind: 'contact-panel' as const, id: panel.id, label: panel.label, requires: panel.requires, size: 'wide' as const, collections: [], load: importModule(panel.module) })),
      ...pkg.organisationPanels.map(panel => ({ plugin: pkg.name, kind: 'organisation-panel' as const, id: panel.id, label: panel.label, requires: panel.requires, size: 'wide' as const, collections: [], load: importModule(panel.module) })),
      ...pkg.settings.map(section => ({ plugin: pkg.name, kind: 'settings' as const, id: section.id, label: section.label, requires: 'packages.manage', size: 'wide' as const, collections: [], load: importModule(section.module) })),
      ...(pkg.entryActions ?? []).map(slot => ({ plugin: pkg.name, kind: 'entry-action' as const, id: slot.id, label: slot.id, requires: slot.requires, size: 'small' as const, collections: slot.collections, load: importModule(slot.module) })),
      ...(pkg.entryChips ?? []).map(slot => ({ plugin: pkg.name, kind: 'entry-chip' as const, id: slot.id, label: slot.id, requires: slot.requires, size: 'small' as const, collections: slot.collections, load: importModule(slot.module) }))
    ])
  ])

  /** Buttons on every collection's list, each a link to one of its module's pages (experimental). */
  const listActions = computed(() => [
    ...fromDevelopment(config.moduleParts as ClientModuleParts[]).flatMap(plugin => (plugin.listActions ?? []).map(action => ({ plugin: plugin.plugin, ...action }))),
    ...(packages.value ?? []).flatMap(pkg => pkg.listActions.map(action => ({ plugin: pkg.name, ...action })))
  ])

  /** Columns in core's entry list (E4; experimental): data, not components; core shows their values as badges. */
  const entryColumns = computed(() => [
    ...fromDevelopment(config.moduleParts as ClientModuleParts[]).flatMap(plugin => (plugin.entryColumns ?? []).map(column => ({ plugin: plugin.plugin, ...column }))),
    ...(packages.value ?? []).flatMap(pkg => (pkg.entryColumns ?? []).map(column => ({ plugin: pkg.name, ...column })))
  ])

  /** What waits for the editor, in the Inbox (decision 0012 point 12): data, not components. */
  const inbox = computed(() => [
    ...fromDevelopment(config.moduleParts as ClientModuleParts[]).flatMap(plugin => (plugin.inbox ?? []).map(source => ({ plugin: plugin.plugin, ...source }))),
    ...(packages.value ?? []).flatMap(pkg => (pkg.inbox ?? []).map(source => ({ plugin: pkg.name, ...source })))
  ])

  /** What the admin's search finds in each module (decision 0012 point 12): data, not components. */
  const search = computed(() => [
    ...fromDevelopment(config.moduleParts as ClientModuleParts[]).flatMap(plugin => (plugin.search ?? []).map(source => ({ plugin: plugin.plugin, ...source }))),
    ...(packages.value ?? []).flatMap(pkg => (pkg.search ?? []).map(source => ({ plugin: pkg.name, ...source })))
  ])

  return { packages, sidebar, collections, parts, listActions, entryColumns, inbox, search }
}
