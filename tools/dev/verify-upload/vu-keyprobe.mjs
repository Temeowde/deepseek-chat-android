import { connect, ensureForward } from "./vu-lib.mjs";
await ensureForward();
const cdp = await connect();
const r = await cdp.evaluate(`(() => {
  const out = {};
  try { const k = window.DeepSeekAndroid?.getApiKey?.() ?? null; out.hasKey = !!k; out.keyLen = k ? String(k).length : 0; out.keyPrefix = k ? String(k).slice(0,3) : ""; } catch (e) { out.getApiKeyErr = e.message; }
  out.exportOpen = !!document.querySelector("[class*=session-export], [class*=export]") ;
  out.overlays = [...document.querySelectorAll("[class*=-_], [class*=overlay]")].slice(0,10).map(e=>e.className).filter(c=>typeof c==="string");
  return out;
})()`);
console.log(JSON.stringify(r, null, 2));
cdp.close();
