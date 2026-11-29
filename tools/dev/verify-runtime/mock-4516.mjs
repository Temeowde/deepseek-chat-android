/*
 * 4.5.16 真实端到端验证用的本地 mock 服务（Node 内置 http，无第三方依赖）。
 * 监听 127.0.0.1:11434，手机通过 `adb reverse tcp:11434 tcp:11434` 访问。
 * 路由：POST /c<1..9>/chat/completions 返回不同形态；GET /_stats 看请求记录；POST /_reset 清空。
 */
import http from 'node:http';

const PORT = 11434;
let requests = [];

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(body);
};

const sseHead = (res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
};

const frame = (res, obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
const delta = (content, finish) => {
  const choice = { delta: { content }, index: 0 };
  if (finish) choice.finish_reason = finish;
  return { id: 'mock', object: 'chat.completion.chunk', choices: [choice] };
};

const handlers = {
  c1(res) {
    sseHead(res);
    res.write(`data: ${JSON.stringify(delta('标准'))}\n\n`);
    res.write(`data: ${JSON.stringify(delta('SSE 正常'))}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  },
  c2(res) {
    // 无空行 SSE：每行一个完整 JSON，事件之间没有空行
    sseHead(res);
    res.write(`data: ${JSON.stringify(delta('无空行'))}\n`);
    res.write(`data: ${JSON.stringify(delta('第一段'))}\n`);
    res.write(`data: ${JSON.stringify(delta('第二段'))}\n`);
    res.write('data: [DONE]\n');
    res.end();
  },
  c3(res) {
    // 非流式 JSON，Content-Type: text/plain
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(JSON.stringify({ choices: [{ message: { content: '一次性回答' } }] }));
  },
  c4(res) {
    // 200 + text/html 网页
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><body>WAF blocked</body></html>');
  },
  c5(res) {
    // finish_reason 正常结束，但没有 [DONE]，直接关连接
    sseHead(res);
    res.write(`data: ${JSON.stringify(delta('finish_reason'))}\n\n`);
    res.write(`data: ${JSON.stringify(delta(' 正常结束', 'stop'))}\n\n`);
    res.end();
  },
  c6(res) {
    // 既无 finish_reason 也无 [DONE]，直接关连接
    sseHead(res);
    res.write(`data: ${JSON.stringify(delta('中断前第一段'))}\n\n`);
    res.write(`data: ${JSON.stringify(delta('，第二段仍然保留'))}\n\n`);
    res.end();
  },
  c7(res) {
    // 空流：只有 [DONE]
    sseHead(res);
    res.write('data: [DONE]\n\n');
    res.end();
  },
  c8(res) {
    // 多行 data 拼成一个合法 JSON（同一事件跨两行，最后空行）
    // 第一行给出 {"choices":，第二行补齐数组和右花括号，拼起来是 {"choices":[...]}
    sseHead(res);
    res.write('data: {"choices":\n');
    res.write('data: [{"delta":{"content":"多行累积成功"},"finish_reason":"stop"}]}\n');
    res.write('\n');
    res.end();
  },
  c9(res, state) {
    // 第一次 500 JSON 错误，重试第二次成功
    if (state.count === 1) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: 'upstream failed' } }));
      return;
    }
    sseHead(res);
    res.write(`data: ${JSON.stringify(delta('第二次请求成功'))}\n\n`);
    res.write(`data: ${JSON.stringify(delta('', 'stop'))}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  },
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathName = url.pathname;

  if (pathName === '/_stats') {
    json(res, 200, JSON.stringify({ requests, total: requests.length }));
    return;
  }
  if (pathName === '/_reset') {
    requests = [];
    json(res, 200, JSON.stringify({ ok: true }));
    return;
  }
  if (pathName === '/_shutdown') {
    json(res, 200, JSON.stringify({ ok: true }));
    setTimeout(() => process.exit(0), 120);
    return;
  }

  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const match = /^\/c([1-9])\/chat\/completions$/.exec(pathName);
    const record = {
      at: Date.now(),
      method: req.method,
      path: pathName,
      contentType: req.headers['content-type'] || null,
      userAgent: req.headers['user-agent'] || null,
      authorization: req.headers.authorization || null,
      bodySnippet: body.slice(0, 500),
      caseId: match ? `c${match[1]}` : null,
    };
    requests.push(record);
    if (!match) {
      json(res, 404, JSON.stringify({ error: { message: 'not found' } }));
      return;
    }
    const caseId = match[1];
    const state = { count: requests.filter((item) => item.caseId === `c${caseId}`).length };
    try {
      handlers[`c${caseId}`](res, state);
    } catch (error) {
      try { json(res, 500, JSON.stringify({ error: { message: String(error?.message ?? error) } })); } catch {}
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock listening on http://127.0.0.1:${PORT}`);
});
