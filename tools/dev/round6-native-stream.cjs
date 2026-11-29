const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/src/java/com/temeowde/dschat/CustomProvider.java'
let j = fs.readFileSync(p, 'utf8')
const eol = j.includes('\r\n') ? '\r\n' : '\n'
const lines = j.split(/\r?\n/)

// ═══════ 1. HTML 响应拦截（放在 json 分支前） ═══════
const ct = lines.findIndex((l) => l.includes('String contentType = connection.getContentType();'))
if (ct < 0) throw new Error('contentType line not found')
const htmlInsert = [
  '                String htmlType = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);',
  '                if (htmlType.startsWith("text/html")) {',
  '                    String page = readAll(connection.getInputStream());',
  '                    deliverError(view, id, 0,',
  '                            "供应商返回的是网页而不是接口数据（可能是网关/防火墙/WAF 拦截或 Base URL 填成了官网）：" + clip(page, 300));',
  '                    return;',
  '                }',
]
lines.splice(ct + 1, 0, ...htmlInsert)

// ═══════ 2. 多行 data: 累积 + complete 标记 ═══════
const a = lines.findIndex((l) => l.includes('BufferedReader reader = new BufferedReader'))
let b = lines.findIndex((l, i) => i > a && l.includes('done.put("status", 200);'))
if (a < 0 || b < 0) throw new Error('stream block not found')
b += 1 // 包含 done.put("status", 200) 行
// 找到 deliver(view, id, done); 那一行
while (b < lines.length && !lines[b].includes('deliver(view, id, done);')) b += 1
if (b >= lines.length) throw new Error('done deliver not found')

const replacement = [
  '                BufferedReader reader = new BufferedReader(new InputStreamReader(',
  '                        connection.getInputStream(), StandardCharsets.UTF_8));',
  '                StringBuilder pending = new StringBuilder();',
  '                boolean sawDone = false;',
  '                boolean sawFinish = false;',
  '                try {',
  '                    String line;',
  '                    while ((line = reader.readLine()) != null) {',
  '                        if (CANCELLED.contains(id)) {',
  '                            break;',
  '                        }',
  '                        String trimmed = line == null ? "" : line.trim();',
  '                        if (trimmed.startsWith("\\uFEFF")) {',
  '                            trimmed = trimmed.substring(1).trim();',
  '                        }',
  '                        if (trimmed.isEmpty()) {',
  '                            if (pending.length() > 0) {',
  '                                String data = pending.toString();',
  '                                pending.setLength(0);',
  '                                sawFinish |= deliverDataChunk(view, id, data);',
  '                            }',
  '                            continue;',
  '                        }',
  '                        if ("[DONE]".equals(trimmed)',
  '                                || "data: [DONE]".equals(trimmed)',
  '                                || "data:[DONE]".equals(trimmed)) {',
  '                            sawDone = true;',
  '                            break;',
  '                        }',
  '                        if (trimmed.startsWith("data:")) {',
  '                            // SSE 规范允许多行 data:，要拼起来再解析',
  '                            String piece = trimmed.substring(5).trim();',
  '                            if (!piece.isEmpty()) {',
  '                                pending.append(piece);',
  '                            }',
  '                            continue;',
  '                        }',
  '                        if (trimmed.startsWith("{")) {',
  '                            // Ollama / 部分网关是 NDJSON：一行一个完整 JSON',
  '                            sawFinish |= deliverDataChunk(view, id, trimmed);',
  '                            continue;',
  '                        }',
  '                        // event: / id: / retry: / 注释行：忽略',
  '                    }',
  '                    if (pending.length() > 0) {',
  '                        sawFinish |= deliverDataChunk(view, id, pending.toString());',
  '                    }',
  '                } finally {',
  '                    try {',
  '                        reader.close();',
  '                    } catch (Exception ignored) {}',
  '                }',
  '                JSONObject done = new JSONObject();',
  '                done.put("type", "done");',
  '                done.put("status", 200);',
  '                // complete=false 表示「既没看到 finish_reason 也没看到 [DONE] 就断开了」',
  '                done.put("complete", sawDone || sawFinish);',
  '                deliver(view, id, done);',
]
lines.splice(a, b - a + 1, ...replacement)

// ═══════ 3. text/plain 分支：也支持多行 data:，并带 complete ═══════
const plainStart = lines.findIndex((l) => l.includes('if (lowerType.isEmpty() || lowerType.startsWith("text/plain")) {'))
if (plainStart < 0) throw new Error('text/plain branch not found')
let plainEnd = plainStart
while (plainEnd < lines.length && !lines[plainEnd].includes('plainDone.put("status", 200);')) plainEnd += 1
while (plainEnd < lines.length && !lines[plainEnd].includes('return;')) plainEnd += 1

const plainReplacement = [
  '                if (lowerType.isEmpty() || lowerType.startsWith("text/plain")) {',
  '                    String whole = readAll(connection.getInputStream());',
  '                    if (whole != null && !whole.trim().isEmpty() && whole.trim().startsWith("{")) {',
  '                        if (emitJsonReply(view, id, whole)) {',
  '                            return;',
  '                        }',
  '                    }',
  '                    if (whole == null || whole.trim().isEmpty()) {',
  '                        deliverError(view, id, 0, "供应商返回了空响应，请检查 Base URL 或稍后重试");',
  '                        return;',
  '                    }',
  '                    // 与流式分支一致：累积多行 data:，兼容 NDJSON',
  '                    StringBuilder pending = new StringBuilder();',
  '                    boolean anyChunk = false;',
  '                    boolean sawFinish = false;',
  '                    boolean sawDone = false;',
  '                    for (String rawLine : whole.split("\\\\r?\\\\n")) {',
  '                        String trimmed = rawLine == null ? "" : rawLine.trim();',
  '                        if (trimmed.startsWith("\\uFEFF")) {',
  '                            trimmed = trimmed.substring(1).trim();',
  '                        }',
  '                        if (trimmed.isEmpty()) {',
  '                            if (pending.length() > 0) {',
  '                                String data = pending.toString();',
  '                                pending.setLength(0);',
  '                                anyChunk = true;',
  '                                sawFinish |= deliverDataChunk(view, id, data);',
  '                            }',
  '                            continue;',
  '                        }',
  '                        if ("[DONE]".equals(trimmed)',
  '                                || "data: [DONE]".equals(trimmed)',
  '                                || "data:[DONE]".equals(trimmed)) {',
  '                            sawDone = true;',
  '                            continue;',
  '                        }',
  '                        if (trimmed.startsWith("data:")) {',
  '                            String piece = trimmed.substring(5).trim();',
  '                            if (!piece.isEmpty()) {',
  '                                pending.append(piece);',
  '                            }',
  '                            continue;',
  '                        }',
  '                        if (trimmed.startsWith("{")) {',
  '                            anyChunk = true;',
  '                            sawFinish |= deliverDataChunk(view, id, trimmed);',
  '                        }',
  '                    }',
  '                    if (pending.length() > 0) {',
  '                        anyChunk = true;',
  '                        sawFinish |= deliverDataChunk(view, id, pending.toString());',
  '                    }',
  '                    if (!anyChunk) {',
  '                        deliverError(view, id, 0, "该供应商返回了无法识别的内容：" + clip(whole, 300));',
  '                        return;',
  '                    }',
  '                    JSONObject plainDone = new JSONObject();',
  '                    plainDone.put("type", "done");',
  '                    plainDone.put("status", 200);',
  '                    plainDone.put("complete", sawDone || sawFinish);',
  '                    deliver(view, id, plainDone);',
  '                    return;',
  '                }',
]
lines.splice(plainStart, plainEnd - plainStart + 1, ...plainReplacement)

// ═══════ 4. 新增 deliverDataChunk ═══════
const anchorIdx = lines.findIndex((l) => l.includes('static void chat(final WebView view'))
if (anchorIdx < 0) throw new Error('chat method not found')
const helper = [
  '    /** 投递一条上游数据；返回是否包含 finish_reason（用于判断回答是否完整） */',
  '    private static boolean deliverDataChunk(WebView view, String id, String data) {',
  '        if (data == null || data.isEmpty()) {',
  '            return false;',
  '        }',
  '        try {',
  '            JSONObject payload = new JSONObject();',
  '            payload.put("type", "chunk");',
  '            payload.put("data", data);',
  '            deliver(view, id, payload);',
  '        } catch (Exception ignored) {',
  '            return false;',
  '        }',
  '        String compact = data.replace(" ", "");',
  '        return compact.contains("\\"finish_reason\\":")',
  '                && !compact.contains("\\"finish_reason\\":null");',
  '    }',
  '',
]
lines.splice(anchorIdx, 0, ...helper)

fs.writeFileSync(p, lines.join(eol), 'utf8')
console.log('native round6 stream rewritten')
