import { createApp } from 'vue'
import './tokens.css' // UI 素材库「暖纸朱砂」变量，先于页面样式加载
import App from './App.vue'
// 全局错误兜底+隔离：错误只弹右上角非阻塞提示并写 error.log，不遮首页、不阻塞其他模块；业务错误在 App.vue 模块红字处理。
const seen = new Set()
function report(source, message) {
  try { window.api?.clientError?.({ source, message: String(message).slice(0, 500) })?.catch?.(() => {}) } catch {}
}
function showGlobalError(err, source) {
  const message = String(err?.message || err || '未知错误')
  console.error(`[global-error:${source}]`, err)
  report(source, message)
  const key = source + '|' + message
  if (seen.has(key)) return
  seen.add(key)
  try {
    let box = document.getElementById('pi-global-error')
    if (!box) {
      box = document.createElement('div'); box.id = 'pi-global-error'
      box.style.cssText = 'position:fixed;top:14px;right:14px;z-index:99999;width:min(420px,calc(100vw - 28px));pointer-events:none;font-family:var(--font)'
      const card = document.createElement('div')
      card.style.cssText = 'max-height:60vh;overflow:auto;background:var(--surface);border:1px solid var(--error);border-radius:var(--radius-card);padding:14px 16px;color:var(--text);box-shadow:var(--shadow);pointer-events:auto'
      const title = document.createElement('div'); title.textContent = '程序出错了'
      title.style.cssText = 'font-size:var(--fs-body);font-weight:700;color:var(--error);margin-bottom:8px'
      const body = document.createElement('pre'); body.id = 'pi-global-error-body'
      body.style.cssText = 'white-space:pre-wrap;word-break:break-all;font-size:var(--fs-small);line-height:1.6;margin:0 0 8px'
      const hint = document.createElement('div')
      hint.textContent = '错误已记录到日志（logs/error.log）。本提示不阻塞首页，其他模块可继续使用；失败模块可单独重试。'
      hint.style.cssText = 'font-size:var(--fs-caption);color:var(--muted);margin-bottom:14px'
      const btn = document.createElement('button'); btn.textContent = '知道了'
      btn.style.cssText = 'border:1px solid var(--border);background:var(--surface);border-radius:var(--radius-control);padding:8px 20px;cursor:pointer;font-size:var(--fs-body);font-weight:600;color:var(--text)'
      btn.addEventListener('click', () => { box.remove(); seen.clear() })
      card.append(title, body, hint, btn); box.appendChild(card); document.body.appendChild(box)
    }
    const body = box.querySelector('#pi-global-error-body')
    body.textContent = body.textContent ? body.textContent + '\n\n' + message : message
  } catch {}
}
window.addEventListener('error', e => { if (e.error || e.message) showGlobalError(e.error || new Error(e.message), 'window-error') })
window.addEventListener('unhandledrejection', e => showGlobalError(e.reason instanceof Error ? e.reason : new Error(String(e.reason ?? '未处理的 Promise 拒绝')), 'unhandledrejection'))
try {
  const app = createApp(App)
  app.config.errorHandler = (err, _i, info) => showGlobalError(err, `vue:${info || 'error'}`)
  app.mount('#app')
  if (!document.getElementById('app')?.childElementCount) showGlobalError(new Error('界面没有渲染出来'), 'mount-check')
} catch (err) { showGlobalError(err, 'mount') }
