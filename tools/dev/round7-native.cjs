const fs = require('node:fs')

const jp = 'C:/Users/zzzy/Desktop/1121/ds-merged/src/java/com/temeowde/dschat/CustomProvider.java'
let j = fs.readFileSync(jp, 'utf8')
const eol = j.includes('\r\n') ? '\r\n' : '\n'

// ═══════ 1. manifest 允许明文（本地 http 供应商）；应用层仍用 isPrivateHost 把关 ═══════
const mp = 'C:/Users/zzzy/Desktop/1121/ds-merged/dec2/AndroidManifest.xml'
let m = fs.readFileSync(mp, 'utf8')
m = m.replace('android:usesCleartextTraffic="false"', 'android:usesCleartextTraffic="true"')
fs.writeFileSync(mp, m, 'utf8')
console.log('manifest cleartext:', m.includes('usesCleartextTraffic="true"'))

// ═══════ 2. isPrivateHost 收紧：只认 IP 字面量 / localhost / ::1 ═══════
const oldPrivate = j.slice(j.indexOf('    private static boolean isPrivateHost(URL parsed) {'), j.indexOf('    private static void requireHttpsUrl(String url)'))
const newPrivate = [
  '    /** 本地回环 / 局域网地址：允许 http（Ollama、LM Studio 等自建服务） */',
  '    private static boolean isPrivateHost(URL parsed) {',
  '        String host = parsed == null ? "" : String.valueOf(parsed.getHost()).toLowerCase(Locale.ROOT);',
  '        if (host.isEmpty()) {',
  '            return false;',
  '        }',
  '        if ("localhost".equals(host) || "::1".equals(host) || "[::1]".equals(host) || "0.0.0.0".equals(host)) {',
  '            return true;',
  '        }',
  '        // 必须是纯 IPv4 字面量，避免 10.evil.com / 192.168.evil.com 这类域名绕过',
  '        String[] parts = host.split("\\\\.");',
  '        if (parts.length != 4) {',
  '            return false;',
  '        }',
  '        int[] octets = new int[4];',
  '        for (int index = 0; index < 4; index += 1) {',
  '            String part = parts[index];',
  '            if (part.isEmpty() || part.length() > 3) {',
  '                return false;',
  '            }',
  '            for (int digit = 0; digit < part.length(); digit += 1) {',
  '                if (!Character.isDigit(part.charAt(digit))) {',
  '                    return false;',
  '                }',
  '            }',
  '            int value = Integer.parseInt(part);',
  '            if (value > 255) {',
  '                return false;',
  '            }',
  '            octets[index] = value;',
  '        }',
  '        if (octets[0] == 127 || octets[0] == 10) {',
  '            return true;',
  '        }',
  '        if (octets[0] == 192 && octets[1] == 168) {',
  '            return true;',
  '        }',
  '        if (octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31) {',
  '            return true;',
  '        }',
  '        return false;',
  '    }',
  '',
].join(eol)
if (!oldPrivate.includes('isPrivateHost')) throw new Error('isPrivateHost body not found')
j = j.replace(oldPrivate, newPrivate)

// ═══════ 3. 只允许 http/https 协议 ═══════
j = j.replace(
  `            if (!"https".equalsIgnoreCase(parsed.getProtocol())`,
  `            String scheme = parsed.getProtocol() == null ? "" : parsed.getProtocol().toLowerCase(Locale.ROOT);
            if (!"http".equals(scheme) && !"https".equals(scheme)) {
                throw new Exception("Base URL 只支持 http:// 或 https://");
            }
            if (!"https".equalsIgnoreCase(parsed.getProtocol())`
)

// ═══════ 4. [DONE] 变体兼容（大小写/多空格） ═══════
j = j.replace(
  `                        if ("[DONE]".equals(trimmed)
                                || "data: [DONE]".equals(trimmed)
                                || "data:[DONE]".equals(trimmed)) {
                            sawDone = true;
                            break;
                        }`,
  `                        if (isDoneLine(trimmed)) {
                            sawDone = true;
                            break;
                        }`
)
j = j.replace(
  `                        if ("[DONE]".equals(trimmed)
                                || "data: [DONE]".equals(trimmed)
                                || "data:[DONE]".equals(trimmed)) {
                            sawDone = true;
                            continue;
                        }`,
  `                        if (isDoneLine(trimmed)) {
                            sawDone = true;
                            continue;
                        }`
)

// ═══════ 5. data: 追加前先 flush 已是合法 JSON 的 pending（兼容「无空行分隔」的供应商） ═══════
const oldDataAppend = [
  '                        if (trimmed.startsWith("data:")) {',
  '                            // SSE 规范允许多行 data:，要拼起来再解析',
  '                            String piece = trimmed.substring(5).trim();',
  '                            if (!piece.isEmpty()) {',
  '                                pending.append(piece);',
  '                            }',
  '                            continue;',
  '                        }',
].join(eol)

const newDataAppend = [
  '                        if (trimmed.startsWith("data:")) {',
  '                            String piece = trimmed.substring(5).trim();',
  '                            if (piece.isEmpty()) {',
  '                                continue;',
  '                            }',
  '                            // SSE 允许多行 data:；但很多自建网关每条事件之间不空行，',
  '                            // 所以 pending 已经是合法 JSON 时先投递，再开始下一条。',
  '                            if (pending.length() > 0 && isCompleteJson(pending.toString())) {',
  '                                sawFinish |= deliverDataChunk(view, id, pending.toString());',
  '                                pending.setLength(0);',
  '                            }',
  '                            pending.append(piece);',
  '                            continue;',
  '                        }',
].join(eol)

if (!j.includes(oldDataAppend)) throw new Error('stream data append block not found')
j = j.replace(oldDataAppend, newDataAppend)

const oldPlainAppend = [
  '                        if (trimmed.startsWith("data:")) {',
  '                            String piece = trimmed.substring(5).trim();',
  '                            if (!piece.isEmpty()) {',
  '                                pending.append(piece);',
  '                            }',
  '                            continue;',
  '                        }',
].join(eol)

if (!j.includes(oldPlainAppend)) throw new Error('plain data append block not found')
j = j.replace(oldPlainAppend, newDataAppend)

// ═══════ 6. text/html 改为按 body 判断，避免误伤错标 Content-Type 的接口 ═══════
const oldHtml = [
  '                String htmlType = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);',
  '                if (htmlType.startsWith("text/html")) {',
  '                    String page = readAll(connection.getInputStream());',
  '                    deliverError(view, id, 0,',
  '                            "供应商返回的是网页而不是接口数据（可能是网关/防火墙/WAF 拦截或 Base URL 填成了官网）：" + clip(page, 300));',
  '                    return;',
  '                }',
].join(eol)

const newHtml = [
  '                String htmlType = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);',
  '                if (htmlType.startsWith("text/html")) {',
  '                    // 不只看 Content-Type：有些网关把 JSON/SSE 错标成 text/html，只有 body 真是网页才拦。',
  '                    String page = readAll(connection.getInputStream());',
  '                    String head = page == null ? "" : page.trim();',
  '                    if (head.startsWith("<")) {',
  '                        deliverError(view, id, 0,',
  '                                "供应商返回的是网页而不是接口数据（可能是网关/防火墙/WAF 拦截或 Base URL 填成了官网）：" + clip(page, 300));',
  '                        return;',
  '                    }',
  '                    if (head.startsWith("{") && emitJsonReply(view, id, page)) {',
  '                        return;',
  '                    }',
  '                    if (emitStreamLines(view, id, page)) {',
  '                        JSONObject htmlDone = new JSONObject();',
  '                        htmlDone.put("type", "done");',
  '                        htmlDone.put("status", 200);',
  '                        deliver(view, id, htmlDone);',
  '                        return;',
  '                    }',
  '                    deliverError(view, id, 0, "该供应商返回了无法识别的内容：" + clip(page, 300));',
  '                    return;',
  '                }',
].join(eol)

if (!j.includes(oldHtml)) throw new Error('html branch not found')
j = j.replace(oldHtml, newHtml)

// ═══════ 7. deliverDataChunk 的 finish 判定改为解析 JSON（排除空串/子串误判） ═══════
const oldFinish = [
  '        String compact = data.replace(" ", "");',
  '        return compact.contains("\\"finish_reason\\":")',
  '                && !compact.contains("\\"finish_reason\\":null");',
].join(eol)
const newFinish = [
  '        try {',
  '            JSONObject document = new JSONObject(data);',
  '            JSONArray choices = document.optJSONArray("choices");',
  '            if (choices != null && choices.length() > 0) {',
  '                Object finish = choices.getJSONObject(0).opt("finish_reason");',
  '                return finish != null && !String.valueOf(finish).trim().isEmpty();',
  '            }',
  '        } catch (Exception ignored) {',
  '            // 不是单个合法 JSON（例如多段拼接），交给前端报空流',
  '        }',
  '        return false;',
].join(eol)
if (!j.includes(oldFinish)) throw new Error('finish detection not found')
j = j.replace(oldFinish, newFinish)

// ═══════ 8. 新增 isDoneLine / isCompleteJson ═══════
if (!j.includes('private static boolean isDoneLine')) {
  const anchor = '    /** 投递一条上游数据；返回是否包含 finish_reason（用于判断回答是否完整） */'
  const helpers = [
    '    /** [DONE] 的各种写法（大小写、多空格） */',
    '    private static boolean isDoneLine(String trimmed) {',
    '        if (trimmed == null) {',
    '            return false;',
    '        }',
    '        String compact = trimmed.trim().toLowerCase(Locale.ROOT).replace(" ", "");',
    '        return "[done]".equals(compact) || "data:[done]".equals(compact);',
    '    }',
    '',
    '    /** 这段文本是否已经是一个完整 JSON（用于判断「无空行 SSE」的一条事件是否结束） */',
    '    private static boolean isCompleteJson(String text) {',
    '        try {',
    '            new JSONObject(text);',
    '            return true;',
    '        } catch (Exception ignored) {',
    '            return false;',
    '        }',
    '    }',
    '',
    anchor,
  ].join(eol)
  j = j.replace(anchor, helpers)
}

fs.writeFileSync(jp, j, 'utf8')
console.log('native round7 patched')
