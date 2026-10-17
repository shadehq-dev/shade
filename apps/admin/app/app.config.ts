// Nuxt UI's "Mono" theme preset (ui.nuxt.com/theme); the colours themselves are in assets/css/main.css.
// The docs site (shade-docs: app/app.config.ts) uses the same preset.
const subtle = { defaultVariants: { variant: 'subtle' as const } }
// On the subtle fields' grey, the default placeholder colour is below 4.5:1 (WCAG 1.4.3): a darker one for selects.
const readablePlaceholder = { ...subtle, slots: { placeholder: 'truncate text-toned' } }

export default defineAppConfig({
  ui: {
    colors: {
      neutral: 'neutral'
    },
    input: subtle,
    select: readablePlaceholder,
    textarea: subtle,
    selectMenu: readablePlaceholder,
    inputMenu: subtle,
    inputNumber: subtle,
    inputTags: subtle,
    inputDate: subtle,
    inputTime: subtle,
    pinInput: subtle,
    // Filters wrap onto a second line on narrow screens instead of scrolling out of sight (frontend plan step 7).
    dashboardToolbar: { slots: { root: 'flex-wrap py-1.5', left: 'flex-wrap', right: 'flex-wrap' } },
    // A subtle alert's coloured text on its tinted background is below 4.5:1 (WCAG 1.4.3, e.g. 4:1 for errors): the
    // border and icon keep the colour, the text uses the normal ones (frontend plan step 15).
    alert: { compoundVariants: [{ variant: 'subtle' as const, class: { title: 'text-highlighted', description: 'text-default' } }] }
  }
})
