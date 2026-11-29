/* 只读/仅 UI 探针：当前状态下 dump 设置页可点元素；可传参执行点击：node pr-dump-ui.mjs [label 文本] */
import { appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';

if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp(); await sleep(250);
const cdp = await connect();

const click = process.argv[2];
if (click) {
  const r = await cdp.evaluate(`(() => {
    const q = ${JSON.stringify(click)};
    const b = Array.from(document.querySelectorAll('button,[role="button"],[role="menuitem"]')).find(x => (x.getAttribute('aria-label')||'').includes(q) || (x.innerText||'').replace(/\\s+/g,' ').includes(q));
    if (!b) return 'not-found';
    b.click(); return 'clicked';
  })()`);
  console.log('click', JSON.stringify(click), '->', r);
  await sleep(Number(process.env.WAIT || 800));
}

const out = await cdp.evaluate(`(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]; };
  const containers = Array.from(document.querySelectorAll('body *')).filter(el => {
    const cn = String(el.className || '');
    return /ds-(mobile-settings|pref|picker|export)/.test(cn) || /picker/i.test(cn);
  }).slice(0, 25).map(el => ({ cls: String(el.className).slice(0,70), tag: el.tagName, rect: vis(el), n: el.childElementCount }));
  const buttons = Array.from(document.querySelectorAll('button')).filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).slice(0, 80).map(el => ({
    cls: String(el.className).slice(0, 40), label: (el.getAttribute('aria-label') || '').slice(0, 30),
    text: (el.innerText || '').replace(/\\n/g, ' ').slice(0, 40), rect: vis(el),
  }));
  return { containers, buttons, bodyText: document.body.innerText.slice(0, 900), scrollH: document.querySelector('.ds-pref-body')?.scrollHeight };
})()`);
console.log(JSON.stringify(out, null, 1));
cdp.close();
