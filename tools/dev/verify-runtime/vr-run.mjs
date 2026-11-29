/*
 * 运行时验证：第三方/自定义 OpenAI 兼容 API 容错改造（设备已安装 4.5.9 / 264）。
 *
 * 做法：用 CDP 在真实 WebView 页面里覆盖 window.CustomAndroid（JS 侧假桥），
 * 不发起任何真实网络请求；事件通过真实前端桥 window.__customBridgeDeliver 回灌，
 * 由真实前端代码（web/src/services/custom/*）消费。
 *
 * 用法：
 *   node vr-run.mjs                 # 跑全部用例
 *   node vr-run.mjs case1 case5     # 只跑指定用例
 * 环境变量 CDP_PORT（默认 10200）。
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
      customConfig: cfg,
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

// ---------------- 页面操作 ----------------
const reload = async () => {
  await cdp.reload();
  await cdp.waitFor(`!!document.querySelector('textarea') && !!window.chatDisplayPrefs`, { timeout: 20000 });
  await sleep(400);
};

/** 安装 JS 假桥；planBody 是注入到页面里的计划函数体。 */
const installBridge = (planBody) =>
  cdp.evaluate(`(() => {
    window.__vr = { chatCalls: [], cancelCalls: [], planErrors: [], uiErrors: [] };
    window.__vrDeliver = (id, payload) => window.__customBridgeDeliver(id, JSON.stringify(payload));
    window.__vrChunk = (id, data) => window.__vrDeliver(id, { type: 'chunk', data: JSON.stringify(data) });
    const cfg = { name: 'VR 假供应商', baseUrl: 'https://fake.local/v1', model: 'fake-model', hasKey: true, keyLength: 12 };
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
        } catch (e) { window.__vr.planErrors.push(String(e && e.stack || e)); }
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

/** 把一张 1x1 PNG 作为草稿附件放进输入框（模拟用户拖入图片）。 */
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

const findSendButton = () =>
  cdp.evaluate(`(() => {
    const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
    const send = visible.find((b) => b.getAttribute('aria-label') === '发送');
    if (send) return { found: true, label: send.getAttribute('aria-label') };
    return {
      found: false,
      labels: visible.map((b) => b.getAttribute('aria-label')).filter(Boolean).slice(0, 40),
    };
  })()`);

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
        visibleLabels: visible.map((b) => b.getAttribute('aria-label')).filter(Boolean).slice(0, 60),
        buttons: [...document.querySelectorAll('button')].slice(0, 60).map((b) => ({
          label: b.getAttribute('aria-label'),
          visible: !!b.offsetParent,
          cls: typeof b.className === 'string' ? b.className.slice(0, 60) : '',
        })),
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
      bodyTail: document.body.innerText.slice(-600),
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
      bodyHead: call.body.slice(0, 160),
    }));
    return {
      chatCalls: calls,
      cancelCalls: window.__vr?.cancelCalls?.length ?? -1,
      planErrors: window.__vr?.planErrors ?? [],
      lastBodyHasImageUrl: calls.length ? calls[calls.length - 1].bodyHasImageUrl : null,
    };
  })()`);

/** 等假桥被调用第 n 次（默认第 1 次）。 */
const waitChatCall = async (n = 1, timeout = 15000) => {
  await cdp.waitFor(`(window.__vr?.chatCalls?.length ?? 0) >= ${n}`, { timeout, interval: 200 });
};
const waitChatCalls = async (n, timeout = 15000) => waitChatCall(n, timeout);

/** 一次完整发送：填字 ->（可选图片）-> 点发送 -> 等 settle -> 收集证据。 */
const runSend = async (text, { withImage = false, expectCalls = 1, callTimeout = 15000, settleTimeout = 15000 } = {}) => {
  await fillText(text);
  if (withImage) {
    await attachImage();
    try {
      await cdp.waitFor(`!!document.querySelector('img[alt="vr-pixel.png"]')`, { timeout: 8000, interval: 200 });
    } catch {
      // 附件没进去，后面靠 chat body 是否含 image_url 判定
    }
  }
  await sleep(250);
  const buttonState = await findSendButton();
  if (!buttonState.found) return { sendFailed: true, buttonState };
  const clicked = await clickSend();
  if (clicked !== 'clicked') return { sendFailed: true, clicked, buttonState };
  await waitChatCalls(expectCalls, callTimeout);
  const settle = await waitSettled({ timeout: settleTimeout });
  const ui = await collectUi();
  const bridge = await collectBridge();
  return { sendFailed: false, settle, ui, bridge };
};

// ---------------- 用例计划（注入页面的 JS） ----------------
const plans = {
  case1: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '你好' } }] }), 60);
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '，世界' } }] }), 150);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 240);
  `,
  case2: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ message: { content: '完整回答' } }] }), 80);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 200);
  `,
  case3: `
    // 原生对 NDJSON 的真实处理（CustomProvider.chat 319-347 行）：
    // 每行 JSON 转为 {type:'chunk', data:line}，前端只能看到这个形状。
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: 'NDJSON 第一行' } }] }), 60);
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '，第二行' } }] }), 150);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 240);
  `,
  case4: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error',
      status: 401,
      message: 'HTTP 401：{"error":{"message":"Invalid API key"}}'
    }), 80);
  `,
  case5: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, {
        type: 'error',
        status: 429,
        message: 'HTTP 429：{"error":{"message":"Rate limit exceeded"}}'
      }), 60);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '重试后成功' } }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 150);
    }
  `,
  case6: `
    if (body.includes('image_url')) {
      setTimeout(() => window.__vrDeliver(id, {
        type: 'error',
        status: 400,
        message: 'HTTP 400：{"error":{"message":"Invalid image_url: this model does not support image input"}}'
      }), 60);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '去掉图片后成功' } }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 150);
    }
  `,
  case7: `
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 80);
  `,
  case8: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error',
      status: 200,
      message: '<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1><hr>nginx</body></html>'
    }), 80);
  `,
  // ---- 补充观察：按原生 CustomProvider.chat 的真实报文形态（非 2xx 时 message 只放响应体，不带 "HTTP xxx：" 前缀）
  case4b: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error',
      status: 401,
      message: '{"error":{"message":"Authentication failed"}}'
    }), 80);
  `,
  case5b: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, {
        type: 'error',
        status: 429,
        message: '{"error":{"message":"Rate limit exceeded"}}'
      }), 60);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '真实形态重试成功' } }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 150);
    }
  `,
};

const primePlan = `
  setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '预热回答' } }] }), 60);
  setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 140);
`;

const textOf = (ui) => `${ui?.noticeText ?? ''}\n${ui?.lastAssistantText ?? ''}\n${ui?.bodyTail ?? ''}`;

// ---------------- 用例执行 ----------------
async function prepareCase(planBody) {
  await reload();
  const saved = await setProvider('custom');
  const bridge = await installBridge(planBody);
  if (!bridge?.deliver) throw new Error('页面里没有 __customBridgeDeliver，前端桥未安装');
  return saved;
}

/** 先发一条普通消息，让会话有标题；第二条才测「空流」这类依赖 request.title 的分支。 */
async function primeTitledSession() {
  await prepareCase(primePlan);
  const prime = await runSend('VR-预热标题', { expectCalls: 1 });
  const ok = /预热回答/.test(textOf(prime.ui));
  await sleep(500);
  return { ok, prime };
}

async function case1() {
  await prepareCase(plans.case1);
  const run = await runSend('VR-正常流式');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: { buttonState: run.buttonState } };
  const uiText = textOf(run.ui);
  const pass = uiText.includes('你好，世界');
  return {
    pass,
    evidence: {
      chatCalls: run.bridge.chatCalls.length,
      mainText: run.ui.mainText,
      noticeText: run.ui.noticeText,
      textMatched: uiText.includes('你好，世界'),
      settled: run.settle?.settled ?? null,
      settleDiag: run.settle?.settled === false ? run.settle.diag : undefined,
    },
    detail: run,
  };
}

async function case2() {
  const primed = await primeTitledSession();
  if (!primed.ok) return { pass: false, reason: '预热会话失败，无法构造有标题会话', evidence: { primed } };
  await installBridge(plans.case2);
  const run = await runSend('VR-非流式 message 形状');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: { buttonState: run.buttonState } };
  const uiText = textOf(run.ui);
  const gotContent = uiText.includes('完整回答');
  const gotEmptyError = /没有返回任何内容/.test(uiText);
  return {
    pass: !gotContent,
    limitation: !gotContent,
    evidence: {
      chatCalls: run.bridge.chatCalls.length,
      messageShapeContentShown: gotContent,
      emptyContentErrorShown: gotEmptyError,
      noticeText: run.ui.noticeText,
      lastAssistantText: run.ui.lastAssistantText,
      primed: primed.ok,
    },
    detail: run,
  };
}

async function case3() {
  await prepareCase(plans.case3);
  const run = await runSend('VR-NDJSON 行');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: { buttonState: run.buttonState } };
  const uiText = textOf(run.ui);
  const pass = uiText.includes('NDJSON 第一行，第二行');
  return {
    pass,
    evidence: {
      chatCalls: run.bridge.chatCalls.length,
      mainText: run.ui.mainText,
      note: '前端侧等效验证；原生 NDJSON→chunk 转换见 CustomProvider.chat 337-346 行（未动态执行原生 HTTP 分支）',
    },
    detail: run,
  };
}

async function case4() {
  await prepareCase(plans.case4);
  const run = await runSend('VR-401 友好报错');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: { buttonState: run.buttonState } };
  const uiText = textOf(run.ui);
  const friendly = /API Key 无效或没有权限/.test(uiText);
  const rawJsonShown = /Invalid API key"\s*\}/.test(uiText);
  return {
    pass: friendly && !rawJsonShown,
    evidence: {
      chatCalls: run.bridge.chatCalls.length,
      friendlyShown: friendly,
      rawJsonShown,
      noticeText: run.ui.noticeText,
    },
    detail: run,
  };
}

async function case5() {
  await prepareCase(plans.case5);
  const run = await runSend('VR-429 自动重试', { expectCalls: 2, callTimeout: 20000, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: { buttonState: run.buttonState } };
  const calls = run.bridge.chatCalls;
  const gap = calls.length >= 2 ? Math.round(calls[1].at - calls[0].at) : null;
  const uiText = textOf(run.ui);
  const pass = calls.length === 2 && uiText.includes('重试后成功');
  return {
    pass,
    evidence: {
      chatCalls: calls.length,
      gapMs: gap,
      retriedAfterApprox1200ms: gap !== null && gap >= 1000 && gap <= 3000,
      mainText: run.ui.mainText,
      noticeText: run.ui.noticeText,
    },
    detail: run,
  };
}

async function case6() {
  await prepareCase(plans.case6);
  const run = await runSend('VR-图片去图重试', { withImage: true, expectCalls: 2, callTimeout: 20000, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: { buttonState: run.buttonState } };
  const calls = run.bridge.chatCalls;
  const firstHasImage = calls[0]?.bodyHasImageUrl ?? false;
  const secondHasImage = calls[1]?.bodyHasImageUrl ?? null;
  const uiText = textOf(run.ui);
  const pass = calls.length === 2 && firstHasImage && secondHasImage === false && uiText.includes('去掉图片后成功');
  return {
    pass,
    evidence: {
      chatCalls: calls.length,
      firstBodyHasImageUrl: firstHasImage,
      secondBodyHasImageUrl: secondHasImage,
      firstImageUrlCount: calls[0]?.imageUrlCount ?? null,
      secondImageUrlCount: calls[1]?.imageUrlCount ?? null,
      mainText: run.ui.mainText,
      note: firstHasImage ? '' : '草稿图片未进入请求体（附件注入可能失败），见无法验证项',
    },
    detail: run,
  };
}

async function case7() {
  const primed = await primeTitledSession();
  if (!primed.ok) return { pass: false, reason: '预热会话失败，无法构造有标题会话', evidence: { primed } };
  await installBridge(plans.case7);
  const run = await runSend('VR-空流');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: { buttonState: run.buttonState } };
  const uiText = textOf(run.ui);
  const pass = /供应商没有返回任何内容/.test(uiText);
  return {
    pass,
    evidence: {
      chatCalls: run.bridge.chatCalls.length,
      emptyContentErrorShown: pass,
      noticeText: run.ui.noticeText,
      lastAssistantText: run.ui.lastAssistantText,
      primed: primed.ok,
    },
    detail: run,
  };
}

async function case8() {
  await prepareCase(plans.case8);
  const run = await runSend('VR-HTML 错误页');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: { buttonState: run.buttonState } };
  const uiText = textOf(run.ui);
  const friendly = /网页错误页/.test(uiText);
  return {
    pass: friendly,
    evidence: {
      chatCalls: run.bridge.chatCalls.length,
      friendlyShown: friendly,
      noticeText: run.ui.noticeText,
    },
    detail: run,
  };
}

async function case4b() {
  await prepareCase(plans.case4b);
  const run = await runSend('VR-401 原生真实形态');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: { buttonState: run.buttonState } };
  const uiText = textOf(run.ui);
  return {
    pass: /API Key 无效或没有权限/.test(uiText),
    supplementary: true,
    evidence: {
      chatCalls: run.bridge.chatCalls.length,
      noticeText: run.ui.noticeText,
      friendlyShown: /API Key 无效或没有权限/.test(uiText),
      note: '原生 CustomProvider.chat 非 2xx 时 message=响应体原文（不含 HTTP 状态前缀）；前端 friendlyError 未使用事件里的 status 字段',
    },
    detail: run,
  };
}

async function case5b() {
  await prepareCase(plans.case5b);
  const run = await runSend('VR-429 原生真实形态', { expectCalls: 2, callTimeout: 20000, settleTimeout: 20000 });
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: { buttonState: run.buttonState } };
  const calls = run.bridge.chatCalls;
  const gap = calls.length >= 2 ? Math.round(calls[1].at - calls[0].at) : null;
  const uiText = textOf(run.ui);
  return {
    pass: calls.length === 2 && uiText.includes('真实形态重试成功'),
    supplementary: true,
    evidence: {
      chatCalls: calls.length,
      gapMs: gap,
      mainText: run.ui.mainText,
      note: '原生 429 响应体仅含 {"error":{"message":"Rate limit exceeded"}}，无 HTTP 前缀',
    },
    detail: run,
  };
}

/** 补充边界：新会话第一条消息就是空流（此时 request.title 有值，空流守卫被跳过）。 */
async function case7b() {
  await prepareCase(plans.case7);
  const run = await runSend('VR-空流-新会话首条');
  if (run.sendFailed) return { pass: false, reason: '发送按钮不可用', evidence: { buttonState: run.buttonState } };
  const uiText = textOf(run.ui);
  const emptyError = /供应商没有返回任何内容/.test(uiText);
  return {
    pass: emptyError,
    supplementary: true,
    evidence: {
      chatCalls: run.bridge.chatCalls.length,
      emptyContentErrorShown: emptyError,
      noticeText: run.ui.noticeText,
      lastAssistantText: run.ui.lastAssistantText,
      mainText: run.ui.mainText,
      note: '新会话首条消息触发自动标题请求（request.title 有值），空流守卫条件 !request.title 不成立',
    },
    detail: run,
  };
}

const suites = [
  ['case1', '正常流式', case1],
  ['case2', '非流式 message 形状', case2],
  ['case3', 'NDJSON 行', case3],
  ['case4', '401 友好报错', case4],
  ['case5', '429 自动重试', case5],
  ['case6', '图片去图重试', case6],
  ['case7', '空流报错', case7],
  ['case8', 'HTML 错误页', case8],
  ['case4b', '补充：401 原生真实报文形态', case4b],
  ['case5b', '补充：429 原生真实报文形态', case5b],
  ['case7b', '补充：新会话首条消息空流', case7b],
];

try {
  // 先把供应商切到 custom（持久化后 reload 生效）。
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
      log(JSON.stringify({ id, name, pass: entry.pass, reason: entry.reason, evidence: entry.evidence }, null, 2));
    } catch (error) {
      const entry = { id, name, pass: false, crashed: true, error: String(error?.message ?? error) };
      results.push(entry);
      log('异常 =>', entry.error);
      // 页面可能卡在流式中：尽量停掉并重置
      try { await stopStreaming(); } catch {}
      try { await reload(); } catch {}
    }
  }
} finally {
  // 恢复现场：provider 恢复原值，重新加载页面让原生桥回归。
  try {
    await setProvider(original.providerPref || original.providerNative || 'deepseek');
    await reload();
  } catch (error) {
    log('恢复 provider 失败 =>', String(error?.message ?? error));
  }
  const restored = await snapshotState().catch((error) => ({ error: String(error?.message ?? error) }));
  log('\n恢复后现场 =', JSON.stringify(restored));
  log('\n=== RESULT JSON ===');
  log(JSON.stringify({ original, restored, results }, null, 2));
  cdp.close();
}
