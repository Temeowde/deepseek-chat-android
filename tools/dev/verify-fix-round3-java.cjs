const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/src/java/com/temeowde/dschat/CustomProvider.java'
let src = fs.readFileSync(p, 'utf8')
const eol = src.includes('\r\n') ? '\r\n' : '\n'

// ── 1. emitJsonReply 增强：支持 content 数组、choices[0].text、delta 形状、透传 finish_reason ──
const start = src.indexOf('    private static boolean emitJsonReply(')
const end = src.indexOf('    private static void emitSyntheticChunk(')
if (start < 0 || end < 0) throw new Error('emitJsonReply block not found')

const blockLines = []
blockLines.push('    private static boolean emitJsonReply(WebView view, String id, String body) {')
blockLines.push('        try {')
blockLines.push('            JSONObject document = new JSONObject(body == null ? "" : body);')
blockLines.push('            JSONObject error = document.optJSONObject("error");')
blockLines.push('            if (error != null) {')
blockLines.push('                String message = error.optString("message", error.toString());')
blockLines.push('                deliverError(view, id, 0, message);')
blockLines.push('                return true;')
blockLines.push('            }')
blockLines.push('            JSONArray choices = document.optJSONArray("choices");')
blockLines.push('            if (choices == null || choices.length() == 0) {')
blockLines.push('                return false;')
blockLines.push('            }')
blockLines.push('            JSONObject choice = choices.getJSONObject(0);')
blockLines.push('            String finish = choice.optString("finish_reason", "");')
blockLines.push('            JSONObject delta = new JSONObject();')
blockLines.push('            JSONObject message = choice.optJSONObject("message");')
blockLines.push('            JSONObject upstreamDelta = choice.optJSONObject("delta");')
blockLines.push('            String content = "";')
blockLines.push('            String reasoning = "";')
blockLines.push('            if (message != null) {')
blockLines.push('                content = textOf(message.opt("content"));')
blockLines.push('                reasoning = message.optString("reasoning_content", "");')
blockLines.push('                if (reasoning.isEmpty()) {')
blockLines.push('                    reasoning = message.optString("reasoning", "");')
blockLines.push('                }')
blockLines.push('            } else if (upstreamDelta != null) {')
blockLines.push('                content = textOf(upstreamDelta.opt("content"));')
blockLines.push('                reasoning = upstreamDelta.optString("reasoning_content", "");')
blockLines.push('                if (reasoning.isEmpty()) {')
blockLines.push('                    reasoning = upstreamDelta.optString("reasoning", "");')
blockLines.push('                }')
blockLines.push('            } else {')
blockLines.push('                content = choice.optString("text", "");')
blockLines.push('            }')
blockLines.push('            if (!content.isEmpty()) {')
blockLines.push('                delta.put("content", content);')
blockLines.push('            }')
blockLines.push('            if (!reasoning.isEmpty()) {')
blockLines.push('                delta.put("reasoning_content", reasoning);')
blockLines.push('            }')
blockLines.push('            if (delta.length() > 0 || !finish.isEmpty()) {')
blockLines.push('                emitSyntheticChunk(view, id, delta, document.optJSONObject("usage"), finish);')
blockLines.push('            }')
blockLines.push('            JSONObject done = new JSONObject();')
blockLines.push('            done.put("type", "done");')
blockLines.push('            done.put("status", 200);')
blockLines.push('            deliver(view, id, done);')
blockLines.push('            return true;')
blockLines.push('        } catch (Exception ignored) {')
blockLines.push('            return false;')
blockLines.push('        }')
blockLines.push('    }')
blockLines.push('')
blockLines.push('    /** content 既可能是字符串，也可能是 [{type:text,text:...}] 数组 */')
blockLines.push('    private static String textOf(Object content) {')
blockLines.push('        if (content == null) {')
blockLines.push('            return "";')
blockLines.push('        }')
blockLines.push('        if (content instanceof String) {')
blockLines.push('            return (String) content;')
blockLines.push('        }')
blockLines.push('        if (content instanceof JSONArray) {')
blockLines.push('            StringBuilder builder = new StringBuilder();')
blockLines.push('            JSONArray parts = (JSONArray) content;')
blockLines.push('            for (int index = 0; index < parts.length(); index += 1) {')
blockLines.push('                Object part = parts.opt(index);')
blockLines.push('                if (part instanceof JSONObject) {')
blockLines.push('                    String text = ((JSONObject) part).optString("text", "");')
blockLines.push('                    if (!text.isEmpty()) {')
blockLines.push('                        builder.append(text);')
blockLines.push('                    }')
blockLines.push('                } else if (part instanceof String) {')
blockLines.push('                    builder.append((String) part);')
blockLines.push('                }')
blockLines.push('            }')
blockLines.push('            return builder.toString();')
blockLines.push('        }')
blockLines.push('        return "";')
blockLines.push('    }')
blockLines.push('')
src = src.slice(0, start) + blockLines.join(eol) + src.slice(end)

// emitSyntheticChunk 增加 finish_reason
src = src.replace(
  '    private static void emitSyntheticChunk(WebView view, String id, JSONObject delta, JSONObject usage) {',
  '    private static void emitSyntheticChunk(WebView view, String id, JSONObject delta, JSONObject usage, String finishReason) {'
)
src = src.replace(
  `            JSONObject choice = new JSONObject();
            choice.put("delta", delta);`,
  `            JSONObject choice = new JSONObject();
            choice.put("delta", delta);
            if (finishReason != null && !finishReason.isEmpty()) {
                choice.put("finish_reason", finishReason);
            }`
)

// ── 2. Content-Type 缺失/text/plain 的整段 JSON 也兜底 ──
const oldStreamHead = [
  '                BufferedReader reader = new BufferedReader(new InputStreamReader(',
  '                        connection.getInputStream(), StandardCharsets.UTF_8));',
].join(eol)

const newStreamHead = [
  '                String lowerType = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);',
  '                // 有些网关/自建服务把非流式 JSON 标成 text/plain 甚至不带 Content-Type：',
  '                // 先把整段读出来试解析，不是 JSON 再按行当 SSE 处理。',
  '                if (lowerType.isEmpty() || lowerType.startsWith("text/plain")) {',
  '                    String whole = readAll(connection.getInputStream());',
  '                    if (whole != null && !whole.trim().isEmpty() && whole.trim().startsWith("{")) {',
  '                        if (emitJsonReply(view, id, whole)) {',
  '                            return;',
  '                        }',
  '                    }',
  '                    if (!emitStreamLines(view, id, whole)) {',
  '                        deliverError(view, id, 200, "该供应商返回了无法识别的内容：" + clip(whole, 800));',
  '                    }',
  '                    return;',
  '                }',
  '                BufferedReader reader = new BufferedReader(new InputStreamReader(',
  '                        connection.getInputStream(), StandardCharsets.UTF_8));',
].join(eol)

if (!src.includes(oldStreamHead)) throw new Error('stream head not found')
src = src.replace(oldStreamHead, newStreamHead)

// 新增 emitStreamLines（把之前行解析逻辑抽成方法，返回是否读到任何 chunk）
const loopStart = src.indexOf('                try {' + eol + '                    String line;')
const loopEnd = src.indexOf('                JSONObject done = new JSONObject();', loopStart)
if (loopStart < 0 || loopEnd < 0) throw new Error('loop block not found')

const newLoopBlock = [
  '                try {',
  '                    String line;',
  '                    while ((line = reader.readLine()) != null) {',
  '                        if (CANCELLED.contains(id)) {',
  '                            break;',
  '                        }',
  '                        handleStreamLine(view, id, line);',
  '                    }',
  '                } finally {',
  '                    try {',
  '                        reader.close();',
  '                    } catch (Exception ignored) {}',
  '                }',
].join(eol)

src = src.slice(0, loopStart) + newLoopBlock + eol + src.slice(loopEnd)

// 在 chat() 之前插入 handleStreamLine / emitStreamLines
const chatAnchor = '    /**'
const chatIdx = src.indexOf('    static void chat(final WebView view, final String id, final String bodyJson) {')
if (chatIdx < 0) throw new Error('chat not found')

const helpers = [
  '    /** 处理一行 SSE / NDJSON；返回是否识别为数据行 */',
  '    private static boolean handleStreamLine(WebView view, String id, String line) {',
  '        String trimmed = line == null ? "" : line.trim();',
  '        if (trimmed.isEmpty()) {',
  '            return false;',
  '        }',
  '        if (trimmed.startsWith("\\uFEFF")) {',
  '            trimmed = trimmed.substring(1).trim();',
  '        }',
  '        String data;',
  '        if (trimmed.startsWith("data:")) {',
  '            data = trimmed.substring(5).trim();',
  '            if (data.isEmpty() || "[DONE]".equals(data)) {',
  '                return false;',
  '            }',
  '        } else if (trimmed.startsWith("{")) {',
  '            data = trimmed;',
  '        } else {',
  '            return false;',
  '        }',
  '        JSONObject payload = new JSONObject();',
  '        payload.put("type", "chunk");',
  '        payload.put("data", data);',
  '        deliver(view, id, payload);',
  '        return true;',
  '    }',
  '',
  '    /** 把整段文本按行喂给 handleStreamLine（text/plain 兜底路径用） */',
  '    private static boolean emitStreamLines(WebView view, String id, String whole) {',
  '        if (whole == null || whole.isEmpty()) {',
  '            return false;',
  '        }',
  '        boolean any = false;',
  '        for (String line : whole.split("\\\\r?\\\\n")) {',
  '            any |= handleStreamLine(view, id, line);',
  '        }',
  '        return any;',
  '    }',
  '',
  '',
].join(eol)

src = src.slice(0, chatIdx) + helpers + src.slice(chatIdx)

fs.writeFileSync(p, src, 'utf8')
console.log('java round3 patched:', src.includes('handleStreamLine'), src.includes('textOf('))
