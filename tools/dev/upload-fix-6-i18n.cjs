const fs = require('node:fs')
const ROOT = 'C:/Users/zzzy/Desktop/1121/ds-merged'

const patch = (path, from, to) => {
  let s = fs.readFileSync(path, 'utf8')
  if (!s.includes(from)) throw new Error('pattern missing in ' + path)
  s = s.replace(from, to)
  fs.writeFileSync(path, s, 'utf8')
}

patch(
  ROOT + '/web/src/i18n/zh.ts',
  'uploadUnsupportedImageFormat: "这种图片格式不支持（如 SVG/ICO/AVIF），请另存为 JPG/PNG 再上传"',
  'uploadUnsupportedImageFormat: "这种图片格式不支持（SVG/ICO/AVIF/BMP/TIFF），请另存为 JPG/PNG 再上传"'
)
patch(
  ROOT + '/web/src/i18n/en.ts',
  'uploadUnsupportedImageFormat: "Unsupported image format (SVG/ICO/AVIF) — save as JPG/PNG first"',
  'uploadUnsupportedImageFormat: "Unsupported image format (SVG/ICO/AVIF/BMP/TIFF) — save as JPG/PNG first"'
)
console.log('i18n text fixed')
