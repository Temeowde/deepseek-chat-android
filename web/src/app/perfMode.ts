/*
 * 性能档位：
 * - 老 WebView（Chromium < 130）或华为/荣耀机型默认进「流畅模式」：
 *   去掉 backdrop-filter 模糊、把动画/过渡压到几乎瞬时，减少 GPU/主线程压力；
 * - 设置页「环境信息」里可以手动强制开/关，并持久化到 localStorage。
 */
const STORAGE_KEY = 'chat-demo:perf-lite'

type PerfState = {
  lite: boolean
  auto: boolean
  reason: string
}

const readOverride = (): boolean | null => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw === '1' ? true : raw === '0' ? false : null
  } catch {
    return null
  }
}

const detectAuto = (): { auto: boolean; reason: string } => {
  let ua = ''
  try {
    ua = navigator.userAgent || ''
  } catch {
    ua = ''
  }
  const major = Number((/Chrome\/(\d+)/.exec(ua) || [])[1] || 0)
  if (major > 0 && major < 130) {
    return { auto: true, reason: 'old-webview-' + major }
  }
  if (/HONOR|HUAWEI|MagicOS|HarmonyOS/i.test(ua)) {
    return { auto: true, reason: 'huawei-honor' }
  }
  try {
    if (typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 6) {
      return { auto: true, reason: 'low-cpu' }
    }
  } catch {
    // ignore
  }
  try {
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
    if (typeof memory === 'number' && memory > 0 && memory <= 4) {
      return { auto: true, reason: 'low-memory' }
    }
  } catch {
    // ignore
  }
  return { auto: false, reason: 'normal' }
}

let last: PerfState = { lite: false, auto: false, reason: 'normal' }

const apply = (lite: boolean) => {
  try {
    document.documentElement.classList.toggle('ds-perf-lite', lite)
  } catch {
    // ignore
  }
}

/** 在 React 挂载前调用一次；返回最终档位，供诊断页展示。 */
export const applyPerformanceMode = (): PerfState => {
  const override = readOverride()
  const detected = detectAuto()
  const lite = override ?? detected.auto
  apply(lite)
  last = { lite, auto: detected.auto, reason: override === null ? detected.reason : override ? 'manual-on' : 'manual-off' }
  return last
}

export const getPerformanceState = (): PerfState => last

/** 设置页手动切换；写入 localStorage，立即生效。 */
export const setPerformanceLite = (lite: boolean): PerfState => {
  try {
    localStorage.setItem(STORAGE_KEY, lite ? '1' : '0')
  } catch {
    // ignore
  }
  apply(lite)
  last = { lite, auto: detectAuto().auto, reason: lite ? 'manual-on' : 'manual-off' }
  return last
}
