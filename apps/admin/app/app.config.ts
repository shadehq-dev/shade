// SHADE's component overrides, generated from shade-brand/tokens.json with the colours in assets/css/shade-theme.css;
// the docs site has the same copy. What is the admin's own is added here.
import { shadeUi } from './shade-theme.app-config.ts'

export default defineAppConfig({
  ui: {
    ...shadeUi,
    // Filters wrap onto a second line on narrow screens instead of scrolling out of sight (frontend plan step 7).
    dashboardToolbar: { slots: { root: 'flex-wrap py-1.5', left: 'flex-wrap', right: 'flex-wrap' } },
    // Section labels (the sidebar's Inbox and Content, the settings area's groups) as muted headings a step above the
    // groups and links under them, not bold text that competes with them (dashboard polish, 2026-11-14), in the brand's
    // label style: mono, uppercase, spaced (tokens version 3).
    // On a phone a panel is as tall as the room above the bottom bar, not the whole screen, so nothing ends under it.
    dashboardPanel: { slots: { root: 'max-sm:min-h-0' } },
    navigationMenu: { slots: { label: 'font-mono uppercase tracking-[0.06em] text-xs/5 font-medium text-muted pt-4 first:pt-1.5' } }
  }
})
