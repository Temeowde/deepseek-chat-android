/*
 * 通用调试入口：node vu-eval.mjs "<js 表达式>" [--file path]
 * 打印 CDP 求值结果（JSON）。只用于人工排查，不做断言。
 */
import { readFileSync } from 'node:fs';
import { connect, ensureForward } from './vu-lib.mjs';

const arg = process.argv.slice(2);
let expression = arg[0] ?? 'document.title';
const fileIdx = arg.indexOf('--file');
if (fileIdx >= 0) {
  expression = readFileSync(arg[fileIdx + 1], 'utf8');
}
await ensureForward();
const cdp = await connect();
const value = await cdp.evaluate(expression);
console.log(JSON.stringify(value, null, 2));
cdp.close();
