/**
 * Ready-made choices of actions for an automation token, by what the script is for. A preset picks, from the actions
 * the admin may give, the ones that match; it replaces what was picked. Nothing is picked that is not offered.
 */
export interface TokenPreset {
  key: 'siteSeed' | 'build' | 'readOnly'
  matches: (action: string) => boolean
}

const verbOf = (action: string) => action.slice(action.lastIndexOf('.') + 1)
const inArea = (action: string, area: string) => action === area || action.startsWith(`${area}.`)

export const TOKEN_PRESETS: readonly TokenPreset[] = [
  {
    // What a content import does: collections' entries (no deleting), media and the site's settings. A plugin's own parts are added by hand.
    key: 'siteSeed',
    matches: action => ((inArea(action, 'collections') || inArea(action, 'media')) && verbOf(action) !== 'delete')
      || action === 'settings.read' || action === 'settings.update' || action === 'plugins.read'
  },
  { key: 'build', matches: action => action === 'rebuild.read' || action === 'rebuild.trigger' || action === 'build.read' },
  { key: 'readOnly', matches: action => verbOf(action) === 'read' }
]

/** The offered actions a preset picks. */
export function presetActions(preset: TokenPreset, offered: readonly string[]): string[] {
  return offered.filter(action => preset.matches(action))
}
