const fs = require('node:fs')

// ═══════ J1. 原生修复 ═══════
const jp = 'C:/Users/zzzy/Desktop/1121/ds-merged/src/java/com/temeowde/dschat/CustomProvider.java'
let j = fs.readFileSync(jp, 'utf8')
const eol = j.includes('\r\n') ? '\r\n' : '\n'

// 1) finish_reason: null 是 JSONObject.NULL 哨兵，toString()="null"，必须排除
j = j.replace(
  '                Object finish = choices.getJSONObject(0).opt("finish_reason");\n                return finish != null && !String.valueOf(finish).trim().isEmpty();',
  '                JSONObject choice = choices.getJSONObject(0);\n                if (choice.isNull("finish_reason")) {\n                    return false;\n                }\n                Object finish = choice.opt("finish_reason");\n                return finish != null\n                        && finish != JSONObject.NULL\n                        && !String.valueOf(finish).trim().isEmpty();'
)

// 2) [DONE] 匹配去掉所有空白（含 tab）
j = j.replace(
  '        String compact = trimmed.trim().toLowerCase(Locale.ROOT).replace(" ", "");',
  '        String compact = trimmed.trim().toLowerCase(Locale.ROOT).replaceAll("\\\\s+", "");'
)

// 3) 私有 IP 拒绝前导零 / 尾点
j = j.replace(
  `        if ("localhost".equals(host) || "::1".equals(host) || "[::1]".equals(host) || "0.0.0.0".equals(host)) {
            return true;
        }`,
  `        if (host.endsWith(".")) {
            // 尾点写法歧义太大，直接拒绝
            return false;
        }
        if ("localhost".equals(host) || "::1".equals(host) || "[::1]".equals(host) || "0.0.0.0".equals(host)) {
            return true;
        }`
)
j = j.replace(
  `            if (part.isEmpty() || part.length() > 3) {
                return false;
            }`,
  `            if (part.isEmpty() || part.length() > 3) {
                return false;
            }
            if (part.length() > 1 && part.startsWith("0")) {
                // 前导零在浏览器里会被当八进制，和原生解析结果不一致，直接拒绝
                return false;
            }`
)

// 4) success 分支 HTML 判定：先剥 BOM，并兼容 <!doctype / <html 出现在前面的情况
j = j.replace(
  `                    String head = page == null ? "" : page.trim();`,
  `                    String raw = page == null ? "" : page.replace("\\uFEFF", "").trim();
                    String head = raw;`
)
j = j.replace(
  '                    if (head.startsWith("<")) {',
  '                    String headLower = head.toLowerCase(Locale.ROOT);\n                    if (head.startsWith("<") || headLower.contains("<!doctype") || headLower.contains("<html")) {'
)

// 5) text/plain 分支里同样的 BOM/HTML 兜底不需要；requireHttpsUrl 收口协议
j = j.replace(
  `        if (!"https".equalsIgnoreCase(parsed.getProtocol()) && !isPrivateHost(parsed)) {
            throw new Exception("Base URL 需要以 https:// 开头（只有 127.0.0.1 / 局域网地址允许 http://）");
        }`,
  `        String scheme = parsed.getProtocol() == null ? "" : parsed.getProtocol().toLowerCase(Locale.ROOT);
        if (!"http".equals(scheme) && !"https".equals(scheme)) {
            throw new Exception("Base URL 只支持 http:// 或 https://");
        }
        if (!"https".equals(scheme) && !isPrivateHost(parsed)) {
            throw new Exception("Base URL 需要以 https:// 开头（只有 127.0.0.1 / 局域网地址允许 http://）");
        }`
)

// 6) 对外配置增加 local 标记（本地服务无需 Key）
j = j.replace(
  '        out.put("hasKey", !apiKey.isEmpty());',
  '        out.put("hasKey", !apiKey.isEmpty());\n        try {\n            out.put("local", isPrivateHost(new URL(config.optString("baseUrl", ""))));\n        } catch (Exception ignored) {\n            out.put("local", false);\n        }'
)

fs.writeFileSync(jp, j, 'utf8')
console.log('native round8 patched:', j.includes('JSONObject.NULL'), j.includes('前导零'), j.includes('"local"'))
