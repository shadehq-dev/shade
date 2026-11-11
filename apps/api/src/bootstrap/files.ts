import { createLocalFiles, createS3Files, type FilesDriver } from '@shadestack/core/services'
import type { Config } from '../config.ts'

/** The storage driver the configuration names (local or S3): the runtime's, and a process's worker thread's. */
export function createFilesFor(config: Config): FilesDriver {
  return config.STORAGE_DRIVER === 's3'
    ? createS3Files({
        owner: 'media',
        bucket: config.STORAGE_S3_BUCKET,
        region: config.STORAGE_S3_REGION,
        endpoint: config.STORAGE_S3_ENDPOINT || undefined,
        accessKeyId: config.STORAGE_S3_ACCESS_KEY_ID,
        secretAccessKey: config.STORAGE_S3_SECRET_ACCESS_KEY,
        forcePathStyle: config.STORAGE_S3_FORCE_PATH_STYLE,
        prefix: config.STORAGE_S3_PREFIX || undefined,
        publicBaseUrl: config.storageBaseUrl
      })
    : createLocalFiles({ root: config.STORAGE_LOCAL_ROOT, publicBaseUrl: config.storageBaseUrl })
}
