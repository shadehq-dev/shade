// Its entries in the admin's sidebar (DashNavEntry, apps/dash/app/utils/admin-nav.ts).
export default defineDashNav([
  { settings: 'records', order: 10, label: 'app.nav.privacy', icon: 'i-lucide-shield-check', to: '/privacy', requires: 'settings.update', keywords: ['app.search.keywords.privacy'] }
])
