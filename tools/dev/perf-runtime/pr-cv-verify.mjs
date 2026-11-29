/* content-visibility 正确性复核：滚到抽屉底部后可见行文本/空白、点击末尾行是否进会话。 */
import { adb, appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';
const log = (...a) => console.log(...a);
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp(); await sleep(200);
const cdp = await connect();

await cdp.send('Page.reload', {});
await sleep(2500);
for (let i = 0; i < 40; i += 1) { try { if (await cdp.evaluate(`!!document.querySelector('textarea')`)) break; } catch {} await sleep(250); }
await sleep(900);
await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏/.test(x.getAttribute('aria-label'))); if (b) b.click(); return !!b; })()`);
await sleep(500);

// 慢速滚到底（真实 gesture）
await cdp.send('Input.synthesizeScrollGesture', { x: 130, y: 400, yDistance: -9000, speed: 3000, gestureSourceType: 'touch' }).catch((e) => log('gesture err', e.message));
await sleep(900);
const atBottom = await cdp.evaluate(`(() => {
  const list = document.querySelector('.list-ac14ac');
  const rows = Array.from(list.querySelectorAll('[data-session-id]'));
  const vis = rows.filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > 120 && r.top < innerHeight; });
  const blank = vis.filter((el) => !(el.innerText || '').trim());
  const miss = [];
  for (let py = 130; py < 790; py += 40) { const hit = document.elementFromPoint(130, py); const row = hit && hit.closest ? hit.closest('[data-session-id]') : null; if (!row) miss.push(py); }
  return { scrollTop: Math.round(list.scrollTop), max: Math.round(list.scrollHeight - list.clientHeight), scrollH: list.scrollHeight,
    visible: vis.length, blank: blank.length, blankIds: blank.slice(0, 6).map((el) => el.dataset.sessionId.slice(0, 12)),
    missPoints: miss, lastTitle: (rows[rows.length - 1].innerText || '').split('\\n')[0].slice(0, 22) };
})()`);
log('atBottom:', JSON.stringify(atBottom));
adb('shell', 'screencap -p /sdcard/pr-drawer-bottom.png'); adb('pull', '/sdcard/pr-drawer-bottom.png', 'drawer-bottom-v50.png');

// 点最后一行
const click = await cdp.evaluate(`(async () => {
  const list = document.querySelector('.list-ac14ac');
  const rows = Array.from(list.querySelectorAll('[data-session-id]')).filter((el) => (el.innerText || '').trim());
  const row = rows[rows.length - 1];
  const id = row.dataset.sessionId;
  const title = (row.innerText || '').split('\\n')[0];
  row.click();
  await new Promise((r) => setTimeout(r, 2500));
  const drawer = document.querySelector('[class*="drawer-"]');
  const sc = document.querySelector('[data-chat-scroll]');
  return { id, title, drawerCls: drawer ? String(drawer.className) : null, hasScroller: !!sc,
    scText: sc ? (sc.innerText || '').slice(0, 200) : null, bodyText: document.body.innerText.slice(0, 250),
    textareas: document.querySelectorAll('textarea').length };
})()`);
log('afterClickLast:', JSON.stringify(click, null, 1));
adb('shell', 'screencap -p /sdcard/pr-after-click.png'); adb('pull', '/sdcard/pr-after-click.png', 'after-click-last-v50.png');

// 中段行：滚到中间再点
await cdp.evaluate(`(() => { const list = document.querySelector('.list-ac14ac'); list.scrollTop = Math.round(list.scrollHeight * 0.45); return true; })()`);
await sleep(900);
const mid = await cdp.evaluate(`(() => {
  const list = document.querySelector('.list-ac14ac');
  const rows = Array.from(list.querySelectorAll('[data-session-id]'));
  const yd = 400;
  const hit = document.elementFromPoint(200, yd);
  const rowEl = hit && hit.closest ? hit.closest('[data-session-id]') : null;
  const vis = rows.filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > 120 && r.top < innerHeight; });
  return { scrollTop: Math.round(list.scrollTop), visible: vis.length, blank: vis.filter((el) => !(el.innerText || '').trim()).length,
    hitRow: rowEl ? { id: rowEl.dataset.sessionId, title: (rowEl.innerText || '').split('\\n')[0].slice(0, 20) } : null };
})()`);
log('mid:', JSON.stringify(mid));
await cdp.evaluate(`(async () => { const hit = document.elementFromPoint(200, 400); const row = hit && hit.closest ? hit.closest('[data-session-id]') : null; if (!row) return 'no-row'; row.click(); await new Promise(r => setTimeout(r, 2200)); return 'clicked'; })()`);
const midResult = await cdp.evaluate(`(() => { const drawer = document.querySelector('[class*="drawer-"]'); const sc = document.querySelector('[data-chat-scroll]'); return { drawerCls: drawer ? String(drawer.className) : null, hasScroller: !!sc, scText: sc ? (sc.innerText||'').slice(0,150) : null, body: document.body.innerText.slice(0,150) }; })()`);
log('midClickResult:', JSON.stringify(midResult, null, 1));
cdp.close();
