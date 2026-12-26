// 启动自检/渲染测试：无头 Electron 真加载 renderer-dist，桩 api 返回种子假数据（已解锁），
// 断言总览渲染、点击穿透 列表→详情→绑定关系→银行卡→设置，无 console error、无全局错误弹框，并截图总览。
const fs = require('fs'), os = require('os'), path = require('path')
const ROOT = path.join(__dirname, '..')
const INDEX = path.join(ROOT, 'renderer-dist', 'index.html')
if (!process.versions.electron) {
  const { spawnSync } = require('child_process')
  let bin = process.env.ELECTRON_BIN || ''
  if (!bin) { try { bin = require('electron') } catch { bin = '' } }
  if (!bin || typeof bin !== 'string' || !fs.existsSync(bin)) { console.error('[render-check] FAIL 找不到 Electron，先跑 npm install'); process.exit(2) }
  const args = [__filename, '--disable-gpu']; if (process.platform === 'linux') args.push('--no-sandbox')
  let cmd = bin, cmdArgs = args
  if (process.platform === 'linux' && !process.env.DISPLAY) { cmd = 'xvfb-run'; cmdArgs = ['-a', bin, ...args] }
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', env: process.env })
  if (r.error) { console.error('[render-check] FAIL 启动失败：' + r.error.message); process.exit(2) }
  process.exit(r.status === null ? 2 : r.status)
}
const { app, BrowserWindow } = require('electron')
app.disableHardwareAcceleration()
const consoleErrors = []
let finished = false
const finish = (code, lines) => { if (finished) return; finished = true
  for (const l of lines) (code === 0 ? console.log : console.error)(l); app.exit(code) }
setTimeout(() => finish(2, ['[render-check] FAIL 超时20秒']), 20000).unref?.()
function stubPreload() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-render-'))
  const file = path.join(dir, 'preload.cjs')
  const seed = JSON.stringify(require(path.join(ROOT, 'vault.cjs')).seedData())
  fs.writeFileSync(file, `
const { contextBridge } = require('electron')
let data = ${seed}
const pub = () => { const { passwords, ...rest } = data; return { ...rest, hasPassword: Object.fromEntries(data.accounts.map(a => [a.id, true])) } }
contextBridge.exposeInMainWorld('api', {
  status: async () => ({ ok: true, hasVault: true, unlocked: true, version: '1.0.0',
    dataDir: '/tmp/PersonalInfo', logFile: '/tmp/PersonalInfo/logs/error.log' }),
  setup: async () => ({ ok: true, data: pub() }), unlock: async () => ({ ok: true, data: pub() }),
  lock: async () => ({ ok: true }), getData: async () => ({ ok: true, data: pub() }),
  saveData: async (next) => { data = { ...next, passwords: {} }; return { ok: true, data: pub() } },
  setPassword: async () => ({ ok: true, data: pub() }),
  revealPassword: async () => ({ ok: false, error: 'stub' }),
  copyPassword: async () => ({ ok: false, error: 'stub' }), copyText: async () => ({ ok: true }),
  changePassword: async () => ({ ok: true }), exportBackup: async () => ({ ok: false, canceled: true }),
  importBackup: async () => ({ ok: false, canceled: true }), openDataDir: async () => ({ ok: true }),
  readLog: async () => ({ ok: true, text: '' }),
  checkUpdate: async () => ({ ok: true, status: 'no-release' }),
  clientError: async () => ({ ok: true }),
})`)
  return file
}
app.whenReady().then(async () => {
  if (!fs.existsSync(INDEX)) return finish(2, ['[render-check] FAIL 缺 renderer-dist，先跑 npm run build'])
  const win = new BrowserWindow({ show: false, width: 980, height: 680,
    webPreferences: { preload: stubPreload(), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  win.webContents.on('console-message', (...a) => {
    const level = typeof a[1] === 'number' ? a[1] : a[0]?.level
    const message = typeof a[2] === 'string' ? a[2] : (a[0]?.message || '')
    if (level >= 3 && message) consoleErrors.push(message)
  })
  win.webContents.on('did-fail-load', (_e, c, d) => finish(2, [`[render-check] FAIL 加载失败 ${c} ${d}`]))
  await win.loadFile(INDEX)
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  await sleep(900)
  const text = () => win.webContents.executeJavaScript('document.body.innerText')
  const clickText = t => win.webContents.executeJavaScript(
    `(()=>{const els=[...document.querySelectorAll('button,.nav,.link,.chip,.card,tr,td')];const el=els.find(e=>e.innerText&&e.innerText.trim().startsWith(${JSON.stringify(t)}));if(!el)return false;el.click();return true})()`)
  const problems = []
  let body = await text()
  for (const m of ['账号总数', '绑定完整度', '待补绑定', '分类占比', '身份一览', '＋ 新增账号', '根账号', '产品系列', '谷歌系列', 'Meta系列', '苹果系列', '字节系列', '手机号月费合计', '39 元/月', '400GB流量', '300分钟通话'])
    if (!body.includes(m)) problems.push('总览缺「' + m + '」')
  try { const img = await win.webContents.capturePage()
    fs.writeFileSync(path.join(ROOT, 'screenshot-overview.png'), img.toPNG()) } catch (e) { problems.push('截图失败 ' + e.message) }
  // 点击穿透：账号列表 → ChatGPT详情 → 绑定关系 → 银行卡 → 设置
  const steps = [['账号列表', '••••••••••'], ['Google / Chrome', '谷歌系列'], ['绑定关系', '中国 +86'],
    ['银行卡', '汇丰银行'], ['设置 / 安全', 'AES-256-GCM'], ['总览', '账号总数']]
  for (const [click, expect] of steps) {
    if (!await clickText(click)) { problems.push('点不到「' + click + '」'); continue }
    await sleep(350); body = await text()
    if (!body.includes(expect)) problems.push(`点「${click}」后缺「${expect}」`)
  }
  // 手机号资料编辑表单：先回关系页，点编辑 -> 套餐字段齐全 -> 取消
  await clickText('绑定关系'); await sleep(350)
  if (!await clickText('编辑手机号资料')) problems.push('点不到「编辑手机号资料」')
  else { await sleep(350); body = await text()
    for (const m of ['套餐名称', '月费（元）', '流量（GB）', '通话（分钟）', '运营商', '套餐到期/续费日'])
      if (!body.includes(m)) problems.push('手机号表单缺「' + m + '」')
    await clickText('取消'); await sleep(300) }
  const globalError = await win.webContents.executeJavaScript("!!document.getElementById('pi-global-error')")
  if (globalError) problems.push('出现全局错误弹框')
  for (const e of consoleErrors) problems.push('console error: ' + e)
  if (problems.length) finish(1, ['[render-check] FAIL', ...problems.map(p => '  - ' + p)])
  else finish(0, ['[render-check] PASS 总览标记齐全，点击穿透 列表(系列/地区列)→详情(系列/地区)→关系(手机号套餐+编辑表单)→银行卡→设置→总览(根账号+产品系列) 全通，console error 0，无全局错误弹框，截图 screenshot-overview.png'])
}).catch(e => finish(2, ['[render-check] FAIL ' + (e && e.message || e)]))
