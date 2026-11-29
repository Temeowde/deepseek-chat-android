/*
 * 附件上传失败复现：CDP 小工具。
 * 只连本机 adb forward 出来的 WebView DevTools 端口，不修改 App 代码。
 */
import { execFileSync } from 'node:child_process';

export const ADB = 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe';
export const SERIAL = 'WWI7YPJBFQEE7DHY';
export const PKG = 'com.temeowde.dschat';
export const PORT = Number(process.env.CDP_PORT || 10300);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const adb = (...args) =>
  execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
export const adbBuf = (...args) =>
  execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });

export const ensureForward = async () => {
  for (let i = 0; i < 30; i += 1) {
    let pid = '';
    try {
      pid = adb('shell', 'pidof', PKG).trim();
    } catch {}
    if (pid) {
      try {
        adb('forward', '--remove', `tcp:${PORT}`);
      } catch {}
      adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
      return pid;
    }
    await sleep(1000);
  }
  throw new Error('找不到 App 进程');
};

export async function connect({ retries = 30, delay = 300 } = {}) {
  let list = null;
  let lastError = null;
  for (let i = 0; i < retries; i += 1) {
    try {
      list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      if (Array.isArray(list) && list.some((item) => item.type === 'page')) break;
    } catch (error) {
      lastError = error;
    }
    await sleep(delay);
  }
  if (!Array.isArray(list)) throw new Error(`CDP 端口不可达：${lastError?.message ?? 'unknown'}`);
  const target = list.find((item) => item.type === 'page');
  if (!target) throw new Error('没有 page 类型 target');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true });
    socket.addEventListener('error', (e) => reject(new Error(`WebSocket 失败：${e.message ?? ''}`)), { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  const consoleLines = [];
  const eventListeners = new Map();
  socket.addEventListener('message', (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.method) {
      for (const cb of eventListeners.get(message.method) ?? []) {
        try {
          cb(message.params, message);
        } catch {}
      }
    }
    if (message.method === 'Runtime.consoleAPICalled') {
      const text = (message.params?.args ?? [])
        .map((a) => a.value ?? a.description ?? a.type)
        .join(' ');
      consoleLines.push(`[console.${message.params?.type}] ${text}`);
      if (consoleLines.length > 400) consoleLines.shift();
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const d = message.params?.exceptionDetails;
      consoleLines.push(`[exception] ${d?.exception?.description ?? d?.text ?? ''}`.slice(0, 500));
      if (consoleLines.length > 400) consoleLines.shift();
    }
    const resolver = pending.get(message.id);
    if (resolver) {
      pending.delete(message.id);
      resolver(message);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP ${method} 超时`));
      }, 30000);
      pending.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
      try {
        socket.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        pending.delete(id);
        reject(error);
      }
    });

  const evaluateRaw = async (expression, { awaitPromise = true } = {}) =>
    send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
      userGesture: true,
      allowUnsafeEvalBlockedByCSP: true,
    });

  const evaluate = async (expression, { awaitPromise = true } = {}) => {
    const response = await evaluateRaw(expression, { awaitPromise });
    if (response.error) throw new Error(`CDP error: ${response.error.message}`);
    const details = response.result?.exceptionDetails;
    if (details) {
      const text = details.exception?.description ?? details.text ?? 'evaluate exception';
      throw new Error(text.split('\n')[0]);
    }
    return response.result?.result?.value;
  };

  const waitFor = async (expression, { timeout = 15000, interval = 250 } = {}) => {
    const started = Date.now();
    let last;
    for (;;) {
      try {
        last = await evaluate(expression);
        if (last) return last;
      } catch (error) {
        last = `ERR ${error.message}`;
      }
      if (Date.now() - started > timeout) {
        throw new Error(`waitFor 超时（${timeout}ms）：${expression}\n最后结果：${JSON.stringify(last)}`);
      }
      await sleep(interval);
    }
  };

  const reload = async ({ timeout = 25000 } = {}) => {
    try {
      await send('Page.reload', { ignoreCache: false });
    } catch {}
    await sleep(700);
    const started = Date.now();
    for (;;) {
      try {
        const ready = await evaluate(
          `!!document.querySelector('textarea') && typeof window.chatDisplayPrefs === 'object'`
        );
        if (ready) return true;
      } catch {}
      if (Date.now() - started > timeout) throw new Error('reload 后页面未就绪');
      await sleep(300);
    }
  };

  await send('Runtime.enable', {}).catch(() => {});

  const on = (method, cb) => {
    if (!eventListeners.has(method)) eventListeners.set(method, []);
    eventListeners.get(method).push(cb);
    return () => {
      const list = eventListeners.get(method) ?? [];
      const index = list.indexOf(cb);
      if (index >= 0) list.splice(index, 1);
    };
  };

  return {
    target,
    socket,
    send,
    evaluate,
    evaluateRaw,
    waitFor,
    reload,
    on,
    consoleLines,
    close: () => socket.close(),
  };
}

/** 保存各阶段截图（base64 → png） */
export async function screenshot(cdp, filePath) {
  const { writeFileSync } = await import('node:fs');
  const response = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const data = response?.result?.data;
  if (!data) throw new Error('截图失败');
  writeFileSync(filePath, Buffer.from(data, 'base64'));
  return filePath;
}

/**
 * 在页面脚本执行前注入 Java 桥补丁：
 *  - keyOverride：getApiKey() 固定返回该值（'' 模拟无 Key），不触碰原生 Keystore 里的真实 Key
 *  - recorder：记录 fetch 请求（url/method/status/耗时/请求体大小），写入 window.__vuNet
 */
export async function installPatches(cdp, { keyOverride, recordFetch = true } = {}) {
  const source = `(() => {
    const KEY = ${keyOverride === undefined ? 'undefined' : JSON.stringify(keyOverride)};
    const patchBridge = () => {
      const bridge = window.DeepSeekAndroid;
      if (!bridge) return false;
      if (KEY === undefined) return true;
      try {
        // 原生桥对象本身不可改（赋值静默失败）；window 上的属性可配置，用 Proxy 遮一层
        Object.defineProperty(window, 'DeepSeekAndroid', {
          configurable: true,
          value: new Proxy(bridge, { get: (target, prop) => (prop === 'getApiKey' ? () => KEY : target[prop]) }),
        });
        return window.DeepSeekAndroid.getApiKey() === KEY;
      } catch (e) { window.__vuPatchErr = String(e && e.message); return false; }
    };
    if (!patchBridge()) {
      let tries = 0;
      const timer = setInterval(() => { if (patchBridge() || ++tries > 500) clearInterval(timer); }, 10);
    }
    if (${recordFetch}) {
      window.__vuNet = [];
      const original = window.fetch;
      window.fetch = async function (...args) {
        const request = args[0];
        const init = args[1] || {};
        const url = typeof request === 'string' ? request : (request && request.url) || '';
        const method = (init.method || (request && request.method) || 'GET').toUpperCase();
        let bodySize = null;
        try {
          const body = init.body;
          if (typeof body === 'string') bodySize = body.length;
          else if (body && typeof body === 'object' && typeof body.size === 'number') bodySize = body.size;
        } catch (e) {}
        const entry = { url, method, bodySize, startedAt: Date.now(), status: null, error: null, durationMs: null };
        window.__vuNet.push(entry);
        try {
          const response = await original.apply(this, args);
          entry.status = response.status;
          entry.durationMs = Date.now() - entry.startedAt;
          return response;
        } catch (error) {
          entry.error = String((error && error.message) || error);
          entry.durationMs = Date.now() - entry.startedAt;
          throw error;
        }
      };
    }
  })();`;
  const response = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source });
  return response?.result?.identifier;
}

export async function removeScript(cdp, identifier) {
  if (!identifier) return;
  try {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  } catch {}
}

/** 用 CDP 把设备上的文件塞进第 index 个 <input type=file>，并派发 change（真实前端流程） */
export async function injectFiles(cdp, devicePaths, { inputIndex = 2, method = 'cdp' } = {}) {
  if (method === 'cdp') {
    const doc = await cdp.send('DOM.getDocument', { depth: 2, pierce: true });
    const rootId = doc?.result?.root?.nodeId;
    if (!rootId) throw new Error('DOM.getDocument 失败');
    const list = await cdp.send('DOM.querySelectorAll', { nodeId: rootId, selector: 'input[type=file]' });
    const nodeIds = list?.result?.nodeIds ?? [];
    const nodeId = nodeIds[inputIndex];
    if (!nodeId) throw new Error(`找不到第 ${inputIndex} 个 file input（共 ${nodeIds.length} 个）`);
    const set = await cdp.send('DOM.setFileInputFiles', { files: devicePaths, nodeId });
    if (set?.error) throw new Error(`DOM.setFileInputFiles 失败：${set.error.message}`);
    const count = await cdp.evaluate(
      `(() => { const el = document.querySelectorAll('input[type=file]')[${inputIndex}]; return el && el.files ? el.files.length : -1; })()`
    );
    await cdp.evaluate(
      `(() => { const el = document.querySelectorAll('input[type=file]')[${inputIndex}]; el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`
    );
    return { used: 'DOM.setFileInputFiles', nodeId, nodeIds: nodeIds.length, filesInInput: count };
  }
  // 兜底：页面内 DataTransfer + File（内容以 base64 传入，仅适合小文件）
  throw new Error('未实现的兜底注入方式');
}

/** 读当前输入框里的附件卡片状态 */
export async function readComposer(cdp) {
  return cdp.evaluate(`(() => {
    const root = document.querySelector('[data-chat-composer]') || document.body;
    const images = [...root.querySelectorAll('img[alt]')].map((img) => {
      const card = img.closest('div[class*=attachment]') || img.parentElement;
      const retry = card?.querySelector('button[aria-label]');
      const staticBox = card?.querySelector('div[class*=failedStatic]');
      return {
        name: img.alt,
        title: card?.getAttribute('title') ?? null,
        retryLabel: retry?.getAttribute('aria-label') ?? null,
        staticLabel: staticBox?.getAttribute('aria-label') ?? null,
        overlayText: (card?.innerText || '').trim(),
        hasSpinner: !!card?.querySelector('div[class*=uploading]'),
      };
    });
    const cards = [...root.querySelectorAll('div[class*=card]')].filter((el) => el.querySelector('[class*=caption]')).map((el) => ({
      name: (el.querySelector('[class*=caption]')?.textContent || '').trim(),
      sub: (el.querySelector('[class*=subCaption]')?.textContent || '').trim(),
      title: el.getAttribute('title'),
    }));
    return { images, cards };
  })()`);
}

/** 读当前 toast（role=status）文案 */
export async function readToasts(cdp) {
  return cdp.evaluate(
    `[...document.querySelectorAll('[role=status]')].map((el) => (el.innerText || '').trim()).filter(Boolean)`
  );
}

/** 读发送按钮状态 */
export async function readSendButton(cdp) {
  return cdp.evaluate(`(() => {
    const buttons = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
    const send = buttons.find((b) => (b.getAttribute('aria-label') || '') === '发送' || (b.getAttribute('aria-label') || '') === '停止');
    if (!send) return null;
    return { label: send.getAttribute('aria-label'), ariaDisabled: send.getAttribute('aria-disabled'), cls: String(send.className) };
  })()`);
}


export const js = (value) => JSON.stringify(value);
