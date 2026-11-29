/*
 * 第五轮运行时验证（目标设备当前最新版：4.5.15 / versionCode 270）。
 *
 * 7 个用例：A 正常流、B done.complete=false → 继续生成、C 空流、S HTML 清洗+重试、
 * T 去图成功 toast、U 参数降级 toast、H 原生本地 http 保存配置（真实原生桥）。
 * 假桥方案：覆盖 window.CustomAndroid，事件经真实 __customBridgeDeliver 回灌，不发真实网络请求。
 *
 * 用法：node vr-run-4515.mjs [caseId ...]
 */
import { connect, sleep, js } from './vr-lib.mjs';
import { execFileSync } from 'node:child_process';

const ADB = 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe';
const SERIAL = 'WWI7YPJBFQEE7DHY';
const adb = (...args) => execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8' });

const only = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const shouldRun = (id) => only.length === 0 || only.includes(id);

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

const installBridge = ({ planBody = '', baseUrl = 'https://fake.local/v1', model = 'fake-model' } = {}) =>
  cdp.evaluate(`(() => {
    window.__vr = { chatCalls: [], cancelCalls: [], planErrors: [], toastLog: [] };
    try { clearInterval(window.__vrToastTimer); } catch (e) {}
    window.__vrToastTimer = setInterval(() => {
      try {
        const nodes = [...document.querySelectorAll('[class*="toast"], [role="status"]')];
        for (const node of nodes) {
          const text = (node.innerText || '').trim();
          if (text && text.length < 200 && !window.__vr.toastLog.includes(text)) window.__vr.toastLog.push(text);
        }
      } catch (e) {}
    }, 60);
    window.__vrDeliver = (id, payload) => window.__customBridgeDeliver(id, JSON.stringify(payload));
    window.__vrChunk = (id, data) => window.__vrDeliver(id, { type: 'chunk', data: JSON.stringify(data) });
    const cfg = { name: 'VR 假供应商', baseUrl: ${js(baseUrl)}, model: ${js(model)}, hasKey: true, keyLength: 12 };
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
    await sleep(600);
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
      continueButton: continueButton || null,
      officialDeepSeekLinks: officialLinks,
      toastLog: window.__vr?.toastLog ?? [],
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
      hasEnableThinking: call.body.includes('"enable_thinking"'),
      hasThinkingKey: call.body.includes('"thinking"'),
      hasIgnored: call.body.includes('已忽略'),
      bodyTail: call.body.slice(-260),
    }));
    return { chatCalls: calls, planErrors: window.__vr?.planErrors ?? [] };
  })()`);

const waitChatCalls = async (n, timeout = 15000) =>
  cdp.waitFor(`(window.__vr?.chatCalls?.length ?? 0) >= ${n}`, { timeout, interval: 200 });

const runSend = async (text, { withImage = false, expectCalls = 1, settleTimeout = 15000 } = {}) => {
  if (withImage) {
    await attachImage();
    await cdp.waitFor(`!!document.querySelector('img[alt="vr-pixel.png"]')`, { timeout: 8000, interval: 200 }).catch(() => {});
  }
  if (text !== null && text !== undefined) await fillText(text);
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
  B: `
    setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '已生成一部分' } }] }), 60);
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200, complete: false }), 180);
  `,
  C: `
    setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200, complete: false }), 80);
  `,
  S: `
    setTimeout(() => window.__vrDeliver(id, {
      type: 'error', status: 500,
      message: '<html><body><h1>502 Bad Gateway</h1><p>nginx</p></body></html>'
    }), 80);
  `,
  T: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, {
        type: 'error', status: 400, message: '{"error":{"message":"This model does not support image input"}}'
      }), 80);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '去图后回答成功' }, finish_reason: 'stop' }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 170);
    }
  `,
  U: `
    if (index === 1) {
      setTimeout(() => window.__vrDeliver(id, {
        type: 'error', status: 400, message: '{"error":{"message":"unknown parameter: enable_thinking"}}'
      }), 80);
    } else {
      setTimeout(() => window.__vrChunk(id, { choices: [{ delta: { content: '参数降级后回答成功' }, finish_reason: 'stop' }] }), 60);
      setTimeout(() => window.__vrDeliver(id, { type: 'done', status: 200 }), 170);
    }
  `,
};

const textOf = (ui) => `${ui?.noticeText ?? ''}\n${ui?.lastAssistantText ?? ''}\n${ui?.bodyTail ?? ''}`;

async function prepareCase({ planBody, baseUrl = 'https://fake.local/v1', thinking = false }) {
  await reload();
  await setProvider('custom');
  await setThinking(thinking);
  if (thinking) await reload();
  const bridge = await installBridge({ planBody, baseUrl });
  if (!bridge?.deliver) throw new Error('页面里没有 __customBridgeDeliver，前端桥未安装');
}

const baseEvidence = (run) => ({
  chatCalls: run.bridge.chatCalls.length,
  noticeText: run.ui.noticeText,
  mainText: run.ui.mainText,
  lastAssistantText: run.ui.lastAssistantText,
  continueButton: run.ui.continueButton,
  toastLog: run.ui.toastLog,
  officialDeepSeekLinks: run.ui.officialDeepSeekLinks,
});

// ---------------- 用例 ----------------
async function caseH() {
  // 真实原生桥：不能用假桥，先 reload 拿原生对象。
  await reload();
  const nativeOk = await cdp.evaluate(`typeof window.CustomAndroid?.saveConfig === 'function' && typeof window.CustomAndroid?.getConfig === 'function'`);
  const before = await cdp.evaluate(`window.CustomAndroid.getConfig()`);
  const saveResult = await cdp.evaluate(
    `window.CustomAndroid.saveConfig(JSON.stringify({name:'t',baseUrl:'http://127.0.0.1:11434/v1',model:'llama3',apiKey:''}))`
  );
  const afterSave = await cdp.evaluate(`window.CustomAndroid.getConfig()`);
  await cdp.evaluate(`window.CustomAndroid.clear()`);
  const afterClear = await cdp.evaluate(`window.CustomAndroid.getConfig()`);
  let parsed = null;
  try { parsed = JSON.parse(afterSave); } catch {}
  const saveOk = (() => { try { return JSON.parse(saveResult).ok === true; } catch { return false; } })();
  const cleared = (() => { try { return JSON.parse(afterClear); } catch { return afterClear; } })();
  return {
    pass:
      nativeOk === true &&
      saveOk &&
      parsed?.baseUrl === 'http://127.0.0.1:11434/v1' &&
      parsed?.model === 'llama3' &&
      parsed?.hasKey === false &&
      (afterClear === '{}' || (cleared && Object.keys(cleared).length === 0)),
    evidence: {
      nativeBridge: nativeOk,
      saveConfigReturn: saveResult,
      getConfigBefore: before,
      getConfigAfterSave: afterSave,
      parsedBaseUrl: parsed?.baseUrl ?? null,
      parsedModel: parsed?.model ?? null,
      parsedHasKey: parsed?.hasKey ?? null,
      parsedKeyLength: parsed?.keyLength ?? null,
      getConfigAfterClear: afterClear,
      note: '未发任何 chat 请求；saveConfig 后立即 clear() 恢复为空配置',
    },
  };
}

async function caseA() {
  await prepareCase({ planBody: plans.A });
  const run = await runSend('VR-A 正常流式');
  const ok = textOf(run.ui).includes('你好，世界') && !run.ui.noticeText;
  return { pass: ok, evidence: { ...baseEvidence(run), textMatched: ok } };
}

async function caseB() {
  await prepareCase({ planBody: plans.B });
  const run = await runSend('VR-B complete=false');
  const text = textOf(run.ui);
  const contentShown = /已生成一部分/.test(text);
  const noError = !run.ui.noticeText;
  const continueShown = Boolean(run.ui.continueButton);
  return {
    pass: contentShown && noError && continueShown,
    evidence: { ...baseEvidence(run), contentShown, noErrorBubble: noError, continueButtonShown: continueShown },
  };
}

async function caseC() {
  await prepareCase({ planBody: plans.C });
  const run = await runSend('VR-C 空流');
  const empty = /供应商没有返回任何内容/.test(textOf(run.ui));
  return { pass: empty, evidence: { ...baseEvidence(run), emptyContentErrorShown: empty } };
}

async function caseS() {
  await prepareCase({ planBody: plans.S });
  const run = await runSend('VR-S HTML清洗', { expectCalls: 2, settleTimeout: 20000 });
  const calls = run.bridge.chatCalls;
  const text = run.ui.noticeText || '';
  const chinese = /供应商服务端出错（HTTP 500）/.test(text);
  const plain = /502 Bad Gateway/.test(text) && /nginx/.test(text);
  const hasTags = /<\s*\/?\s*(html|body|h1|p)\b/i.test(text) || /<[^>]+>/.test(text);
  return {
    pass: calls.length === 2 && chinese && plain && !hasTags,
    evidence: {
      ...baseEvidence(run),
      chatCalls: calls.length,
      chineseErrorShown: chinese,
      plainTextKept: plain,
      containsHtmlTags: hasTags,
    },
  };
}

async function caseT() {
  await prepareCase({ planBody: plans.T });
  const run = await runSend(null, { withImage: true, expectCalls: 2, settleTimeout: 20000 });
  const calls = run.bridge.chatCalls;
  const toastText = (run.ui.toastLog || []).join(' | ');
  const toastShown = /当前模型不支持图片，已自动跳过历史\/本轮图片/.test(toastText);
  const success = /去图后回答成功/.test(textOf(run.ui));
  return {
    pass: calls.length === 2 && calls[1].bodyHasImageUrl === false && toastShown && success,
    evidence: {
      ...baseEvidence(run),
      firstBodyHasImageUrl: calls[0]?.bodyHasImageUrl ?? null,
      secondBodyHasImageUrl: calls[1]?.bodyHasImageUrl ?? null,
      secondBodyHasIgnored: calls[1]?.hasIgnored ?? null,
      toastText,
      toastShown,
      retrySuccessShown: success,
    },
  };
}

async function caseU() {
  await prepareCase({ planBody: plans.U, baseUrl: 'https://api.siliconflow.cn/v1', thinking: true });
  const run = await runSend('VR-U 参数降级', { expectCalls: 2, settleTimeout: 20000 });
  const calls = run.bridge.chatCalls;
  const toastText = (run.ui.toastLog || []).join(' | ');
  const toastShown = /这个模型不接受思考开关参数，已按普通模式回答/.test(toastText);
  const success = /参数降级后回答成功/.test(textOf(run.ui));
  return {
    pass:
      calls.length === 2 &&
      calls[0]?.hasEnableThinking === true &&
      calls[1]?.hasEnableThinking === false &&
      toastShown &&
      success,
    evidence: {
      ...baseEvidence(run),
      firstBodyHasEnableThinking: calls[0]?.hasEnableThinking ?? null,
      secondBodyHasEnableThinking: calls[1]?.hasEnableThinking ?? null,
      toastText,
      toastShown,
      retrySuccessShown: success,
    },
  };
}

const suites = [
  ['H', '原生本地 http 配置保存/清除', caseH],
  ['A', '正常流式+finish_reason', caseA],
  ['B', 'done.complete=false → 继续生成', caseB],
  ['C', '空流（仅 done）', caseC],
  ['S', 'HTML 清洗+重试 2 次', caseS],
  ['T', '去图重试 + toast', caseT],
  ['U', '参数被拒降级 + toast', caseU],
];

try {
  // 先把持久化的 provider 切到 custom 并 reload，让页面里的 settings store 真正读到 custom；
  // 否则第一个假桥用例会被「先填 API Key」拦住（send 不会触发 chat）。
  await setProvider('custom');
  await reload();
  for (const [id, name, fn] of suites) {
    if (!shouldRun(id)) continue;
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
    // 确保 H 的临时配置已清空（万一前面异常中断）
    await cdp.evaluate(`(() => { try { if (window.CustomAndroid && !window.__vr) window.CustomAndroid.clear(); } catch (e) {} })()`).catch(() => {});
    await setProvider(original.providerPref || original.providerNative || 'deepseek');
    await cdp.evaluate(`localStorage.setItem('chat-demo:thinking', ${js(original.thinkingLocal ?? 'false')})`).catch(() => {});
    await reload();
  } catch (error) {
    log('恢复 provider/thinking 失败 =>', String(error?.message ?? error));
  }
  const restored = await snapshotState().catch((error) => ({ error: String(error?.message ?? error) }));
  log('\n恢复后现场 =', JSON.stringify(restored));
  log('\n=== RESULT JSON ===');
  log(JSON.stringify({ original, restored, results }, null, 2));
  cdp.close();
  // CDP WebSocket 在部分情况下会让 Node 事件循环挂住；显式退出，避免验证脚本卡死。
  await sleep(200);
  process.exit(0);
}
