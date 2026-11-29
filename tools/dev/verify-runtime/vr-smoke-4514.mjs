/*
 * 最后一轮冒烟验证（目标设备当前最新版：4.5.14 / versionCode 269）。
 *
 * 唯一改动：只有思考没有正文不再报错（按正常结束收尾）；只有完全没有内容才报空流错误。
 * 方法：JS 假桥覆盖 window.CustomAndroid + 真实 __customBridgeDeliver 回灌，不发真实网络请求。
 *
 * 用法：node vr-smoke-4514.mjs
 */
import { connect, sleep, js } from './vr-lib.mjs';
import { execFileSync } from 'node:child_process';

const ADB = 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe';
const SERIAL = 'WWI7YPJBFQEE7DHY';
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

await ensureForward();
let cdp = await connect();
const results = [];
const log = (...args) => console.log(...args);

const snapshotState = () =>
  cdp.evaluate(`(() => ({
    providerPref: (() => { try { return window.chatDisplayPrefs?.read?.('provider', ''); } catch (e) { return 'ERR'; } })(),
    providerNative: (() => { try { return window.DeepSeekAndroid?.getUiOption?.('provider') ?? ''; } catch (e) { return 'ERR'; } })(),
    providerLocal: (() => { try { return localStorage.getItem('chat-demo:provider'); } catch (e) { return 'ERR'; } })(),
    thinkingLocal: (() => { try { return localStorage.getItem('chat-demo:thinking'); } catch (e) { return 'ERR'; } })(),
    customConfig: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
    mainScript: [...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null,
    appVersion: document.querySelector('meta[name="application-version"]')?.content ?? null,
  }))()`);

const original = await snapshotState();
log('原始现场 =', JSON.stringify(original));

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

const installBridge = ({ planBody = '' } = {}) =>
  cdp.evaluate(`(() => {
    window.__vr = { chatCalls: [], cancelCalls: [], planErrors: [] };
    window.__vrDeliver = (id, payload) => window.__customBridgeDeliver(id, JSON.stringify(payload));
    window.__vrChunk = (id, data) => window.__vrDeliver(id, { type: 'chunk', data: JSON.stringify(data) });
    const cfg = { name: 'VR 假供应商', baseUrl: 'https://fake.local/v1', model: 'fake-model', hasKey: true, keyLength: 12 };
    window.CustomAndroid = {
      getConfig: () => JSON.stringify(cfg),
      saveConfig: () => JSON.stringify({ ok: true }),
      clear: () => {}, clearKey: () => {}, listModels: () => {},
      chat: (id, body) => {
        window.__vr.chatCalls.push({ id, body, at: performance.now(), t: Date.now() });
        try { if (typeof window.__vrPlan === 'function') window.__vrPlan(id, body, window.__vr.chatCalls.length); }
        catch (e) { window.__vr.planErrors.push(String((e && e.stack) || e)); }
      },
      cancel: (id) => { window.__vr.cancelCalls.push({ id, at: performance.now() }); },
    };
    window.__vrPlan = function (id, body, index) { ${planBody} };
    return { fake: true, deliver: typeof window.__customBridgeDeliver === 'function' };
  })()`);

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

/* 思考-only 的回复可能没有「复制」按钮，改为等回复底部操作区出现且不在流式中 */
const waitSettled = async ({ timeout = 15000 } = {}) => {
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
    await sleep(450);
    return { settled: true };
  } catch {
    const diag = await cdp.evaluate(`(() => ({
      assistantCount: document.querySelectorAll('[data-chat-role="assistant"]').length,
      chatCalls: window.__vr?.chatCalls?.length ?? -1,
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
    const controls = notice
      ? [...notice.querySelectorAll('button,a')].map((el) => ({
          tag: el.tagName.toLowerCase(),
          text: (el.textContent || '').trim(),
          href: el.getAttribute('href'),
        }))
      : [];
    const buttons = last
      ? [...last.querySelectorAll('button')].map((el) => ({
          label: el.getAttribute('aria-label'),
          text: (el.textContent || '').trim(),
          visible: !!el.offsetParent,
        }))
      : [];
    const continueButton = buttons.find((b) => b.visible && ((b.text || '').includes('继续生成') || (b.label || '').includes('继续生成')));
    const officialLinks = [...document.querySelectorAll('a[href*="platform.deepseek.com"]')].map((a) => a.getAttribute('href'));
    return {
      assistantCount: rows.length,
      lastAssistantText: last ? (last.innerText || '').trim() : null,
      mainText: main ? (main.innerText || '').trim() : null,
      noticeText: notice ? (notice.innerText || '').trim() : null,
      noticeControls: controls,
      continueButton: continueButton || null,
      buttons,
      officialDeepSeekLinks: officialLinks,
      bodyTail: document.body.innerText.slice(-700),
    };
  })()`);

const collectBridge = () =>
  cdp.evaluate(`(() => {
    const calls = (window.__vr?.chatCalls ?? []).map((call) => ({ id: call.id, at: call.at, bodyLength: call.body.length }));
    return { chatCalls: calls, planErrors: window.__vr?.planErrors ?? [] };
  })()`);

const waitChatCalls = async (n, timeout = 15000) =>
  cdp.waitFor(`(window.__vr?.chatCalls?.length ?? 0) >= ${n}`, { timeout, interval: 200 });

const runSend = async (text, { expectCalls = 1, settleTimeout = 15000 } = {}) => {
  await fillText(text);
  await waitSendReady();
  await sleep(250);
  const clicked = await clickSend();
  if (clicked !== 'clicked') return { sendFailed: true, clicked };
  await waitChatCalls(expectCalls);
  const settle = await waitSettled({ timeout: settleTimeout });
  const ui = await collectUi();
  const bridge = await collectBridge();
  return { sendFailed: false, settle, ui, bridge };
};

// ---------------- 计划 ----------------
const plans = {
  A: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '你好' } }] }), 60);
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '，世界' }, finish_reason: 'stop' }] }), 150);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 240);
  `,
  // 只有思考，没有 finish_reason
  B2: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { reasoning_content: '让我先仔细想一想这个问题…' } }] }), 60);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 220);
  `,
  // 只有思考，finish_reason=length（输出上限被思考吃满）
  B3: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { reasoning_content: '这题需要先分析一下条件…' }, finish_reason: 'length' }] }), 60);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 220);
  `,
  C: `
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 80);
  `,
  D: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error', status: 401, message: '{"error":{"message":"Authentication failed"}}'
    }), 80);
  `,
  E: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, { type: 'error', status: 500, message: 'Internal server error' }), 80);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '服务端重试成功' }, finish_reason: 'stop' }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 170);
    }
  `,
};

const textOf = (ui) => `${ui?.noticeText ?? ''}\n${ui?.lastAssistantText ?? ''}\n${ui?.bodyTail ?? ''}`;

async function prepareCase({ planBody, thinking = false }) {
  await reload();
  await setProvider('custom');
  await setThinking(thinking);
  if (thinking) await reload();
  const bridge = await installBridge({ planBody });
  if (!bridge?.deliver) throw new Error('页面里没有 __customBridgeDeliver，前端桥未安装');
}

const baseEvidence = (run) => ({
  chatCalls: run.bridge.chatCalls.length,
  noticeText: run.ui.noticeText,
  mainText: run.ui.mainText,
  lastAssistantText: run.ui.lastAssistantText,
  continueButton: run.ui.continueButton,
  noticeControls: run.ui.noticeControls,
  officialDeepSeekLinks: run.ui.officialDeepSeekLinks,
});

async function caseA() {
  await prepareCase({ planBody: plans.A });
  const run = await runSend('VR-A 正常流式');
  const ok = textOf(run.ui).includes('你好，世界') && !run.ui.noticeText;
  return { pass: ok, evidence: { ...baseEvidence(run), textMatched: ok } };
}

async function caseB2() {
  await prepareCase({ planBody: plans.B2, thinking: true });
  const run = await runSend('VR-B2 只有思考');
  const text = textOf(run.ui);
  const thinkingShown = /让我先仔细想一想这个问题/.test(text);
  const noError = !run.ui.noticeText;
  const oldErrorText = /模型只返回了思考过程/.test(text);
  return {
    pass: thinkingShown && noError && !oldErrorText,
    evidence: { ...baseEvidence(run), thinkingShown, noErrorBubble: noError, oldThinkingOnlyErrorShown: oldErrorText },
  };
}

async function caseB3() {
  await prepareCase({ planBody: plans.B3, thinking: true });
  const run = await runSend('VR-B3 思考+length');
  const text = textOf(run.ui);
  const thinkingShown = /这题需要先分析一下条件/.test(text);
  const noError = !run.ui.noticeText;
  return {
    pass: thinkingShown && noError && Boolean(run.ui.continueButton),
    evidence: {
      ...baseEvidence(run),
      thinkingShown,
      noErrorBubble: noError,
      continueButtonShown: Boolean(run.ui.continueButton),
      expectedButton: run.ui.continueButton,
    },
  };
}

async function caseC() {
  await prepareCase({ planBody: plans.C });
  const run = await runSend('VR-C 空流');
  const text = textOf(run.ui);
  const empty = /供应商没有返回任何内容/.test(text);
  return { pass: empty, evidence: { ...baseEvidence(run), emptyContentErrorShown: empty } };
}

async function caseD() {
  await prepareCase({ planBody: plans.D });
  const run = await runSend('VR-D 401');
  const text = textOf(run.ui);
  const friendly = /API Key 无效或没有权限（HTTP 401）/.test(text);
  const noControls = (run.ui.noticeControls || []).length === 0;
  const noOfficial = (run.ui.officialDeepSeekLinks || []).length === 0;
  return { pass: friendly && noControls && noOfficial, evidence: { ...baseEvidence(run), friendlyShown: friendly } };
}

async function caseE() {
  await prepareCase({ planBody: plans.E });
  const run = await runSend('VR-E 500 重试', { expectCalls: 2, settleTimeout: 20000 });
  const calls = run.bridge.chatCalls;
  const gap = calls.length >= 2 ? Math.round(calls[1].at - calls[0].at) : null;
  const success = /服务端重试成功/.test(textOf(run.ui));
  return { pass: calls.length === 2 && success, evidence: { ...baseEvidence(run), gapMs: gap, retrySuccessShown: success } };
}

const suites = [
  ['A', '正常流式+finish_reason', caseA],
  ['B2', '只有 thinking chunk（无 finish_reason）', caseB2],
  ['B3', '只有 thinking chunk + finish_reason=length', caseB3],
  ['C', '空流（仅 done）', caseC],
  ['D', '401 无前缀', caseD],
  ['E', '500 无前缀重试', caseE],
];

try {
  await setProvider('custom');
  await reload();
  for (const [id, name, fn] of suites) {
    log(`\n===== ${id} ${name} =====`);
    const started = Date.now();
    try {
      const entry = { id, name, seconds: 0, ...(await fn()) };
      entry.seconds = Math.round((Date.now() - started) / 100) / 10;
      results.push(entry);
      log(JSON.stringify({ id, name, pass: entry.pass, evidence: entry.evidence }, null, 2));
    } catch (error) {
      results.push({ id, name, pass: false, crashed: true, error: String(error?.message ?? error) });
      log('异常 =>', String(error?.message ?? error));
      try { await stopStreaming(); } catch {}
      try {
        await ensureForward();
        cdp = await connect({ retries: 40, delay: 500 });
        await reload();
      } catch {}
    }
  }
} finally {
  try {
    await setProvider(original.providerPref || original.providerNative || 'deepseek');
    await cdp.evaluate(`localStorage.setItem('chat-demo:thinking', ${js(original.thinkingLocal ?? 'false')})`).catch(() => {});
    await reload();
  } catch (error) {
    log('恢复现场失败 =>', String(error?.message ?? error));
  }
  const restored = await snapshotState().catch((error) => ({ error: String(error?.message ?? error) }));
  log('\n恢复后现场 =', JSON.stringify(restored));
  log('\n=== RESULT JSON ===');
  log(JSON.stringify({ original, restored, results }, null, 2));
  cdp.close();
}
