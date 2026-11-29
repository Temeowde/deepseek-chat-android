const fs = require('node:fs')
const ROOT = 'C:/Users/zzzy/Desktop/1121/ds-merged'
const read = (p) => fs.readFileSync(p, 'utf8')
const write = (p, s) => fs.writeFileSync(p, s, 'utf8')

// ═══════ P0：readLocalFile 自递归 ═══════
{
  const p = ROOT + '/web/src/services/chat/store.ts'
  let s = read(p)
  s = s.replace(
    `const readLocalFile = async (file: { id: string; name: string }): Promise<Blob | null> => {
  try {
    return await readLocalFile(file)
  } catch {
    throw new StorageReadError(file.name)
  }
}`,
    `const readLocalFile = async (file: { id: string; name: string }): Promise<Blob | null> => {
  try {
    return await db.loadFile(file.id)
  } catch {
    throw new StorageReadError(file.name)
  }
}`
  )
  // N8：重传失败不要吞掉 ApiError（否则会拿旧 serverId 继续发，服务端 400）
  s = s.replace(
    `      } catch (error) {
        if (error instanceof StorageReadError) {
          throw error
        }
        // 读不到原件就沿用原 file_id，按服务端行为收尾
      }`,
    `      } catch (error) {
        // 存储读失败、或重传本身失败（ApiError）都往上抛，避免拿旧 serverId 继续发
        if (error instanceof StorageReadError || error instanceof ApiError) {
          throw error
        }
        // 其它情况（如尺寸无法判断）就沿用原 file_id，按服务端行为收尾
      }`
  )
  write(p, s)
  console.log('P0 fixed:', s.includes('return await db.loadFile(file.id)'), '| N8:', s.includes('error instanceof StorageReadError || error instanceof ApiError'))
}

// ═══════ errors.ts：拆自动重试谓词；UI 重试去掉 tooLarge ═══════
{
  const p = ROOT + '/web/src/services/api/errors.ts'
  let s = read(p)
  s = s.replace(
    `  return (
    condition === 'network' ||
    condition === 'rateLimited' ||
    condition === 'serverBusy' ||
    condition === 'tooSlow' ||
    condition === 'unauthorized' ||
    condition === 'insufficientBalance' ||
    condition === 'tooLarge'
  )
}`,
    `  return (
    condition === 'network' ||
    condition === 'rateLimited' ||
    condition === 'serverBusy' ||
    condition === 'tooSlow' ||
    condition === 'unauthorized' ||
    condition === 'insufficientBalance'
  )
}

/**
 * 自动重试（不等用户点）只用于「换个时机可能自己好」的情况：
 * 网络失败、限流、服务端繁忙。401/402/408/413 这类重试前需要用户先改东西，
 * 自动整包重传只会白耗流量（大文件还会在服务端留下重复文件）。
 */
export const isAutoRetryableApiError = (error: unknown): boolean => {
  const condition = classifyApiError(error)
  return !(error instanceof ApiError) || condition === 'network' || condition === 'rateLimited' || condition === 'serverBusy'
}`
  )
  write(p, s)
  console.log('errors split ok:', s.includes('isAutoRetryableApiError'))
}

// ═══════ attachments.ts：自动重试用新谓词；超时映射；图片格式收窄 ═══════
{
  const p = ROOT + '/web/src/services/attachments.ts'
  let s = read(p)

  s = s.replace(
    "import { classifyApiError, getUploadErrorInfo, isRetryableApiError } from './api/errors.js'",
    "import { isAutoRetryableApiError, classifyApiError, getUploadErrorInfo } from './api/errors.js'"
  )

  // 自动重试条件换成 isAutoRetryableApiError
  s = s.replace(
    `        if (signal.aborted || !isRetryableApiError(error)) {`,
    `        if (signal.aborted || !isAutoRetryableApiError(error)) {`
  )

  // 超时映射：客户端超时显示「上传超时/太慢」
  s = s.replace(
    `export const describeUploadError = (error: unknown): TranslationMessage => {
  if (error instanceof StorageReadError) {
    return { key: 'uploadLocalReadFailed' }
  }`,
    `export const describeUploadError = (error: unknown): TranslationMessage => {
  if (error instanceof StorageReadError) {
    return { key: 'uploadLocalReadFailed' }
  }
  // 客户端上传超时（DOMException TimeoutError）也要给出可行动文案
  if (error instanceof Error && /timeout/i.test(error.name + ' ' + error.message)) {
    return { key: 'uploadTooSlow' }
  }`
  )

  // 不支持图片集合收窄：jfif/pjpeg/pjp/apng 实际是 JPEG/PNG 内容，服务端能收
  s = s.replace(
    `const UNSUPPORTED_IMAGE_EXTS = new Set([
  'svg', 'svgz', 'ico', 'xbm', 'dib', 'pjp', 'pjpeg', 'jfif', 'avif', 'apng',
])`,
    `const UNSUPPORTED_IMAGE_EXTS = new Set([
  // 服务端图片理解不收、也不是 JPEG/PNG 内容的格式。
  // 注意：jfif / pjpeg / pjp 其实就是 JPEG，apng 就是 PNG，不能拦。
  'svg', 'svgz', 'ico', 'xbm', 'dib', 'avif', 'bmp', 'tif', 'tiff',
])`
  )

  // bmp/tif 不再走 text_recognition（能上传但发送时按图片块会 400），恢复原 purpose 逻辑
  s = s.replace(
    `export const getUploadPurpose = (name: string, isImage: boolean): FilePurpose | null => {
  const ext = getFileExt(name)
  // 服务端图片理解只收 JPEG/PNG/GIF/WebP；BMP/TIFF 要用文档解析通道
  if (isImage) {
    return ext === 'bmp' || ext === 'tif' || ext === 'tiff' ? 'text_recognition' : null
  }
  return TEXT_RECOGNITION_EXTS.has(ext) ? 'text_recognition' : 'user_data'
}`,
    `export const getUploadPurpose = (name: string, isImage: boolean): FilePurpose | null => {
  if (isImage) {
    return null
  }
  return TEXT_RECOGNITION_EXTS.has(getFileExt(name)) ? 'text_recognition' : 'user_data'
}`
  )

  // 取消时不要先白跑 20s 压缩
  s = s.replace(
    `  const controller = new AbortController()
  const timer = window.setTimeout(
    () => controller.abort(new DOMException('上传超时', 'TimeoutError')),
    uploadTimeoutMs(isImage)
  )`,
    `  if (signal.aborted) {
    throw signal.reason
  }
  const controller = new AbortController()
  const timer = window.setTimeout(
    () => controller.abort(new DOMException('上传超时', 'TimeoutError')),
    uploadTimeoutMs(isImage)
  )`
  )

  write(p, s)
  console.log('attachments.ts ok')
}

// ═══════ AttachmentPicker：候选顺序（先 application/text 再 */* GET_CONTENT） ═══════
{
  const p = ROOT + '/src/java/com/temeowde/dschat/AttachmentPicker.java'
  let s = read(p)
  s = s.replace(
    `        Intent getContent = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        if (multiple) getContent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        list.add(getContent);
        Intent openAny = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*");
        if (multiple) openAny.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        list.add(openAny);
        Intent getAny = new Intent(Intent.ACTION_GET_CONTENT).setType("*/*");
        if (multiple) getAny.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        list.add(getAny);
        list.add(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/*"));
        list.add(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("text/*"));
        return list;`,
    `        // 再退到「应用/文本」兜底：有些 ROM 的通配类型只会匹配到系统相册
        Intent docsFallback = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/*");
        if (multiple) docsFallback.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        list.add(docsFallback);
        Intent textFallback = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("text/*");
        if (multiple) textFallback.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        list.add(textFallback);
        // 最后才是 GET_CONTENT 通配（部分无 DocumentsUI 的 ROM 上可能落到相册，所以放最后）
        Intent getContent = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        if (multiple) getContent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        list.add(getContent);
        Intent getAny = new Intent(Intent.ACTION_GET_CONTENT).setType("*/*");
        if (multiple) getAny.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        return list;`
  )
  write(p, s)
  console.log('picker order ok')
}
