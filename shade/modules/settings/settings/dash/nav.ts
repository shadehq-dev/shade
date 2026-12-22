// Its entries in the dash's sidebar (DashNavEntry, apps/dash/app/utils/dash-nav.ts).
export default defineDashNav([
  { settings: 'business', order: 10, label: 'app.nav.general', icon: 'i-lucide-settings', to: '/settings', requires: 'settings.read', shortcut: 'g-s', keywords: ['app.search.keywords.general'] }
])
