/*
 * 真实端到端原生验证（4.5.16 / versionCode 271）。
 *
 * 不使用假桥：通过 adb reverse 让手机访问 PC 上的 mock 服务（127.0.0.1:11434），
 * 用真实原生桥 saveConfig + provider=custom，走真实 HttpURLConnection / SSE 解析，
 * 再从 CDP 读界面文字与 mock 收到的请求。
 *
 * 用法：node vr-e2e-4516.mjs
 */
import { connect, sleep, js } from './vr-lib.mjs';
import { execFileSync } from 'node:child_process';

const ADB = 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe';
const SERIAL = 'WWI7YPJBFQEE7DHY';
const MOCK = 'http://127.0.0.1:11434';
const adb = (...args) => execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8' });

const ensureForward = async () => {
  for (let i = 0; i < 20; i += 1) {
    let pid = '';
    try { pid = adb('shell', 'pidof', 'com.temeowde.dschat').trim(); } catch {}
    if (pid) {
      try { adb('forward', '--remove', 'tcp:10200'); } catch {}
      adb('forward', 'tcp:10200', `localabstract:webview_devtools_remote_${pid}`);
      return pid;
    }
    await sleep(1000);
  }
  throw new Error('找不到 com.temeowde.dschat 进程');
};

const ensureReverse = () => {
  const list = adb('reverse', '--list');
  if (!list.includes('tcp:11434')) adb('reverse', 'tcp:11434', 'tcp:11434');
};

const mockReset = () => fetch(`${MOCK}/_reset`, { method: 'POST' }).then((r) => r.text());
const mockStats = () => fetch(`${MOCK}/_stats`).then((r) => r.json());

await ensureForward();
ensureReverse();
let cdp = await connect();
const results = [];
const log = (...args) => console.log(...args);

const snapshot = () =>
  cdp.evaluate(`(() => ({
    providerPref: (() => { try { return window.chatDisplayPrefs?.read?.('provider', ''); } catch (e) { return 'ERR'; } })(),
    providerNative: (() => { try { return window.DeepSeekAndroid?.getUiOption?.('provider') ?? ''; } catch (e) { return 'ERR'; } })(),
    providerLocal: (() => { try { return localStorage.getItem('chat-demo:provider'); } catch (e) { return 'ERR'; } })(),
    thinkingLocal: (() => { try { return localStorage.getItem('chat-demo:thinking'); } catch (e) { return 'ERR'; } })(),
    customConfig: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
    mainScript: [...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null,
    appVersion: document.querySelector('meta[name="application-version"]')?.content ?? null,
  }))()`);

const original = await snapshot();
log('原始现场 =', JSON.stringify(original));

const configure = (baseUrl) =>
  cdp.evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({
    name: 'mock', baseUrl: ${js(baseUrl)}, model: 'mock-model', apiKey: ''
  }))`);

const setProvider = (value) =>
  cdp.evaluate(`(() => {
    try { window.chatDisplayPrefs.save('provider', ${js(value)}); } catch (e) {}
    try { localStorage.setItem('chat-demo:provider', ${js(value)}); } catch (e) {}
    return window.chatDisplayPrefs.read('provider', '');
  })()`);

const setThinking = (enabled) =>
  cdp.evaluate(`(() => {
    try { localStorage.setItem('chat-demo:thinking', ${js(enabled ? 'true' : 'false')}); } catch (e) {}
    return localStorage.getItem('chat-demo:thinking');
  })()`);

const reload = async () => {
  await cdp.reload();
  await cdp.waitFor(`!!document.querySelector('textarea') && !!window.chatDisplayPrefs`, { timeout: 20000 });
  await sleep(400);
};

const fillText = (text) =>
  cdp.evaluate(`(() => {
    const ta = document.querySelector('textarea');
    if (!ta) return 'no textarea';
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, ${js(text)});
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return ta.value;
  })()`);

const waitSendReady = (timeout = 12000) =>
  cdp.waitFor(
    `(() => {
      const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
      const send = visible.find((b) => b.getAttribute('aria-label') === '发送');
      return send ? send.getAttribute('aria-disabled') !== 'true' : false;
    })()`,
    { timeout, interval: 200 }
  );

const clickSend = () =>
  cdp.evaluate(`(() => {
    const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
    const send = visible.find((b) => b.getAttribute('aria-label') === '发送');
    if (!send) return 'no-send-button';
    send.click();
    return 'clicked';
  })()`);

const stopStreaming = () =>
  cdp.evaluate(`(() => {
    const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
    const stop = visible.find((b) => /停止/.test(b.getAttribute('aria-label') || ''));
    if (stop) { stop.click(); return 'stopped'; }
    return 'no-stop';
  })()`);

const waitSettled = async ({ timeout = 25000 } = {}) => {
  try {
    await cdp.waitFor(
      `(() => {
        const rows = [...document.querySelectorAll('[data-chat-role="assistant"]')];
        const last = rows[rows.length - 1];
        if (!last) return false;
        const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
        const stop = visible.some((b) => /停止/.test(b.getAttribute('aria-label') || ''));
        const bottom = [...last.querySelectorAll('button')].some(
          (b) => b.offsetParent && ['重新生成', '复制', '朗读'].includes(b.getAttribute('aria-label'))
        );
        const notice = last.querySelector('[class*="notice"]');
        return !stop && (bottom || !!notice);
      })()`,
      { timeout, interval: 250 }
    );
    await sleep(500);
    return { settled: true };
  } catch {
    const diag = await cdp.evaluate(`(() => ({
      assistantCount: document.querySelectorAll('[data-chat-role="assistant"]').length,
      bodyTail: document.body.innerText.slice(-900),
    }))()`).catch((error) => ({ error: String(error?.message ?? error) }));
    return { settled: false, diag };
  }
};

const collectUi = () =>
  cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-chat-role="assistant"]')];
    const last = rows[rows.length - 1] || null;
    const main = last ? last.querySelector('.ds-assistant-message-main-content') : null;
    const notice = last ? last.querySelector('[class*="notice"]') : null;
    const buttons = last
      ? [...last.querySelectorAll('button')].map((el) => ({
          label: el.getAttribute('aria-label'),
          text: (el.textContent || '').trim(),
          visible: !!el.offsetParent,
        }))
      : [];
    const continueButton = buttons.find((b) => b.visible && ((b.text || '').includes('继续生成') || (b.label || '').includes('继续生成')));
    return {
      assistantCount: rows.length,
      lastAssistantText: last ? (last.innerText || '').trim() : null,
      mainText: main ? (main.innerText || '').trim() : null,
      noticeText: notice ? (notice.innerText || '').trim() : null,
      continueButton: continueButton || null,
      bodyTail: document.body.innerText.slice(-700),
    };
  })()`);

const waitMockCount = async (caseId, min, timeout = 25000) => {
  const started = Date.now();
  for (;;) {
    const stats = await mockStats();
    const count = (stats.requests || []).filter((item) => item.caseId === caseId).length;
    if (count >= min) return count;
    if (Date.now() - started > timeout) return count;
    await sleep(300);
  }
};

const cases = [
  { id: 'c1', name: '标准 SSE（两帧 + [DONE]）', expect: 1 },
  { id: 'c2', name: '无空行 SSE（三行 data + [DONE]）', expect: 1 },
  { id: 'c3', name: '非流式 JSON + text/plain', expect: 1 },
  { id: 'c4', name: '200 + text/html 网页', expect: 1 },
  { id: 'c5', name: 'finish_reason 结束、无 [DONE]', expect: 1 },
  { id: 'c6', name: '无 finish_reason、无 [DONE] 直接断开', expect: 1 },
  { id: 'c7', name: '空流（只有 [DONE]）', expect: 1 },
  { id: 'c8', name: '多行 data 拼成合法 JSON', expect: 1 },
  { id: 'c9', name: 'HTTP 500 JSON 错误 → 重试成功', expect: 2 },
];

async function runCase(item, index) {
  const baseUrl = `${MOCK}/${item.id}`;
  await reload();
  const saveResult = await configure(baseUrl);
  let saveOk = false;
  try { saveOk = JSON.parse(saveResult).ok === true; } catch {}
  await mockReset();
  await fillText(`VR-E2E-${item.id} ${item.name}`);
  await waitSendReady();
  await sleep(250);
  const clicked = await clickSend();
  if (clicked !== 'clicked') return { pass: false, reason: `发送按钮不可用:${clicked}` };
  const mockCount = await waitMockCount(item.id, item.expect);
  const settle = await waitSettled();
  const ui = await collectUi();
  const stats = await mockStats();
  const requests = (stats.requests || []).filter((req) => req.caseId === item.id);
  const paths = [...new Set(requests.map((req) => req.path))];
  const authHeaders = [...new Set(requests.map((req) => req.authorization || '(none)'))];
  return {
    saveOk,
    saveResult,
    settle: settle.settled,
    mockCount,
    expectCount: item.expect,
    mockPaths: paths,
    mockContentTypes: [...new Set(requests.map((req) => req.contentType || null))],
    mockAuthHeaders: authHeaders,
    ui,
  };
}

const textOf = (ui) => `${ui?.noticeText ?? ''}\n${ui?.lastAssistantText ?? ''}\n${ui?.bodyTail ?? ''}`;

try {
  // 配置 mock 供应商并切到 custom
  const firstSave = await configure(`${MOCK}/c1`);
  log('初始 saveConfig =>', firstSave);
  await setProvider('custom');
  await setThinking(false);
  await reload();

  for (let i = 0; i < cases.length; i += 1) {
    const item = cases[i];
    log(`\n===== ${item.id} ${item.name} =====`);
    try {
      const run = await runCase(item, i);
      if (run.reason) {
        results.push({ id: item.id, name: item.name, pass: false, reason: run.reason });
        log(JSON.stringify({ id: item.id, pass: false, reason: run.reason }, null, 2));
        continue;
      }
      const text = textOf(run.ui);
      const ui = run.ui;
      let pass = false;
      const evidence = {
        mockReceivedRequests: run.mockCount,
        mockPaths: run.mockPaths,
        mockContentTypes: run.mockContentTypes,
        mockAuthHeaders: run.mockAuthHeaders,
        saveConfigOk: run.saveOk,
        mainText: ui.mainText,
        noticeText: ui.noticeText,
        continueButton: ui.continueButton,
        settled: run.settle,
      };
      if (item.id === 'c1') pass = /标准SSE 正常/.test(text) && !ui.noticeText;
      if (item.id === 'c2') pass = /无空行第一段第二段/.test(text) && !ui.noticeText;
      if (item.id === 'c3') pass = /一次性回答/.test(text) && !ui.noticeText;
      if (item.id === 'c4') pass = /供应商返回的是网页而不是接口数据/.test(text);
      if (item.id === 'c5') pass = /finish_reason 正常结束/.test(text) && !ui.continueButton && !ui.noticeText;
      if (item.id === 'c6') pass = /中断前第一段，第二段仍然保留/.test(text) && Boolean(ui.continueButton) && !ui.noticeText;
      if (item.id === 'c7') pass = /供应商没有返回任何内容/.test(text);
      if (item.id === 'c8') pass = /多行累积成功/.test(text) && !ui.noticeText;
      if (item.id === 'c9') pass = run.mockCount === 2 && /第二次请求成功/.test(text) && !ui.noticeText;
      const entry = { id: item.id, name: item.name, pass, evidence };
      results.push(entry);
      log(JSON.stringify(entry, null, 2));
    } catch (error) {
      results.push({ id: item.id, name: item.name, pass: false, crashed: true, error: String(error?.message ?? error) });
      log('异常 =>', String(error?.message ?? error));
      try { await stopStreaming(); } catch {}
      try {
        await ensureReverse();
        await ensureForward();
        cdp = await connect({ retries: 40, delay: 500 });
        await reload();
      } catch {}
    }
  }
} finally {
  try {
    // 恢复：清空自定义配置 → provider 回 deepseek → thinking 回原值
    await cdp.evaluate(`(() => { try { window.CustomAndroid.clear(); } catch (e) {} })()`).catch(() => {});
    await setProvider(original.providerPref || original.providerNative || 'deepseek');
    await cdp.evaluate(`localStorage.setItem('chat-demo:thinking', ${js(original.thinkingLocal ?? 'false')})`).catch(() => {});
    await reload();
  } catch (error) {
    log('恢复现场失败 =>', String(error?.message ?? error));
  }
  const restored = await snapshot().catch((error) => ({ error: String(error?.message ?? error) }));
  log('\n恢复后现场 =', JSON.stringify(restored));
  log('\n=== RESULT JSON ===');
  log(JSON.stringify({ original, restored, results }, null, 2));
  cdp.close();
  await sleep(200);
  process.exit(0);
}
