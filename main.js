// MyInfo Electron 主进程：加密库只在主进程解锁/保存，渲染层拿不到明文密码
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
// 查看明文验证会话：指纹/主密码验证一次有效1小时，期内免验；锁定/退出即清
const REVEAL_VALID_MS = 60 * 60 * 1000
let revealValidUntil = 0, autoLockTimer = null
const grantReveal = () => { revealValidUntil = Date.now() + REVEAL_VALID_MS }
function lockApp(notify = true) {
  masterPassword = null; data = null; revealValidUntil = 0
  clearTimeout(autoLockTimer); autoLockTimer = null
  if (notify && win && !win.isDestroyed()) win.webContents.send('pi:locked')
}
// 自动锁定：从解锁起计时（默认4小时），点X隐藏窗口不重置、不上锁；活动不顺延
function scheduleAutoLock() {
  clearTimeout(autoLockTimer); autoLockTimer = null
  const mins = data?.settings?.lockMinutes ?? 240
  if (!unlocked() || !mins) return
  autoLockTimer = setTimeout(() => lockApp(), mins * 60000)
  autoLockTimer.unref?.()
}
function onUnlocked() { grantReveal(); scheduleAutoLock() }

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
  // 证件照片 base64 不随整库下发界面，只给元数据；点开经 pi:get-photo 单张取
  return { ...rest, documents: vault.stripDocumentPhotos(data.documents),
    hasPassword: Object.fromEntries(Object.keys(passwords || {}).map(k => [k, true])) }
}
const photoDirDefault = () => data?.settings?.photoDir || app.getPath('downloads')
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
    title: 'MyInfo',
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
app.on('before-quit', () => { quitting = true; lockApp(false) }) // 退出进程即上锁清密钥；点X只隐藏不走这里
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })

ipcMain.handle('pi:status', () => ({ ok: true, hasVault: fs.existsSync(vaultFile()), unlocked: unlocked(),
  version: app.getVersion(), dataDir: dataDir(), logFile: logFile(),
  downloadsDir: app.getPath('downloads'),
  revealValidUntil, touchId: { ...touchId.available(), enabled: touchId.enabled() } }))
ipcMain.handle('pi:setup', (_e, password) => {
  try {
    if (fs.existsSync(vaultFile())) throw new Error('已经设置过主密码，请直接解锁')
    if (!password || String(password).length < 6) throw new Error('主密码至少 6 位')
    masterPassword = String(password); data = vault.emptyData(); persist(); onUnlocked() // 新装空库启动，不注入种子假数据（原型127）
    return { ok: true, data: publicData() }
  } catch (e) { masterPassword = null; data = null; logError('setup', e.message); return fail(e) }
})
ipcMain.handle('pi:unlock', (_e, password) => {
  try {
    data = vault.migrateData(vault.readVaultFile(vaultFile(), String(password || ''))) // 旧数据迁移69-74，默认类型见 vault.cjs
    const errs = vault.validateData(data); if (errs.length) throw new Error('数据校验失败：' + errs[0])
    masterPassword = String(password); onUnlocked()
    // 主密码解锁不关指纹：条目旧了就同步更新保持开启，无法解密才关闭并把原因告诉界面
    const touch = touchId.syncWithMaster(masterPassword)
    if (touch.notice) logError('touchid-sync', touch.notice)
    return { ok: true, data: publicData(), touchNotice: touch.notice,
      touchId: { ...touchId.available(), enabled: touch.enabled } }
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
  if (!r.ok) return { ok: false, code: r.code, error: r.error } // code 给界面区分取消/不匹配，取消不计数
  try {
    data = vault.migrateData(vault.readVaultFile(vaultFile(), r.password))
    const errs = vault.validateData(data); if (errs.length) throw new Error(errs[0])
    masterPassword = r.password; onUnlocked()
    return { ok: true, data: publicData() }
  } catch { masterPassword = null; data = null // 不静默关闭指纹：改用主密码解锁时同步条目并说明
    return { ok: false, code: 'entry-stale', error: '指纹条目与当前主密码不一致，请改用主密码解锁，进入后指纹会自动同步保持开启' } }
})
ipcMain.handle('pi:lock', () => { lockApp(false); return { ok: true } })
ipcMain.handle('pi:get-data', () => unlocked() ? { ok: true, data: publicData() } : { ok: false, error: '已锁定' })
// 保存整库（不含密码明文通道：passwords 只经 pi:set-password 单条写入）
ipcMain.handle('pi:save-data', (_e, next) => {
  try {
    if (!unlocked()) throw new Error('已锁定')
    const merged = vault.migrateData({ ...next, passwords: data.passwords || {},
      documents: vault.mergeDocumentPhotos(next.documents, data.documents) })
    const errs = vault.validateData(merged); if (errs.length) throw new Error(errs[0])
    const lockChanged = merged.settings?.lockMinutes !== data.settings?.lockMinutes
    data = merged; persist(); if (lockChanged) scheduleAutoLock()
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
ipcMain.handle('pi:reveal-password', async (_e, { accountId, master }) => {
  if (!unlocked()) return { ok: false, error: '已锁定' }
  const pw = (data.passwords || {})[accountId]
  if (!pw) return { ok: false, error: '这个账号没有存密码' }
  if (Date.now() < revealValidUntil) return { ok: true, password: pw } // 1小时内免验
  if (master) {
    if (!verifyMaster(master)) return { ok: false, error: '主密码不正确' }
    grantReveal(); return { ok: true, password: pw }
  }
  // 无免验时最直接调指纹；无指纹设备/未开启/失败则回退主密码输入
  if (touchId.available().ok && touchId.enabled()) {
    const v = await touchId.verify()
    if (v.ok) { grantReveal(); return { ok: true, password: pw } }
    return { ok: false, needMaster: true, error: v.error + '，请输主密码' }
  }
  return { ok: false, needMaster: true }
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
    masterPassword = String(newPassword); persist()
    const touch = touchId.syncWithMaster(masterPassword) // 改主密码同步条目，指纹保持开启；关了要说明原因
    if (touch.notice) logError('touchid-sync', touch.notice)
    return { ok: true, touchNotice: touch.notice, touchId: { ...touchId.available(), enabled: touch.enabled } }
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
// ---- 证件照片：选图（默认下载目录，可在设置改）/取图/选默认目录 ----
// iPhone 上传走 macOS 连续互通：文件对话框是系统 NSOpenPanel，右键菜单若出现
// 「从 iPhone 导入」即可拍/选；iPhone 相册不能被 App 自动拉取，没有就先隔空投送到下载目录再选。
const PHOTO_EXT_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  gif: 'image/gif', heic: 'image/heic', heif: 'image/heif' }
ipcMain.handle('pi:pick-photo', async () => {
  try {
    if (!unlocked()) throw new Error('已锁定')
    const r = await dialog.showOpenDialog(win, { title: '选择证件照片（可右键试「从 iPhone 导入」）',
      defaultPath: photoDirDefault(), properties: ['openFile'],
      filters: [{ name: '图片', extensions: Object.keys(PHOTO_EXT_MIME) }] })
    if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true }
    const file = r.filePaths[0], st = fs.statSync(file)
    if (st.size > vault.PHOTO_MAX_BYTES) throw new Error('照片过大（单张不超过12MB），请压缩后再上传')
    const ext = path.extname(file).slice(1).toLowerCase()
    return { ok: true, photo: { name: path.basename(file), mime: PHOTO_EXT_MIME[ext] || 'image/jpeg',
      size: st.size, data: fs.readFileSync(file).toString('base64') } }
  } catch (e) { logError('pick-photo', e.message); return fail(e) }
})
ipcMain.handle('pi:get-photo', (_e, { docId, index, side }) => {
  if (!unlocked()) return { ok: false, error: '已锁定' }
  // 照片按上传顺序数组取图；兼容旧界面 side=front/back
  const i = Number.isInteger(index) ? index : (side === 'back' ? 1 : 0)
  const doc = (data.documents || []).find(d => d.id === docId)
  const p = Array.isArray(doc?.photos) ? doc.photos[i] : doc?.photos?.[side]
  return p?.data ? { ok: true, dataUrl: 'data:' + p.mime + ';base64,' + p.data }
    : { ok: false, error: '没有这张照片' }
})
ipcMain.handle('pi:choose-photo-dir', async () => {
  try {
    if (!unlocked()) throw new Error('已锁定')
    const r = await dialog.showOpenDialog(win, { title: '选择证件照片默认目录',
      defaultPath: photoDirDefault(), properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true }
    data.settings = { ...(data.settings || {}), photoDir: r.filePaths[0] }; persist()
    return { ok: true, photoDir: r.filePaths[0], data: publicData() }
  } catch (e) { logError('choose-photo-dir', e.message); return fail(e) }
})
// ---- 批量导入 App（CSV）：选表格文件读到内存 / 保存导入模板 ----
ipcMain.handle('pi:pick-import-csv', async () => {
  try {
    if (!unlocked()) throw new Error('已锁定')
    const r = await dialog.showOpenDialog(win, { title: '选择 App 导入表格（CSV）', properties: ['openFile'],
      filters: [{ name: 'CSV 表格', extensions: ['csv', 'txt', 'tsv'] }] })
    if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true }
    const file = r.filePaths[0], st = fs.statSync(file)
    if (st.size > 2 * 1024 * 1024) throw new Error('表格文件过大（不超过 2MB，约几千行）')
    return { ok: true, name: path.basename(file), text: fs.readFileSync(file, 'utf8') }
  } catch (e) { logError('pick-import-csv', e.message); return fail(e) }
})
ipcMain.handle('pi:save-import-template', async (_e, text) => {
  try {
    if (!unlocked()) throw new Error('已锁定')
    const r = await dialog.showSaveDialog(win, { title: '保存 App 导入模板', defaultPath: 'MyInfo-App导入模板.csv',
      filters: [{ name: 'CSV 表格', extensions: ['csv'] }] })
    if (r.canceled || !r.filePath) return { ok: false, canceled: true }
    fs.writeFileSync(r.filePath, String(text || ''), 'utf8')
    return { ok: true, path: r.filePath }
  } catch (e) { logError('save-import-template', e.message); return fail(e) }
})
ipcMain.handle('pi:client-error', (_e, a) => { logError('renderer:' + (a?.source || ''), a?.message || ''); return { ok: true } })
// 直接修改假数据：数据目录放 demo.pending 标记，下次解锁后界面自动把国内 App 演示数据写进真实库（一次性）
ipcMain.handle('pi:demo-consume', () => {
  const f = path.join(dataDir(), 'demo.pending')
  try { if (fs.existsSync(f)) { fs.unlinkSync(f); return { ok: true, pending: true } } } catch {}
  return { ok: true, pending: false }
})
