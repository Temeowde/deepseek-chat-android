const fs = require('node:fs')

const read = (p) => fs.readFileSync(p, 'utf8')
const write = (p, s) => fs.writeFileSync(p, s, 'utf8')
const ROOT = 'C:/Users/zzzy/Desktop/1121/ds-merged'

// ═══════════════ 1. errors.ts：补齐上传错误分类 + 外部条件可重试 ═══════════════
{
  const p = ROOT + '/web/src/services/api/errors.ts'
  let s = read(p)
  s = s.replace(
    `export type ApiErrorCondition =
  | 'unauthorized'
  | 'insufficientBalance'
  | 'tooLarge'
  | 'rateLimited'
  | 'serverBusy'
  | 'network'
  | 'other'`,
    `export type ApiErrorCondition =
  | 'unauthorized'
  | 'insufficientBalance'
  | 'tooLarge'
  | 'tooSlow'
  | 'rateLimited'
  | 'serverBusy'
  | 'network'
  | 'other'`
  )
  s = s.replace(
    `  if (status === 413) {
    return 'tooLarge'
  }`,
    `  if (status === 408) {
    // 上传过慢 / 服务端受理超时：换网络或重试可能成功
    return 'tooSlow'
  }
  if (status === 413) {
    return 'tooLarge'
  }`
  )
  s = s.replace(
    `export const isRetryableApiError = (error: unknown): boolean => {
  const condition = classifyApiError(error)
  return (
    !(error instanceof ApiError) ||
    condition === 'network' ||
    condition === 'rateLimited' ||
    condition === 'serverBusy'
  )
}`,
    `export const isRetryableApiError = (error: unknown): boolean => {
  const condition = classifyApiError(error)
  if (!(error instanceof ApiError)) {
    return true
  }
  /*
   * 这些都值得给「重试」入口：
   * - network / rateLimited / serverBusy / tooSlow：立刻重试可能好；
   * - unauthorized / insufficientBalance / tooLarge：用户改 Key / 充值 / 换小文件之后
   *   也应该能直接点重试，而不是只能删掉重选（以前这些不给重试，改好了也传不上去）。
   */
  return (
    condition === 'network' ||
    condition === 'rateLimited' ||
    condition === 'serverBusy' ||
    condition === 'tooSlow' ||
    condition === 'unauthorized' ||
    condition === 'insufficientBalance' ||
    condition === 'tooLarge'
  )
}`
  )
  s = s.replace(
    `export type UploadErrorCode = 'fileCountLimit' | 'storageLimit' | 'parseFailed'`,
    `export type UploadErrorCode =
  | 'fileCountLimit'
  | 'storageLimit'
  | 'parseFailed'
  | 'unauthorized'
  | 'insufficientBalance'
  | 'tooSlow'
  | 'tooLarge'
  | 'rateLimited'`
  )
  s = s.replace(
    `export const getUploadErrorInfo = (error: unknown): UploadErrorInfo | null => {
  if (!(error instanceof ApiError) || error.status !== 400) {
    return null
  }`,
    `export const getUploadErrorInfo = (error: unknown): UploadErrorInfo | null => {
  if (!(error instanceof ApiError)) {
    return null
  }
  // 先按状态码给出可直接行动的原因（Key / 余额 / 超时 / 过大 / 限流）
  if (error.status === 401) {
    return { code: 'unauthorized' }
  }
  if (error.status === 402) {
    return { code: 'insufficientBalance' }
  }
  if (error.status === 408) {
    return { code: 'tooSlow' }
  }
  if (error.status === 413) {
    return { code: 'tooLarge' }
  }
  if (error.status === 429) {
    return { code: 'rateLimited' }
  }
  if (error.status !== 400) {
    return null
  }`
  )
  write(p, s)
  console.log('errors.ts ok')
}

// ═══════════════ 2. i18n ═══════════════
{
  const add = (path, entries) => {
    let s = read(path)
    const eol = s.includes('\r\n') ? '\r\n' : '\n'
    const lines = s.split(eol)
    for (const [key, value] of Object.entries(entries)) {
      if (lines.some((line) => line.trim().startsWith(key + ':'))) continue
      const anchor = lines.findIndex((line) => line.trim().startsWith('uploadFileStatusFailed:'))
      if (anchor < 0) throw new Error('i18n anchor missing ' + path)
      lines.splice(anchor + 1, 0, `  ${key}: ${JSON.stringify(value)},`)
    }
    write(path, lines.join(eol))
  }
  add(ROOT + '/web/src/i18n/zh.ts', {
    uploadKeyInvalid: 'API Key 无效或已过期，请到设置里更换后重试',
    uploadInsufficientBalance: '账户余额不足（上传文档解析按页计费），充值后重试',
    uploadTooSlow: '上传超时/太慢，换 Wi-Fi 或网络好一点时重试',
    uploadTooLarge: '文件太大，换小一点的文件或先压缩再上传',
    uploadRateLimited: '上传太频繁被限流，等几十秒再重试',
    uploadEmptyFile: '这个文件是空的（0 字节），换一个文件',
    uploadUnsupportedImageFormat: '这种图片格式不支持（如 SVG/ICO/AVIF），请另存为 JPG/PNG 再上传',
    uploadLocalReadFailed: '读不到本地原件（可能已被清理），请重新选择这个文件',
    uploadNotReadyHint: '还有附件没上传完成或上传失败，等它传完或删掉再发送',
    uploadRetrying: '网络不太好，正在自动重试上传…',
  })
  add(ROOT + '/web/src/i18n/en.ts', {
    uploadKeyInvalid: 'API key invalid or expired — update it in Settings and retry',
    uploadInsufficientBalance: 'Insufficient balance (document parsing is billed per page). Top up and retry',
    uploadTooSlow: 'Upload timed out / too slow — retry on a better network',
    uploadTooLarge: 'File too large — compress it or pick a smaller file',
    uploadRateLimited: 'Upload rate limited — wait a moment and retry',
    uploadEmptyFile: 'This file is empty (0 bytes)',
    uploadUnsupportedImageFormat: 'Unsupported image format (SVG/ICO/AVIF) — save as JPG/PNG first',
    uploadLocalReadFailed: 'Cannot read the local file (it may have been cleaned up) — pick it again',
    uploadNotReadyHint: 'Some attachments are still uploading or failed — wait or remove them first',
    uploadRetrying: 'Network hiccup — retrying upload automatically…',
  })
  console.log('i18n ok')
}

// ═══════════════ 3. attachments.ts ═══════════════
{
  const p = ROOT + '/web/src/services/attachments.ts'
  let s = read(p)

  // 3.1 图片格式分流：bmp/tif/tiff 服务端只支持 text_recognition；svg/ico 等拒绝
  s = s.replace(
    `export const getUploadPurpose = (name: string, isImage: boolean): FilePurpose | null => {
  if (isImage) {
    return null
  }
  return TEXT_RECOGNITION_EXTS.has(getFileExt(name)) ? 'text_recognition' : 'user_data'
}`,
    `export const getUploadPurpose = (name: string, isImage: boolean): FilePurpose | null => {
  const ext = getFileExt(name)
  // 服务端图片理解只收 JPEG/PNG/GIF/WebP；BMP/TIFF 要用文档解析通道
  if (isImage) {
    return ext === 'bmp' || ext === 'tif' || ext === 'tiff' ? 'text_recognition' : null
  }
  return TEXT_RECOGNITION_EXTS.has(ext) ? 'text_recognition' : 'user_data'
}

/** 服务端图片理解不支持、也不能靠文档解析兜底的图片格式 */
const UNSUPPORTED_IMAGE_EXTS = new Set([
  'svg', 'svgz', 'ico', 'xbm', 'dib', 'pjp', 'pjpeg', 'jfif', 'avif', 'apng',
])`
  )

  // 3.2 validateFiles：空文件、不支持的图片格式
  s = s.replace(
    `export const validateFiles = (files: File[], currentCount: number): TranslationMessage | null => {
  if (files.some((file) => !isAcceptedExt(file.name))) {
    return { key: 'uploadUnsupportedFormat' }
  }`,
    `export const validateFiles = (files: File[], currentCount: number): TranslationMessage | null => {
  if (files.some((file) => !isAcceptedExt(file.name))) {
    return { key: 'uploadUnsupportedFormat' }
  }
  if (files.some((file) => file.size === 0)) {
    return { key: 'uploadEmptyFile' }
  }
  if (
    files.some(
      (file) => isImage(resolveMimeType(file)) && UNSUPPORTED_IMAGE_EXTS.has(getFileExt(file.name))
    )
  ) {
    return { key: 'uploadUnsupportedImageFormat' }
  }`
  )

  // 3.3 本地存储读取失败专用错误
  if (!s.includes('StorageReadError')) {
    s = s.replace(
      '/** 添加前校验：格式 → 大小 → 数量，任一不满足即整批不添加 */',
      `/** 本地 IndexedDB 读不出原件（损坏/被清理）：不能再显示成普通「上传失败」 */
export class StorageReadError extends Error {
  constructor(readonly fileName?: string) {
    super('read local attachment failed')
    this.name = 'StorageReadError'
  }
}

/** 添加前校验：格式 → 大小 → 数量，任一不满足即整批不添加 */`
    )
  }

  // 3.4 describeUploadError：给出可行动的原因
  const oldDescribe = s.slice(s.indexOf('export const describeUploadError'), s.indexOf('type NoticeListener'))
  const newDescribe = `export const describeUploadError = (error: unknown): TranslationMessage => {
  if (error instanceof StorageReadError) {
    return { key: 'uploadLocalReadFailed' }
  }
  const info = getUploadErrorInfo(error)
  if (info) {
    if (info.code === 'unauthorized') {
      return { key: 'uploadKeyInvalid' }
    }
    if (info.code === 'insufficientBalance') {
      return { key: 'uploadInsufficientBalance' }
    }
    if (info.code === 'tooSlow') {
      return { key: 'uploadTooSlow' }
    }
    if (info.code === 'tooLarge') {
      return { key: 'uploadTooLarge' }
    }
    if (info.code === 'rateLimited') {
      return { key: 'uploadRateLimited' }
    }
    if (info.code === 'parseFailed') {
      return { key: 'uploadParseFailed' }
    }
  }
  if (classifyApiError(error) === 'serverBusy') {
    return { key: 'uploadServerBusy' }
  }
  return { key: 'uploadFileStatusFailed' }
}

`
  s = s.replace(oldDescribe, newDescribe)

  // 3.5 上传加超时 + 自动重试一次
  const uploadStart = s.indexOf('const enqueueUpload = (')
  const uploadEnd = s.indexOf('/**\n * 上传任务按附件的本地 id 登记', uploadStart)
  if (uploadStart < 0 || uploadEnd < 0) throw new Error('enqueueUpload block not found')

  const newUpload = `/** 单次上传超时：图片 90s、文档 180s（服务端文档解析上限 120s） */
const uploadTimeoutMs = (isImage: boolean) => (isImage ? 90_000 : 180_000)

const delay = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      window.clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })

/** 图片压缩卡住时不要卡死整个上传队列：超时就按原图上传，交给服务端判断 */
const prepareImageWithTimeout = async (file: File, name: string) => {
  let timer = 0
  try {
    return await Promise.race([
      prepareImageForUpload(file, name),
      new Promise<{ blob: Blob; name: string }>((resolve) => {
        timer = window.setTimeout(() => resolve({ blob: file, name }), 20_000)
      }),
    ])
  } finally {
    window.clearTimeout(timer)
  }
}

/** 一次上传尝试：带超时，外部取消（signal）时立刻中止 */
const uploadOnce = async (
  apiKey: string,
  file: Blob,
  name: string,
  isImage: boolean,
  signal: AbortSignal
): Promise<string> => {
  const controller = new AbortController()
  const timer = window.setTimeout(
    () => controller.abort(new DOMException('上传超时', 'TimeoutError')),
    uploadTimeoutMs(isImage)
  )
  const onAbort = () => controller.abort(signal.reason)
  if (signal.aborted) {
    controller.abort(signal.reason)
  } else {
    signal.addEventListener('abort', onAbort, { once: true })
  }
  try {
    const original = file instanceof File ? file : new File([file], name, { type: file.type })
    const prepared = isImage
      ? await prepareImageWithTimeout(original, name)
      : { blob: original, name }
    const body =
      prepared.blob instanceof File
        ? prepared.blob
        : new File([prepared.blob], prepared.name, { type: prepared.blob.type })
    const uploaded = await uploadFile(apiKey, body, getUploadPurpose(prepared.name, isImage), controller.signal)
    return uploaded.id
  } finally {
    window.clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
  }
}

/** 排队上传，最多同时上传 MAX_CONCURRENT 个；网络/限流类错误自动重试一次 */
const enqueueUpload = (
  apiKey: string,
  file: Blob,
  name: string,
  isImage: boolean,
  signal: AbortSignal
) =>
  new Promise<string>((resolve, reject) => {
    queue.push(async () => {
      if (signal.aborted) {
        reject(signal.reason)
        return
      }
      try {
        resolve(await uploadOnce(apiKey, file, name, isImage, signal))
      } catch (error) {
        if (signal.aborted || !isRetryableApiError(error)) {
          reject(error)
          return
        }
        // 网络抖动/限流/超时/5xx：等 1.5 秒自动重试一次，仍失败再交给界面
        try {
          await delay(1500, signal)
          resolve(await uploadOnce(apiKey, file, name, isImage, signal))
        } catch (retryError) {
          reject(retryError)
        }
      }
    })
    next()
  })

`
  s = s.slice(0, uploadStart) + newUpload + s.slice(uploadEnd)
  write(p, s)
  console.log('attachments.ts ok')
}

// ═══════════════ 4. store.ts：verifiedImages 回滚 + 本地读取失败可区分 ═══════════════
{
  const p = ROOT + '/web/src/services/chat/store.ts'
  let s = read(p)
  s = s.replace(
    `/** 已经确认过尺寸合规的图片，避免每次发送都读一遍原件 */
const verifiedImages = new Set<string>()`,
    `/** 已经确认过尺寸合规的图片，避免每次发送都读一遍原件（失败不标记，否则会一直复用坏 serverId） */
const verifiedImages = new Set<string>()

/** 本地原件读取：IndexedDB 故障不能再伪装成普通上传失败 */
const readLocalFile = async (file: { id: string; name: string }): Promise<Blob | null> => {
  try {
    return await db.loadFile(file.id)
  } catch {
    throw new StorageReadError(file.name)
  }
}`
  )
  // 需要 import StorageReadError
  if (!s.includes("StorageReadError")) {
    s = s.replace(
      "import {\n  ACCEPTED_EXTS,",
      "import {\n  ACCEPTED_EXTS,"
    )
  }
  // 用 readLocalFile 替换 ensureServerId 里的两处 db.loadFile
  s = s.split('let blob = await db.loadFile(file.id)').join('let blob = await readLocalFile(file)')
  s = s.split('await db.loadFile(file.id)').join('await readLocalFile(file)')

  // verifiedImages 不再提前标记：确认合规或沿用 serverId 后才标记；读不到原件时不标记
  s = s.replace(
    `    if (file.isImage && !verifiedImages.has(file.id)) {
      verifiedImages.add(file.id)
      try {`,
    `    if (file.isImage && !verifiedImages.has(file.id)) {
      try {`
  )
  s = s.replace(
    `        if (blob) {
          if (!(await isImageWithinLimit(blob, MAX_IMAGE_EDGE))) {
            return uploadAttachment(apiKey, file.id, blob, file.name, true)
          }
        } else {
          return null
        }
      } catch {
        // 读不到原件就沿用原 file_id，按服务端行为收尾
      }
    }
    return file.serverId`,
    `        if (blob) {
          if (!(await isImageWithinLimit(blob, MAX_IMAGE_EDGE))) {
            const reuploaded = await uploadAttachment(apiKey, file.id, blob, file.name, true)
            verifiedImages.add(file.id)
            return reuploaded
          }
          verifiedImages.add(file.id)
        } else {
          return null
        }
      } catch (error) {
        if (error instanceof StorageReadError) {
          throw error
        }
        // 读不到原件就沿用原 file_id，按服务端行为收尾
      }
    }
    return file.serverId`
  )
  write(p, s)
  console.log('store.ts ok')
}
