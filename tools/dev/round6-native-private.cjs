const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/src/java/com/temeowde/dschat/CustomProvider.java'
let j = fs.readFileSync(p, 'utf8')
const eol = j.includes('\r\n') ? '\r\n' : '\n'
const lines = j.split(/\r?\n/)
const find = (needle, from = 0) => lines.findIndex((line, index) => index >= from && line.includes(needle))

// ═══════ 1. saveConfig：本地/局域网允许 http 且允许空 Key ═══════
const saveStart = find('static String saveConfig')
let idx = saveStart
while (idx < lines.length && !lines[idx].includes('if (!"https".equalsIgnoreCase(parsed.getProtocol())')) idx += 1
if (idx >= lines.length) throw new Error('https check in saveConfig not found')
// 找到该 if 块的结束大括号
let brace = idx
let depth = 0
for (; brace < lines.length; brace += 1) {
  depth += (lines[brace].match(/\{/g) || []).length
  depth -= (lines[brace].match(/\}/g) || []).length
  if (depth === 0 && lines[brace].includes('}')) break
}
const oldHttpsBlock = lines.slice(idx, brace + 1)
const newHttpsBlock = [
  '            if (!"https".equalsIgnoreCase(parsed.getProtocol())',
  '                    && !isPrivateHost(parsed)) {',
  '                throw new Exception("Base URL 需要以 https:// 开头（只有 127.0.0.1 / 局域网地址允许 http://）");',
  '            }',
  '            if ((parsed.getHost() == null || parsed.getHost().isEmpty())) {',
  '                throw new Exception("Base URL 需要包含域名或 IP");',
  '            }',
]
lines.splice(idx, oldHttpsBlock.length, ...newHttpsBlock)

j = lines.join(eol)

// 1.2 首次保存时：私有地址允许不填 Key
j = j.replace(
  `            JSONObject existing = getConfig(context);
            if (apiKey.isEmpty() && existing == null) {
                throw new Exception("请填写 API Key");
            }`,
  `            JSONObject existing = getConfig(context);
            if (apiKey.isEmpty() && existing == null && !isPrivateHost(parsed)) {
                throw new Exception("请填写 API Key");
            }`
)

// ═══════ 2. requireHttpsUrl：私有地址允许 http ═══════
j = j.replace(
  `        if (!"https".equalsIgnoreCase(parsed.getProtocol())
                || parsed.getHost() == null || parsed.getHost().isEmpty()) {
            throw new Exception("Base URL 需要以 https:// 开头并包含域名");
        }`,
  `        if (!"https".equalsIgnoreCase(parsed.getProtocol()) && !isPrivateHost(parsed)) {
            throw new Exception("Base URL 需要以 https:// 开头（只有 127.0.0.1 / 局域网地址允许 http://）");
        }
        if (parsed.getHost() == null || parsed.getHost().isEmpty()) {
            throw new Exception("Base URL 需要包含域名或 IP");
        }`
)

// ═══════ 3. 新增 isPrivateHost ═══════
if (!j.includes('private static boolean isPrivateHost(URL parsed)')) {
  j = j.replace(
    '    private static void requireHttpsUrl(String url) throws Exception {',
    `    /** 本地回环 / 局域网地址：允许 http（Ollama、LM Studio 等自建服务） */
    private static boolean isPrivateHost(URL parsed) {
        String host = parsed == null ? "" : String.valueOf(parsed.getHost()).toLowerCase(Locale.ROOT);
        if (host.isEmpty()) {
            return false;
        }
        if ("localhost".equals(host) || "127.0.0.1".equals(host) || "::1".equals(host) || "[::1]".equals(host)) {
            return true;
        }
        if (host.startsWith("10.") || host.startsWith("192.168.")) {
            return true;
        }
        if (host.startsWith("172.")) {
            try {
                int second = Integer.parseInt(host.split("\\\\.")[1]);
                return second >= 16 && second <= 31;
            } catch (Exception ignored) {
                return false;
            }
        }
        return false;
    }

    private static void requireHttpsUrl(String url) throws Exception {`
  )
}

fs.writeFileSync(p, j, 'utf8')
console.log('private host support added')
