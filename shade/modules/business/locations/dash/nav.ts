// Its entries in the dash's sidebar (DashNavEntry, apps/dash/app/utils/dash-nav.ts).
export default defineDashNav([
  { settings: 'business', order: 20, label: 'app.nav.locations', icon: 'i-lucide-map-pin', to: '/locations', requires: 'settings.read', keywords: ['app.search.keywords.locations'] }
])
