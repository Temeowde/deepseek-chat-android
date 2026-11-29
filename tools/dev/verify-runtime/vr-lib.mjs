/*
 * 运行时验证员用的 CDP 小工具（verify-runtime）。
 * 只连本机 adb forward 出来的 WebView DevTools 端口，不修改 App 代码。
 */
export const PORT = Number(process.env.CDP_PORT || 10200);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
  if (!Array.isArray(list)) {
    throw new Error(`CDP 端口 ${PORT} 不可达：${lastError?.message ?? 'unknown'}`);
  }
  const target = list.find((item) => item.type === 'page');
  if (!target) throw new Error('没有 page 类型的 CDP target');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true });
    socket.addEventListener('error', (event) => reject(new Error(`WebSocket 失败：${event.message ?? ''}`)), {
      once: true,
    });
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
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
      }, 20000);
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

  const evaluateRaw = async (expression, { awaitPromise = true } = {}) => {
    const response = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
      userGesture: true,
      allowUnsafeEvalBlockedByCSP: true,
    });
    return response;
  };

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

  /** 轮询表达式直到返回真值；返回最后一次的值。 */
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

  /** 重载页面并等到新一代页面可用（textarea 出现）。 */
  const reload = async ({ timeout = 20000 } = {}) => {
    try {
      await send('Page.reload', { ignoreCache: false });
    } catch {
      // 上下文销毁也正常
    }
    await sleep(600);
    const started = Date.now();
    for (;;) {
      try {
        const ready = await evaluate(
          `!!document.querySelector('textarea') && typeof window.chatDisplayPrefs === 'object' && !!window.__customBridgeDeliver`
        );
        if (ready) return true;
      } catch {
        // 页面还没回来
      }
      if (Date.now() - started > timeout) throw new Error('reload 后页面未就绪');
      await sleep(300);
    }
  };

  return { target, socket, send, evaluate, evaluateRaw, waitFor, reload, close: () => socket.close() };
}

/** 给 JS 表达式内的字符串做安全转义（模板里拼 JSON 用）。 */
export const js = (value) => JSON.stringify(value);
