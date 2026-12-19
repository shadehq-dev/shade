// Its entries in the admin's sidebar (DashNavEntry, apps/dash/app/utils/admin-nav.ts).
export default defineDashNav([
  { settings: 'business', order: 40, label: 'app.nav.email', icon: 'i-lucide-mail', to: '/email', requires: 'settings.update', keywords: ['app.search.keywords.email'] }
])
