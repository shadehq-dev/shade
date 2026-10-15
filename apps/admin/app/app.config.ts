// Nuxt UI's "Mono" theme preset (ui.nuxt.com/theme); the colours themselves are in assets/css/main.css.
// The docs site (shade-docs: app/app.config.ts) uses the same preset.
const subtle = { defaultVariants: { variant: 'subtle' as const } }

export default defineAppConfig({
  ui: {
    colors: {
      neutral: 'neutral'
    },
    input: subtle,
    select: subtle,
    textarea: subtle,
    selectMenu: subtle,
    inputMenu: subtle,
    inputNumber: subtle,
    inputTags: subtle,
    inputDate: subtle,
    inputTime: subtle,
    pinInput: subtle
  }
})
