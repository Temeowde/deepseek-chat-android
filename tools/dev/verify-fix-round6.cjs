const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
let src = fs.readFileSync(p, 'utf8')

const oldBlock = [
  '    if (produced.visible === beforeVisible) {',
  '      if (produced.any > 0) {',
  '        throw new ApiError(',
  "          'protocol',",
  "          '模型只返回了思考过程，没有正文回答，请重试或换一个模型'",
  '        )',
  '      }',
  '      throw new ApiError(',
  "        'protocol',",
  "        '供应商没有返回任何内容（可能不兼容流式接口，或模型被限流），请换一个模型或稍后重试'",
  '      )',
  '    }',
].join('\n')

const newBlock = [
  '    if (produced.visible === beforeVisible) {',
  '      /*',
  '       * 只有思考没有正文：常见于「输出上限被思考吃满」（finish_reason=length）。',
  '       * 这不能算失败 —— 按正常结束收尾，保留这一轮上下文，让「继续生成」按钮可用；',
  '       * 只有真正一点内容都没有时才报空流错误。',
  '       */',
  '      if (produced.any > 0) {',
  '        return',
  '      }',
  '      throw new ApiError(',
  "        'protocol',",
  "        '供应商没有返回任何内容（可能不兼容流式接口，或模型被限流），请换一个模型或稍后重试'",
  '      )',
  '    }',
].join('\n')

if (!src.includes(oldBlock)) throw new Error('thinking-only block not found')
src = src.replace(oldBlock, newBlock)
fs.writeFileSync(p, src, 'utf8')
console.log('thinking-only now finishes normally')
