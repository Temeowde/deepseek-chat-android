/*
 * 运行时性能测量：CDP / adb 小工具。
 * 只连本机 adb forward 出来的 WebView DevTools 端口，不修改 App 代码。
 * 端口默认 10220，避开其它会话在用的 10200。
 */
import { execFileSync } from 'node:child_process';

export const ADB = process.env.ADB_PATH || 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe';
export const SERIAL = process.env.DEVICE_SERIAL || 'WWI7YPJBFQEE7DHY';
export const PKG = 'com.temeowde.dschat';
export const PORT = Number(process.env.CDP_PORT || 10220);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function adb(...args) {
  return execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8', timeout: 120000 }).trim();
}
export function adbRaw(...args) {
  return execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8', timeout: 120000, maxBuffer: 64 * 1024 * 1024 });
}

/** 取当前 App pid；没有返回 null。 */
export function appPid() {
  try {
    const out = adb('shell', 'pidof', PKG).trim();
    return out ? Number(out.split(/\s+/)[0]) : null;
  } catch {
    return null;
  }
}

/** 重新按当前 pid 建立 adb forward（旧 forward 先删掉）。 */
export function forwardToApp() {
  const pid = appPid();
  if (!pid) return null;
  try {
    adb('forward', '--remove', `tcp:${PORT}`);
  } catch {}
  adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  return pid;
}

/** 建立 CDP 连接。 */
export async function connect({ retries = 40, delay = 250 } = {}) {
  let list = null;
  let lastError = null;
  for (let i = 0; i < retries; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(3000) });
      list = await res.json();
      if (Array.isArray(list) && list.some((item) => item.type === 'page')) break;
    } catch (error) {
      lastError = error;
    }
    await sleep(delay);
  }
  if (!Array.isArray(list)) throw new Error(`CDP 端口 ${PORT} 不可达：${lastError?.message ?? 'unknown'}`);
  const target = list.find((item) => item.type === 'page');
  if (!target) throw new Error('没有 page 类型的 CDP target');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket 打开超时')), 8000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', (event) => { clearTimeout(timer); reject(new Error(`WebSocket 失败：${event.message ?? ''}`)); }, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    const resolver = pending.get(message.id);
    if (resolver) { pending.delete(message.id); resolver(message); }
  });
  socket.addEventListener('close', () => { for (const [, r] of pending) r({ __closed: true }); pending.clear(); });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP ${method} 超时`)); }, 60000);
    pending.set(id, (message) => { clearTimeout(timer); if (message.__closed) reject(new Error('CDP 连接关闭')); else resolve(message); });
    try { socket.send(JSON.stringify({ id, method, params })); } catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
  });
  const evaluateRaw = (expression, { awaitPromise = true } = {}) => send('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise, userGesture: true, allowUnsafeEvalBlockedByCSP: true,
  });
  const evaluate = async (expression, opts = {}) => {
    const response = await evaluateRaw(expression, opts);
    if (response.error) throw new Error(`CDP error: ${response.error.message}`);
    const details = response.result?.exceptionDetails;
    if (details) throw new Error((details.exception?.description ?? details.text ?? 'evaluate exception').split('\n')[0]);
    return response.result?.result?.value;
  };
  const waitFor = async (expression, { timeout = 15000, interval = 200 } = {}) => {
    const started = Date.now();
    let last;
    for (;;) {
      try { last = await evaluate(expression); if (last) return last; } catch (error) { last = `ERR ${error.message}`; }
      if (Date.now() - started > timeout) throw new Error(`waitFor 超时（${timeout}ms）：${expression} 最后=${JSON.stringify(last)}`);
      await sleep(interval);
    }
  };
  return { target, socket, send, evaluate, evaluateRaw, waitFor, close: () => { try { socket.close(); } catch {} } };
}

export const js = (v) => JSON.stringify(v);

/** 解析 `am start -W` 输出。 */
export function parseAmStart(text) {
  const pick = (name) => {
    const m = new RegExp(`${name}:\\s*(\\d+)`).exec(text || '');
    return m ? Number(m[1]) : null;
  };
  return {
    totalTime: pick('TotalTime'),
    waitTime: pick('WaitTime'),
    thisTime: pick('ThisTime'),
    launchState: (/LaunchState:\s*(\S+)/.exec(text || '') || [])[1] ?? null,
  };
}

export function median(nums) {
  const arr = nums.filter((n) => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b);
  if (!arr.length) return null;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : Math.round((arr[mid - 1] + arr[mid]) / 2);
}
