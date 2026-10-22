import { createLocalStorage, createS3Storage, type StorageDriver } from '@shadestack/core/services'
import type { Config } from '../config'

/** The storage driver the configuration names (local or S3): the runtime's, and a process's worker thread's. */
export function createStorageFor(config: Config): StorageDriver {
  return config.STORAGE_DRIVER === 's3'
    ? createS3Storage({
        bucket: config.STORAGE_S3_BUCKET,
        region: config.STORAGE_S3_REGION,
        endpoint: config.STORAGE_S3_ENDPOINT || undefined,
        accessKeyId: config.STORAGE_S3_ACCESS_KEY_ID,
        secretAccessKey: config.STORAGE_S3_SECRET_ACCESS_KEY,
        forcePathStyle: config.STORAGE_S3_FORCE_PATH_STYLE,
        prefix: config.STORAGE_S3_PREFIX || undefined,
        publicBaseUrl: config.storageBaseUrl
      })
    : createLocalStorage({ root: config.STORAGE_LOCAL_ROOT, publicBaseUrl: config.storageBaseUrl })
}
