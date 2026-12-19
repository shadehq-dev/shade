// Its entries in the admin's sidebar (DashNavEntry, apps/dash/app/utils/admin-nav.ts).
export default defineDashNav([
  { settings: 'business', order: 10, label: 'app.nav.general', icon: 'i-lucide-settings', to: '/settings', requires: 'settings.read', shortcut: 'g-s', keywords: ['app.search.keywords.general'] }
])
