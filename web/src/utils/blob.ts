/**
 * 读取 Blob 文本。老 WebView（Chromium < 76）没有 Blob.prototype.text，
 * 直接调用会在导入聊天记录时抛 "(intermediate value).text is not a function"。
 */
export const readBlobText = async (blob: Blob): Promise<string> => {
  const native = (blob as Blob & { text?: () => Promise<string> }).text
  if (typeof native === 'function') {
    return native.call(blob)
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('read blob text failed'))
    reader.readAsText(blob)
  })
}
