// Its entries in the dash's sidebar (DashNavEntry, apps/dash/app/utils/dash-nav.ts).
export default defineDashNav([
  { section: 'content', order: 20, label: 'app.nav.media', icon: 'i-lucide-image', to: '/media', requires: 'media.read', shortcut: 'g-m', keywords: ['app.search.keywords.media'] }
])
