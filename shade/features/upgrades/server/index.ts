/*
 * The updates' front door (decision 0003): the update preview from a release file and the update history (decision
 * 0004 point 6, batch UP1) and the update notice (decision 0001 point 10, batch UP3).
 */
export { buildReleaseFile, migrationNotes, readReleaseFile } from './release-file.ts'
export { planUpdate, previewUpdate, stepsBetween, upgradeState } from './preview.ts'
export { changedPlugins, listUpgradeHistory } from './history.ts'
export { setUpdateFeedSeams, updateNotice } from './notice.ts'
