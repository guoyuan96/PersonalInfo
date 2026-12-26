// 个人信息管理 Electron 主进程：加密库只在主进程解锁/保存，渲染层拿不到明文密码
// （复制密码由主进程写剪贴板；查看密码验主密码后单条返回，15 秒隐藏在界面层）。
// 数据 ~/Library/Application Support/PersonalInfo/vault.enc；热更新读数据目录 renderer-dist，不读桌面。
const { app, BrowserWindow, ipcMain, dialog, clipboard, shell, systemPreferences, safeStorage } = require('electron')
const path = require('path'), fs = require('fs'), https = require('https')
const vault = require('./vault.cjs')
const { createTouchIdManager } = require('./touchid.cjs')

const DATA_DIR_NAME = 'PersonalInfo'
const dataDir = () => path.join(app.getPath('appData'), DATA_DIR_NAME)
const vaultFile = () => path.join(dataDir(), 'vault.enc')
const logFile = () => path.join(dataDir(), 'logs', 'error.log')
const touchId = createTouchIdManager({ systemPreferences, safeStorage, file: path.join(dataDir(), 'touchid.json') })
try { fs.mkdirSync(path.join(dataDir(), 'logs'), { recursive: true }); app.setPath('userData', dataDir()) } catch {}

let win = null, quitting = false
let masterPassword = null, data = null // 仅内存；锁定/退出即清空
const unlocked = () => !!(masterPassword && data)

function logError(source, message) {
  // 日志绝不写密码/卡号：只写来源与错误消息（消息里不拼任何用户数据）
  try {
    fs.mkdirSync(path.dirname(logFile()), { recursive: true })
    fs.appendFileSync(logFile(), `[${new Date().toISOString()}] [${source}] ${String(message).slice(0, 500)}\n`)
  } catch {}
}
function publicData() {
  if (!data) return null
  const { passwords, ...rest } = data
  return { ...rest, hasPassword: Object.fromEntries(Object.keys(passwords || {}).map(k => [k, true])) }
}
function persist() {
  const errs = vault.validateData(data)
  if (errs.length) throw new Error(errs[0])
  vault.writeVaultFile(vaultFile(), data, masterPassword)
}
const fail = (e) => ({ ok: false, error: String(e?.message || e) })

// 热更新：数据目录 renderer-dist，mtime+size 轮询，assets 同步完再刷
const extDist = process.env.PERSONALINFO_RENDERER || path.join(dataDir(), 'renderer-dist', 'index.html')
const distFile = path.join(__dirname, 'renderer-dist', 'index.html')
const mtime = f => { try { return fs.statSync(f).mtimeMs } catch { return 0 } }
function startHotReload() {
  let sig = mtime(extDist) + ':' + (() => { try { return fs.statSync(extDist).size } catch { return 0 } })(), timer = null
  const check = () => {
    const s = mtime(extDist) + ':' + (() => { try { return fs.statSync(extDist).size } catch { return 0 } })()
    if (s === sig || !fs.existsSync(extDist)) return
    sig = s; clearTimeout(timer)
    timer = setTimeout(() => { if (win && !win.isDestroyed()) win.loadFile(extDist) }, 600)
  }
  try { fs.watch(path.dirname(extDist), check) } catch {}
  setInterval(check, 2000).unref?.()
}
function createWindow() {
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return win }
  const w = new BrowserWindow({ width: 980, height: 680, minWidth: 880, minHeight: 600,
    backgroundColor: '#eef6f8',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false } })
  win = w
  w.on('close', (e) => { if (!quitting && process.platform === 'darwin') { e.preventDefault(); w.hide() } })
  w.on('closed', () => { if (win === w) win = null })
  w.loadFile(fs.existsSync(extDist) && mtime(extDist) >= mtime(distFile) ? extDist : distFile)
  return w
}
app.whenReady().then(() => { createWindow(); startHotReload() })
app.on('activate', createWindow)
app.on('before-quit', () => { quitting = true; masterPassword = null; data = null })
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })

ipcMain.handle('pi:status', () => ({ ok: true, hasVault: fs.existsSync(vaultFile()), unlocked: unlocked(),
  version: app.getVersion(), dataDir: dataDir(), logFile: logFile(),
  touchId: { ...touchId.available(), enabled: touchId.enabled() } }))
ipcMain.handle('pi:setup', (_e, password) => {
  try {
    if (fs.existsSync(vaultFile())) throw new Error('已经设置过主密码，请直接解锁')
    if (!password || String(password).length < 6) throw new Error('主密码至少 6 位')
    masterPassword = String(password); data = vault.seedData(); persist()
    return { ok: true, data: publicData() }
  } catch (e) { masterPassword = null; data = null; logError('setup', e.message); return fail(e) }
})
ipcMain.handle('pi:unlock', (_e, password) => {
  try {
    data = vault.migrateData(vault.readVaultFile(vaultFile(), String(password || ''))) // 旧数据迁移69-74，默认类型见 vault.cjs
    const errs = vault.validateData(data); if (errs.length) throw new Error('数据校验失败：' + errs[0])
    masterPassword = String(password)
    return { ok: true, data: publicData() }
  } catch (e) { masterPassword = null; data = null; return { ok: false, error: '主密码不正确' } }
})
ipcMain.handle('pi:touchid-enable', async (_e, { master }) => {
  try {
    if (!unlocked()) throw new Error('已锁定，先用主密码解锁')
    if (!verifyMaster(master)) throw new Error('主密码不正确，未开启')
    const r = await touchId.enable(String(master))
    if (!r.ok) throw new Error(r.error)
    return { ok: true, touchId: { ...touchId.available(), enabled: true } }
  } catch (e) { logError('touchid-enable', e.message); return fail(e) }
})
ipcMain.handle('pi:touchid-disable', () => { touchId.disable()
  return { ok: true, touchId: { ...touchId.available(), enabled: false } } })
ipcMain.handle('pi:touchid-unlock', async () => {
  const r = await touchId.unlock()
  if (!r.ok) return { ok: false, error: r.error }
  try {
    data = vault.migrateData(vault.readVaultFile(vaultFile(), r.password))
    const errs = vault.validateData(data); if (errs.length) throw new Error(errs[0])
    masterPassword = r.password
    return { ok: true, data: publicData() }
  } catch { masterPassword = null; data = null; touchId.disable()
    return { ok: false, error: 'Touch ID 条目已失效（可能改过主密码），请用主密码解锁后重新开启' } }
})
ipcMain.handle('pi:lock', () => { masterPassword = null; data = null; return { ok: true } })
ipcMain.handle('pi:get-data', () => unlocked() ? { ok: true, data: publicData() } : { ok: false, error: '已锁定' })
// 保存整库（不含密码明文通道：passwords 只经 pi:set-password 单条写入）
ipcMain.handle('pi:save-data', (_e, next) => {
  try {
    if (!unlocked()) throw new Error('已锁定')
    const merged = vault.migrateData({ ...next, passwords: data.passwords || {} })
    const errs = vault.validateData(merged); if (errs.length) throw new Error(errs[0])
    data = merged; persist()
    return { ok: true, data: publicData() }
  } catch (e) { logError('save-data', e.message); return fail(e) }
})
ipcMain.handle('pi:set-password', (_e, { accountId, password }) => {
  try {
    if (!unlocked()) throw new Error('已锁定')
    data.passwords = data.passwords || {}
    if (password) data.passwords[accountId] = String(password); else delete data.passwords[accountId]
    persist(); return { ok: true, data: publicData() }
  } catch (e) { logError('set-password', e.message); return fail(e) }
})
function verifyMaster(password) {
  try { vault.readVaultFile(vaultFile(), String(password || '')); return true } catch { return false }
}
ipcMain.handle('pi:reveal-password', (_e, { accountId, master }) => {
  if (!unlocked()) return { ok: false, error: '已锁定' }
  if (!verifyMaster(master)) return { ok: false, error: '主密码不正确' }
  const pw = (data.passwords || {})[accountId]
  return pw ? { ok: true, password: pw } : { ok: false, error: '这个账号没有存密码' }
})
ipcMain.handle('pi:copy-password', (_e, { accountId }) => {
  if (!unlocked()) return { ok: false, error: '已锁定' }
  const pw = (data.passwords || {})[accountId]
  if (!pw) return { ok: false, error: '这个账号没有存密码' }
  clipboard.writeText(pw); return { ok: true }
})
ipcMain.handle('pi:copy-text', (_e, text) => { clipboard.writeText(String(text || '')); return { ok: true } })
ipcMain.handle('pi:change-password', (_e, { oldPassword, newPassword }) => {
  try {
    if (!unlocked()) throw new Error('已锁定')
    if (!verifyMaster(oldPassword)) throw new Error('旧主密码不正确')
    if (!newPassword || String(newPassword).length < 6) throw new Error('新主密码至少 6 位')
    masterPassword = String(newPassword); persist(); touchId.disable() // 改主密码后 Touch ID 条目失效，需重新开启
    return { ok: true }
  } catch (e) { logError('change-password', e.message); return fail(e) }
})
ipcMain.handle('pi:export-backup', async () => {
  try {
    if (!unlocked()) throw new Error('已锁定')
    const r = await dialog.showSaveDialog(win, { title: '导出加密备份',
      defaultPath: 'PersonalInfo-backup.enc', filters: [{ name: '加密备份', extensions: ['enc'] }] })
    if (r.canceled || !r.filePath) return { ok: false, canceled: true }
    vault.writeVaultFile(r.filePath, data, masterPassword)
    return { ok: true, path: r.filePath }
  } catch (e) { logError('export', e.message); return fail(e) }
})
ipcMain.handle('pi:import-backup', async (_e, { password }) => {
  try {
    if (!unlocked()) throw new Error('已锁定')
    const r = await dialog.showOpenDialog(win, { title: '导入备份恢复', properties: ['openFile'],
      filters: [{ name: '加密备份', extensions: ['enc'] }] })
    if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true }
    const imported = vault.migrateData(vault.readVaultFile(r.filePaths[0], String(password || '')))
    const errs = vault.validateData(imported); if (errs.length) throw new Error('备份校验失败：' + errs[0])
    data = imported; persist()
    return { ok: true, data: publicData() }
  } catch (e) { logError('import', e.message); return { ok: false, error: '导入失败：备份密码不正确或文件损坏' } }
})
ipcMain.handle('pi:open-data-dir', () => { shell.openPath(dataDir()); return { ok: true } })
ipcMain.handle('pi:read-log', () => {
  try { const t = fs.readFileSync(logFile(), 'utf8'); return { ok: true, text: t.slice(-200000) } }
  catch { return { ok: true, text: '' } }
})
ipcMain.handle('pi:check-update', () => new Promise((resolve) => {
  const req = https.get({ hostname: 'api.github.com', path: '/repos/guoyuan96/PersonalInfo/releases/latest',
    headers: { 'User-Agent': 'PersonalInfo', Accept: 'application/vnd.github+json' }, timeout: 8000 }, (res) => {
    let body = ''; res.on('data', c => body += c); res.on('end', () => {
      if (res.statusCode === 404) return resolve({ ok: true, status: 'no-release' })
      if (res.statusCode !== 200) return resolve({ ok: false, error: '检查更新失败（HTTP ' + res.statusCode + '）' })
      try { const j = JSON.parse(body); resolve({ ok: true, status: 'ok', latest: j.tag_name, url: j.html_url }) }
      catch { resolve({ ok: false, error: '检查更新失败（响应无法解析）' }) }
    })
  })
  req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: '检查更新超时' }) })
  req.on('error', (e) => resolve({ ok: false, error: '检查更新失败：' + e.message }))
}))
ipcMain.handle('pi:client-error', (_e, a) => { logError('renderer:' + (a?.source || ''), a?.message || ''); return { ok: true } })
