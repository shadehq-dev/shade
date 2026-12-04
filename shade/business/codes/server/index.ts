// The front door of codes and signed links for other parts' server code (decision 0002 point 21.8). The module SDK
// exports the modules' part of it; the account API serves links through `viewLink` and `useLink`.
export { issueCode, peekCode, redeemCode, releaseCode } from './codes.ts'
export { invalidView, issueLink, linkUrl, registerLinkLanding, registerLinkPurpose, useLink, viewLink, type LinkLanding, type LinkPurpose } from './links.ts'
export { linkPage, linkTheme, type LinkPageForm } from './landing.ts'
export type { ModuleLinks } from './manifest.ts'
