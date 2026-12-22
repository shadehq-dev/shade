// Its entries in the dash's sidebar (DashNavEntry, apps/dash/app/utils/dash-nav.ts).
export default defineDashNav([
  { settings: 'connections', order: 30, label: 'app.nav.webhooks', icon: 'i-lucide-webhook', to: '/webhooks', requires: 'packages.manage', keywords: ['app.search.keywords.webhooks'] }
])
