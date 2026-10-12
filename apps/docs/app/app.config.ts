// Nuxt UI's "Mono" theme preset, as in the admin (apps/admin/app/app.config.ts); the colours are in app.css.
const subtle = { defaultVariants: { variant: 'subtle' as const } }

export default defineAppConfig({
  seo: {
    title: 'SHADE docs',
    titleTemplate: '%s · SHADE docs'
  },
  header: {
    title: 'SHADE docs'
  },
  // The top-level folders of docs/ (Getting started, Guide, Developers, Project) as tabs under the header.
  navigation: {
    sub: 'header'
  },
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
