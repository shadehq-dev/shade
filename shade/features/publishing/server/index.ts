// Publishing's front door for other parts' server code (decision 0048). Grows as parts move off its internals.
// The read model registers the built-in address sources (pages, items) when it loads.
import './public'

export { hasAddresses, languagesOf, pathOf, publicAddresses, registerAddressSource, type AddressSource, type Languages, type PublicAddress } from './addresses'
export { getPublicPage, listPublicPages } from './public'
