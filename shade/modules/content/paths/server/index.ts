// The paths part's front door for other parts' server code (decision 0003): where entries live on the site. Address
// sources and item paths come from modules (the `paths` feature part, decision 0012); entries' links are resolved here.
import './links.ts'

export { addressTitles, entryPaths, hasAddresses, itemPathsOf, languagesOf, pathOf, publicAddresses, registerAddressSource, type AddressSource, type ItemPaths, type PublishedAddress, type PublishedLanguages } from './addresses.ts'
export { followEveryAddress, followPublicPaths, hasPublicAddress, isSitePath, type AddressMove } from './moves.ts'
export { siteUrl, accountApiUrl } from './urls.ts'
