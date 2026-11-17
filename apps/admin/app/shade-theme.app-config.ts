// Generated from shade-brand/tokens.json by shade-brand/scripts/generate.mjs. Do not edit; change the tokens and regenerate.
// The component overrides the admin and the docs share; the colours are in shade-theme.css. An app spreads `shadeUi`
// into its own app.config's `ui` and adds what is its own.
const subtle = { defaultVariants: { variant: 'subtle' as const } }
// On the subtle fields' grey, the default placeholder colour is below 4.5:1 (WCAG 1.4.3): a darker one for selects.
const readablePlaceholder = { ...subtle, slots: { placeholder: 'truncate text-toned' } }

export const shadeUi = {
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
  // A subtle alert's coloured text on its tinted background is below 4.5:1 (WCAG 1.4.3): the border and icon keep the
  // colour, the text uses the normal ones.
  alert: { compoundVariants: [{ variant: 'subtle' as const, class: { title: 'text-highlighted', description: 'text-default' } }] }
}
