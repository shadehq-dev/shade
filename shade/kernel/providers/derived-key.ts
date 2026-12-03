import { inTransaction, type ServiceContext } from '../context.ts'
import type { DbOrTx } from '../db/index.ts'
import { lockProviderSettings, readProviderSecrets, readProviderSettings, writeProviderSettings } from './settings.ts'
import { kernelData } from '../data/module-data.ts'

/*
 * A key derived once from APP_SECRET through the vault and kept sealed in one `provider_settings` row, for what keeps a
 * keyed hash of something (the codes' secrets, erased people's objections). `rotate-secrets` seals it again with the
 * providers' secrets, so the hashes keep working across a rotation.
 */

const KEY_SECRET = 'hashKey'

interface KeyContext { db: DbOrTx, vault?: ServiceContext['vault'] }

/** What a caller says in its own words when the key cannot be used. */
interface DerivedKeyTexts {
  /** A key is stored that no key of the vault opens. */
  sealed: string
  /** A key is to be made and the context has no vault. */
  noVault: string
}

/** The stored key of `row`, or null when none was made yet. Throws `texts.sealed` when one is stored that no key of the vault opens. */
export async function storedDerivedKey(ctx: KeyContext, row: string, texts: Pick<DerivedKeyTexts, 'sealed'>): Promise<Buffer | null> {
  if (!(await readProviderSettings(kernelData.db(ctx), row)).secrets[KEY_SECRET]) return null
  const opened = (await readProviderSecrets(ctx, row, [KEY_SECRET]))[KEY_SECRET]
  if (!opened) throw new Error(texts.sealed)
  return Buffer.from(opened, 'hex')
}

/** The key of `row`, made under `purpose` and stored the first time (under the row's lock, so two first uses at once make one). */
export async function derivedKey(ctx: ServiceContext, row: string, purpose: string, texts: DerivedKeyTexts): Promise<Buffer> {
  const found = await storedDerivedKey(ctx, row, texts)
  if (found) return found
  if (!ctx.vault) throw new Error(texts.noVault)
  const vault = ctx.vault
  return inTransaction(ctx, async (inTx) => {
    const tx = kernelData.db(inTx)
    await lockProviderSettings(tx, row)
    const again = await storedDerivedKey({ db: tx, vault }, row, texts)
    if (again) return again
    const derived = vault.hash(purpose)
    await writeProviderSettings(tx, ctx, row, {}, { [KEY_SECRET]: derived })
    return Buffer.from(derived, 'hex')
  })
}
