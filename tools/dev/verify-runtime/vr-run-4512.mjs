/*
 * 第三轮运行时验证（目标设备当前最新版：4.5.12 / versionCode 267）。
 *
 * 与第一、二轮相同的 JS 假桥方案：覆盖 window.CustomAndroid，经真实前端桥
 * window.__customBridgeDeliver 回灌事件，由真实页面代码消费；不发真实网络请求。
 *
 * 4.5.12 关键差异：第三方错误不再写 ApiError.status（改为内部 customStatus），
 * 因此 401/402 不应再出现 DeepSeek 官方「更换 API Key / 充值」入口。
 *
 * 用法：node vr-run-4512.mjs [caseId ...]
 */
import { connect, sleep, js } from './vr-lib.mjs';
import { execFileSync } from 'node:child_process';

const ADB = 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe';
const SERIAL = 'WWI7YPJBFQEE7DHY';
const adb = (...args) => execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8' });

const only = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const shouldRun = (id) => only.length === 0 || only.includes(id);

/** 设备可能被其它会话重启：取当前 pid 重新 forward。 */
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

// ---------------- 现场快照 ----------------
const snapshotState = () =>
  cdp.evaluate(`(() => {
    const cfg = (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR:' + e.message; } })();
    return {
      providerPref: (() => { try { return window.chatDisplayPrefs?.read?.('provider', ''); } catch (e) { return 'ERR'; } })(),
      providerNative: (() => { try { return window.DeepSeekAndroid?.getUiOption?.('provider') ?? ''; } catch (e) { return 'ERR'; } })(),
      providerLocal: (() => { try { return localStorage.getItem('chat-demo:provider'); } catch (e) { return 'ERR'; } })(),
      thinkingLocal: (() => { try { return localStorage.getItem('chat-demo:thinking'); } catch (e) { return 'ERR'; } })(),
      customConfig: cfg,
      mainScript: [...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null,
      appVersion: document.querySelector('meta[name="application-version"]')?.content ?? null,
    };
  })()`);

const original = await snapshotState();
log('原始现场 =', JSON.stringify(original));

const setProvider = (value) =>
  cdp.evaluate(`(() => {
    let saveOk = false;
    try { saveOk = window.chatDisplayPrefs.save('provider', ${js(value)}); } catch (e) { saveOk = 'ERR:' + e.message; }
    try { localStorage.setItem('chat-demo:provider', ${js(value)}); } catch (e) {}
    return { saveOk, read: window.chatDisplayPrefs.read('provider', '') };
  })()`);

const setThinking = (enabled) =>
  cdp.evaluate(`(() => {
    try {
      localStorage.setItem('chat-demo:thinking', ${js(enabled ? 'true' : 'false')});
      return localStorage.getItem('chat-demo:thinking');
    } catch (e) { return 'ERR:' + e.message; }
  })()`);

// ---------------- 页面操作 ----------------
const reload = async () => {
  await cdp.reload();
  await cdp.waitFor(`!!document.querySelector('textarea') && !!window.chatDisplayPrefs`, { timeout: 20000 });
  await sleep(400);
};

const installBridge = ({ planBody = '', baseUrl = 'https://fake.local/v1', model = 'fake-model' } = {}) =>
  cdp.evaluate(`(() => {
    window.__vr = { chatCalls: [], cancelCalls: [], planErrors: [] };
    window.__vrDeliver = (id, payload) => window.__customBridgeDeliver(id, JSON.stringify(payload));
    window.__vrChunk = (id, data) => window.__vrDeliver(id, { type: 'chunk', data: JSON.stringify(data) });
    const cfg = { name: 'VR 假供应商', baseUrl: ${js(baseUrl)}, model: ${js(model)}, hasKey: true, keyLength: 12 };
    window.CustomAndroid = {
      getConfig: () => JSON.stringify(cfg),
      saveConfig: () => JSON.stringify({ ok: true }),
      clear: () => {},
      clearKey: () => {},
      listModels: () => {},
      chat: (id, body) => {
        window.__vr.chatCalls.push({ id, body, at: performance.now(), t: Date.now() });
        try {
          if (typeof window.__vrPlan === 'function') window.__vrPlan(id, body, window.__vr.chatCalls.length);
        } catch (e) { window.__vr.planErrors.push(String((e && e.stack) || e)); }
      },
      cancel: (id) => { window.__vr.cancelCalls.push({ id, at: performance.now() }); },
    };
    window.__vrConfig = cfg;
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

const attachImage = () =>
  cdp.evaluate(`(() => {
    const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], 'vr-pixel.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return { types: [...dt.types], files: dt.files.length };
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

const waitSettled = async ({ timeout = 15000 } = {}) => {
  try {
    await cdp.waitFor(
      `(() => {
        const rows = [...document.querySelectorAll('[data-chat-role="assistant"]')];
        const last = rows[rows.length - 1];
        if (!last) return false;
        const copy = [...last.querySelectorAll('button')].some(
          (b) => b.getAttribute('aria-label') === '复制' && b.offsetParent
        );
        const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
        const stop = visible.some((b) => /停止/.test(b.getAttribute('aria-label') || ''));
        return copy && !stop;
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
          aria: el.getAttribute('aria-label'),
          href: el.getAttribute('href'),
        }))
      : [];
    const officialLinks = [...document.querySelectorAll('a[href*="platform.deepseek.com"]')].map((a) => a.getAttribute('href'));
    return {
      assistantCount: rows.length,
      lastAssistantText: last ? (last.innerText || '').trim() : null,
      mainText: main ? (main.innerText || '').trim() : null,
      noticeText: notice ? (notice.innerText || '').trim() : null,
      noticeControls: controls,
      officialDeepSeekLinks: officialLinks,
      bodyTail: document.body.innerText.slice(-700),
    };
  })()`);

const collectBridge = () =>
  cdp.evaluate(`(() => {
    const calls = (window.__vr?.chatCalls ?? []).map((call) => ({
      id: call.id,
      at: call.at,
      bodyLength: call.body.length,
      bodyHasImageUrl: call.body.includes('image_url'),
      imageUrlCount: (call.body.match(/image_url/g) || []).length,
      hasEnableThinking: call.body.includes('"enable_thinking"'),
      hasThinkingKey: call.body.includes('"thinking"'),
      hasIgnored: call.body.includes('已忽略'),
      bodyHead: call.body.slice(0, 200),
      bodyTail: call.body.slice(-320),
    }));
    return { chatCalls: calls, cancelCalls: window.__vr?.cancelCalls?.length ?? -1, planErrors: window.__vr?.planErrors ?? [] };
  })()`);

const waitChatCalls = async (n, timeout = 15000) =>
  cdp.waitFor(`(window.__vr?.chatCalls?.length ?? 0) >= ${n}`, { timeout, interval: 200 });

const runSend = async (text, { withImage = false, expectCalls = 1, callTimeout = 15000, settleTimeout = 15000 } = {}) => {
  if (withImage) {
    await attachImage();
    await cdp.waitFor(`!!document.querySelector('img[alt="vr-pixel.png"]')`, { timeout: 8000, interval: 200 }).catch(() => {});
  }
  if (text !== null && text !== undefined) await fillText(text);
  await waitSendReady();
  await sleep(250);
  const clicked = await clickSend();
  if (clicked !== 'clicked') return { sendFailed: true, clicked };
  await waitChatCalls(expectCalls, callTimeout);
  const settle = await waitSettled({ timeout: settleTimeout });
  const ui = await collectUi();
  const bridge = await collectBridge();
  return { sendFailed: false, settle, ui, bridge };
};

// ---------------- 用例计划 ----------------
const plans = {
  A: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '你好' } }] }), 60);
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '，世界' }, finish_reason: 'stop' }] }), 150);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 240);
  `,
  B: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '正常收尾回答' } }] }), 60);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 180);
  `,
  B2: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { reasoning_content: '让我先想一想这个问题…' } }] }), 60);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 200);
  `,
  C: `
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 80);
  `,
  D: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error', status: 401, message: '{"error":{"message":"Authentication failed"}}'
    }), 80);
  `,
  D2: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error', status: 402, message: '{"error":{"message":"Insufficient balance"}}'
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
  R2: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, {
        type: 'error', status: 500, message: '<html>502 Bad Gateway image proxy</html>'
      }), 80);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: 'HTML五百重试成功' }, finish_reason: 'stop' }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 170);
    }
  `,
  F: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, {
        type: 'error', status: 400, message: '{"error":{"message":"unknown parameter: enable_thinking"}}'
      }), 80);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '参数重试成功' }, finish_reason: 'stop' }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 170);
    }
  `,
  G: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, {
        type: 'error', status: 400, message: '{"error":{"message":"This model does not support image input"}}'
      }), 80);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '去图后回答成功' }, finish_reason: 'stop' }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 170);
    }
  `,
  G2: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, {
        type: 'error', status: 400,
        message: '{"error":{"message":"unknown variant \\u0060image_url\\u0060, expected \\u0060text\\u0060"}}'
      }), 80);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: 'DeepSeek 文案去图成功' }, finish_reason: 'stop' }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 170);
    }
  `,
  J: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error', status: 400, message: '{"error":{"message":"The image is too large to process"}}'
    }), 80);
  `,
  H1: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, {
        type: 'error', status: 429, message: '{"error":{"message":"Rate limit exceeded"}}'
      }), 60);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '429 重试成功' }, finish_reason: 'stop' }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 170);
    }
  `,
  H2: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error',
      message: '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1><hr>nginx</body></html>'
    }), 80);
  `,
  H3: `
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 80);
  `,
  R3: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error', status: 413, message: '<html><body>Request Entity Too Large</body></html>'
    }), 80);
  `,
};

const primePlan = `
  setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '预热回答' }, finish_reason: 'stop' }] }), 60);
  setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 160);
`;

const textOf = (ui) => `${ui?.noticeText ?? ''}\n${ui?.lastAssistantText ?? ''}\n${ui?.bodyTail ?? ''}`;

// ---------------- 执行骨架 ----------------
async function prepareCase({ planBody, baseUrl = 'https://fake.local/v1', model = 'fake-model', thinking = false }) {
  await reload();
  await setProvider('custom');
  await setThinking(thinking);
  if (thinking) await reload();
  const bridge = await installBridge({ planBody, baseUrl, model });
  if (!bridge?.deliver) throw new Error('页面里没有 __customBridgeDeliver，前端桥未安装');
}

async function primeTitledSession() {
  await prepareCase({ planBody: primePlan });
  const prime = await runSend('VR-预热标题');
  const ok = /预热回答/.test(textOf(prime.ui));
  await sleep(500);
  return { ok, prime };
}

const baseEvidence = (run) => ({
  chatCalls: run.bridge.chatCalls.length,
  noticeText: run.ui.noticeText,
  mainText: run.ui.mainText,
  lastAssistantText: run.ui.lastAssistantText,
  noticeControls: run.ui.noticeControls,
  officialDeepSeekLinks: run.ui.officialDeepSeekLinks,
});

// ---------------- 用例 ----------------
async function caseA() {
  await prepareCase({ planBody: plans.A });
  const run = await runSend('VR-A 正常流式');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const ok = textOf(run.ui).includes('你好，世界') && !run.ui.noticeText;
  return { pass: ok, evidence: { ...baseEvidence(run), textMatched: ok } };
}

async function caseB() {
  await prepareCase({ planBody: plans.B });
  const run = await runSend('VR-B 缺 finish_reason');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const shown = /正常收尾回答/.test(text);
  const interrupted = /中途断开/.test(text);
  return {
    pass: shown && !run.ui.noticeText && !interrupted,
    evidence: { ...baseEvidence(run), textShown: shown, interruptedShown: interrupted, noticeShown: Boolean(run.ui.noticeText) },
  };
}

async function caseB2() {
  await prepareCase({ planBody: plans.B2, thinking: true });
  const run = await runSend('VR-B2 只有思考');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const thinkingOnly = /模型只返回了思考过程/.test(text);
  return {
    pass: thinkingOnly && run.bridge.chatCalls.length === 1,
    evidence: { ...baseEvidence(run), thinkingOnlyShown: thinkingOnly },
  };
}

async function caseC() {
  await prepareCase({ planBody: plans.C });
  const run = await runSend('VR-C 新会话首条空流');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const empty = /供应商没有返回任何内容/.test(text);
  const interrupted = /中途断开/.test(text);
  const blank = !(run.ui.lastAssistantText || '').trim() && !run.ui.noticeText;
  return {
    pass: empty && !interrupted,
    evidence: { ...baseEvidence(run), emptyContentErrorShown: empty, interruptedShown: interrupted, blankReply: blank },
  };
}

async function caseD() {
  await prepareCase({ planBody: plans.D });
  const run = await runSend('VR-D 401 无前缀');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const friendly = /API Key 无效或没有权限（HTTP 401）/.test(text);
  const noControls = (run.ui.noticeControls || []).length === 0;
  const noOfficial = (run.ui.officialDeepSeekLinks || []).length === 0;
  return {
    pass: friendly && noControls && noOfficial,
    evidence: {
      ...baseEvidence(run),
      friendlyShown: friendly,
      hasChangeApiKeyButton: !noControls,
      note: '4.5.12 不再把 status 写进 ApiError，401 应显示 friendlyError 中文原文且无 DeepSeek 官方入口',
    },
  };
}

async function caseD2() {
  await prepareCase({ planBody: plans.D2 });
  const run = await runSend('VR-D2 402 无前缀');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const friendly = /账户余额或额度不足（HTTP 402）/.test(text);
  const noControls = (run.ui.noticeControls || []).length === 0;
  const noOfficial = (run.ui.officialDeepSeekLinks || []).length === 0;
  return {
    pass: friendly && noControls && noOfficial,
    evidence: { ...baseEvidence(run), friendlyShown: friendly, hasTopUpLink: !noControls },
  };
}

async function caseE() {
  await prepareCase({ planBody: plans.E });
  const run = await runSend('VR-E 500 重试', { expectCalls: 2, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const calls = run.bridge.chatCalls;
  const gap = calls.length >= 2 ? Math.round(calls[1].at - calls[0].at) : null;
  const success = /服务端重试成功/.test(textOf(run.ui));
  return { pass: calls.length === 2 && success, evidence: { ...baseEvidence(run), gapMs: gap, retrySuccessShown: success } };
}

async function caseR2() {
  await prepareCase({ planBody: plans.R2 });
  const run = await runSend('VR-R2 500 HTML', { expectCalls: 2, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const calls = run.bridge.chatCalls;
  const gap = calls.length >= 2 ? Math.round(calls[1].at - calls[0].at) : null;
  const text = textOf(run.ui);
  const success = /HTML五百重试成功/.test(text);
  const webpageError = /网页错误页/.test(text);
  return {
    pass: calls.length === 2 && success && !webpageError,
    evidence: { ...baseEvidence(run), gapMs: gap, retryCount: calls.length, retrySuccessShown: success, webpageErrorShown: webpageError },
  };
}

async function caseF() {
  await prepareCase({ planBody: plans.F, baseUrl: 'https://api.siliconflow.cn/v1', thinking: true });
  const run = await runSend('VR-F 参数被拒重试', { expectCalls: 2, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const calls = run.bridge.chatCalls;
  const first = calls[0] || {};
  const second = calls[1] || {};
  const success = /参数重试成功/.test(textOf(run.ui));
  const pass =
    calls.length === 2 &&
    first.hasEnableThinking === true &&
    second.hasEnableThinking === false &&
    second.hasThinkingKey === false &&
    success;
  return {
    pass,
    evidence: {
      ...baseEvidence(run),
      firstBodyHasEnableThinking: first.hasEnableThinking ?? null,
      secondBodyHasEnableThinking: second.hasEnableThinking ?? null,
      secondBodyHasThinkingKey: second.hasThinkingKey ?? null,
      retrySuccessShown: success,
    },
  };
}

async function caseG() {
  await prepareCase({ planBody: plans.G });
  const run = await runSend(null, { withImage: true, expectCalls: 2, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const calls = run.bridge.chatCalls;
  const first = calls[0] || {};
  const second = calls[1] || {};
  const success = /去图后回答成功/.test(textOf(run.ui));
  const pass =
    calls.length === 2 &&
    first.bodyHasImageUrl === true &&
    second.bodyHasImageUrl === false &&
    second.hasIgnored === true &&
    success;
  return {
    pass,
    evidence: {
      ...baseEvidence(run),
      firstBodyHasImageUrl: first.bodyHasImageUrl ?? null,
      secondBodyHasImageUrl: second.bodyHasImageUrl ?? null,
      secondBodyHasIgnored: second.hasIgnored ?? null,
      secondBodyTail: second.bodyTail,
      retrySuccessShown: success,
    },
  };
}

async function caseG2() {
  await prepareCase({ planBody: plans.G2 });
  const run = await runSend(null, { withImage: true, expectCalls: 2, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const calls = run.bridge.chatCalls;
  const first = calls[0] || {};
  const second = calls[1] || {};
  const success = /DeepSeek 文案去图成功/.test(textOf(run.ui));
  const pass =
    calls.length === 2 && first.bodyHasImageUrl === true && second.bodyHasImageUrl === false && success;
  return {
    pass,
    evidence: {
      ...baseEvidence(run),
      firstBodyHasImageUrl: first.bodyHasImageUrl ?? null,
      secondBodyHasImageUrl: second.bodyHasImageUrl ?? null,
      secondBodyHasIgnored: second.hasIgnored ?? null,
      retrySuccessShown: success,
    },
  };
}

async function caseJ() {
  await prepareCase({ planBody: plans.J });
  const run = await runSend(null, { withImage: true, expectCalls: 1, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  await sleep(1500);
  const bridge = await collectBridge();
  return {
    pass: bridge.chatCalls.length === 1,
    evidence: {
      ...baseEvidence(run),
      chatCalls: bridge.chatCalls.length,
      firstBodyHasImageUrl: bridge.chatCalls[0]?.bodyHasImageUrl ?? null,
      note: 'The image is too large → 不应去图重试，chat 只能 1 次',
    },
  };
}

async function caseH1() {
  await prepareCase({ planBody: plans.H1 });
  const run = await runSend('VR-H1 429 重试', { expectCalls: 2, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const calls = run.bridge.chatCalls;
  const gap = calls.length >= 2 ? Math.round(calls[1].at - calls[0].at) : null;
  const success = /429 重试成功/.test(textOf(run.ui));
  return { pass: calls.length === 2 && success, evidence: { ...baseEvidence(run), gapMs: gap, retrySuccessShown: success } };
}

async function caseH2() {
  await prepareCase({ planBody: plans.H2 });
  const run = await runSend('VR-H2 无状态 HTML');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const friendly = /网页错误页/.test(textOf(run.ui));
  return { pass: friendly, evidence: { ...baseEvidence(run), friendlyShown: friendly } };
}

async function caseH3() {
  const primed = await primeTitledSession();
  if (!primed.ok) return { pass: false, reason: '预热会话失败', evidence: { primed } };
  await installBridge({ planBody: plans.H3 });
  const run = await runSend('VR-H3 已有标题空流');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const empty = /供应商没有返回任何内容/.test(text);
  const thinkingOnly = /模型只返回了思考过程/.test(text);
  const blank = !(run.ui.lastAssistantText || '').trim() && !run.ui.noticeText;
  return {
    pass: (empty || thinkingOnly) && !blank,
    evidence: { ...baseEvidence(run), emptyContentErrorShown: empty, thinkingOnlyShown: thinkingOnly, blankReply: blank, primed: primed.ok },
  };
}

async function caseR3() {
  await prepareCase({ planBody: plans.R3 });
  const run = await runSend('VR-R3 413 HTML');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const tooLarge = /请求体太大（HTTP 413）/.test(text);
  const webpageError = /网页错误页/.test(text);
  return {
    pass: tooLarge && !webpageError && run.bridge.chatCalls.length === 1,
    supplementary: true,
    evidence: { ...baseEvidence(run), tooLargeShown: tooLarge, webpageErrorShown: webpageError },
  };
}

const suites = [
  ['A', '正常流式+finish_reason', caseA],
  ['B', '出正文后无 finish_reason 正常收尾', caseB],
  ['B2', '只有 thinking chunk', caseB2],
  ['C', '新会话首条空流', caseC],
  ['D', '401 无前缀：中文+无官方入口', caseD],
  ['D2', '402 无前缀：中文+无官方充值链接', caseD2],
  ['E', '500 无前缀：中文+重试 2 次', caseE],
  ['R2', '500+HTML：按 5xx 重试 2 次', caseR2],
  ['F', '参数被拒重试', caseF],
  ['G', '不支持图片去图重试', caseG],
  ['G2', 'unknown variant image_url 去图', caseG2],
  ['J', 'image too large 不去图', caseJ],
  ['H1', '429 重试', caseH1],
  ['H2', '无状态 HTML 错误页', caseH2],
  ['H3', '已有标题空流', caseH3],
  ['R3', '补充：413+HTML 状态码优先', caseR3],
];

/** 页面可能被其它会话重启/抢走：重取 pid、重连、reload。 */
async function repair() {
  try { cdp.close(); } catch {}
  await ensureForward();
  cdp = await connect({ retries: 40, delay: 500 });
  try { await reload(); } catch {}
}

try {
  const saved = await setProvider('custom');
  log('切换供应商 =>', JSON.stringify(saved));
  await reload();

  for (const [id, name, fn] of suites) {
    if (!shouldRun(id)) continue;
    log(`\n===== ${id} ${name} =====`);
    const started = Date.now();
    try {
      const result = await fn();
      const entry = { id, name, seconds: Math.round((Date.now() - started) / 100) / 10, ...result };
      results.push(entry);
      log(JSON.stringify({ id, name, pass: entry.pass, evidence: entry.evidence }, null, 2));
    } catch (error) {
      results.push({ id, name, pass: false, crashed: true, error: String(error?.message ?? error) });
      log('异常 =>', String(error?.message ?? error));
      try { await stopStreaming(); } catch {}
      try { await repair(); } catch (repairError) { log('repair 失败 =>', String(repairError?.message ?? repairError)); }
    }
  }
} finally {
  try {
    await setProvider(original.providerPref || original.providerNative || 'deepseek');
    if (original.thinkingLocal === null) await setThinking(false);
    else await cdp.evaluate(`localStorage.setItem('chat-demo:thinking', ${js(original.thinkingLocal)})`).catch(() => {});
    await reload();
  } catch (error) {
    log('恢复 provider/thinking 失败 =>', String(error?.message ?? error));
  }
  const restored = await snapshotState().catch((error) => ({ error: String(error?.message ?? error) }));
  log('\n恢复后现场 =', JSON.stringify(restored));
  log('\n=== RESULT JSON ===');
  log(JSON.stringify({ original, restored, results }, null, 2));
  cdp.close();
}
