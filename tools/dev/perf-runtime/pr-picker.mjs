/* 探针：找出当前全屏覆盖层（导出选择页）的结构与虚拟列表行数。 */
import { appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp(); await sleep(200);
const cdp = await connect();

const out = await cdp.evaluate(`(() => {
  const fixed = Array.from(document.body.querySelectorAll('*')).filter(el => {
    const cs = getComputedStyle(el);
    return cs.position === 'fixed' && el.getBoundingClientRect().width > 200 && el.getBoundingClientRect().height > 200;
  }).map(el => ({ cls: String(el.className).slice(0,80), tag: el.tagName, rect: (()=>{const r=el.getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]})(), n: el.childElementCount }));
  const txt = document.body.innerText;
  // 找包含“取消全选”的元素向上追
  const all = Array.from(document.body.querySelectorAll('*'));
  const leaf = all.find(el => el.children.length === 0 && (el.textContent||'').trim() === '取消全选');
  let chain = [];
  let cur = leaf;
  for (let i = 0; cur && i < 8; i += 1) { chain.push({ tag: cur.tagName, cls: String(cur.className).slice(0,80), n: cur.childElementCount }); cur = cur.parentElement; }
  // 会话行：找带 date 文本的行按钮
  const rows = Array.from(document.body.querySelectorAll('button')).filter(b => /^\\d+\\/\\d+/.test((b.innerText||'').trim().split('\\n').pop() || ''));
  const rowSample = rows.slice(0, 3).map(b => ({ cls: String(b.className).slice(0,60), text: (b.innerText||'').replace(/\\n/g,'|').slice(0,50), rect: (()=>{const r=b.getBoundingClientRect();return [Math.round(r.y),Math.round(r.height)]})() }));
  return { fixed, cancelChain: chain, rowCount: rows.length, rowSample, totalNodes: document.getElementsByTagName('*').length, bodyLen: txt.length };
})()`);
console.log(JSON.stringify(out, null, 2));
cdp.close();
