/*
 * 终验：4.5.17 / versionCode 272 真实端到端原生链路（mock + adb reverse，无假桥）。
 *
 * 用例：
 *  1 标准 OpenAI SSE（帧带 finish_reason:null，末帧 stop，+[DONE]）
 *  2 帧 finish_reason:null、无末帧 finish、无 [DONE] 直接断开 → 继续生成
 *  3 data:\t[DONE] tab 空白变体
 *  4 Content-Type text/html + BOM WAF 页
 *  5 原生 saveConfig 私有 IP 校验（前导零 / 尾点 / 正常）
 *  6 本地配置保存后 设置→数据管理→自定义 API 的 Key 区域提示
 *  7a 回归：标准 SSE
 *  7b 回归：无空行 SSE（三行 data）
 *
 * 用法：node vr-e2e-4517.mjs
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
  cdp.evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({ name: 'mock', baseUrl: ${js(baseUrl)}, model: 'mock-model', apiKey: '' }))`);

const setProvider = (value) =>
  cdp.evaluate(`(() => {
    try { window.chatDisplayPrefs.save('provider', ${js(value)}); } catch (e) {}
    try { localStorage.setItem('chat-demo:provider', ${js(value)}); } catch (e) {}
    return window.chatDisplayPrefs.read('provider', '');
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

const textOf = (ui) => `${ui?.noticeText ?? ''}\n${ui?.lastAssistantText ?? ''}\n${ui?.bodyTail ?? ''}`;

/** mock 聊天用例 */
async function runMockCase(item) {
  await reload();
  const saveResult = await configure(`${MOCK}/${item.id}`);
  let saveOk = false;
  try { saveOk = JSON.parse(saveResult).ok === true; } catch {}
  await mockReset();
  await fillText(`VR-E2E-${item.id} ${item.name}`);
  await waitSendReady();
  await sleep(250);
  const clicked = await clickSend();
  if (clicked !== 'clicked') return { sendFailed: true, clicked };
  const mockCount = await waitMockCount(item.id, 1);
  const settle = await waitSettled();
  const ui = await collectUi();
  const stats = await mockStats();
  const reqs = (stats.requests || []).filter((req) => req.caseId === item.id);
  return {
    saveOk,
    settle: settle.settled,
    mockCount,
    mockPaths: [...new Set(reqs.map((r) => r.path))],
    mockAuth: [...new Set(reqs.map((r) => r.authorization || '(none)'))],
    ui,
  };
}

const mockCases = [
  { id: 'c1', name: '标准 SSE（finish null + stop + [DONE]）' },
  { id: 'c2', name: 'finish null、无 finish、无 [DONE] 直接断开' },
  { id: 'c3', name: 'data:\\t[DONE] tab 变体' },
  { id: 'c4', name: 'text/html + BOM WAF 页' },
  { id: 'c5', name: '回归：标准 SSE' },
  { id: 'c6', name: '回归：无空行 SSE（三行 data）' },
];

const resultsById = {};

try {
  const firstSave = await configure(`${MOCK}/c1`);
  log('初始 saveConfig =>', firstSave);
  await setProvider('custom');
  await cdp.evaluate(`localStorage.setItem('chat-demo:thinking','false')`);
  await reload();

  // ---- 1-4, 7a, 7b：mock 链路 ----
  for (const item of mockCases) {
    log(`\n===== ${item.id} ${item.name} =====`);
    try {
      const run = await runMockCase(item);
      if (run.sendFailed) {
        resultsById[item.id] = { id: item.id, name: item.name, pass: false, reason: run.clicked };
        log(JSON.stringify(resultsById[item.id], null, 2));
        continue;
      }
      const text = textOf(run.ui);
      const ui = run.ui;
      let pass = false;
      const evidence = {
        mockReceivedRequests: run.mockCount,
        mockPaths: run.mockPaths,
        mockAuth: run.mockAuth,
        mainText: ui.mainText,
        noticeText: ui.noticeText,
        continueButton: ui.continueButton,
        saveConfigOk: run.saveOk,
        settled: run.settle,
      };
      if (item.id === 'c1') pass = /标准一，标准二，标准三/.test(text) && !ui.noticeText && !ui.continueButton;
      if (item.id === 'c2') pass = /中断前第一段，第二段仍然保留/.test(text) && Boolean(ui.continueButton) && !ui.noticeText;
      // 注意：bodyTail 里含用户消息文本（本次用户消息故意带 “[DONE]” 字样），
      // 因此这里只看 assistant 正文，避免把用户输入误判成脏内容。
      if (item.id === 'c3') {
        pass =
          /tab DONE 正常/.test(ui.mainText ?? '') &&
          !ui.continueButton &&
          !ui.noticeText &&
          !/\[DONE\]/.test(ui.lastAssistantText ?? '');
      }
      if (item.id === 'c4') pass = /供应商返回的是网页而不是接口数据/.test(text) && !/无法识别的内容/.test(text);
      if (item.id === 'c5') pass = /回归标准/.test(text) && !ui.noticeText && !ui.continueButton;
      if (item.id === 'c6') pass = /回归无空行ABC/.test(text) && !ui.noticeText && !ui.continueButton;
      resultsById[item.id] = { id: item.id, name: item.name, pass, evidence };
      log(JSON.stringify(resultsById[item.id], null, 2));
    } catch (error) {
      resultsById[item.id] = { id: item.id, name: item.name, pass: false, crashed: true, error: String(error?.message ?? error) };
      log('异常 =>', resultsById[item.id].error);
      try { await stopStreaming(); } catch {}
      try {
        await ensureForward();
        cdp = await connect({ retries: 40, delay: 500 });
        await reload();
      } catch {}
    }
  }

  // ---- 5：saveConfig 私有 IP 校验 ----
  log('\n===== saveConfig 私有 IP 校验 =====');
  try {
    await cdp.evaluate(`window.CustomAndroid.clear()`);
    const calls = {};
    for (const [key, url] of [
      ['leadingZero', 'http://010.0.0.1:11434/v1'],
      ['trailingDot', 'http://172.16.0.1.:11434/v1'],
      ['normalPrivate', 'http://172.16.0.5:11434/v1'],
    ]) {
      const raw = await cdp.evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({name:'t',baseUrl:${js(url)},model:'llama3',apiKey:''}))`);
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch {}
      calls[key] = { url, ok: parsed?.ok ?? null, error: parsed?.error ?? null };
    }
    const after = await cdp.evaluate(`window.CustomAndroid.getConfig()`);
    await cdp.evaluate(`window.CustomAndroid.clear()`);
    const leadZeroOk = calls.leadingZero.ok === false;
    const trailDotOk = calls.trailingDot.ok === false;
    const normalOk = calls.normalPrivate.ok === true;
    resultsById.c5config = {
      id: '5',
      name: 'saveConfig 私有 IP 校验',
      pass: leadZeroOk && trailDotOk && normalOk,
      evidence: { calls, getConfigAfterThirdSave: after },
    };
    log(JSON.stringify(resultsById.c5config, null, 2));
  } catch (error) {
    resultsById.c5config = { id: '5', name: 'saveConfig 私有 IP 校验', pass: false, crashed: true, error: String(error?.message ?? error) };
    log('异常 =>', resultsById.c5config.error);
  }

  // ---- 6：本地配置重开设置页显示 ----
  log('\n===== 本地配置重开设置页显示 =====');
  try {
    const save = await cdp.evaluate(
      `window.CustomAndroid.saveConfig(JSON.stringify({name:'mock',baseUrl:'http://127.0.0.1:11434/v1',model:'mock-model',apiKey:''}))`
    );
    let saveOk = false;
    try { saveOk = JSON.parse(save).ok === true; } catch {}
    await reload();
    const openSettings = await cdp.evaluate(`(() => {
      const btns = [...document.querySelectorAll('button')].filter((b) => b.offsetParent && b.getAttribute('aria-label') === '设置');
      if (!btns.length) return 'no-settings';
      btns[btns.length - 1].click();
      return 'opened';
    })()`);
    await sleep(1000);
    const clickText = (text) =>
      cdp.evaluate(`(() => {
        const exact = [...document.querySelectorAll('button')].find((b) => b.offsetParent && (b.textContent || '').trim() === ${js(text)});
        if (exact) { exact.click(); return 'clicked'; }
        const contains = [...document.querySelectorAll('button')].find((b) => b.offsetParent && (b.textContent || '').includes(${js(text)}));
        if (contains) { contains.click(); return 'clicked-contains'; }
        return 'not-found';
      })()`);
    const dataNav = await clickText('数据管理');
    await sleep(900);
    const apiNav = await clickText('自定义 API');
    await sleep(1000);
    const state = await cdp.evaluate(`(() => {
      const bodyText = document.body.innerText;
      const inputs = [...document.querySelectorAll('input')]
        .filter((i) => i.offsetParent)
        .map((i) => ({ type: i.type, placeholder: i.placeholder, value: i.value }));
      return {
        hasHint: bodyText.includes('本地/局域网服务一般不需要 API Key，可直接保存使用'),
        hasKeyMissingError: bodyText.includes('保存后没有读到 API Key'),
        hasProviderBlock: bodyText.includes('供应商设置'),
        inputs,
        bodySlice: bodyText.slice(0, 900),
      };
    })()`);
    const noKeyInput = !((state.inputs || []).some(
      (i) => i.type === 'password' || /api key/i.test(i.placeholder || '') || /API Key/i.test(i.placeholder || '')
    ));
    const pass = saveOk && openSettings === 'opened' && dataNav !== 'not-found' && apiNav !== 'not-found' && state.hasHint && !state.hasKeyMissingError && noKeyInput;
    resultsById.c6settings = {
      id: '6',
      name: '本地配置设置页 Key 区域提示',
      pass,
      evidence: { saveConfigOk: saveOk, openSettings, dataNav, apiNav, ...state, noApiKeyInput: noKeyInput },
    };
    log(JSON.stringify(resultsById.c6settings, null, 2));
    await cdp.evaluate(`window.CustomAndroid.clear()`);
  } catch (error) {
    resultsById.c6settings = { id: '6', name: '本地配置设置页 Key 区域提示', pass: false, crashed: true, error: String(error?.message ?? error) };
    log('异常 =>', resultsById.c6settings.error);
  }
} finally {
  try {
    await cdp.evaluate(`(() => { try { window.CustomAndroid.clear(); } catch (e) {} })()`).catch(() => {});
    await setProvider(original.providerPref || original.providerNative || 'deepseek');
    await cdp.evaluate(`localStorage.setItem('chat-demo:thinking', ${js(original.thinkingLocal ?? 'false')})`).catch(() => {});
    await reload();
  } catch (error) {
    log('恢复现场失败 =>', String(error?.message ?? error));
  }
  const restored = await snapshot().catch((error) => ({ error: String(error?.message ?? error) }));
  const ordered = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c5config', 'c6settings'].map((key) => resultsById[key]).filter(Boolean);
  log('\n恢复后现场 =', JSON.stringify(restored));
  log('\n=== RESULT JSON ===');
  log(JSON.stringify({ original, restored, results: ordered }, null, 2));
  cdp.close();
  await sleep(200);
  process.exit(0);
}
