import { createApp } from 'vue'
import App from './App.vue'
// 全局错误兜底（原型⑥⑧）：致命错误弹框+写 error.log，绝不白屏；业务错误在 App.vue 红字处理。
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
      box.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(60,40,40,.35);font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif'
      const card = document.createElement('div')
      card.style.cssText = 'max-width:560px;width:calc(100% - 48px);max-height:80vh;overflow:auto;background:#fff7f7;border:1px solid #e5a3a3;border-radius:12px;padding:20px 24px;color:#5a1f1f'
      const title = document.createElement('div'); title.textContent = '程序出错了'
      title.style.cssText = 'font-size:16px;font-weight:700;margin-bottom:8px'
      const body = document.createElement('pre'); body.id = 'pi-global-error-body'
      body.style.cssText = 'white-space:pre-wrap;word-break:break-all;font-size:13px;line-height:1.6;margin:0 0 8px'
      const hint = document.createElement('div')
      hint.textContent = '错误已记录到日志（logs/error.log）。关掉本框后若界面仍不正常，请退出 App 重新打开。'
      hint.style.cssText = 'font-size:12px;color:#8a5a5a;margin-bottom:14px'
      const btn = document.createElement('button'); btn.textContent = '知道了'
      btn.style.cssText = 'border:1px solid #d99;background:#fff;border-radius:8px;padding:7px 22px;cursor:pointer;font-size:14px;color:#5a1f1f'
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
