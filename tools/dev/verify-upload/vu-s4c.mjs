import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect, ensureForward, injectFiles, readComposer, readToasts, screenshot, sleep } from "./vu-lib.mjs";
const OUT = import.meta.dirname, FIX = "/sdcard/Download/vr-fixtures", MOCK = "http://127.0.0.1:11434";
const result = {};
const snap = (cdp) => cdp.evaluate(`(() => ({ version: document.querySelector("meta[name=application-version]")?.content || null, provider: window.chatDisplayPrefs?.read?.("provider",""), keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? "").length, textarea: !!document.querySelector("textarea"), body: (document.body.innerText||"").slice(0,120) }))()`);
const mockReset = () => fetch(MOCK + "/_reset", { method: "POST" }).then(r => r.text());
const mockStats = () => fetch(MOCK + "/_stats").then(r => r.json());
const typeText = (cdp, t) => cdp.evaluate(`(() => { const ta = document.querySelector("textarea"); const s = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set; s.call(ta, ${JSON.stringify(t)}); ta.dispatchEvent(new Event("input", { bubbles: true })); return ta.value; })()`);
const clickSend = (cdp) => cdp.evaluate(`(() => { const b = [...document.querySelectorAll("button")].filter(x => x.offsetParent).find(x => (x.getAttribute("aria-label")||"") === "发送"); if (!b) return "no-send"; b.click(); return "clicked"; })()`);
await ensureForward();
const cdp = await connect();
await cdp.send("Page.enable");
try {
  result.before = await snap(cdp);
  await cdp.evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({ name: "vr-mock", baseUrl: "${MOCK}/v1", model: "mock-model", apiKey: "" }))`);
  await cdp.evaluate(`window.chatDisplayPrefs.save("provider", "custom")`);
  await sleep(200); await cdp.reload(); await sleep(1000);
  result.afterReload = await snap(cdp);
  await cdp.evaluate(`(() => { const b = [...document.querySelectorAll("button")].find(x => (x.getAttribute("aria-label")||"") === "开启新对话"); if (b) b.click(); return true; })()`);
  await sleep(600);
  await mockReset();
  result.inject = await injectFiles(cdp, [`${FIX}/vr-print.pdf`], { inputIndex: 2 });
  await sleep(800);
  result.composer = await readComposer(cdp);
  await typeText(cdp, "VR 浏览器生成PDF本地解析测试");
  await clickSend(cdp);
  for (let i = 0; i < 80; i += 1) { await sleep(250); const text = await cdp.evaluate(`document.body.innerText || ""`); if (/MOCK-REPLY|没能读取出文字|上传失败/.test(text)) { result.replyText = text.slice(-800); result.replyWaitMs = i * 250; break; } }
  await sleep(800);
  const stats = await mockStats();
  result.mock = stats.requests.map(r => ({ bodyLen: r.bodyLen, hasDocumentText: r.hasDocumentText, preview: r.preview.slice(0, 500) }));
  result.mockTotal = stats.total;
  await screenshot(cdp, join(OUT, "screenshots", "s4c-chrome-pdf.png"));
} finally {
  try {
    await cdp.evaluate(`(() => { try { window.CustomAndroid.clear(); } catch (e) {} return true; })()`);
    await cdp.evaluate(`window.chatDisplayPrefs.save("provider", "deepseek")`);
    await sleep(200); await cdp.reload(); await sleep(900);
    result.restored = await snap(cdp);
  } catch (e) { result.restoreError = String(e && e.message); }
  cdp.close();
}
writeFileSync(join(OUT, "s4c-result.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
