import { connect, sleep } from './vr-lib.mjs'

const cdp = await connect({ retries: 20, delay: 500 })
const state = await cdp.evaluate(`(() => ({
  url: location.href,
  bodyTail: document.body.innerText.slice(0, 600),
  buttons: [...document.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => ({ aria: b.getAttribute('aria-label'), title: b.getAttribute('title'), text: (b.textContent || '').trim().slice(0, 20) })).slice(0, 40),
  version: document.querySelector('meta[name="application-version"]')?.content ?? null,
}))()`)
console.log(JSON.stringify(state, null, 2))
cdp.close()
process.exit(0)
