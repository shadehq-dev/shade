// Its entries in the admin's sidebar (DashNavEntry, apps/dash/app/utils/admin-nav.ts).
export default defineDashNav([
  { settings: 'connections', order: 30, label: 'app.nav.webhooks', icon: 'i-lucide-webhook', to: '/webhooks', requires: 'packages.manage', keywords: ['app.search.keywords.webhooks'] }
])
