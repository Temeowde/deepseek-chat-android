import { connect, ensureForward } from "./vu-lib.mjs";
await ensureForward();
const cdp = await connect();
const out = await cdp.evaluate(`(() => ({
  version: document.querySelector("meta[name=application-version]")?.content || null,
  provider: window.chatDisplayPrefs?.read?.("provider",""),
  keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? "").length,
  custom: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return "ERR"; } })(),
  body: (document.body.innerText || "").slice(0, 80),
}))()`);
const counts = await cdp.evaluate(`(async () => {
  const open = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const all = (db, store) => new Promise((res, rej) => { const tx = db.transaction(store, "readonly"); const rq = tx.objectStore(store).getAll(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
  const db = await open("chat-demo");
  const summaries = await all(db, "sessionSummaries");
  const sessions = await all(db, "sessions");
  db.close();
  return { summaries: summaries.length, sessions: sessions.length, vrTitles: summaries.filter(s => /VR/.test(s.title || "")).length };
})()`);
console.log(JSON.stringify({ ...out, counts }, null, 2));
cdp.close();
