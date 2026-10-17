// The paths part's front door for other parts' server code (decision 0048): where entries live on the site.
// The address sources (pages, items) register from publishing's read model: ask publishing's front door for
// `publicAddresses` when every source must be there.
export { hasAddresses, languagesOf, pathOf, publicAddresses, registerAddressSource, type AddressSource, type PublicAddress, type PublicLanguages } from './addresses'
export { itemPathsOf, itemTemplates, type ItemTemplate } from './items'
