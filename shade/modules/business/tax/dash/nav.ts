// Its entries in the admin's sidebar (DashNavEntry, apps/dash/app/utils/admin-nav.ts).
export default defineDashNav([
  { settings: 'business', order: 30, label: 'app.nav.vatRates', icon: 'i-lucide-percent', to: '/vat-rates', requires: 'settings.read', keywords: ['app.search.keywords.vatRates'] }
])
