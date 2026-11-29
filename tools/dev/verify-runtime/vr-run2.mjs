/*
 * 第二轮运行时验证（4.5.10 / 265）：自定义 OpenAI 兼容通道容错改造。
 *
 * 与第一轮相同的 JS 假桥方案：覆盖 window.CustomAndroid，经真实前端桥
 * window.__customBridgeDeliver 回灌事件，由真实页面代码消费；不发真实网络请求。
 *
 * 用法：node vr-run2.mjs [caseId ...]   （默认跑 A-H；caseC2/I/J/K 为补充观察）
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
      else localStorage.removeItem('chat-demo:thinking');
      return localStorage.getItem('chat-demo:thinking');
    } catch (e) { return 'ERR:' + e.message; }
  })()`);

// ---------------- 页面操作 ----------------
const reload = async () => {
  await cdp.reload();
  await cdp.waitFor(`!!document.querySelector('textarea') && !!window.chatDisplayPrefs`, { timeout: 20000 });
  await sleep(400);
};

/** 安装 JS 假桥。config 可覆盖 baseUrl/model；planBody 是注入页面的计划函数体。 */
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

const sendButtonExpr = `(() => {
  const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
  const send = visible.find((b) => b.getAttribute('aria-label') === '发送');
  return send ? send.getAttribute('aria-disabled') !== 'true' : false;
})()`;

const waitSendReady = (timeout = 12000) => cdp.waitFor(sendButtonExpr, { timeout, interval: 200 });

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
    return {
      assistantCount: rows.length,
      lastAssistantText: last ? (last.innerText || '').trim() : null,
      mainText: main ? (main.innerText || '').trim() : null,
      noticeText: notice ? (notice.innerText || '').trim() : null,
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
    return {
      chatCalls: calls,
      cancelCalls: window.__vr?.cancelCalls?.length ?? -1,
      planErrors: window.__vr?.planErrors ?? [],
    };
  })()`);

const waitChatCalls = async (n, timeout = 15000) =>
  cdp.waitFor(`(window.__vr?.chatCalls?.length ?? 0) >= ${n}`, { timeout, interval: 200 });

/** 一次完整发送（文本或纯图片）。 */
const runSend = async (
  text,
  { withImage = false, expectCalls = 1, callTimeout = 15000, settleTimeout = 15000 } = {}
) => {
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
  await sleep(callTimeout === 15000 ? 0 : 100);
  const settle = await waitSettled({ timeout: settleTimeout });
  const ui = await collectUi();
  const bridge = await collectBridge();
  return { sendFailed: false, settle, ui, bridge };
};

// ---------------- 用例计划 ----------------
const plans = {
  // A：正常流式，最后一个 chunk 带 finish_reason
  A: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '你好' } }] }), 60);
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '，世界' }, finish_reason: 'stop' }] }), 150);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 240);
  `,
  // B：有正文但没有 finish_reason 就 done
  B: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '前半段回答' } }] }), 60);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 180);
  `,
  // C：新会话第一条消息，只有 done，没有任何 chunk
  C: `
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 80);
  `,
  // C2（补充）：只有 finish_reason、没有正文 delta 的空流
  C2: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: {}, finish_reason: 'stop' }] }), 60);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 160);
  `,
  // D：401，原生真实形态（message 只有响应体，没有 HTTP 前缀）
  D: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error', status: 401, message: '{"error":{"message":"Authentication failed"}}'
    }), 80);
  `,
  // E：500，原生真实形态 → 应翻译 + 自动重试一次
  E: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, { type: 'error', status: 500, message: 'Internal server error' }), 80);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '服务端重试成功' }, finish_reason: 'stop' }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 170);
    }
  `,
  // F：参数被拒 → 去掉思考扩展参数重试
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
  // G：纯图片消息 → 去图 + 占位文本重试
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
  // H1：429 重试（原生真实形态）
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
  // H2：HTML 错误页
  H2: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error', status: 200,
      message: '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1><hr>nginx</body></html>'
    }), 80);
  `,
  // H3：已有标题会话的空流（只有 done）
  H3: `
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 80);
  `,
  // I（补充）：已产出正文后再报错 → 不重试
  I: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '已经产出的内容' } }] }), 60);
    setTimeout(() => window.__vrDeliver(id, { type: 'error', status: 500, message: 'Internal server error' }), 180);
  `,
  // J（补充）：图片错误文案不匹配（too large）→ 不应触发去图重试
  J: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error', status: 400, message: '{"error":{"message":"image too large: maximum 5 MB"}}'
    }), 80);
  `,
  // K（补充）：413 状态码翻译
  K: `
    setTimeout(() => window.__vrDeliver(id, { type: 'error', status: 413, message: 'Request entity too large' }), 80);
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
  const interrupted = /供应商连接中途断开了/.test(text);
  const partialShown = /前半段回答/.test(text);
  return {
    pass: interrupted && partialShown,
    evidence: { ...baseEvidence(run), interruptedShown: interrupted, partialTextShown: partialShown },
  };
}

async function caseC() {
  await prepareCase({ planBody: plans.C });
  const run = await runSend('VR-C 新会话首条空流');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const emptyError = /供应商没有返回任何内容/.test(text);
  const interrupted = /供应商连接中途断开了/.test(text);
  const blank = !(run.ui.lastAssistantText || '').trim() && !run.ui.noticeText;
  return {
    pass: emptyError,
    evidence: {
      ...baseEvidence(run),
      expectedText: '供应商没有返回任何内容',
      emptyErrorShown: emptyError,
      interruptedShown: interrupted,
      blankReply: blank,
    },
  };
}

async function caseC2() {
  await prepareCase({ planBody: plans.C2 });
  const run = await runSend('VR-C2 finish_reason 空流');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  return {
    pass: /供应商没有返回任何内容/.test(text),
    supplementary: true,
    evidence: { ...baseEvidence(run), emptyErrorShown: /供应商没有返回任何内容/.test(text) },
  };
}

async function caseD() {
  await prepareCase({ planBody: plans.D });
  const run = await runSend('VR-D 401 无前缀');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  // status=401 进入 ApiError 后，界面会用标准 401 模板（describeReply 的 unauthorized 分支），
  // 而不是显示 friendlyError 的原文；只要出现中文 401 提示且没有原始英文 body 即视为通过。
  const friendly = /API Key 无效/.test(text);
  const rawBodyShown = /Authentication failed/.test(text);
  return {
    pass: friendly && !rawBodyShown,
    evidence: {
      ...baseEvidence(run),
      friendlyShown: friendly,
      rawBodyShown,
      note: 'status=401 已进入 ApiError：界面走标准 401 模板「API Key 无效或已被删除…」并带「更换 API Key」按钮',
    },
  };
}

async function caseE() {
  await prepareCase({ planBody: plans.E });
  const run = await runSend('VR-E 500 重试', { expectCalls: 2, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const calls = run.bridge.chatCalls;
  const gap = calls.length >= 2 ? Math.round(calls[1].at - calls[0].at) : null;
  const text = textOf(run.ui);
  const retrySuccess = /服务端重试成功/.test(text);
  return {
    pass: calls.length === 2 && retrySuccess,
    evidence: {
      ...baseEvidence(run),
      gapMs: gap,
      retrySuccessShown: retrySuccess,
      note: '第一次 500 被翻译成含「HTTP 500」的内部错误并触发重试；重试成功后用户只看到最终回答',
    },
  };
}

async function caseF() {
  await prepareCase({ planBody: plans.F, baseUrl: 'https://api.siliconflow.cn/v1', thinking: true });
  const run = await runSend('VR-F 参数被拒重试', { expectCalls: 2, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const calls = run.bridge.chatCalls;
  const first = calls[0] || {};
  const second = calls[1] || {};
  const text = textOf(run.ui);
  const success = /参数重试成功/.test(text);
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
      firstBodyHead: first.bodyHead,
      secondBodyHead: second.bodyHead,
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
  const text = textOf(run.ui);
  const success = /去图后回答成功/.test(text);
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
      firstImageUrlCount: first.imageUrlCount ?? null,
      secondBodyHasImageUrl: second.bodyHasImageUrl ?? null,
      secondBodyHasIgnored: second.hasIgnored ?? null,
      secondBodyTail: second.bodyTail,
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
  const text = textOf(run.ui);
  return {
    pass: calls.length === 2 && /429 重试成功/.test(text),
    evidence: { ...baseEvidence(run), gapMs: gap, retrySuccessShown: /429 重试成功/.test(text) },
  };
}

async function caseH2() {
  await prepareCase({ planBody: plans.H2 });
  const run = await runSend('VR-H2 HTML 错误页');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  return {
    pass: /网页错误页/.test(text),
    evidence: { ...baseEvidence(run), friendlyShown: /网页错误页/.test(text) },
  };
}

async function caseH3() {
  const primed = await primeTitledSession();
  if (!primed.ok) return { pass: false, reason: '预热会话失败', evidence: { primed } };
  await installBridge({ planBody: plans.H3 });
  const run = await runSend('VR-H3 已有标题空流');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  const interrupted = /供应商连接中途断开了/.test(text);
  const emptyError = /供应商没有返回任何内容/.test(text);
  const blank = !(run.ui.lastAssistantText || '').trim() && !run.ui.noticeText;
  return {
    pass: interrupted && !blank,
    evidence: {
      ...baseEvidence(run),
      interruptedShown: interrupted,
      emptyErrorShown: emptyError,
      blankReply: blank,
      primed: primed.ok,
    },
  };
}

async function caseI() {
  await prepareCase({ planBody: plans.I });
  const run = await runSend('VR-I 已产出后报错', { expectCalls: 1, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  await sleep(1500);
  const bridge = await collectBridge();
  const text = textOf(run.ui);
  const partialShown = /已经产出的内容/.test(text);
  const errorShown = Boolean(run.ui.noticeText);
  return {
    pass: bridge.chatCalls.length === 1 && partialShown && errorShown,
    supplementary: true,
    evidence: {
      chatCalls: bridge.chatCalls.length,
      partialContentShown: partialShown,
      errorShown,
      noticeText: run.ui.noticeText,
      note: '已产出正文后遇 500：按新逻辑不重试（chat 只调用 1 次）；界面显示部分正文 + 中文错误模板',
    },
  };
}

async function caseJ() {
  await prepareCase({ planBody: plans.J });
  const run = await runSend(null, { withImage: true, expectCalls: 1, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  await sleep(1200);
  const bridge = await collectBridge();
  return {
    pass: bridge.chatCalls.length === 1,
    supplementary: true,
    evidence: {
      chatCalls: bridge.chatCalls.length,
      firstBodyHasImageUrl: bridge.chatCalls[0]?.bodyHasImageUrl ?? null,
      noticeText: run.ui.noticeText,
      note: '图片错误文案不含 not support/unsupported/invalid content，按新逻辑不应去图重试',
    },
  };
}

async function caseK() {
  await prepareCase({ planBody: plans.K });
  const run = await runSend('VR-K 413');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: run };
  const text = textOf(run.ui);
  return {
    pass: /请求体太大/.test(text),
    supplementary: true,
    evidence: { ...baseEvidence(run), friendlyShown: /请求体太大/.test(text) },
  };
}

const suites = [
  ['A', '正常流式+finish_reason', caseA],
  ['B', '缺 finish_reason → 中断报错', caseB],
  ['C', '新会话首条空流', caseC],
  ['D', '401 无 HTTP 前缀', caseD],
  ['E', '500 无 HTTP 前缀 → 重试', caseE],
  ['F', '参数被拒 → 去扩展参数重试', caseF],
  ['G', '纯图片消息 → 去图+占位重试', caseG],
  ['H1', '回归：429 重试', caseH1],
  ['H2', '回归：HTML 错误页', caseH2],
  ['H3', '回归：已有标题空流', caseH3],
  ['C2', '补充：finish_reason 空流', caseC2],
  ['I', '补充：已产出后不重试', caseI],
  ['J', '补充：图片错误收紧', caseJ],
  ['K', '补充：413 翻译', caseK],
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
