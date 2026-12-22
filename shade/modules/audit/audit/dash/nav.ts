// Its entries in the dash's sidebar (DashNavEntry, apps/dash/app/utils/dash-nav.ts).
export default defineDashNav([
  { settings: 'records', order: 20, label: 'app.nav.audit', icon: 'i-lucide-scroll-text', to: '/audit', requires: 'audit.read', keywords: ['app.search.keywords.audit'] }
])
