// SHADE's component overrides, generated from shade-brand/tokens.json with the colours in assets/css/shade-theme.css;
// the docs site has the same copy. What is the admin's own is added here.
import { shadeUi } from './shade-theme.app-config.ts'

export default defineAppConfig({
  ui: {
    ...shadeUi,
    // Filters wrap onto a second line on narrow screens instead of scrolling out of sight.
    dashboardToolbar: { slots: { root: 'flex-wrap py-1.5', left: 'flex-wrap', right: 'flex-wrap' } },
    // On a phone a panel is as tall as the room above the bottom bar, not the whole screen, so nothing ends under it.
    // The screen is a sheet inside the window (the layout's `main`), so a panel is as tall as the sheet, not the screen.
    dashboardPanel: { slots: { root: 'min-h-0' } },
    // Section labels (the sidebar's Inbox and Content, the settings area's groups) as muted headings a step above the
    // groups and links under them, not bold text that competes with them, in the brand's label style: mono, uppercase,
    // spaced (tokens version 3).
    navigationMenu: {
      slots: { label: 'font-mono uppercase tracking-[0.06em] text-xs/5 font-medium text-muted pt-4 first:pt-1.5' },
      compoundVariants: [
        // The sidebar sits on the ground (from `lg` up; the phone's menu is a white panel): the current section is a white
        // pill with a faint shadow, and a row under the pointer is a soft tint instead of the card colour.
        {
          orientation: 'vertical',
          active: false,
          class: { link: 'lg:hover:before:bg-black/5 lg:dark:hover:before:bg-white/5' }
        },
        {
          orientation: 'vertical',
          active: true,
          class: {
            link: 'lg:before:bg-white lg:before:shadow-[0_1px_2px_rgb(0_0_0/0.08)] lg:dark:before:bg-[#232323]',
            childLink: 'lg:before:bg-white lg:before:shadow-[0_1px_2px_rgb(0_0_0/0.08)] lg:dark:before:bg-[#232323]'
          }
        },
        // In the rail the icons are centred and the count sits on the icon's corner, not beside a label that is not there.
        {
          orientation: 'vertical',
          collapsed: true,
          class: {
            link: 'justify-center',
            // The name stays for screen readers (the rail's tooltip is only for the pointer and the eye).
            linkLabel: 'absolute inline size-px overflow-hidden [clip-path:inset(50%)]',
            linkTrailing: 'absolute end-0.5 top-0 ms-0 flex',
            linkTrailingBadge: 'h-4 min-w-4 justify-center bg-default px-1 text-[10px]/4',
            linkTrailingIcon: 'hidden'
          }
        }
      ]
    }
  }
})
