/*
 * 4.6.8 补充验证：
 *  F 无 Key 点重试（通过设置页删除 Key，不刷新页面，保留失败卡片）
 *  H1-H3 边界文件 toast 补测（0 字节真实文件 / 65MB / 无扩展名，快速轮询 toast）
 *  G 自定义通道图片内联回归（mock 抓请求体，检查图片是否真的进入请求）
 * 并清理 VR 测试会话、还原 Key/provider/custom。
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, injectFiles, readComposer, readToasts, screenshot, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FIX = '/sdcard/Download/vr-fixtures';
const MOCK = 'http://127.0.0.1:11434';
const FAKE_KEY = 'sk-invalid-upload-test';
const result = {};

let realKey = null;
let realKeyHash = null;
const requests = [];

const snapshot = (cdp) =>
  cdp.evaluate(`(() => ({
    version: document.querySelector('meta[name="application-version"]')?.content ?? null,
    provider: window.chatDisplayPrefs?.read?.('provider', ''),
    keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length,
    custom: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
    textarea: !!document.querySelector('textarea'),
    body: (document.body.innerText || '').slice(0, 120),
  }))()`);

const click = (cdp, label) =>
  cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.getAttribute('aria-label') || '') === ${JSON.stringify(label)});
    if (!b) return false;
    b.click();
    return true;
  })()`);

const findFailedCard = async (cdp, { timeout = 20000 } = {}) => {
  const started = Date.now();
  for (;;) {
    const composer = await readComposer(cdp);
    const failed = composer.images.find((i) => i.staticLabel || (i.retryLabel && i.retryLabel !== '删除'));
    if (failed) return failed;
    if (Date.now() - started > timeout) return null;
    await sleep(150);
  }
};

/** 快速轮询 toast（不等待固定时间；toast 出现即返回） */
const pollToasts = async (cdp, { timeout = 3000, interval = 100 } = {}) => {
  const seen = new Set();
  const started = Date.now();
  while (Date.now() - started < timeout) {
    (await readToasts(cdp)).forEach((item) => seen.add(item));
    if (seen.size > 0) return [...seen];
    await sleep(interval);
  }
  return [...seen];
};

const closeOverlaysToHome = async (cdp) => {
  for (let i = 0; i < 10; i += 1) {
    const body = await cdp.evaluate('(document.body.innerText || "").slice(0, 60)');
    if (body.includes('欢迎回来')) return body;
    const hit = await cdp.evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent);
      const back = b.find((x) => (x.getAttribute('aria-label') || '') === '返回');
      if (back) { back.click(); return 'back'; }
      const cancel = b.find((x) => (x.textContent || '').trim() === '取消');
      if (cancel) { cancel.click(); return 'cancel'; }
      return 'none';
    })()`);
    if (hit === 'none') break;
    await sleep(600);
  }
  return cdp.evaluate('(document.body.innerText || "").slice(0, 60)');
};

const openKeyPage = async (cdp) => {
  const steps = {};
  steps.gear = await click(cdp, '设置');
  await sleep(800);
  steps.data = await click(cdp, '数据管理');
  await sleep(800);
  // 数据管理页里的「自定义 API」是文本行
  steps.apiRow = await cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('button,div')].filter((el) => el.offsetParent && (el.textContent || '').trim() === '自定义 API');
    if (!rows.length) return false;
    (rows[rows.length - 1].closest('button') || rows[rows.length - 1]).click();
    return true;
  })()`);
  await sleep(800);
  steps.inKeyPage = await cdp.evaluate(`(document.body.innerText || "").includes('修改 API Key')`);
  return steps;
};

const deleteKeyViaPage = async (cdp) => {
  const clicked = await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.textContent || '').trim() === '删除');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  await sleep(500);
  const confirmed = await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.textContent || '').trim() === '确认删除');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  await sleep(700);
  return { clicked, confirmed };
};

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
await cdp.send('Network.enable');
cdp.on('Network.requestWillBeSent', (params) => {
  const url = params.request?.url ?? '';
  if (/deepseek\.com/.test(url)) requests.push({ url: url.replace('https://api.deepseek.com', ''), method: params.request?.method, t: Date.now() });
});

try {
  await closeOverlaysToHome(cdp);
  result.before = await snapshot(cdp);
  realKey = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '')`);
  realKeyHash = createHash('sha256').update(realKey).digest('hex');
  result.realKeyLen = realKey.length;

  // ---------- F ----------
  await cdp.evaluate(`window.DeepSeekAndroid.setApiKey('${FAKE_KEY}')`);
  await cdp.reload();
  await sleep(1000);
  await injectFiles(cdp, [`${FIX}/vr-tiny-7.png`], { inputIndex: 2 });
  const failedCard = await findFailedCard(cdp, { timeout: 20000 });
  result.f = { failedCard, nav: await openKeyPage(cdp) };
  result.f.keyPageBody = await cdp.evaluate('(document.body.innerText || "").slice(-500)');
  result.f.deleteKey = await deleteKeyViaPage(cdp);
  result.f.keyLenAfterDelete = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length`);
  result.f.homeAfterClose = await closeOverlaysToHome(cdp);
  await sleep(400);
  result.f.composerAfterClose = await readComposer(cdp);
  const filesBefore = requests.filter((item) => /\/files/.test(item.url)).length;
  const retryClicked = await cdp.evaluate(`(() => {
    const root = document.querySelector('[data-chat-composer]') || document.body;
    const b = [...root.querySelectorAll('button[aria-label]')].find((x) => (x.getAttribute('aria-label') || '').includes('点击重试'));
    if (!b) return null;
    b.click();
    return b.getAttribute('aria-label');
  })()`);
  await sleep(1500);
  result.f.retryClicked = retryClicked;
  result.f.toasts = await readToasts(cdp);
  result.f.filesBeforeRetry = filesBefore;
  result.f.filesAfterRetry = requests.filter((item) => /\/files/.test(item.url)).length;
  result.f.composerAfterRetry = await readComposer(cdp);
  await screenshot(cdp, join(OUT, 'screenshots', 'F2-nokey-retry-468.png'));

  // ---------- H1-H3 toast 补测（需要 Key 放行 ensureAttachmentKey，这里有 fake key + 重新载入） ----------
  await cdp.evaluate(`window.DeepSeekAndroid.setApiKey('${FAKE_KEY}')`);
  await cdp.reload();
  await sleep(900);
  const boundary = [
    { id: 'H1', name: '0 字节 .png（真实 file input）', path: `${FIX}/vr-zero.png` },
    { id: 'H2', name: '65MB .png（超 64MB）', path: `${FIX}/vr-65mb.png` },
    { id: 'H3', name: '无扩展名 vr-noext', path: `${FIX}/vr-noext` },
  ];
  for (const item of boundary) {
    await cdp.evaluate(`(() => { const root = document.querySelector('[data-chat-composer]') || document.body; [...root.querySelectorAll('button[aria-label="删除"]')].forEach((b) => b.click()); return true; })()`);
    await sleep(300);
    const filesBefore = requests.filter((x) => /\/files/.test(x.url)).length;
    const t0 = Date.now();
    await injectFiles(cdp, [item.path], { inputIndex: 2 });
    const toasts = await pollToasts(cdp, { timeout: 3000 });
    await sleep(500);
    result['boundary_' + item.id] = {
      name: item.name,
      toasts,
      toastLatencyMs: toasts.length ? Date.now() - t0 : null,
      composer: await readComposer(cdp),
      filesRequests: requests.filter((x) => /\/files/.test(x.url)).length - filesBefore,
    };
  }

  // ---------- G 回归：自定义通道图片内联 ----------
  await cdp.evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({ name: 'vr-mock', baseUrl: '${MOCK}/v1', model: 'mock-model', apiKey: '' }))`);
  await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'custom')`);
  await sleep(200);
  await cdp.reload();
  await sleep(1000);
  result.gAfterReload = await snapshot(cdp);
  await fetch(`${MOCK}/_reset`, { method: 'POST' }).then((r) => r.text());
  await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '开启新对话'); if (b) b.click(); return true; })()`);
  await sleep(600);
  await injectFiles(cdp, [`${FIX}/vr-tiny-8.png`], { inputIndex: 2 });
  await sleep(900);
  const gComposer = await readComposer(cdp);
  await cdp.evaluate(`(() => {
    const ta = document.querySelector('textarea');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, 'VR 回归自定义内联图片');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.getAttribute('aria-label') || '') === '发送');
    if (b) b.click();
    return true;
  })()`);
  let bodyText = '';
  for (let i = 0; i < 60; i += 1) {
    await sleep(250);
    bodyText = await cdp.evaluate('(document.body.innerText || "")');
    if (/MOCK-REPLY|上传失败|没能读取|读不到本地/.test(bodyText)) break;
  }
  const stats = await (await fetch(`${MOCK}/_stats`)).json();
  result.g = {
    composerBeforeSend: gComposer,
    bodyTail: bodyText.slice(-600),
    mockTotal: stats.total,
    mockRequest: stats.requests[0]
      ? {
          hasImagePart: stats.requests[0].hasImagePart,
          imageBase64Len: stats.requests[0].imageBase64Len,
          bodyLen: stats.requests[0].bodyLen,
          preview: stats.requests[0].preview.slice(0, 700),
        }
      : null,
    console: cdp.consoleLines.slice(-20),
  };
  await screenshot(cdp, join(OUT, 'screenshots', 'G2-regression-inline-468.png'));

  // 清理自定义配置 + provider
  await cdp.evaluate(`(() => { try { window.CustomAndroid.clear(); } catch (e) {} return true; })()`);
  await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'deepseek')`);
  await sleep(200);
  await cdp.reload();
  await sleep(900);
} finally {
  try {
    if (realKey !== null) {
      await cdp.evaluate(`window.DeepSeekAndroid.setApiKey(${JSON.stringify(realKey)})`);
      await sleep(200);
      await cdp.reload();
      await sleep(1000);
      const digest = await cdp.evaluate(`(async () => {
        const key = String(window.DeepSeekAndroid?.getApiKey?.() ?? '');
        const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
        return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
      })()`);
      result.realKeyRestored = digest === realKeyHash;
      result.afterRestore = await snapshot(cdp);
      // 删除 VR 测试会话
      result.cleanup = await cdp.evaluate(`(async () => {
        const open = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        const db = await open('chat-demo');
        const all = (store) => new Promise((res, rej) => { const tx = db.transaction(store, 'readonly'); const rq = tx.objectStore(store).getAll(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
        const write = (store, fn) => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); const rq = fn(tx.objectStore(store)); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
        const summaries = await all('sessionSummaries');
        const sessions = await all('sessions');
        const byId = new Map(sessions.map((s) => [s.id, s]));
        const targets = [];
        for (const summary of summaries) {
          const session = byId.get(summary.id);
          const text = JSON.stringify(session ? session.messages : '');
          if (/VR 回归自定义内联图片|VR回归|VR图片内联|VR真实PDF|VR PDF 诊断|VR DOCX|VR TXT/.test(text)) targets.push({ id: summary.id, fileIds: summary.fileIds || [] });
        }
        const blobIds = [...new Set(targets.flatMap((t) => t.fileIds))];
        for (const t of targets) {
          await write('sessions', (s) => s.delete(t.id));
          await write('sessionSummaries', (s) => s.delete(t.id));
          await write('sessionsStaging', (s) => s.delete(t.id));
        }
        for (const id of blobIds) await write('files', (s) => s.delete(id));
        const count = await new Promise((res, rej) => { const tx = db.transaction('sessionSummaries', 'readonly'); const rq = tx.objectStore('sessionSummaries').count(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
        db.close();
        return { deleted: targets.map((t) => t.id), count };
      })()`);
      await cdp.reload();
      await sleep(900);
      result.finalBody = await cdp.evaluate('(document.body.innerText || "").slice(0, 120)');
    }
  } catch (error) {
    result.restoreError = String(error && error.message);
  }
  cdp.close();
}

writeFileSync(join(OUT, 'fix-468b-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
