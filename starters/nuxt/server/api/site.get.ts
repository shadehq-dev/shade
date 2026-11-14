/** The site's name and languages from SHADE's settings, for the home page (the token stays on the server). */
export default defineEventHandler(async () => {
  const site = await shade().site()
  const { siteName, languages } = site.settings
  return { siteName, locale: site.locale, languages: [languages.default, ...languages.others] }
})
