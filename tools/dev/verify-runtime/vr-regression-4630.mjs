/* 4.6.30 兜底改动后的最小回归：自定义通道 + 本地 mock，发一条纯文字，确认还能正常对话。
 * 顺带确认页面没有 JS 崩溃、发完能收到回答、清理测试会话与设置。 */
import { connect, sleep, js } from './vr-lib.mjs'
import { execFileSync } from 'node:child_process'

const ADB = 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe'
const SERIAL = 'WWI7YPJBFQEE7DHY'
const adb = (...args) => execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8' })
const MARK = 'VR-CHAT-4630-REGRESSION'

const snapshot = async (cdp) =>
  cdp.evaluate(`(() => ({
    version: document.querySelector('meta[name="application-version"]')?.content ?? null,
    provider: (() => { try { return window.chatDisplayPrefs?.read?.('provider', ''); } catch (e) { return 'ERR'; } })(),
    custom: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
    textarea: !!document.querySelector('textarea'),
    bodyTail: document.body.innerText.slice(-200),
    toasts: Array.isArray(window.__vrToasts) ? window.__vrToasts.slice(-5) : [],
  }))()`)

let cdp = await connect({ retries: 20, delay: 500 })
const original = await snapshot(cdp)
console.log('原始现场 =', JSON.stringify(original))

// 把 toast 记录下来
await cdp.evaluate(`(() => {
  window.__vrToasts = window.__vrToasts || [];
  return true;
})()`)

const configure = async () => {
  const save = await cdp.evaluate(
    `window.CustomAndroid.saveConfig(JSON.stringify({ name: 'mock', baseUrl: 'http://127.0.0.1:11434/v1', model: 'mock-model', apiKey: '' }))`
  )
  console.log('saveConfig =', save)
  await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'custom'); true`)
  await cdp.evaluate('location.reload(); true')
  await sleep(5000)
  for (let i = 0; i < 20; i += 1) {
    cdp = await connect({ retries: 5, delay: 500 })
    const ok = await cdp.evaluate(`!!document.querySelector('textarea')`).catch(() => false)
    if (ok) break
    await sleep(700)
  }
  await sleep(1000)
}

await configure()
console.log('切换后 =', JSON.stringify(await snapshot(cdp)))

// 开启新对话
const newChat = await cdp.evaluate(`(() => {
  const enabled = [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.getAttribute('aria-label') === '开启新对话');
  if (!enabled) return 'no-new-chat-button';
  enabled.click();
  return 'clicked';
})()`)
console.log('newChat =', newChat)
await sleep(1500)

// 输入文字并发送
await cdp.evaluate(`(() => {
  const ta = document.querySelector('textarea');
  if (!ta) return 'no-textarea';
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, ${js(MARK + ' 你好')});
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return ta.value;
})()`)
await sleep(700)

let sent = 'not-found'
for (let i = 0; i < 6; i += 1) {
  sent = await cdp.evaluate(`(() => {
    const send = [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.getAttribute('aria-label') === '发送');
    if (!send) return 'no-send-button';
    if (send.getAttribute('aria-disabled') === 'true') return 'disabled';
    send.click();
    return 'clicked';
  })()`)
  if (sent === 'clicked') break
  await sleep(500)
}
console.log('send =', sent)

let replyText = ''
for (let i = 0; i < 40; i += 1) {
  await sleep(500)
  const body = await cdp.evaluate(`document.body.innerText.slice(-800)`).catch(() => '')
  if (body && body.includes('MOCK-CHAT-OK')) {
    replyText = body
    break
  }
}
console.log('收到 mock 回答 =', replyText.includes('MOCK-CHAT-OK'))
const final = await snapshot(cdp)
console.log('发送后现场 =', JSON.stringify(final))

// 清理：按标记文本找到会话并删除
const cleanup = await cdp.evaluate(`(async () => {
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open('chat-demo'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const sessions = await new Promise((resolve, reject) => { const tx = db.transaction('sessions', 'readonly'); const r = tx.objectStore('sessions').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const targets = sessions.filter((s) => (s.messages || []).some((m) => typeof m.content === 'string' && m.content.includes(${js(MARK)})));
  for (const s of targets) {
    await new Promise((resolve) => { const tx = db.transaction(['sessions', 'sessionSummaries', 'files'], 'readwrite'); tx.objectStore('sessions').delete(s.id); tx.objectStore('sessionSummaries').delete(s.id); tx.oncomplete = resolve; tx.onerror = resolve; });
  }
  db.close();
  return targets.map((s) => s.id);
})()`)
console.log('清理测试会话 =', JSON.stringify(cleanup))

// 恢复 provider / 自定义配置并刷新
await cdp.evaluate(`window.CustomAndroid.clear(); window.chatDisplayPrefs.save('provider', 'deepseek'); true`)
await cdp.evaluate('location.reload(); true')
await sleep(4000)
try {
  cdp = await connect({ retries: 10, delay: 500 })
  console.log('恢复后 =', JSON.stringify(await snapshot(cdp)))
} catch (error) {
  console.log('恢复后连接失败:', error.message)
}
try { cdp.close() } catch {}
await sleep(800)
process.exit(0)
