import { audited, registerAlertRule } from '../../errors/server/index.ts'

// The alert rule about user roles (decision 0019; review foundation 9): read from the users' audit entries.

// A user given a role that lets its members give roles (decision 0011), as an admin role change is above.
registerAlertRule({
  name: 'user-roles',
  mode: 'checked',
  title: { en: 'A user given a role that gives roles', nl: 'Een gebruiker kreeg een rol die rollen geeft' },
  help: {
    en: 'A user was given a user role whose members may give roles themselves (such as a manager), by an admin or by another user.',
    nl: 'Een gebruiker kreeg een gebruikersrol waarvan de leden zelf rollen mogen geven (zoals een manager), van een beheerder of van een andere gebruiker.'
  },
  check: audited({ all: [{ action: 'users.roles' }, { meta: ['change'], equals: 'give' }, { meta: ['givesRoles'], equals: true }] })
})
