/*
 * 自定义供应商用本地 mock（Node 内置 http，无第三方依赖）。
 * 手机端通过 `adb reverse tcp:11434 tcp:11434` 访问 http://127.0.0.1:11434/v1。
 * 只记录「请求里是否带内联图片 / 文档文本」，返回一段 SSE，用于验证自定义通道 + 图片/文档发送链路。
 * 默认再实际向 api.deepseek.com 发请求：自定义通道的请求全部打到本 mock。
 */
import http from 'node:http';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PORT = Number(process.env.MOCK_PORT || 11434);
const OUT = import.meta.dirname;
const LOG = join(OUT, 'mock-requests.jsonl');
writeFileSync(LOG, '');

let requests = [];
let lastAnswer = null;

const summarize = (path, headers, body) => {
  const text = body.toString('utf8');
  const item = {
    t: Date.now(),
    path,
    method: headers[':method'],
    contentType: headers['content-type'] ?? '',
    bodyLen: text.length,
    hasImagePart: false,
    imagePartCount: 0,
    imageBase64Len: 0,
    hasDocumentText: false,
    documentSnippets: [],
    hasToolCalls: false,
    model: null,
    messageCount: null,
    preview: text.slice(0, 1200),
  };
  try {
    const json = JSON.parse(text);
    item.model = json.model ?? null;
    item.messageCount = Array.isArray(json.messages) ? json.messages.length : null;
    const flat = JSON.stringify(json);
    item.hasImagePart = /image_url|base64|"image"/.test(flat);
    const dataUrls = flat.match(/data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+/g) ?? [];
    item.imagePartCount = dataUrls.length;
    item.imageBase64Len = dataUrls.reduce((sum, value) => sum + value.length, 0);
    for (const needle of ['VR PDF HELLO 12345', 'VR 文本附件测试', 'VR-REAL-PDF', '本地解析']) {
      if (flat.includes(needle)) {
        item.hasDocumentText = true;
        item.documentSnippets.push(needle);
      }
    }
  } catch {
    item.notJson = true;
  }
  return item;
};

const sse = (res, answer) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  });
  const pieces = [answer.slice(0, Math.ceil(answer.length / 2)), answer.slice(Math.ceil(answer.length / 2))];
  for (const piece of pieces) {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece }, index: 0 }] })}\n\n`);
  }
  res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop', index: 0 }] })}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/_stats') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ total: requests.length, requests, lastAnswer }));
    return;
  }
  if (url.pathname === '/_reset') {
    requests = [];
    lastAnswer = null;
    writeFileSync(LOG, '');
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const item = summarize(url.pathname, req.headers, body);
    requests.push(item);
    appendFileSync(LOG, JSON.stringify(item) + '\n');
    if (url.pathname === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ data: [{ id: 'mock-model', object: 'model' }] }));
      return;
    }
    if (url.pathname.endsWith('/chat/completions')) {
      lastAnswer = `MOCK-REPLY ${requests.length}`;
      sse(res, lastAnswer);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
  });
});

server.listen(PORT, '127.0.0.1', () => console.log(`mock listening on ${PORT}`));

