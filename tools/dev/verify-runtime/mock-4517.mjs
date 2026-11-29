/*
 * 4.5.17 终验用本地 mock（Node 内置 http，无第三方依赖）。
 * 监听 127.0.0.1:11434；手机通过 adb reverse 访问。
 * /c1 标准 SSE（帧带 finish_reason:null，末帧 stop，+[DONE]）
 * /c2 帧带 finish_reason:null、无末帧 stop、无 [DONE]，直接断开（P1 回归）
 * /c3 data:\t[DONE] 变体
 * /c4 Content-Type text/html + UTF-8 BOM 的 WAF 页
 * /c5 回归：标准 SSE
 * /c6 回归：无空行 SSE（三行 data + [DONE]）
 */
import http from 'node:http';

const PORT = 11434;
let requests = [];

const sseHead = (res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
};

const writeFrame = (res, choice) => res.write(`data: ${JSON.stringify({ choices: [choice] })}\n\n`);
const choice = (content, finish) => {
  const item = { delta: { content }, index: 0 };
  if (finish !== undefined) item.finish_reason = finish;
  return item;
};

const handlers = {
  c1(res) {
    sseHead(res);
    writeFrame(res, choice('标准一', null));
    writeFrame(res, choice('，标准二', null));
    writeFrame(res, choice('，标准三', 'stop'));
    res.write('data: [DONE]\n\n');
    res.end();
  },
  c2(res) {
    // 所有帧 finish_reason:null；无最终 finish；不发 [DONE]，直接断开
    sseHead(res);
    writeFrame(res, choice('中断前第一段', null));
    writeFrame(res, choice('，第二段仍然保留', null));
    res.end();
  },
  c3(res) {
    // [DONE] 用 tab 空白变体
    sseHead(res);
    writeFrame(res, choice('tab DONE 正常', null));
    res.write('data:\t[DONE]\n');
    res.end();
  },
  c4(res) {
    // text/html + UTF-8 BOM 的 WAF 页
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('\uFEFF<html><body>WAF blocked</body></html>');
  },
  c5(res) {
    // 回归：标准 SSE
    sseHead(res);
    writeFrame(res, choice('回归标准', 'stop'));
    res.write('data: [DONE]\n\n');
    res.end();
  },
  c6(res) {
    // 回归：无空行 SSE（三行 data 各自完整 JSON，事件之间没有空行）
    sseHead(res);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '回归无空行A' } }] })}\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'B' } }] })}\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'C' } }] })}\n`);
    res.write('data: [DONE]\n');
    res.end();
  },
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/_stats') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ requests, total: requests.length }));
    return;
  }
  if (url.pathname === '/_reset') {
    requests = [];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (url.pathname === '/_shutdown') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    setTimeout(() => process.exit(0), 120);
    return;
  }
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const match = /^\/c([1-6])\/chat\/completions$/.exec(url.pathname);
    requests.push({
      at: Date.now(),
      method: req.method,
      path: url.pathname,
      caseId: match ? `c${match[1]}` : null,
      contentType: req.headers['content-type'] || null,
      authorization: req.headers.authorization || null,
      bodySnippet: body.slice(0, 400),
    });
    if (!match) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'not found' } }));
      return;
    }
    try {
      handlers[`c${match[1]}`](res);
    } catch (error) {
      try { res.writeHead(500); res.end(String(error)); } catch {}
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock-4517 listening on http://127.0.0.1:${PORT}`);
});
