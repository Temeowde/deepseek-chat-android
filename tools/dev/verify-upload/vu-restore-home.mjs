/* 收尾：关闭所有浮层回到首页，并输出最终状态。 */
import { connect, ensureForward, sleep } from './vu-lib.mjs';

await ensureForward();
const cdp = await connect();
const out = {};
try {
  for (let i = 0; i < 10; i += 1) {
    const body = await cdp.evaluate('(document.body.innerText || "").slice(0, 60)');
    if (body.includes('欢迎回来') && !/API 供应商|置顶|最近更新/.test((await cdp.evaluate('(document.body.innerText || "").slice(0, 400)')).replace('欢迎回来', ''))) {
      // 仍可能侧栏开着：检查是否有返回对话列表按钮可见
    }
    const clicked = await cdp.evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent);
      const back = b.find((x) => (x.getAttribute('aria-label') || '') === '返回');
      if (back) { back.click(); return 'back'; }
      const cancel = b.find((x) => (x.textContent || '').trim() === '取消');
      if (cancel) { cancel.click(); return 'cancel'; }
      const backList = b.find((x) => (x.getAttribute('aria-label') || '') === '返回对话列表');
      if (backList && !(document.body.innerText || '').includes('欢迎回来')) { backList.click(); return 'back-list'; }
      return 'none';
    })()`);
    if (clicked === 'none') break;
    await sleep(600);
  }
  // 若侧栏打开，点空白处/按 Escape 收起
  await cdp.evaluate(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
  await sleep(500);
  out.version = await cdp.evaluate(`document.querySelector('meta[name="application-version"]')?.content ?? null`);
  out.mainScript = await cdp.evaluate(`[...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null`);
  out.provider = await cdp.evaluate(`window.chatDisplayPrefs?.read?.('provider', '')`);
  out.keyLen = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length`);
  out.custom = await cdp.evaluate(`(() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })()`);
  out.body = await cdp.evaluate('(document.body.innerText || "").slice(0, 120)');
  out.counts = await cdp.evaluate(`(async () => {
    const open = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (db, store) => new Promise((res, rej) => { const tx = db.transaction(store, 'readonly'); const rq = tx.objectStore(store).getAll(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    const db = await open('chat-demo');
    const summaries = await all(db, 'sessionSummaries');
    const sessions = await all(db, 'sessions');
    db.close();
    return { summaries: summaries.length, sessions: sessions.length, vrTitles: summaries.filter((s) => /VR|P0 图片|TXT 附件测试/.test(s.title || '')).length };
  })()`);
} finally {
  cdp.close();
}
console.log(JSON.stringify(out, null, 2));
