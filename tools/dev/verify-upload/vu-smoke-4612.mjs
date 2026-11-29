/*
 * 4.6.11 / 284 P0 冒烟：readLocalFile 修复后，附件是否真的被读到并发出去。
 * 自定义通道指向本机 mock（adb reverse 127.0.0.1:11340/v1），直接检查 mock 收到的请求体；
 * 另外覆盖 0 字节 / SVG / 假 Key 401 / 无 Key 重试 / 上传中点发送 / 413 文案。
 * 约束：不改业务代码；Key 只在本进程内临时改成假 Key，finally 还原并 SHA-256 校验。
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, injectFiles, readComposer, readSendButton, readToasts, screenshot, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FIX = '/sdcard/Download/vr-fixtures';
const MOCK = 'http://127.0.0.1:11340';
const FAKE_KEY = 'sk-invalid-upload-test';
const result = { cases: [] };
let realKey = null;
let realKeyHash = null;
const requests = [];
const statuses = [];

const snapshot = (cdp) =>
  cdp.evaluate(`(() => ({
    version: document.querySelector('meta[name="application-version"]')?.content ?? null,
    mainScript: [...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null,
    provider: window.chatDisplayPrefs?.read?.('provider', ''),
    keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length,
    custom: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
    textarea: !!document.querySelector('textarea'),
    body: (document.body.innerText || '').slice(0, 120),
  }))()`);

const mockReset = () => fetch(`${MOCK}/_reset`, { method: 'POST' }).then((r) => r.text());
const mockStats = () => fetch(`${MOCK}/_stats`).then((r) => r.json());

const pollToasts = async (cdp, { timeout = 3000 } = {}) => {
  const seen = new Set();
  const started = Date.now();
  while (Date.now() - started < timeout) {
    (await readToasts(cdp)).forEach((item) => seen.add(item));
    if (seen.size) return [...seen];
    await sleep(100);
  }
  return [...seen];
};

const clearComposer = async (cdp) => {
  await cdp.evaluate(`(() => { const root = document.querySelector('[data-chat-composer]') || document.body; [...root.querySelectorAll('button[aria-label="删除"]')].forEach((b) => b.click()); return true; })()`);
  await sleep(350);
};

const typeText = (cdp, text) =>
  cdp.evaluate(`(() => {
    const ta = document.querySelector('textarea');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, ${JSON.stringify(text)});
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return ta.value;
  })()`);

const clickSend = (cdp) =>
  cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.getAttribute('aria-label') || '') === '发送');
    if (!b) return 'no-send';
    b.click();
    return 'clicked';
  })()`);

const newChat = async (cdp) => {
  await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '开启新对话'); if (b) b.click(); return true; })()`);
  await sleep(600);
};

const waitReply = async (cdp, { timeout = 25000 } = {}) => {
  const started = Date.now();
  for (;;) {
    const text = await cdp.evaluate('(document.body.innerText || "")');
    if (/MOCK-REPLY|上传失败|没能读取|读不到本地/.test(text)) return { text: text.slice(-700), elapsed: Date.now() - started };
    if (Date.now() - started > timeout) return { timeout: true, text: text.slice(-700), elapsed: Date.now() - started };
    await sleep(250);
  }
};

const waitCardDone = async (cdp, { timeout = 15000 } = {}) => {
  const started = Date.now();
  for (;;) {
    const composer = await readComposer(cdp);
    const items = [...composer.images, ...composer.cards];
    if (items.length && !items.some((i) => i.hasSpinner)) return { composer, elapsed: Date.now() - started };
    if (Date.now() - started > timeout) return { composer, timeout: true, elapsed: Date.now() - started };
    await sleep(150);
  }
};

const waitFailedCard = async (cdp, { timeout = 20000 } = {}) => {
  const started = Date.now();
  for (;;) {
    const composer = await readComposer(cdp);
    const failed = composer.images.find((i) => i.staticLabel || (i.retryLabel && i.retryLabel !== '删除'));
    if (failed) return { card: failed, elapsed: Date.now() - started };
    if (Date.now() - started > timeout) return { timeout: true, elapsed: Date.now() - started };
    await sleep(150);
  }
};

const injectByDataTransfer = (cdp, { name, type, content = '' }) =>
  cdp.evaluate(`(() => {
    const el = document.querySelectorAll('input[type=file]')[2];
    const file = new File([${JSON.stringify(content)}], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} });
    const dt = new DataTransfer();
    dt.items.add(file);
    el.files = dt.files;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { name: file.name, size: file.size };
  })()`);

/** fetch 包装：hang 永不 resolve；status 返回指定状态码 JSON（仅拦 /files） */
const installFetchPatch = (cdp, mode, status = 413) =>
  cdp.evaluate(`(() => {
    if (!window.__vuOrigFetch) window.__vuOrigFetch = window.fetch;
    window.__vuFetchLog = [];
    const original = window.__vuOrigFetch;
    const mode = ${JSON.stringify(mode)};
    window.fetch = function (...args) {
      const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
      if (url.includes('/anthropic/v1/files')) {
        window.__vuFetchLog.push({ url: url.replace('https://api.deepseek.com', ''), t: Date.now(), mode });
        if (mode === 'hang') return new Promise(() => {});
        if (mode === 'status') {
          return Promise.resolve(new Response(JSON.stringify({ error: { message: ${JSON.stringify('file too large')} } }), {
            status: ${status},
            headers: { 'content-type': 'application/json' },
          }));
        }
      }
      return original.apply(this, args);
    };
    return true;
  })()`);
const removeFetchPatch = (cdp) => cdp.evaluate(`(() => { if (window.__vuOrigFetch) { window.fetch = window.__vuOrigFetch; delete window.__vuOrigFetch; } return true; })()`);
const fetchLog = (cdp) => cdp.evaluate('window.__vuFetchLog || []');

const click = (cdp, label) =>
  cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.getAttribute('aria-label') || '') === ${JSON.stringify(label)});
    if (!b) return false;
    b.click();
    return true;
  })()`);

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

/** 设置页删除 Key（不刷新页面，保留草稿里失败的附件卡片） */
const deleteKeyViaSettings = async (cdp) => {
  const steps = {};
  steps.gear = await click(cdp, '设置');
  await sleep(800);
  steps.data = await click(cdp, '数据管理');
  await sleep(800);
  steps.apiRow = await cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('button,div')].filter((el) => el.offsetParent && (el.textContent || '').trim() === '自定义 API');
    if (!rows.length) return false;
    (rows[rows.length - 1].closest('button') || rows[rows.length - 1]).click();
    return true;
  })()`);
  await sleep(800);
  steps.inKeyPage = await cdp.evaluate(`(document.body.innerText || "").includes('修改 API Key')`);
  steps.deleteClicked = await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.textContent || '').trim() === '删除');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  await sleep(500);
  steps.confirmed = await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.textContent || '').trim() === '确认删除');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  await sleep(700);
  steps.keyLenAfter = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length`);
  steps.home = await closeOverlaysToHome(cdp);
  return steps;
};

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
await cdp.send('Network.enable');
cdp.on('Network.requestWillBeSent', (params) => {
  const url = params.request?.url ?? '';
  if (/deepseek\.com/.test(url)) requests.push({ url: url.replace('https://api.deepseek.com', ''), method: params.request?.method, t: Date.now(), id: params.requestId });
});
cdp.on('Network.responseReceived', (params) => {
  if (!/deepseek\.com/.test(params.response?.url ?? '')) return;
  statuses.push({ url: (params.response.url || '').replace('https://api.deepseek.com', ''), status: params.response?.status });
});

try {
  await closeOverlaysToHome(cdp);
  result.before = await snapshot(cdp);
  result.version = result.before.version;
  realKey = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '')`);
  realKeyHash = createHash('sha256').update(realKey).digest('hex');
  result.realKeyLen = realKey.length;

  // ===== 1. P0：自定义通道 + 图片必须真的进入请求 =====
  await cdp.evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({ name: 'vr-mock-11340', baseUrl: '${MOCK}/v1', model: 'mock-model', apiKey: '' }))`);
  await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'custom')`);
  await sleep(200);
  await cdp.reload();
  await sleep(1100);
  result.afterCustom = await snapshot(cdp);
  await mockReset();
  await newChat(cdp);
  const p0Inject = await injectFiles(cdp, [`${FIX}/vr-tiny.png`], { inputIndex: 2 });
  const p0Card = await waitCardDone(cdp);
  await typeText(cdp, 'P0 图片读取测试');
  await clickSend(cdp);
  const p0Reply = await waitReply(cdp);
  await sleep(500);
  const p0Stats = await mockStats();
  const p0Req = p0Stats.requests[p0Stats.requests.length - 1] ?? null;
  result.cases.push({
    id: 'P0-图片',
    inject: p0Inject,
    cardBeforeSend: p0Card.composer,
    reply: p0Reply,
    mockTotal: p0Stats.total,
    mockRequest: p0Req ? { hasImagePart: p0Req.hasImagePart, imagePartCount: p0Req.imagePartCount, imageBase64Len: p0Req.imageBase64Len, bodyLen: p0Req.bodyLen, preview: p0Req.preview.slice(0, 500) } : null,
    pass: !!p0Req && p0Req.hasImagePart && p0Req.imageBase64Len > 0 && /MOCK-REPLY/.test(p0Reply.text || ''),
  });
  await screenshot(cdp, join(OUT, 'screenshots', 'P0-image-4611.png'));

  // ===== 2. 文本附件 HELLO-TXT-123 =====
  await newChat(cdp);
  await mockReset();
  const txtInject = await injectFiles(cdp, [`${FIX}/a.txt`], { inputIndex: 2 });
  const txtCard = await waitCardDone(cdp);
  await typeText(cdp, 'TXT 附件测试');
  await clickSend(cdp);
  const txtReply = await waitReply(cdp);
  await sleep(500);
  const txtStats = await mockStats();
  const txtReq = txtStats.requests[txtStats.requests.length - 1] ?? null;
  result.cases.push({
    id: 'TXT-文本附件',
    inject: txtInject,
    cardBeforeSend: txtCard.composer,
    reply: txtReply,
    mockRequest: txtReq ? { hasDocumentText: txtReq.hasDocumentText, bodyLen: txtReq.bodyLen, hasHello: /HELLO-TXT-123/.test(txtReq.preview), preview: txtReq.preview.slice(0, 500) } : null,
    pass: !!txtReq && /HELLO-TXT-123/.test(txtReq.preview),
  });
  await screenshot(cdp, join(OUT, 'screenshots', 'TXT-attach-4611.png'));

  // ===== 3. 0 字节 =====
  const zeroInject = await injectByDataTransfer(cdp, { name: 'zero.png', type: 'image/png', content: '' });
  result.cases.push({
    id: '0字节',
    inject: zeroInject,
    toasts: await pollToasts(cdp, { timeout: 2500 }),
    composer: await readComposer(cdp),
  });
  result.cases[result.cases.length - 1].pass = result.cases[result.cases.length - 1].toasts.some((t) => /这个文件是空的/.test(t));

  // ===== 4. SVG =====
  const svgInject = await injectByDataTransfer(cdp, { name: 'bad.svg', type: 'image/svg+xml', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });
  result.cases.push({
    id: 'SVG',
    inject: svgInject,
    toasts: await pollToasts(cdp, { timeout: 2500 }),
    composer: await readComposer(cdp),
  });
  result.cases[result.cases.length - 1].pass = result.cases[result.cases.length - 1].toasts.some((t) => /这种图片格式不支持/.test(t));

  // ===== 4b. BMP（4.6.12 起按扩展名拦截；文案应提到 BMP/TIFF） =====
  const bmpInject = await injectByDataTransfer(cdp, { name: 'bad.bmp', type: 'image/bmp', content: 'BM' + 'A'.repeat(55) });
  const bmpToasts = await pollToasts(cdp, { timeout: 2500 });
  await sleep(300);
  const bmpComposer = await readComposer(cdp);
  result.cases.push({
    id: 'BMP',
    inject: bmpInject,
    toasts: bmpToasts,
    composer: bmpComposer,
    pass: bmpToasts.some((t) => /图片格式不支持/.test(t)) && bmpComposer.images.length === 0 && bmpComposer.cards.length === 0,
  });

  // ===== 5. 假 Key + DeepSeek 401 =====
  await clearComposer(cdp);
  await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'deepseek')`);
  await cdp.evaluate(`(() => { try { window.CustomAndroid.clear(); } catch (e) {} return true; })()`);
  await cdp.evaluate(`window.DeepSeekAndroid.setApiKey('${FAKE_KEY}')`);
  await sleep(200);
  await cdp.reload();
  await sleep(1000);
  requests.length = 0; statuses.length = 0;
  await injectFiles(cdp, [`${FIX}/vr-tiny.png`], { inputIndex: 2 });
  const fakeKeyCard = await waitFailedCard(cdp);
  await sleep(300);
  result.cases.push({
    id: '假Key-401',
    card: fakeKeyCard.card ?? null,
    filesRequests: requests.filter((x) => /\/files/.test(x.url)).length,
    statuses: statuses.filter((x) => /\/files/.test(x.url)).map((x) => x.status),
    toasts: await readToasts(cdp),
  });
  result.cases[result.cases.length - 1].pass =
    !!fakeKeyCard.card &&
    /API Key 无效或已过期/.test(fakeKeyCard.card.title || '') &&
    !!fakeKeyCard.card.retryLabel &&
    fakeKeyCard.card.retryLabel.includes('点击重试') &&
    result.cases[result.cases.length - 1].filesRequests === 1;
  await screenshot(cdp, join(OUT, 'screenshots', 'fakekey-4611.png'));

  // ===== 6. 无 Key 点重试 =====
  const delKey = await deleteKeyViaSettings(cdp);
  await sleep(400);
  const cardStillThere = await readComposer(cdp);
  const filesBefore = requests.filter((x) => /\/files/.test(x.url)).length;
  const retryClicked = await cdp.evaluate(`(() => {
    const root = document.querySelector('[data-chat-composer]') || document.body;
    const b = [...root.querySelectorAll('button[aria-label]')].find((x) => (x.getAttribute('aria-label') || '').includes('点击重试'));
    if (!b) return null;
    b.click();
    return b.getAttribute('aria-label');
  })()`);
  await sleep(1500);
  result.cases.push({
    id: '无Key重试',
    deleteKeySteps: delKey,
    cardStillThere: cardStillThere.images,
    retryClicked,
    toasts: await readToasts(cdp),
    filesBefore,
    filesAfter: requests.filter((x) => /\/files/.test(x.url)).length,
  });
  result.cases[result.cases.length - 1].pass =
    !!retryClicked &&
    result.cases[result.cases.length - 1].toasts.some((t) => /附件\/识图需要 DeepSeek API Key/.test(t)) &&
    result.cases[result.cases.length - 1].filesAfter === filesBefore;
  await screenshot(cdp, join(OUT, 'screenshots', 'nokey-retry-4611.png'));

  // 恢复假 Key（后面用例需要能进上传）
  await cdp.evaluate(`window.DeepSeekAndroid.setApiKey('${FAKE_KEY}')`);
  await sleep(200);
  await cdp.reload();
  await sleep(900);
  await clearComposer(cdp);

  // ===== 7. 上传中点发送（fetch hang） =====
  await installFetchPatch(cdp, 'hang');
  await injectFiles(cdp, [`${FIX}/vr-tiny.png`], { inputIndex: 2 });
  await sleep(600);
  await typeText(cdp, '上传中点发送测试');
  const sending = await clickSend(cdp);
  await sleep(800);
  result.cases.push({
    id: '上传中点发送',
    sendClick: sending,
    toasts: await readToasts(cdp),
    composer: await readComposer(cdp),
    send: await readSendButton(cdp),
  });
  result.cases[result.cases.length - 1].pass = result.cases[result.cases.length - 1].toasts.some((t) => /还有附件没上传完成或上传失败/.test(t));
  await removeFetchPatch(cdp);
  await clearComposer(cdp);

  // ===== 8. 413 文案映射 =====
  await installFetchPatch(cdp, 'status', 413);
  await injectFiles(cdp, [`${FIX}/vr-tiny.png`], { inputIndex: 2 });
  const mapCard = await waitFailedCard(cdp);
  await sleep(300);
  result.cases.push({
    id: '413文案',
    card: mapCard.card ?? null,
    fetchLog: await fetchLog(cdp),
  });
  result.cases[result.cases.length - 1].pass = !!mapCard.card && /文件太大/.test(mapCard.card.title || '');
  await removeFetchPatch(cdp);
  await clearComposer(cdp);
  await screenshot(cdp, join(OUT, 'screenshots', '413-map-4611.png'));
} finally {
  try {
    if (realKey !== null) {
      await cdp.evaluate(`window.DeepSeekAndroid.setApiKey(${JSON.stringify(realKey)})`);
      await cdp.evaluate(`(() => { try { window.CustomAndroid.clear(); } catch (e) {} return true; })()`);
      await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'deepseek')`);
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
          if (/P0 图片读取测试|TXT 附件测试/.test(text)) targets.push({ id: summary.id, fileIds: summary.fileIds || [] });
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

writeFileSync(join(OUT, 'smoke-4612-result.json'), JSON.stringify(result, null, 2));
const summary = result.cases.map((c) => `${c.id}: ${c.pass === true ? 'PASS' : c.pass === false ? 'FAIL' : 'INFO'}`);
console.log(JSON.stringify({ version: result.version, summary, result }, null, 2));

