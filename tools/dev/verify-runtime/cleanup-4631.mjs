import { connect, sleep, js } from './vr-lib.mjs'

const MARK = 'VR-DRAFT-FALLBACK-4630'
const cdp = await connect({ retries: 20, delay: 500 })

const cleanup = await cdp.evaluate(`(async () => {
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open('chat-demo'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const sessions = await new Promise((resolve, reject) => { const tx = db.transaction('sessions', 'readonly'); const r = tx.objectStore('sessions').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const targets = sessions.filter((s) => (s.messages || []).some((m) => typeof m.content === 'string' && m.content.includes(${js(MARK)})));
  for (const s of targets) {
    await new Promise((resolve) => { const tx = db.transaction(['sessions', 'sessionSummaries'], 'readwrite'); tx.objectStore('sessions').delete(s.id); tx.objectStore('sessionSummaries').delete(s.id); tx.oncomplete = resolve; tx.onerror = resolve; });
  }
  db.close();
  return { deleted: targets.length, total: sessions.length };
})()`)
console.log('cleanup =', JSON.stringify(cleanup))

const state = await cdp.evaluate(`(() => ({
  version: document.querySelector('meta[name="application-version"]')?.content ?? null,
  provider: (() => { try { return window.chatDisplayPrefs?.read?.('provider', ''); } catch (e) { return 'ERR'; } })(),
  custom: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
  apiKeyLength: (() => { try { const k = window.DeepSeekAndroid?.getApiKey?.(); return k ? String(k).length : 0; } catch (e) { return 'ERR'; } })(),
  bodyTail: document.body.innerText.slice(-140),
}))()`)
console.log('state =', JSON.stringify(state))

const net = await cdp.evaluate(`typeof window.__uploadBlockerInstalled`).catch(() => 'ERR')
console.log('blocker installed flag =', net)

await cdp.evaluate('location.reload(); true').catch(() => {})
await sleep(3500)
try {
  const again = await connect({ retries: 8, delay: 500 })
  const ok = await again.evaluate(`!!document.querySelector('textarea')`).catch(() => false)
  console.log('reload ok =', ok)
  again.close()
} catch (error) {
  console.log('reload reconnect fail', error.message)
}
try { cdp.close() } catch {}
process.exit(0)
