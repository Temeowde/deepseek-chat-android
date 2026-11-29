/*
 * 第三轮运行时验证（4.5.11 / 266）：自定义 OpenAI 兼容通道容错改造。
 *
 * 与第一、二轮相同的 JS 假桥方案：覆盖 window.CustomAndroid，经真实前端桥
 * window.__customBridgeDeliver 回灌事件，由真实页面代码消费；不发真实网络请求。
 *
 * 用法：node vr-run3.mjs [caseId ...]（默认跑 B/C/B2/G2/R2/回归/401-402 按钮全部）
 */
import { connect, sleep, js } from './vr-lib.mjs';

const only = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const shouldRun = (id) => only.length === 0 || only.includes(id);

const cdp = await connect();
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
      if (${enabled}) localStorage.setItem('chat-demo:thinking', 'true');
      else localStorage.setItem('chat-demo:thinking', 'false');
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
    const diag = await cdp.evaluate(`(() => {
      const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
      return {
        visibleLabels: visible.map((b) => b.getAttribute('aria-label')).filter(Boolean).slice(0, 40),
        assistantCount: document.querySelectorAll('[data-chat-role="assistant"]').length,
        chatCalls: window.__vr?.chatCalls?.length ?? -1,
        bodyTail: document.body.innerText.slice(-900),
      };
    })()`).catch((error) => ({ error: String(error?.message ?? error) }));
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
    return {
      assistantCount: rows.length,
      lastAssistantText: last ? (last.innerText || '').trim() : null,
      mainText: main ? (main.innerText || '').trim() : null,
      noticeText: notice ? (notice.innerText || '').trim() : null,
      noticeControls: controls,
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
  // B：出正文后 done，无 finish_reason → 本轮期望正常收尾、不报错
  B: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '正常收尾回答' } }] }), 60);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 180);
  `,
  // B2：只有思考增量，再 done → 期望「模型只返回了思考过程」
  B2: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { reasoning_content: '让我先想一想这个问题…' } }] }), 60);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 200);
  `,
  C: `
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 80);
  `,
  // D2：401 无 HTTP 前缀 → 中文 + 更换 API Key 按钮
  D2: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error', status: 401, message: '{"error":{"message":"Authentication failed"}}'
    }), 80);
  `,
  // D3：402 无 HTTP 前缀 → 中文 + 充值入口
  D3: `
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
  // G2：DeepSeek 系文案 → 去图重试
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
  // H2：无状态码的 HTML 错误页 → 网页错误页
  H2: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error',
      message: '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1><hr>nginx</body></html>'
    }), 80);
  `,
  H3: `
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 80);
  `,
  // R2：500 + HTML body → 按 5xx 处理并重试一次
  R2: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, {
        type: 'error', status: 500, message: '<html><body>502 Bad Gateway image proxy</body></html>'
      }), 80);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: 'HTML五百重试成功' }, finish_reason: 'stop' }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 170);
    }
  `,
  // R3（补充）：413 + HTML body → 应按 413 翻译，而不是网页错误页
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
});

// ---------------- 用例 ----------------
async function caseA() {
  await prepareCase({ planBody: plans.A });
  const run = await runSend('VR-A 正常流式');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const ok = textOf(run.ui).includes('你好，世界');
  return { pass: ok, evidence: { ...baseEvidence(run), textMatched: ok } };
}

async function caseB() {
  await prepareCase({ planBody: plans.B });
  const run = await runSend('VR-B 缺 finish_reason');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const shown = /正常收尾回答/.test(text);
  const interrupted = /中途断开/.test(text);
  const notice = Boolean(run.ui.noticeText);
  return {
    pass: shown && !notice && !interrupted,
    evidence: { ...baseEvidence(run), textShown: shown, interruptedShown: interrupted, noticeShown: notice },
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
    evidence: {
      ...baseEvidence(run),
      thinkingOnlyShown: thinkingOnly,
      note: '只有 thinking_delta，没有正文；应报「模型只返回了思考过程」且不重试',
    },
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
    pass: empty,
    evidence: { ...baseEvidence(run), emptyContentErrorShown: empty, interruptedShown: interrupted, blankReply: blank },
  };
}

async function caseD2() {
  await prepareCase({ planBody: plans.D2 });
  const run = await runSend('VR-D2 401');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const friendly = /API Key 无效/.test(text);
  const controls = run.ui.noticeControls || [];
  const apiKeyButton = controls.some((c) => /更换\s*API\s*Key|changeApiKey/i.test(c.text || '') || /更换\s*API/i.test(c.text || ''));
  return {
    pass: friendly && apiKeyButton,
    evidence: { ...baseEvidence(run), friendlyShown: friendly, apiKeyButton, controls },
  };
}

async function caseD3() {
  await prepareCase({ planBody: plans.D3 });
  const run = await runSend('VR-D3 402');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const friendly = /余额|额度|充值/.test(text);
  const controls = run.ui.noticeControls || [];
  const topUp = controls.some((c) => /充值|top.?up/i.test(c.text || '') || /top.?up/i.test(c.href || ''));
  return {
    pass: friendly && topUp,
    evidence: { ...baseEvidence(run), friendlyShown: friendly, topUpEntry: topUp, controls },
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
  const pass = calls.length === 2 && first.bodyHasImageUrl === true && second.bodyHasImageUrl === false && success;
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

async function caseG2() {
  await prepareCase({ planBody: plans.G2 });
  const run = await runSend(null, { withImage: true, expectCalls: 2, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const calls = run.bridge.chatCalls;
  const first = calls[0] || {};
  const second = calls[1] || {};
  const success = /DeepSeek 文案去图成功/.test(textOf(run.ui));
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
      retrySuccessShown: success,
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
  const blank = !(run.ui.lastAssistantText || '').trim() && !run.ui.noticeText;
  return { pass: empty && !blank, evidence: { ...baseEvidence(run), emptyContentErrorShown: empty, blankReply: blank, primed: primed.ok } };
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
    pass: calls.length === 2 && success,
    evidence: {
      ...baseEvidence(run),
      gapMs: gap,
      retryCount: calls.length,
      retrySuccessShown: success,
      webpageErrorShown: webpageError,
      note: 'status=500 且 body 是 HTML：应走 5xx 分支并自动重试，不被 HTML 分支吞掉',
    },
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
    pass: tooLarge && !webpageError,
    supplementary: true,
    evidence: { ...baseEvidence(run), tooLargeShown: tooLarge, webpageErrorShown: webpageError },
  };
}

const suites = [
  ['A', '回归：正常流式+finish_reason', caseA],
  ['B', '重测：缺 finish_reason 正常收尾', caseB],
  ['B2', '新增：只有思考增量', caseB2],
  ['C', '重测：新会话首条空流', caseC],
  ['G2', '新增：DeepSeek 图片文案去图', caseG2],
  ['R2', '新增：500+HTML 按 5xx 重试', caseR2],
  ['E', '回归：500 重试', caseE],
  ['F', '回归：参数被拒重试', caseF],
  ['G', '回归：不支持图片去图', caseG],
  ['H1', '回归：429 重试', caseH1],
  ['H2', '回归：无状态 HTML 错误页', caseH2],
  ['H3', '回归：已有标题空流', caseH3],
  ['D2', '401 报错与「更换 API Key」入口', caseD2],
  ['D3', '402 报错与「充值」入口', caseD3],
  ['R3', '补充：413+HTML 状态码优先', caseR3],
];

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
      try { await reload(); } catch {}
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
