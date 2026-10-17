// Publishing's front door for other parts' server code (decision 0048). Grows as parts move off its internals.
// The read model registers the built-in address sources (pages, items) when it loads.
import './public'

// Addresses are the paths part's; through here with every source registered.
export { hasAddresses, languagesOf, pathOf, publicAddresses, registerAddressSource, type AddressSource, type PublicAddress, type PublicLanguages } from '../../paths/server'
export { getPublicPage, listPublicPages } from './public'
export { registerPendingAiChanges } from './reviews'
