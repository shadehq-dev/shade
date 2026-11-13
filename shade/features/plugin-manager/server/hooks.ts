// The hooks this part fires (decision 0004: the part that fires a hook declares it on the kernel's
// `HookPayloads`). Types only; loaded by its service and by `exports/manifest-parts.ts`.

declare module '../../../kernel/hooks' {
  interface HookPayloads {
    /**
     * A plugin was switched on or off (decisions 0007, 0013), after the switch: every plugin that is on then hears it,
     * so the plugin itself only when it was switched on. Switching off: `redirectItemsTo` is
     * where the admin chose to send its item pages while it is off (or null), `itemPaths` their paths, every language
     * counted; the website plugin's redirects follow them, and remove them when it is switched on again.
     */
    onPluginSwitch: { plugin: string, enabled: boolean, redirectItemsTo: string | null, itemPaths: string[] }
    /**
     * A plugin's settings were saved on the Plugins page, after the save: the names of the settings that changed (a
     * secret's name too, never a value). Every plugin that is on hears it; a plugin follows its own (the appointments
     * plugin moves its planned reminders when their hours change).
     */
    onPluginSettings: { plugin: string, changed: string[] }
  }
}

export {}
