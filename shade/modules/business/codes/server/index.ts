// The front door of codes and signed links for other parts' server code (decision 0002 point 21.8). The module SDK
// exports the modules' part of it; the account API serves links through `viewLink` and `useLink`.
export { issueCode, peekCode, redeemCode, releaseCode } from './codes.ts'
// Where links land is delivery's registry now (RS9e): delivery's frontends register there, and this door's linkUrl asks it.
export { invalidView, issueLink, linkUrl, registerLinkPurpose, useLink, viewLink, type LinkPurpose } from './links.ts'
export { linkPage, linkTheme, type LinkPageForm } from './landing.ts'
export type { ModuleLinks } from './manifest.ts'
