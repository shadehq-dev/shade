// The paths part's front door for other parts' server code (decision 0048): where entries live on the site. Address
// sources and item paths come from plugins (the `paths` slot, decision 0059); entries' links are resolved here.
import './links'

export { addressTitles, entryPaths, hasAddresses, itemPathsOf, languagesOf, pathOf, publicAddresses, registerAddressSource, type AddressSource, type ItemPaths, type PublicAddress, type PublicLanguages } from './addresses'
export { followPublicPaths, hasPublicAddress, isSitePath, type AddressMove } from './moves'
export { publicPaths } from './paths.sql'
