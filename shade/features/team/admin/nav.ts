// Its entries in the admin's sidebar (AdminNavEntry, apps/admin/app/utils/admin-nav.ts).
export default defineAdminNav([
  { settings: 'team', order: 10, label: 'app.nav.team', icon: 'i-lucide-users', to: '/team', requires: 'team.read', orManagesTeam: true, shortcut: 'g-u', keywords: ['app.search.keywords.team'] },
  { settings: 'team', order: 20, label: 'app.nav.roles', icon: 'i-lucide-user-cog', to: '/roles', requires: 'team.manage', keywords: ['app.search.keywords.roles'] },
  { settings: 'team', order: 40, label: 'app.nav.tokens', icon: 'i-lucide-key-round', to: '/tokens', requires: 'tokens.read', keywords: ['app.search.keywords.tokens'] }
])
