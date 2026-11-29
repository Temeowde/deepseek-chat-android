const fs = require('node:fs')
const ROOT = 'C:/Users/zzzy/Desktop/1121/ds-merged'
const read = (p) => fs.readFileSync(p, 'utf8')
const write = (p, s) => fs.writeFileSync(p, s, 'utf8')

// 1) 不支持图片按扩展名拦截（不依赖 MIME），文案补 BMP/TIFF
{
  const p = ROOT + '/web/src/services/attachments.ts'
  let s = read(p)
  s = s.replace(
    `  if (
    files.some(
      (file) => isImage(resolveMimeType(file)) && UNSUPPORTED_IMAGE_EXTS.has(getFileExt(file.name))
    )
  ) {
    return { key: 'uploadUnsupportedImageFormat' }
  }`,
    `  // 按扩展名拦，别依赖 MIME：部分 provider 不返回 MIME，会让这些文件漏到上传阶段才失败
  if (files.some((file) => UNSUPPORTED_IMAGE_EXTS.has(getFileExt(file.name)))) {
    return { key: 'uploadUnsupportedImageFormat' }
  }`
  )
  write(p, s)
  console.log('mime gate fixed')
}

// 2) i18n：文案补 BMP/TIFF
{
  const fix = (path, from, to) => {
    let s = read(path)
    if (s.includes(from)) s = s.replace(from, to)
    write(path, s)
  }
  fix(
    ROOT + '/web/src/i18n/zh.ts',
    "'这种图片格式不支持（如 SVG/ICO/AVIF），请另存为 JPG/PNG 再上传'",
    "'这种图片格式不支持（SVG/ICO/AVIF/BMP/TIFF），请另存为 JPG/PNG 再上传'"
  )
  fix(
    ROOT + '/web/src/i18n/en.ts',
    "'Unsupported image format (SVG/ICO/AVIF) — save as JPG/PNG first'",
    "'Unsupported image format (SVG/ICO/AVIF/BMP/TIFF) — save as JPG/PNG first'"
  )
  console.log('i18n text updated')
}

// 3) abort 兜底：signal.reason 可能 undefined
{
  const p = ROOT + '/web/src/services/attachments.ts'
  let s = read(p)
  s = s.split('throw signal.reason').join("throw signal.reason ?? new DOMException('Aborted', 'AbortError')")
  s = s.split('reject(signal.reason)').join("reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))")
  write(p, s)
  console.log('abort fallback ok')
}

// 4) errors.ts 注释过期
{
  const p = ROOT + '/web/src/services/api/errors.ts'
  let s = read(p)
  s = s.replace(
    `  /*
   * 这些都值得给「重试」入口：
   * - network / rateLimited / serverBusy / tooSlow：立刻重试可能好；
   * - unauthorized / insufficientBalance / tooLarge：用户改 Key / 充值 / 换小文件之后
   *   也应该能直接点重试，而不是只能删掉重选（以前这些不给重试，改好了也传不上去）。
   */`,
    `  /*
   * 这些都值得给「重试」入口：
   * - network / rateLimited / serverBusy / tooSlow：立刻重试可能好；
   * - unauthorized / insufficientBalance：用户改 Key / 充值之后也应该能直接点重试；
   * - tooLarge 不给重试（文件没换，重试必然失败，文案已经让用户换小文件）。
   */`
  )
  write(p, s)
  console.log('comment updated')
}

// 5) 删掉死键 uploadRetrying（zh/en 同时删，避免类型缺键）
{
  for (const path of [ROOT + '/web/src/i18n/zh.ts', ROOT + '/web/src/i18n/en.ts']) {
    let s = read(path)
    const eol = s.includes('\r\n') ? '\r\n' : '\n'
    const lines = s.split(eol).filter((line) => !line.trim().startsWith('uploadRetrying:'))
    write(path, lines.join(eol))
  }
  console.log('dead key removed')
}
