/* 验证「最大程度保证能对话」：附件上传失败时，发文字仍然能发出去。
 * 方法：真实 key + 只拦截 /anthropic/v1/files（模拟上传失败），附图后发文字。
 * 期望：附件卡片显示失败 → 点发送 → toast「附件暂时发不出去，已先按纯文字发送」→ 消息发出并收到回答。 */
import { connect, sleep, js } from './vr-lib.mjs'
import { execFileSync } from 'node:child_process'

const ADB = 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe'
const SERIAL = 'WWI7YPJBFQEE7DHY'
const adb = (...args) => execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8' })
const MARK = 'VR-DRAFT-FALLBACK-4630'

const connectReload = async () => {
  for (let i = 0; i < 30; i += 1) {
    try {
      const cdp = await connect({ retries: 3, delay: 400 })
      const ok = await cdp.evaluate(`!!document.querySelector('textarea')`).catch(() => false)
      if (ok) return cdp
      cdp.close()
    } catch {}
    await sleep(800)
  }
  throw new Error('reload 后连不上')
}

let cdp = await connect({ retries: 20, delay: 500 })

// 注入 fetch 拦截：只在 window.__blockFilesUploads 为 true 时拒绝 Files API
const inject = await cdp.evaluate(`(() => {
  if (window.__uploadBlockerInstalled) return 'already';
  window.__uploadBlockerInstalled = true;
  window.__fetchLog = [];
  const raw = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    window.__fetchLog.push(url);
    if (window.__blockFilesUploads && url.includes('/anthropic/v1/files')) {
      return Promise.reject(new TypeError('Failed to fetch'));
    }
    return raw.apply(this, arguments);
  };
  return 'installed';
})()`)
console.log('fetch 拦截 =', inject)

await cdp.evaluate(`window.__blockFilesUploads = true; true`)
await cdp.evaluate('location.reload(); true')
await sleep(4500)
cdp = await connectReload()
await cdp.evaluate(`window.__blockFilesUploads = true; true`)
console.log('版本 =', await cdp.evaluate(`document.querySelector('meta[name="application-version"]')?.content ?? null`))

// 新对话
console.log('newChat =', await cdp.evaluate(`(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.getAttribute('aria-label') === '开启新对话');
  if (!btn) return 'not-found';
  btn.click(); return 'clicked';
})()`))
await sleep(1200)

// 注入一张 1x1 PNG 到附件 input
const injected = await cdp.evaluate(`(async () => {
  const inputs = [...document.querySelectorAll('input[type=file]')];
  const input = inputs.find((el) => (el.getAttribute('accept') || '').includes('image')) || inputs[0];
  if (!input) return 'no-input';
  const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const file = new File([bytes], 'vr-upload-fail.png', { type: 'image/png' });
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'injected:' + (input.getAttribute('accept') || '').slice(0, 20);
})()`)
console.log('注入附件 =', injected)

// 等附件卡片进入失败态
let cardState = ''
for (let i = 0; i < 30; i += 1) {
  await sleep(500)
  cardState = await cdp.evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === '上传失败，点击重试');
    const body = document.body.innerText;
    return JSON.stringify({ retryBtn: !!btn, bodyTail: body.slice(-120) });
  })()`)
  if (cardState.includes('"retryBtn":true')) break
}
console.log('附件失败态 =', cardState)

// 输入文字并发送
await cdp.evaluate(`(() => {
  const ta = document.querySelector('textarea');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, ${js(MARK + ' 你好')});
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return ta.value;
})()`)
await sleep(700)

let sent = 'not-found'
for (let i = 0; i < 8; i += 1) {
  sent = await cdp.evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.getAttribute('aria-label') === '发送');
    if (!btn) return 'no-send';
    if (btn.getAttribute('aria-disabled') === 'true') return 'disabled';
    btn.click(); return 'clicked';
  })()`)
  if (sent === 'clicked') break
  await sleep(500)
}
console.log('发送 =', sent)

let sawToast = false
let answered = false
let body = ''
for (let i = 0; i < 60; i += 1) {
  await sleep(500)
  body = await cdp.evaluate(`document.body.innerText.slice(-900)`).catch(() => '')
  if (body.includes('附件暂时发不出去')) sawToast = true
  if (/回答由 AI 生成|重新生成|复制/.test(body)) answered = true
  if (sawToast && answered) break
}
console.log('toast 出现 =', sawToast, '| 得到回答 =', answered)
console.log('界面尾部 =', JSON.stringify(body.slice(-400)))
console.log('fetch 记录 =', JSON.stringify(await cdp.evaluate(`window.__fetchLog.slice(-8)`)))

// 清理：按标记删除会话，恢复
await cdp.evaluate(`window.__blockFilesUploads = false; true`)
const cleanup = await cdp.evaluate(`(async () => {
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open('chat-demo'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const sessions = await new Promise((resolve, reject) => { const tx = db.transaction('sessions', 'readonly'); const r = tx.objectStore('sessions').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const targets = sessions.filter((s) => (s.messages || []).some((m) => typeof m.content === 'string' && m.content.includes(${js(MARK)})));
  for (const s of targets) {
    await new Promise((resolve) => { const tx = db.transaction(['sessions', 'sessionSummaries'], 'readwrite'); tx.objectStore('sessions').delete(s.id); tx.objectStore('sessionSummaries').delete(s.id); tx.oncomplete = resolve; tx.onerror = resolve; });
  }
  db.close();
  return targets.length;
})()`)
console.log('删除测试会话数 =', cleanup)
await cdp.evaluate('location.reload(); true')
await sleep(3000)
try {
  cdp = await connectReload()
  console.log('恢复后版本 =', await cdp.evaluate(`document.querySelector('meta[name="application-version"]')?.content ?? null`))
  console.log('恢复后界面 =', JSON.stringify(await cdp.evaluate(`document.body.innerText.slice(-120)`)))
} catch (error) {
  console.log('恢复后连接失败', error.message)
}
try { cdp.close() } catch {}
await sleep(800)
process.exit(0)
