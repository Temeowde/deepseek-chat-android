/* v4.6.50 content-visibility 人工复核：
 *  1) 手势滚到抽屉最底部，检查可见行是否都有内容/可命中（无空白行）；
 *  2) 用真实触摸坐标 tap 最后一行/倒数第二/倒数第四行，检查 header 标题是否等于被点行标题、active 是否对应；
 *  3) 最后点一个本地有正文的会话（512 条）确认正常进入。
 */
import { adb, appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';
const log = (...a) => console.log(...a);
const out = {};
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp(); await sleep(200);
const cdp = await connect();

const tap = async (x, y) => {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(60);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
};

const drawerState = () => cdp.evaluate(`(() => {
  const w = document.querySelector('[class*="drawer-"]');
  return w ? String(w.className) : null;
})()`);

const openDrawer = async () => {
  const cls = await drawerState();
  if (cls && cls.includes('drawerOpen')) return;
  await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏/.test(x.getAttribute('aria-label'))); if (b) b.click(); return !!b; })()`);
  await sleep(600);
};

await cdp.send('Page.reload', {});
await sleep(2500);
for (let i = 0; i < 40; i += 1) { try { if (await cdp.evaluate(`!!document.querySelector('textarea')`)) break; } catch {} await sleep(250); }
await sleep(900);

await openDrawer();
// 多次手势滚到最底
for (let i = 0; i < 8; i += 1) {
  await cdp.send('Input.synthesizeScrollGesture', { x: 130, y: 420, yDistance: -2600, speed: 3200, gestureSourceType: 'touch' }).catch(() => {});
  await sleep(120);
}
await sleep(1200);

const bottom = await cdp.evaluate(`(() => {
  const list = document.querySelector('.list-ac14ac');
  const rows = Array.from(list.querySelectorAll('[data-session-id]'));
  const vis = rows.filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > 125 && r.top < innerHeight - 40 && r.x > -10; });
  const blank = vis.filter((el) => !(el.innerText || '').trim());
  const small = vis.filter((el) => el.getBoundingClientRect().height < 30);
  const miss = [];
  for (let py = 140; py < 780; py += 20) { const hit = document.elementFromPoint(130, py); const row = hit && hit.closest ? hit.closest('[data-session-id]') : null; if (!row) miss.push(py); }
  const last = rows[rows.length - 1];
  const lr = last.getBoundingClientRect();
  return { scrollTop: Math.round(list.scrollTop), max: Math.round(list.scrollHeight - list.clientHeight), rows: rows.length,
    visible: vis.length, blank: blank.length, small: small.length, missPoints: miss,
    lastRow: { id: last.dataset.sessionId, title: (last.innerText || '').split('\\n')[0], rect: [Math.round(lr.x), Math.round(lr.y), Math.round(lr.width), Math.round(lr.height)] },
    visibleBottomTitles: vis.slice(-4).map((el) => (el.innerText || '').split('\\n')[0].slice(0, 18)),
    visibleTopTitles: vis.slice(0, 3).map((el) => (el.innerText || '').split('\\n')[0].slice(0, 18)) };
})()`);
log('bottom:', JSON.stringify(bottom, null, 1));
out.bottom = bottom;

adb('shell', 'screencap -p /sdcard/pr-cv-bottom2.png'); adb('pull', '/sdcard/pr-cv-bottom2.png', 'cv-bottom2-v50.png');

// 逐个 tap 最后几行
const tapChecks = [];
for (const back of [0, 1, 3]) {
  await openDrawer();
  await cdp.evaluate(`(() => { const list = document.querySelector('.list-ac14ac'); return list ? (list.scrollTop = list.scrollHeight, true) : false; })()`);
  await sleep(900);
  const info = await cdp.evaluate(`(() => {
    const list = document.querySelector('.list-ac14ac');
    const rows = Array.from(list.querySelectorAll('[data-session-id]'));
    const idx = Math.max(0, rows.length - 1 - ${back});
    const el = rows[idx];
    el.scrollIntoView({ block: 'center' });
    return { idx, total: rows.length, id: el.dataset.sessionId, title: (el.innerText || '').split('\\n')[0] };
  })()`);
  await sleep(700);
  const rect = await cdp.evaluate(`(() => {
    const list = document.querySelector('.list-ac14ac');
    const rows = Array.from(list.querySelectorAll('[data-session-id]'));
    const el = rows[Math.max(0, rows.length - 1 - ${back})];
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), text: (el.innerText || '').split('\\n')[0] };
  })()`);
  await tap(rect.x, rect.y);
  await sleep(2200);
  const after = await cdp.evaluate(`(() => {
    const w = document.querySelector('[class*="drawer-"]');
    const header = document.querySelector('header');
    const sc = document.querySelector('[data-chat-scroll]');
    const err = (document.body.innerText || '').includes('对话加载失败');
    return { drawerCls: w ? String(w.className) : null, header: header ? (header.innerText || '').replace(/\\n/g, '|').slice(0, 40) : null,
      hasChat: !!sc, chatText: sc ? (sc.innerText || '').slice(0, 100) : null, loadFailed: err, bodyHead: (document.body.innerText || '').slice(0, 120) };
  })()`);
  log(`tap check back=${back}:`, JSON.stringify({ target: info, rect, after }, null, 1));
  // 重开抽屉看 active
  await openDrawer();
  await sleep(500);
  const active = await cdp.evaluate(`(() => { const el = document.querySelector('.active-ff6fc9'); return el ? { id: el.dataset.sessionId, title: (el.innerText || '').split('\\n')[0] } : null; })()`);
  tapChecks.push({ back, target: info, after, active });
  log(`active back=${back}:`, JSON.stringify(active));
}
out.tapChecks = tapChecks;

// 本地有正文的 512 条会话：确认正常进入
await openDrawer();
await cdp.evaluate(`(() => { const list = document.querySelector('.list-ac14ac'); list.scrollTop = 0; return true; })()`); await sleep(500);
const targetRect = await cdp.evaluate(`(() => {
  const row = document.querySelector('[data-session-id="off_8da29379-e9d9-418f-82d9-2ac20f2025ac"]');
  if (!row) return null;
  row.scrollIntoView({ block: 'center' });
  const r = row.getBoundingClientRect();
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), title: (row.innerText || '').split('\\n')[0] };
})()`);
await sleep(600);
await tap(targetRect.x, targetRect.y);
await sleep(2000);
const localOpen = await cdp.evaluate(`(() => {
  const w = document.querySelector('[class*="drawer-"]');
  const header = document.querySelector('header');
  const sc = document.querySelector('[data-chat-scroll]');
  return { drawerCls: w ? String(w.className) : null, header: header ? (header.innerText || '').replace(/\\n/g, '|').slice(0, 40) : null,
    hasChat: !!sc, chatText: sc ? (sc.innerText || '').slice(0, 120) : null, msgCount: sc ? sc.querySelectorAll('[class*="message"]').length : 0 };
})()`);
log('local session open:', JSON.stringify(localOpen, null, 1));
out.localOpen = localOpen;
out.targetRect = targetRect;
adb('shell', 'screencap -p /sdcard/pr-cv-local.png'); adb('pull', '/sdcard/pr-cv-local.png', 'cv-local-v50.png');

cdp.close();
import('node:fs').then((fs) => fs.writeFileSync('cv-verify-v50.json', JSON.stringify(out, null, 2)));
