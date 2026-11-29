const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/components/messages/UsageSheet.module.css'
let css = fs.readFileSync(p, 'utf8')

if (!css.includes('usageSheetIn')) {
  css = css.replace(
    `.overlay {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgb(0 0 0 / 30%);
}`,
    `.overlay {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgb(0 0 0 / 30%);
  animation: usageOverlayIn 180ms ease-out both;
}

/* 打开动画：遮罩淡入 + 面板从底部滑上来，和官方一致 */
@keyframes usageOverlayIn {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes usageSheetIn {
  from {
    transform: translateY(100%);
  }
  to {
    transform: translateY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .overlay,
  .sheet {
    animation: none;
  }
}`
  )

  css = css.replace(
    `  border-radius: 22px 22px 0 0;
  background: var(--dsw-alias-bg-secondary, #f5f6f8);
  color: var(--dsw-alias-label-primary);
}`,
    `  border-radius: 22px 22px 0 0;
  background: var(--dsw-alias-bg-secondary, #f5f6f8);
  color: var(--dsw-alias-label-primary);
  animation: usageSheetIn 280ms cubic-bezier(0.32, 0.72, 0, 1) both;
  will-change: transform;
}`
  )

  fs.writeFileSync(p, css, 'utf8')
  console.log('usage sheet animation added')
}
