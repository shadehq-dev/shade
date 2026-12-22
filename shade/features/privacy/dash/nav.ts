// Its entries in the dash's sidebar (DashNavEntry, apps/dash/app/utils/dash-nav.ts).
export default defineDashNav([
  { settings: 'records', order: 10, label: 'app.nav.privacy', icon: 'i-lucide-shield-check', to: '/privacy', requires: 'settings.update', keywords: ['app.search.keywords.privacy'] }
])
