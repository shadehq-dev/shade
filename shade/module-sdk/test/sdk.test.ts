import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SHADE_VERSION } from '../../kernel/version.ts'
import { SDK_CONTRACT } from '../contract.ts'
import { changelogOf, contractProblems } from '../contract-guards.ts'
import { CHANGELOG_PATH } from '../tools/changelog.ts'
import { actualContractNames } from '../tools/contract-names.ts'
import { sdkEntryFiles } from '../tools/exports.ts'

/*
 * The module SDK is a promise to module authors (decision 0012): its names are listed in contract.json, each
 * with the SHADE version that added it, and change deliberately, never as a side effect of a refactor in core. A new
 * name is added there with `since`; a name is removed or renamed only after a deprecation, at least one minor version
 * later (from 1.0: in a major version). The changelog is written from the contract (`pnpm sdk:changelog`).
 */
describe('the module SDK’s contract (decision 0012)', () => {
  // TypeScript reads every entry point, with core behind it: slower than the 5 seconds a test gets by default.
  it('is kept: every name the SDK, the manifest and the admin host offer is listed, and none went without a deprecation', () => {
    expect(contractProblems(SDK_CONTRACT, actualContractNames(), SHADE_VERSION)).toEqual([])
  }, 60_000)

  it('offers exactly the entry points the contract lists: package.json’s exports are what modules import', () => {
    const promised = Object.entries(SDK_CONTRACT.entries).filter(([entry, names]) => entry.startsWith('@shadestack/module-sdk/') && Object.values(names).some(name => !name.removed)).map(([entry]) => entry)
    expect(Object.keys(sdkEntryFiles()).sort()).toEqual(promised.sort())
  })

  it('exports at runtime exactly the values the contract lists for each entry point', async () => {
    const values = (entry: string) => Object.entries(SDK_CONTRACT.entries[entry]!).filter(([, name]) => name.kind === 'value' && !name.removed).map(([name]) => name).sort()
    expect(Object.keys(await import('../shared.ts')).sort()).toEqual(values('@shadestack/module-sdk/shared'))
    expect(Object.keys(await import('../server.ts')).sort()).toEqual(values('@shadestack/module-sdk/server'))
    expect(Object.keys(await import('../testing.ts')).sort()).toEqual(values('@shadestack/module-sdk/testing'))
    expect(Object.keys(await import('../contract.ts')).sort()).toEqual(values('@shadestack/module-sdk/contract'))
  }, 30_000)

  it('marks as experimental exactly the manifest parts, exports and admin patterns decision 0012 points 6 and 16 name', () => {
    const experimental = Object.entries(SDK_CONTRACT.entries).flatMap(([entry, names]) => Object.entries(names).filter(([, name]) => name.experimental).map(([name]) => `${entry}: ${name}`))
    expect(experimental.sort()).toEqual([...['BuildHookBurst', 'BuildHookResult', 'BulkSubscriptionRef', 'CsvSyntaxError', 'DeliveryTable', 'EntriesCondition', 'EventPayload', 'EventPayloads', 'EventPrincipal', 'EventSubject', 'hasPublicAddress', 'ImportBulkSubscribersInput', 'ImportBulkSubscribersResult', 'NotificationMethodChoice', 'OAuthAccount', 'ModuleEventDeclaration', 'ModuleEventHandlers', 'ModuleEventListener', 'ModuleOAuthProvider', 'ModuleMcpToolSpec', 'ModuleSubscription', 'PublishedSummary', 'PublishedSummaryPage', 'RequestBulkSubscriptionInput', 'RequestBulkSubscriptionResult', 'SendBulkEmailInput', 'SendBulkEmailResult', 'ShadeEvent', 'UnsubscribeBulkInput', 'chooseNotificationMethods', 'conditionsOf', 'confirmBulkSubscription', 'confirmContact', 'contactConfirmed', 'contactEmail', 'contactReference', 'csvCell', 'defineMcpTool', 'emit', 'findOrAddContact', 'findVisitorSocket', 'importBulkSubscribers', 'listPublishedSummaries', 'notifyChoices', 'oauthAccessToken', 'oauthAccounts', 'oauthFetch', 'ownedByContact', 'ownedByOrganisation', 'organisationReference', 'organisationsOf', 'accountsWithRole', 'parseCsv', 'previewLinkFor', 'requestBulkSubscription', 'scrub', 'sendBulkEmail', 'settleDelivery', 'siteUrl', 'callBuildHook', 'listBuildHooks', 'reportBuildHooks', 'unsubscribeBulk', 'accountApiUrl', 'issueLink', 'issueCode', 'peekCode', 'redeemCode', 'releaseCode', 'PeekedCode', 'IssueCodeInput', 'IssueTypedCodeInput', 'RedeemCodeInput', 'RedeemedCode', 'ReleaseCodeInput', 'LinkView', 'LinkChoice', 'LinkPurpose', 'ModuleLinks', 'ModuleAlertRule', 'ModuleCall', 'ModuleCallHandler', 'ModuleCaller', 'ModuleProvides', 'ModuleRefusal', 'callModule', 'defineModuleCalls', 'providerUrl', 'recordModuleRefusal', 'moduleSocket', 'ModuleWebSocket', 'ModuleWebSocketOptions'].map(name => `@shadestack/module-sdk/server: ${name}`), ...['checkEntryWrite', 'entryTitle', 'fieldFromText', 'fieldToText', 'findEntriesBySlug', 'getEntryText', 'roomForEntries', 'mediaIdsByFilename', 'svgToPng', 'actAsTeamMember', 'endMemberRun', 'startMemberRun', 'teamMemberNames', 'QueueHandBack', 'ModuleListAction'].map(name => `@shadestack/module-sdk/server: ${name}`), ...['openLink', 'followLink'].map(name => `@shadestack/module-sdk/testing: ${name}`), ...['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ModuleContactPanelProps`), ...['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ModuleOrganisationPanelProps`), ...['ModuleCallContract', 'ModuleCallSpec'].flatMap(name => ['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ${name}`)), ...['AllocateOptions', 'Money', 'Rounding', 'addMoney', 'allocateMoney', 'compareMoney', 'currencyDigits', 'formatMoney', 'isMoney', 'isZeroMoney', 'money', 'multiplyMoney', 'negateMoney', 'netOfGross', 'parseMoney', 'rateTenths', 'scaleMoney', 'subtractMoney', 'sumMoney', 'vatInGross', 'vatOnNet'].flatMap(name => ['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ${name}`)), ...['BuildHookDelivery', 'BuildHookStatus', 'BuildReportStatus', 'ReportBuildHookInput', 'slugify'].flatMap(name => ['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ${name}`)), ...['AcceptTermsInput', 'Lifecycle', 'LifecycleMove', 'LifecycleTable', 'TermsAcceptance', 'acceptTerms', 'defineLifecycle', 'termsVersion'].map(name => `@shadestack/module-sdk/server: ${name}`), ...['OfferedTerms', 'WITHDRAWAL_KINDS', 'WithdrawalKind', 'WithdrawalRight', 'acceptedText', 'withdrawalRight', 'withdrawalUntil'].flatMap(name => ['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ${name}`)), ...['FiscalRecordFile', 'IssueFiscalRecordInput', 'IssuedFiscalRecord', 'fiscalRecordFile', 'fiscalRecordReference', 'issueFiscalRecord'].map(name => `@shadestack/module-sdk/server: ${name}`), ...['EU_VAT_RATES', 'EU_VAT_RATES_AS_OF', 'VAT_CATEGORIES', 'VAT_KINDS', 'VatCategory', 'VatKind', 'VatLine', 'VatRateTable', 'chargedRate', 'formatVatRate', 'isExport', 'isReverseCharge', 'isVatNumberOf', 'normalizeVatNumber', 'toVatCategory', 'totalVat', 'vatBreakdown'].flatMap(name => ['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ${name}`)), ...['EVIDENCE_KINDS', 'EvidenceKind', 'EvidenceVerdict', 'LocationEvidence', 'VAT_NUMBER_CHECKS', 'VatNumberCheck', 'VatNumberCheckedBy', 'customerCountry'].flatMap(name => ['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ${name}`)), ...['TaxSale', 'TaxSalesSource', 'checkVatNumber', 'countryOfIp', 'ipCountriesMonth', 'vatRatesAt'].map(name => `@shadestack/module-sdk/server: ${name}`), ...['IpCountryData', 'packIpCountries', 'stubIpCountries', 'stubVies'].map(name => `@shadestack/module-sdk/testing: ${name}`), ...['COUNTRIES', 'Country', 'EU_COUNTRIES', 'EuCountry', 'FormattedAddressInput', 'Location', 'PostalAddress', 'checkPostcode', 'countryName', 'formatAddress', 'isCountry', 'isEuCountry', 'isPostcodeOf', 'normalizePostcode'].flatMap(name => ['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ${name}`)), ...['CountOptions', 'HeldRange', 'Hold', 'HoldInput', 'HoldStatus', 'TimeRange', 'confirmHold', 'extendGroup', 'groupHolds', 'heldCount', 'heldCounts', 'heldRanges', 'hold', 'holdsTopic', 'peakHeld', 'releaseGroup', 'releaseHold'].map(name => `@shadestack/module-sdk/server: ${name}`), ...['acceptOffer', 'Claim', 'claim', 'ClaimInput', 'ClaimStatus', 'deleteTimeRules', 'ensureTimeRules', 'findTimeRules', 'groupClaims', 'Offer', 'offerNext', 'OfferOptions', 'saveTimeRules', 'SaveTimeRulesInput', 'TimeRulesRecord', 'withdrawClaim'].map(name => `@shadestack/module-sdk/server: ${name}`), ...['appliesOn', 'closedRules', 'isOpen', 'MAX_INTERVAL_DAYS', 'OpeningPeriod', 'OpenInterval', 'openIntervals', 'periodsOn', 'Recurrence', 'RECURRENCES', 'TimeException', 'TimeRules', 'TimeRulesInput', 'withoutPast'].flatMap(name => ['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ${name}`)), ...['NextNumberOptions', 'TakenNumber', 'mainLocation', 'nextNumber'].map(name => `@shadestack/module-sdk/server: ${name}`), ...['Messages', 'VisitorKeyOptions', 'isBot', 'messages', 'textsIn', 'visitorKey'].map(name => `@shadestack/module-sdk/server: ${name}`), ...['setModuleLocales'].map(name => `@shadestack/module-sdk/testing: ${name}`), ...['ChannelMessage', 'sendChannelMessage'].map(name => `@shadestack/module-sdk/server: ${name}`), ...['createChannel', 'setChannelSeams'].map(name => `@shadestack/module-sdk/testing: ${name}`), ...['DateRangeOptions', 'formatDateRange', 'formattingLocale', 'pickLanguage', 'primaryLanguage'].flatMap(name => ['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ${name}`)), ...['alerts', 'consent', 'contractAfter', 'dataMigrations', 'emits', 'export', 'links', 'oauth', 'on', 'processes', 'provides', 'requires', 'sandbox', 'searchText', 'shares', 'taxSales'].map(part => `manifest: ${part}`), ...['AlertBanner', 'BarChart', 'ConnectionCard', 'CopyField', 'DataTable', 'EntityForm', 'EntityList', 'ModuleEntrySlots', 'RankList', 'SettingRow', 'StatCard', 'StatRow'].map(name => `admin host components: ${name}`), ...['KeptVersions', 'ModuleEntryColumn', 'ModuleEntryColumnValues', 'ModuleEntrySlot', 'PreviewSet', 'PreviewSetItem', 'PreviewSets', 'PublishManyItem', 'PublishManyOptions', 'assertMayChangeEntry', 'createSetPreview', 'listSetPreviewShares', 'lockLatestVersion', 'publishMany', 'revokePreviewShare'].map(name => `@shadestack/module-sdk/server: ${name}`), ...['shared', 'server', 'site'].map(entry => `@shadestack/module-sdk/${entry}: ModuleEntrySlotProps`), ...['keptVersions', 'previewSets'].map(part => `manifest: ${part}`)].sort())
  })

  it('has a changelog that says what the contract says', () => {
    expect(readFileSync(CHANGELOG_PATH, 'utf8').replace(/\r\n/g, '\n')).toBe(changelogOf(SDK_CONTRACT))
  })
})

describe('core’s fixture modules, written like any plugin', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  const modulesDir = join(root, 'test', 'testing', 'fixtures', 'modules')
  const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'migrations' ? [] : sources(path)
    return /\.(ts|vue|astro)$/.test(entry.name) ? [path] : []
  })

  it('reach core only through the SDK (tests also through the public core entry)', () => {
    const outside: string[] = []
    for (const dir of readdirSync(modulesDir, { withFileTypes: true }).filter(entry => entry.isDirectory())) {
      const moduleRoot = join(modulesDir, dir.name)
      for (const file of sources(moduleRoot)) {
        const allowed = file.endsWith('.test.ts') ? ['module-sdk', join('exports', 'core.ts')] : ['module-sdk']
        for (const [, specifier] of readFileSync(file, 'utf8').matchAll(/\b(?:from|import)\s+['"](\.[^'"]+)['"]/g)) {
          const target = resolve(dirname(file), specifier!)
          if (target.startsWith(moduleRoot + sep)) continue
          const inShade = relative(root, target)
          if (!allowed.some(prefix => inShade === prefix || inShade.startsWith(prefix + sep) || `${inShade}.ts` === prefix)) {
            outside.push(`${relative(root, file)} → ${specifier}`)
          }
        }
      }
    }
    expect(outside).toEqual([])
  })
})
