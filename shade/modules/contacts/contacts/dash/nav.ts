// Its entries in the dash's sidebar (DashNavEntry, apps/dash/app/utils/dash-nav.ts).
export default defineDashNav([
  { section: 'customers', order: 25, label: 'app.nav.contacts', icon: 'i-lucide-contact-round', to: '/contacts', requires: 'private.read', keywords: ['app.search.keywords.contacts'] }
])
