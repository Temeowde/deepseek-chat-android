import http from 'node:http'

const reply = process.env.MOCK_REPLY || 'MOCK-CHAT-OK 收到'
const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    })
    res.end()
    return
  }
  if (req.url && req.url.includes('/chat/completions')) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache',
    })
    const chunks = [
      { choices: [{ delta: { content: reply }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ]
    for (const chunk of chunks) {
      res.write(`data: ${JSON.stringify(chunk)}\n\n`)
    }
    res.write('data: [DONE]\n\n')
    res.end()
    return
  }
  res.writeHead(404, { 'Content-Type': 'application/json' })
  res.end('{"error":{"message":"not found"}}')
})
server.listen(11434, '127.0.0.1', () => console.log('mock listening 11434'))
