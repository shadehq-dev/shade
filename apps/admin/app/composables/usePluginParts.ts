import type { Component } from 'vue'
import type { Action, AdminPartKind, PluginWidgetSize } from '@shadestack/core/schema'
import { parts as devParts } from '#build/shade-dev-plugin-parts.mjs'
import type { ClientPluginParts } from '~~/modules/shade-plugins'

/** One plugin's dashboard widget, entry panel or settings section, ready to mount inside its error boundary (PluginPart). */
export interface PluginPartItem {
  plugin: string
  kind: AdminPartKind
  id: string
  /** A translation key from the plugin's texts, or plain text. */
  label: string
  /** The action an editor needs to see it; settings sections need `plugins.manage`. */
  requires: string
  size: PluginWidgetSize
  collections: string[]
  /** Loads its component: an installed package's compiled module, or a development plugin's file. */
  load: () => Promise<Component>
}

/** An installed package's compiled module (the admin's host is installed before, usePluginPackages). */
const importModule = (url: string) => () => import(/* @vite-ignore */ url).then((module: { default: Component }) => module.default)

/**
 * The plugins' places in the admin (decision 0009): their dashboard widgets, entry panels and settings sections, from
 * installed packages (the API, usePluginPackages) and development plugins (built in, modules/shade-plugins.ts; a
 * package of the same name replaces its parts). Only what the signed-in editor may see, of plugins that are on:
 * - widgets and panels: the editor may perform their `requires`;
 * - settings sections: plugin configuration, for admins only (`plugins.manage`), whatever the plugin's own actions.
 * Hiding is a convenience: what a part reads or changes goes through the API, with the editor's own rights.
 */
export function usePluginParts() {
  const packages = usePluginPackages().packages
  const enabled = useState<string[] | null>('plugin-switch', () => null)
  const can = useCan()
  const dev = useRuntimeConfig().public.pluginParts as ClientPluginParts[]

  const all = computed<PluginPartItem[]>(() => {
    const installed = (packages.value ?? []).flatMap(pkg => [
      ...pkg.widgets.map(widget => ({ plugin: pkg.name, kind: 'widget' as const, id: widget.id, label: widget.label, requires: widget.requires, size: widget.size, collections: [], load: importModule(widget.module) })),
      ...pkg.panels.map(panel => ({ plugin: pkg.name, kind: 'panel' as const, id: panel.id, label: panel.label, requires: panel.requires, size: 'small' as const, collections: panel.collections, load: importModule(panel.module) })),
      ...pkg.settings.map(section => ({ plugin: pkg.name, kind: 'settings' as const, id: section.id, label: section.label, requires: 'plugins.manage', size: 'large' as const, collections: [], load: importModule(section.module) }))
    ])
    const loader = (plugin: string, kind: AdminPartKind, id: string) => devParts[`${plugin}/${kind}/${id}`] ?? (() => Promise.reject(new Error(`No component for ${plugin}/${kind}/${id}`)))
    const builtIn = dev.filter(plugin => !packages.value?.some(pkg => pkg.name === plugin.plugin)).flatMap(plugin => [
      ...plugin.widgets.map(widget => ({ plugin: plugin.plugin, kind: 'widget' as const, ...widget, collections: [], load: loader(plugin.plugin, 'widget', widget.id) })),
      ...plugin.panels.map(panel => ({ plugin: plugin.plugin, kind: 'panel' as const, ...panel, size: 'small' as const, load: loader(plugin.plugin, 'panel', panel.id) })),
      ...plugin.settings.map(section => ({ plugin: plugin.plugin, kind: 'settings' as const, ...section, requires: 'plugins.manage', size: 'large' as const, collections: [], load: loader(plugin.plugin, 'settings', section.id) }))
    ])
    return [...builtIn, ...installed]
  })

  /** What this editor sees: the plugin is on, and they may perform the part's action. */
  const shown = (kind: AdminPartKind) => computed(() => all.value.filter(part =>
    part.kind === kind && (enabled.value?.includes(part.plugin) ?? false) && can(part.requires as Action) && (kind !== 'settings' || can('plugins.manage'))))

  const widgets = shown('widget')
  const panels = shown('panel')
  const settings = shown('settings')
  return {
    widgets,
    settings,
    /** The panels of one collection's entry editor. */
    panelsFor: (collection: () => string | undefined) => computed(() => panels.value.filter(panel => panel.collections.includes(collection() ?? '')))
  }
}
