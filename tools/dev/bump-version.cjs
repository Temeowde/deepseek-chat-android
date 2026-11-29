const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const adb = 'D:/AndroidToolchain/sdk/platform-tools/adb.exe'
const dump = execFileSync(adb, ['-s', 'WWI7YPJBFQEE7DHY', 'shell', 'dumpsys package com.temeowde.dschat'], { encoding: 'utf8' })
const installedName = /versionName=([\w.\-]+)/.exec(dump)?.[1] ?? '0.0.0'
const installedCode = Number(/versionCode=(\d+)/.exec(dump)?.[1] ?? 0)

const pkgPath = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/package.json'
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
const parse = (v) => (String(v || '0.0.0').match(/\d+/g) || []).slice(0, 3).map(Number)
const cmp = (a, b) => {
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0)
  }
  return 0
}
const tree = parse(pkg.version)
const device = parse(installedName)
const base = cmp(tree, device) >= 0 ? tree : device
const next = [base[0] ?? 0, base[1] ?? 0, (base[2] ?? 0) + 1]
pkg.version = next.join('.')
pkg.androidVersionCode = Math.max(Number(pkg.androidVersionCode) || 0, installedCode) + 1
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8')
console.log(`installed=${installedName}/${installedCode} -> new=${pkg.version}/${pkg.androidVersionCode}`)
