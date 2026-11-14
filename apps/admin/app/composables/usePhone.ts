let phone: Ref<boolean> | undefined

/**
 * Whether the admin is as narrow as a phone: below Tailwind's `sm` (40rem), the width at which lists move what their
 * hidden columns held into the cell that stays (utils/list-columns.ts). One media query for the whole admin, made on
 * first use; safe to call while rendering (the admin renders in the browser only, `ssr: false`).
 */
export function usePhone(): Readonly<Ref<boolean>> {
  if (!phone) {
    const query = window.matchMedia('(width < 40rem)')
    const matches = ref(query.matches)
    query.addEventListener('change', (event) => {
      matches.value = event.matches
    })
    phone = matches
  }
  return phone
}
