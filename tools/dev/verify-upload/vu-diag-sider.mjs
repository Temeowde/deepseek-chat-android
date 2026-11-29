/* 关闭设置/侧栏，回到首页；然后打开侧栏并 dump 会话行 DOM 结构，用于确定「切会话」选择器。 */
import { connect, ensureForward, sleep } from './vu-lib.mjs';

await ensureForward();
const cdp = await connect();

const body = () => cdp.evaluate('(document.body.innerText || "").slice(0, 160)');
const clickLabel = (label) =>
  cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === ${JSON.stringify(label)} && x.offsetParent); if (b) { b.click(); return true; } return false; })()`);

for (let i = 0; i < 8; i += 1) {
  const text = await body();
  if (text.includes('欢迎回来')) break;
  // 设置面板/二级页：点「返回」，没有就点「取消」
  if (!(await clickLabel('返回'))) {
    const clickedCancel = await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === '取消' && x.offsetParent); if (b) { b.click(); return true; } return false; })()`);
    if (!clickedCancel) {
      await cdp.evaluate(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
    }
  }
  await sleep(600);
}
const home = await body();

const opened = await clickLabel('打开边栏');
await sleep(900);
const sider = await cdp.evaluate(`(() => {
  const sider = document.querySelector('[class*=sider]');
  if (!sider) return { error: 'no sider' };
  const walk = (el, depth) => {
    if (depth > 4) return null;
    return {
      tag: el.tagName,
      cls: String(el.className).slice(0, 70),
      children: [...el.children].slice(0, 3).map((child) => walk(child, depth + 1)),
    };
  };
  const items = [...sider.querySelectorAll('*')].filter((el) => {
    const text = (el.textContent || '').trim();
    return text && text.length < 60 && el.children.length <= 3 && /[一-龥A-Za-z0-9]/.test(text);
  });
  const sample = items.slice(0, 12).map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 80), text: el.textContent.trim().slice(0, 40), parentCls: String(el.parentElement?.className || '').slice(0, 80), parentTag: el.parentElement?.tagName }));
  return { tree: walk(sider, 0), sample };
})()`);
console.log(JSON.stringify({ home, opened, sider }, null, 2).slice(0, 12000));
cdp.close();
