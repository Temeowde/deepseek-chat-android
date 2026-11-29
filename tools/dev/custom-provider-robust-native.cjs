const fs = require('node:fs')

const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/src/java/com/temeowde/dschat/CustomProvider.java'
let src = fs.readFileSync(p, 'utf8')
const eol = src.includes('\r\n') ? '\r\n' : '\n'

// 1) 2xx 都算成功；JSON 回复不再直接报错
const oldStatus = [
  '                int status = connection.getResponseCode();',
  '                if (status != 200) {',
  '                    String body = readAll(connection.getErrorStream());',
  '                    deliverError(view, id, status, clip(body, 600));',
  '                    return;',
  '                }',
  '                String contentType = connection.getContentType();',
  '                if (contentType != null',
  '                        && contentType.toLowerCase(Locale.ROOT).startsWith("application/json")) {',
  '                    String body = readAll(connection.getInputStream());',
  '                    deliverError(view, id, 200,',
  '                            "该供应商没有返回流式响应：" + clip(body, 500));',
  '                    return;',
  '                }',
].join(eol)

const newStatus = [
  '                int status = connection.getResponseCode();',
  '                if (status < 200 || status >= 300) {',
  '                    String body = readAll(connection.getErrorStream());',
  '                    deliverError(view, id, status, clip(body, 1200));',
  '                    return;',
  '                }',
  '                String contentType = connection.getContentType();',
  '                // 有的供应商忽略 stream=true，直接回一段 JSON 回复：当成「只有一个 chunk」处理，',
  '                // 而不是报「没有返回流式响应」。',
  '                if (contentType != null',
  '                        && contentType.toLowerCase(Locale.ROOT).startsWith("application/json")) {',
  '                    String body = readAll(connection.getInputStream());',
  '                    if (emitJsonReply(view, id, body)) {',
  '                        return;',
  '                    }',
  '                    deliverError(view, id, 200, "该供应商返回了无法识别的内容：" + clip(body, 800));',
  '                    return;',
  '                }',
].join(eol)

if (!src.includes(oldStatus)) throw new Error('status block not found')
src = src.replace(oldStatus, newStatus)

// 2) 非 data: 前缀的 JSON 行（NDJSON）也认
const oldLoop = [
  '                    while ((line = reader.readLine()) != null) {',
  '                        if (CANCELLED.contains(id)) {',
  '                            break;',
  '                        }',
  '                        if (line.isEmpty() || !line.startsWith("data:")) {',
  '                            continue;',
  '                        }',
  '                        String data = line.substring(5).trim();',
  '                        if (data.isEmpty()) {',
  '                            continue;',
  '                        }',
  '                        if ("[DONE]".equals(data)) {',
  '                            break;',
  '                        }',
  '                        JSONObject payload = new JSONObject();',
  '                        payload.put("type", "chunk");',
  '                        payload.put("data", data);',
  '                        deliver(view, id, payload);',
  '                    }',
].join(eol)

const newLoop = [
  '                    while ((line = reader.readLine()) != null) {',
  '                        if (CANCELLED.contains(id)) {',
  '                            break;',
  '                        }',
  '                        String trimmed = line.trim();',
  '                        if (trimmed.isEmpty()) {',
  '                            continue;',
  '                        }',
  '                        String data;',
  '                        if (trimmed.startsWith("data:")) {',
  '                            data = trimmed.substring(5).trim();',
  '                            if (data.isEmpty()) {',
  '                                continue;',
  '                            }',
  '                            if ("[DONE]".equals(data)) {',
  '                                break;',
  '                            }',
  '                        } else if (trimmed.startsWith("{")) {',
  '                            // Ollama / 一些网关是 NDJSON：一行一个 JSON，没有 data: 前缀',
  '                            data = trimmed;',
  '                        } else {',
  '                            continue;',
  '                        }',
  '                        JSONObject payload = new JSONObject();',
  '                        payload.put("type", "chunk");',
  '                        payload.put("data", data);',
  '                        deliver(view, id, payload);',
  '                    }',
].join(eol)

if (!src.includes(oldLoop)) throw new Error('read loop not found')
src = src.replace(oldLoop, newLoop)

// 3) 辅助方法
const anchor = '    static void chat(final WebView view, final String id, final String bodyJson) {'
const helper = [
  '    /**',
  '     * 供应商忽略 stream=true、直接返回一整段 JSON 时，把正文翻译成「一条 chunk + done」。',
  '     * 返回 true 表示已经处理完毕。',
  '     */',
  '    private static boolean emitJsonReply(WebView view, String id, String body) {',
  '        try {',
  '            JSONObject document = new JSONObject(body == null ? "" : body);',
  '            JSONObject error = document.optJSONObject("error");',
  '            if (error != null) {',
  '                String message = error.optString("message", error.toString());',
  '                deliverError(view, id, 200, message);',
  '                return true;',
  '            }',
  '            JSONArray choices = document.optJSONArray("choices");',
  '            if (choices == null || choices.length() == 0) {',
  '                return false;',
  '            }',
  '            JSONObject message = choices.getJSONObject(0).optJSONObject("message");',
  '            if (message == null) {',
  '                return false;',
  '            }',
  '            JSONObject delta = new JSONObject();',
  '            String content = message.optString("content", "");',
  '            String reasoning = message.optString("reasoning_content", "");',
  '            if (reasoning.isEmpty()) {',
  '                reasoning = message.optString("reasoning", "");',
  '            }',
  '            if (!content.isEmpty()) {',
  '                delta.put("content", content);',
  '            }',
  '            if (!reasoning.isEmpty()) {',
  '                delta.put("reasoning_content", reasoning);',
  '            }',
  '            if (delta.length() > 0) {',
  '                emitSyntheticChunk(view, id, delta, document.optJSONObject("usage"));',
  '            }',
  '            JSONObject done = new JSONObject();',
  '            done.put("type", "done");',
  '            done.put("status", 200);',
  '            deliver(view, id, done);',
  '            return true;',
  '        } catch (Exception ignored) {',
  '            return false;',
  '        }',
  '    }',
  '',
  '    private static void emitSyntheticChunk(WebView view, String id, JSONObject delta, JSONObject usage) {',
  '        try {',
  '            JSONObject choice = new JSONObject();',
  '            choice.put("delta", delta);',
  '            JSONArray choices = new JSONArray();',
  '            choices.put(choice);',
  '            JSONObject chunk = new JSONObject();',
  '            chunk.put("choices", choices);',
  '            if (usage != null) {',
  '                chunk.put("usage", usage);',
  '            }',
  '            JSONObject payload = new JSONObject();',
  '            payload.put("type", "chunk");',
  '            payload.put("data", chunk.toString());',
  '            deliver(view, id, payload);',
  '        } catch (Exception ignored) {',
  '        }',
  '    }',
  '',
  anchor,
].join(eol)

if (!src.includes(anchor)) throw new Error('chat anchor not found')
src = src.replace(anchor, helper)

fs.writeFileSync(p, src, 'utf8')
console.log('native custom provider hardened')
