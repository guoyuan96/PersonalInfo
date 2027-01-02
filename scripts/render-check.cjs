// 无头 Electron 自检：加载真实 renderer-dist，桩 api 返回种子数据，真实点击走完
// 数据页（手机号/微信/邮箱/银行卡/支付方式）、App 页（注册手机号/微信/邮箱/支付方式/删除引用）、
// 证件、设置、锁定解锁与模块隔离；不落盘任何截图、不产生临时文件。
const fs = require('fs'), os = require('os'), path = require('path')
const ROOT = path.join(__dirname, '..')
const INDEX = path.join(ROOT, 'renderer-dist', 'index.html')
if (!process.versions.electron) {
  const { spawnSync } = require('child_process')
  let bin = process.env.ELECTRON_BIN || ''
  if (!bin) { try { bin = require('electron') } catch { bin = '' } }
  if (!bin || typeof bin !== 'string' || !fs.existsSync(bin)) { console.error('[render-check] FAIL 找不到 Electron，先跑 npm install'); process.exit(2) }
  const args = [__filename, '--disable-gpu', '--no-sandbox']
  let cmd = bin, cmdArgs = args
  if (process.platform === 'linux' && !process.env.DISPLAY) { cmd = 'xvfb-run'; cmdArgs = ['-a', bin, ...args] }
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', env })
  if (r.error) { console.error('[render-check] FAIL 启动失败：' + r.error.message); process.exit(2) }
  process.exit(r.status === null ? 2 : r.status)
}
const { app, BrowserWindow } = require('electron')
app.disableHardwareAcceleration()
const consoleErrors = []
const tmpDirs = []
let finished = false
const finish = (code, lines) => { if (finished) return; finished = true
  for (const l of lines) (code === 0 ? console.log : console.error)(l)
  for (const d of tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }) } catch {} }
  app.exit(code) }
setTimeout(() => finish(2, ['[render-check] FAIL 超时300秒']), 300000).unref?.()
function stubPreload(mode = 'normal') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-render-'))
  tmpDirs.push(dir)
  const file = path.join(dir, 'preload.cjs')
  const vault = require(path.join(ROOT, 'vault.cjs'))
  const seed = JSON.stringify(vault.seedData())
  const empty = JSON.stringify(vault.emptyData())
  const FAKE_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  // 导入备份用假数据：与当前数据完全不同，用来验证「导入会覆盖当前全部数据」
  const imported = vault.emptyData()
  imported.accounts.push({ id: 'acc-imported-1', name: '导入恢复App', category: '其他', username: 'restored',
    note: '来自备份', loginMethod: '', dependsOnId: null, family: '其他', region: '中国大陆', customFields: [] })
  fs.writeFileSync(file, `
const { contextBridge } = require('electron')
const V = require(${JSON.stringify(path.join(ROOT, 'vault.cjs'))})
const MODE = ${JSON.stringify(mode)}
let data = (MODE === 'empty' || MODE === 'setup' || MODE === 'demo-auto' || MODE === 'import-csv') ? ${empty} : ${seed}
let demoPending = MODE === 'demo-auto'
let locked = MODE === 'setup' || MODE.indexOf('locked-') === 0
let hasVault = MODE !== 'setup'
let master = 'master-123'
let touchEnabled = MODE === 'locked-touch' || MODE === 'locked-touch-ok'
let touchCalls = 0, updateCalls = 0
const touchOk = MODE === 'locked-touch' || MODE === 'locked-touch-ok' || MODE === 'settings-ok'
const pub = () => { const { passwords, ...rest } = data
  return { ...rest, documents: V.stripDocumentPhotos(data.documents || []),
    hasPassword: Object.fromEntries((data.accounts || []).map(a => [a.id, true])) } }
contextBridge.exposeInMainWorld('api', {
  status: async () => { if (MODE === 'status-fail') throw new Error('status 通道模拟失败')
    return { ok: true, hasVault, unlocked: !locked, version: '1.0.0', dataDir: '/tmp/PersonalInfo',
      logFile: '/tmp/PersonalInfo/logs/error.log', downloadsDir: '/tmp/Downloads',
      touchId: touchOk ? { ok: true, enabled: touchEnabled, reason: '' } : { ok: false, enabled: false, reason: '未检测到触控 ID 设备（stub）' } } },
  setup: async (pw) => { if (hasVault) return { ok: false, error: '已经设置过主密码，请直接解锁' }
    if (!pw || String(pw).length < 6) return { ok: false, error: '主密码至少 6 位' }
    master = String(pw); data = ${empty}; hasVault = true; locked = false; return { ok: true, data: pub() } },
  unlock: async (pw) => { if (String(pw) !== master) return { ok: false, error: '主密码不正确' }
    locked = false; return { ok: true, data: pub() } },
  lock: async () => { locked = true; return { ok: true } },
  touchIdEnable: async (pw) => { if (!touchOk) return { ok: false, error: 'stub 无触控 ID 设备' }
    if (String(pw) !== master) return { ok: false, error: '主密码不正确，未开启' }
    touchEnabled = true; return { ok: true, touchId: { ok: true, enabled: true } } },
  touchIdDisable: async () => { touchEnabled = false; return { ok: true, touchId: { ok: true, enabled: false } } },
  touchIdUnlock: async () => { if (MODE === 'locked-touch-ok') { locked = false; return { ok: true, data: pub() } }
    touchCalls++; return { ok: false, code: 'mismatch', error: '指纹不匹配（stub第' + touchCalls + '次）' } },
  getData: async () => locked ? { ok: false, error: '已锁定' } : { ok: true, data: pub() },
  saveData: async (next) => { if (locked) return { ok: false, error: '已锁定' }
    if (MODE === 'save-fail') return { ok: false, error: '数据校验失败：模拟主进程拒绝保存' }
    const merged = V.migrateData({ ...next, passwords: {}, documents: V.mergeDocumentPhotos(next.documents, data.documents) })
    const errs = V.validateData(merged)
    if (errs.length) return { ok: false, error: errs[0] }
    data = merged; return { ok: true, data: pub() } },
  pickPhoto: async () => ({ ok: true, photo: { name: '假证件照.png', mime: 'image/png', size: 70, data: ${JSON.stringify(FAKE_PNG)} } }),
  getPhoto: async (docId, index) => { const doc = (data.documents || []).find(d => d.id === docId); const p = Array.isArray(doc && doc.photos) ? doc.photos[index] : null
    return p && p.data ? { ok: true, dataUrl: 'data:' + p.mime + ';base64,' + p.data } : { ok: false, error: '没有这张照片' } },
  choosePhotoDir: async () => { if (MODE !== 'settings-ok') return { ok: false, canceled: true }
    data.settings = { ...(data.settings || {}), photoDir: '/tmp/Downloads/证件照' }; return { ok: true, data: pub(), photoDir: data.settings.photoDir } },
  setPassword: async () => ({ ok: true, data: pub() }),
  revealPassword: async () => ({ ok: true, password: 'stub-plain-pw' }), onLocked: () => {},
  copyPassword: async () => ({ ok: false, error: 'stub' }), copyText: async () => ({ ok: true }),
  changePassword: async (oldPw, newPw) => { if (String(oldPw) !== master) return { ok: false, error: '旧主密码不正确' }
    if (!newPw || String(newPw).length < 6) return { ok: false, error: '新主密码至少 6 位' }
    master = String(newPw); return { ok: true } },
  exportBackup: async () => MODE === 'settings-ok' ? ({ ok: true, path: '/tmp/PersonalInfo/备份/backup.enc' }) : ({ ok: false, canceled: true }),
  importBackup: async (pw) => { if (MODE !== 'settings-ok') return { ok: false, canceled: true }
    if (String(pw) !== 'backup-pw') return { ok: false, error: '导入失败：备份密码不正确或文件损坏' }
    data = ${JSON.stringify(imported)}; return { ok: true, data: pub() } },
  openDataDir: async () => { try { document.title = 'pi-opened-dir' } catch {} ; return { ok: true } },
  readLog: async () => ({ ok: true, text: MODE === 'settings-ok' ? '[2027-01-02 03:00:00] render-check 假日志行' : '' }),
  checkUpdate: async () => { if (MODE !== 'settings-ok') return { ok: true, status: 'no-release' }
    updateCalls++
    if (updateCalls === 1) return { ok: true, status: 'no-release' }
    if (updateCalls === 2) return { ok: true, status: 'ok', latest: '9.9.9' }
    return { ok: true, status: 'ok', latest: '1.0.0' } },
  clientError: async () => ({ ok: true }),
  demoConsume: async () => { const p = demoPending; demoPending = false; return { ok: true, pending: p } },
  pickImportCsv: async () => MODE === 'import-csv' ? ({ ok: true, name: '测试导入.csv', text: 'App名称,类别,公司,注册手机号,绑定微信,绑定邮箱,支付方式,备注,用户名\\n快手,其他,快手,13800138000,my_wx,,微信支付|支付宝,批量导入测试,gy_ks\\n腾讯视频,互联网,腾讯,13800138000,,qq@qq.com,Apple Pay,,tencent_v\\n哔哩哔哩2,互联网,哔哩哔哩,13800138000,my_wx,qq@qq.com,微信支付,,bili2\\n快手,其他,,,,,,重复行,\\n' }) : ({ ok: false, canceled: true }),
  saveImportTemplate: async (t) => MODE === 'import-csv' ? ({ ok: true, path: '/tmp/PersonalInfo/MyInfo-App导入模板.csv', len: String(t || '').length }) : ({ ok: false, canceled: true }),
})`)
  return file
}
app.whenReady().then(async () => {
  if (!fs.existsSync(INDEX)) return finish(2, ['[render-check] FAIL 缺 renderer-dist，先跑 npm run build'])
  const win = new BrowserWindow({ show: false, width: 980, height: 680,
    webPreferences: { partition: 'render-check-' + Date.now(), preload: stubPreload(), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false } })
  win.webContents.on('console-message', (...a) => {
    const level = typeof a[1] === 'number' ? a[1] : a[0]?.level
    const message = typeof a[2] === 'string' ? a[2] : (a[0]?.message || '')
    if (level >= 3 && message) consoleErrors.push(message)
  })
  win.webContents.on('did-fail-load', (_e, c, d) => finish(2, [`[render-check] FAIL 加载失败 ${c} ${d}`]))
  await win.loadFile(INDEX)
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const js = code => win.webContents.executeJavaScript(code)
  const text = () => js('document.body.innerText')
  const dialogText = () => js("document.querySelector('.dialog')?.innerText || ''")
  const dlgErr = () => js("document.querySelector('.dialog .err')?.innerText || ''")
  const problems = []
  const groups = []
  let curGroup = ''
  const group = name => { curGroup = name; groups.push(name); console.log('[render-check] -- ' + name) }
  const fail = m => problems.push('[' + (curGroup || '基础') + '] ' + m)
  const expect = (cond, msg) => { if (!cond) fail(msg) }
  const clickIn = (sel, label) => js(`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.innerText.trim()===${JSON.stringify(label)});if(!el)return false;el.click();return true})()`)
  const clickBtnText = label => js(`(()=>{const el=[...document.querySelectorAll('.dialog button')].find(e=>e.innerText.trim()===${JSON.stringify(label)});if(!el)return false;el.click();return true})()`)
  const clickSel = sel => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return false;el.click();return true})()`)
  const clickTab = label => js(`(()=>{const el=[...document.querySelectorAll('.data-tab')].find(e=>e.innerText.trim().startsWith(${JSON.stringify(label)}));if(!el)return false;el.click();return true})()`)
  const clickNav = t => js(`(()=>{const el=[...document.querySelectorAll('.nav')].find(e=>e.innerText.trim()===${JSON.stringify(t)});if(!el)return false;el.click();return true})()`)
  const setV = (sel, v) => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return false;const proto=el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;const setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;if(setter)setter.call(el,${JSON.stringify(v)});else el.value=${JSON.stringify(v)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`)
  const pickOption = (sel, textIncludes) => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return false;const i=[...el.options].findIndex(o=>o.textContent.includes(${JSON.stringify(textIncludes)}));if(i<0)return false;el.selectedIndex=i;el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`)
  const selText = sel => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});return el&&el.selectedOptions[0]?el.selectedOptions[0].textContent.trim():''})()`)
  const toggleCheck = label => js(`(()=>{const l=[...document.querySelectorAll('.dialog .checks label.check')].find(e=>e.innerText.includes(${JSON.stringify(label)}));if(!l)return false;const i=l.querySelector('input');i.click();return true})()`)
  const checkedLabels = () => js("[...document.querySelectorAll('.dialog .checks label.check')].filter(l=>l.querySelector('input').checked).map(l=>l.innerText.trim())")
  const tabRows = () => js("document.querySelectorAll('.basic-table tbody tr.identity-card').length")
  const rowTexts = () => js("[...document.querySelectorAll('.basic-table tbody tr.identity-card')].map(r=>r.innerText.replace(/\\s+/g,' ').trim())")
  const appRows = () => js("[...document.querySelectorAll('.app-table tbody tr.app-row')].map(r=>({name:r.querySelector('.app-name')?.innerText.trim()||'', phone:r.querySelector('.app-phone')?.innerText.trim()||'', wechatEmail:r.querySelector('.app-wechat-email')?.innerText.trim()||'', payments:r.querySelector('.app-payments')?.innerText.trim()||'', text:r.innerText.replace(/\\s+/g,' ').trim()}))")
  const fillSearch = (bar, q) => js(`(()=>{const i=document.querySelector(${JSON.stringify(bar)} + ' .search');if(!i)return false;i.focus();i.value='';i.dispatchEvent(new Event('input',{bubbles:true}));if(${JSON.stringify('Q')})document.execCommand('insertText',false,${JSON.stringify('Q')});return true})()`.replaceAll('Q', q))
  const clickSearch = bar => js(`(()=>{const b=document.querySelector(${JSON.stringify(bar)} + ' .search-btn');if(!b)return false;b.click();return true})()`)
  const rowBtn = label => js(`(()=>{const b=[...document.querySelectorAll('.basic-table tbody tr.identity-card button')].find(e=>e.innerText.trim()===${JSON.stringify(label)});if(!b)return false;b.click();return true})()`)
  const appRowBtn = (name, label) => js(`(()=>{const r=[...document.querySelectorAll('.app-table tbody tr.app-row')].find(e=>e.querySelector('.app-name')?.innerText.trim()===${JSON.stringify(name)});const b=r?[...r.querySelectorAll('button')].find(e=>e.innerText.trim()===${JSON.stringify(label)}):null;if(!b)return false;b.click();return true})()`)
  const confirmDelete = async () => { await clickBtnText('确认删除'); await sleep(650) }
  const showAllApps = async () => { await fillSearch('.app-toolbar', ''); await clickSearch('.app-toolbar'); await sleep(300) }
  const appAction = async (name, label) => { await fillSearch('.app-toolbar', name); await clickSearch('.app-toolbar'); await sleep(300); return appRowBtn(name, label) }
  const appGet = async name => { await fillSearch('.app-toolbar', name); await clickSearch('.app-toolbar'); await sleep(300); const rows = await appRows(); return rows.find(a => a.name === name) || null }
  // 子窗口通用操作（空库/首次设置/设置全能力/保存失败/指纹成功等模式）
  const makeApi = w => {
    const js = code => w.webContents.executeJavaScript(code)
    return { js, text: () => js('document.body.innerText'),
      dlg: () => js("document.querySelector('.dialog')?.innerText || ''"),
      dlgErr: () => js("document.querySelector('.dialog .err')?.innerText || ''"),
      clickBtn: label => js(`(()=>{const el=[...document.querySelectorAll('.dialog button')].find(e=>e.innerText.trim()===${JSON.stringify(label)});if(!el)return false;el.click();return true})()`),
      clickIn: (sel, label) => js(`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.innerText.trim()===${JSON.stringify(label)});if(!el)return false;el.click();return true})()`),
      clickSel: sel => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return false;el.click();return true})()`),
      clickNav: t => js(`(()=>{const el=[...document.querySelectorAll('.nav')].find(e=>e.innerText.trim()===${JSON.stringify(t)});if(!el)return false;el.click();return true})()`),
      setV: (sel, v) => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return false;const proto=el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;const setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;if(setter)setter.call(el,${JSON.stringify(v)});else el.value=${JSON.stringify(v)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true})()`) }
  }
  const openWin = async (mode, ms = 1000) => {
    const w = new BrowserWindow({ show: false, width: 1280, height: 860,
      webPreferences: { partition: 'render-check-' + mode + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), preload: stubPreload(mode), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false } })
    w.webContents.on('console-message', (...a) => {
      const level = typeof a[1] === 'number' ? a[1] : a[0]?.level
      const message = typeof a[2] === 'string' ? a[2] : (a[0]?.message || '')
      if (level >= 3 && message) consoleErrors.push('[' + mode + '] ' + message)
    })
    await w.loadFile(INDEX); await sleep(ms); return w
  }

  // 窗口、滚动条、配色
  group('0 基础：窗口/侧栏/标签/搜索草稿')
  const winSize = win.getSize()
  const sb = await js("(()=>{const m=document.querySelector('.main');if(!m)return null;const cs=getComputedStyle(m);return {ox:cs.overflowX,oy:cs.overflowY}})()")
  console.log('[render-check] window', winSize.join('x'), 'scrollbar', JSON.stringify(sb))
  expect(winSize[0] > 980, '窗口未放大，仍 ' + winSize.join('x'))
  expect(sb && sb.ox === 'scroll' && sb.oy === 'scroll', '.main overflow 不是 scroll: ' + JSON.stringify(sb))
  const palette = await js("(()=>{const b=getComputedStyle(document.body);const btn=document.querySelector('.identity-toolbar .add-btn');return {color:b.color,bg:b.backgroundColor,btnBg:btn?getComputedStyle(btn).backgroundColor:''}})()")
  expect(palette.bg === 'rgb(255, 255, 255)' && palette.color === 'rgb(28, 32, 36)' && palette.btnBg === 'rgb(62, 99, 221)', '不是 Radix 靛蓝主题 ' + JSON.stringify(palette))

  // 侧栏四页 + 数据页标签
  const navs = await js("[...document.querySelectorAll('.nav')].map(e=>e.innerText.trim())")
  console.log('[render-check] sidebar', navs.join('/'))
  expect(JSON.stringify(navs) === JSON.stringify(['数据', 'App', '证件', '设置 / 安全']), '侧栏不是四页: ' + JSON.stringify(navs))
  const tabs0 = await js("[...document.querySelectorAll('.data-tab')].map(e=>e.innerText.replace(/\\s+/g,''))")
  console.log('[render-check] tabs', tabs0.join(' | '))
  expect(tabs0.length === 6 && tabs0[0].startsWith('手机号') && tabs0[5].startsWith('其他'), '数据页标签不对: ' + JSON.stringify(tabs0))
  const tb0 = await js("[...document.querySelectorAll('.identity-toolbar button')].map(b=>b.innerText.trim())")
  expect(JSON.stringify(tb0) === JSON.stringify(['搜索', '＋ 新增手机号']), '手机号标签工具栏按钮不对: ' + JSON.stringify(tb0))
  // 搜索点按才生效
  const before = await tabRows()
  await fillSearch('.identity-toolbar', '不存在的字段zzz'); await sleep(250)
  expect(await tabRows() === before, '未点搜索就已筛选')
  await clickSearch('.identity-toolbar'); await sleep(350)
  expect(await tabRows() === 0, '点搜索后未筛选')
  await fillSearch('.identity-toolbar', ''); await clickSearch('.identity-toolbar'); await sleep(350)
  expect(await tabRows() === before, '清空搜索后未恢复列表')

  // ---- A. 手机号：校验 + 新增 + 显示 + 搜索 + 编辑回填改停机 ----
  group('A 手机号：校验/新增/显示/搜索/编辑')
  await clickSel('.identity-toolbar .add-btn'); await sleep(350)
  let dt = await dialogText()
  for (const m of ['新增手机号', '运营商', '归属地', '套餐', '月费', '续费日', '状态', '实名证件', '保存手机号'])
    expect(dt.includes(m), '手机号弹框缺「' + m + '」')
  const pf = await js("({label:!!document.querySelector('.phone-label'),carrier:document.querySelector('.phone-carrier')?.options.length,prov:!!document.querySelector('.phone-province'),city:!!document.querySelector('.phone-city'),plan:!!document.querySelector('.phone-plan'),fee:!!document.querySelector('.phone-fee'),renew:!!document.querySelector('.phone-renew'),status:document.querySelector('.phone-status')?.options.length,doc:document.querySelector('.phone-doc')?.options.length})")
  expect(pf.label && pf.carrier === 6 && pf.prov && pf.city && pf.plan && pf.fee && pf.renew && pf.status === 4 && pf.doc >= 2, '手机号表单字段/选项不对 ' + JSON.stringify(pf))
  await clickBtnText('保存手机号'); await sleep(250)
  expect((await dlgErr()).includes('号码不能为空'), '手机号空号码未提示')
  await setV('.phone-label', '138****0000（主号）'); await clickBtnText('保存手机号'); await sleep(250)
  expect((await dlgErr()).includes('这个号码已经记过了'), '手机号重复号码未提示')
  await setV('.phone-label', '13700137000'); await setV('.phone-fee', '-1'); await clickBtnText('保存手机号'); await sleep(250)
  expect((await dlgErr()).includes('月费须为不小于 0 的数字'), '手机号负月费未提示')
  await setV('.phone-fee', '79'); await pickOption('.phone-carrier', '联通'); await setV('.phone-province', '浙江'); await setV('.phone-city', '杭州')
  await setV('.phone-plan', '5G冰激凌'); await setV('.phone-renew', '2027-03-01'); await pickOption('.phone-doc', '身份证')
  await clickBtnText('保存手机号'); await sleep(700)
  expect((await dialogText()).length === 0, '保存手机号后弹框未关闭')
  let body = await text()
  for (const m of ['13700137000', '联通', '浙江 杭州', '5G冰激凌', '79 元/月', '2027-03-01', '在用', '身份证'])
    expect(body.includes(m), '保存手机号后列表缺「' + m + '」')
  await fillSearch('.identity-toolbar', '13700137000'); await clickSearch('.identity-toolbar'); await sleep(350)
  expect(await tabRows() === 1, '按手机号码搜索不对')
  await rowBtn('编辑'); await sleep(350)
  expect((await dialogText()).includes('编辑手机号'), '点手机号编辑未打开手机号弹框')
  const pre = await js("({label:document.querySelector('.phone-label')?.value,carrier:document.querySelector('.phone-carrier')?.value,prov:document.querySelector('.phone-province')?.value,city:document.querySelector('.phone-city')?.value,fee:document.querySelector('.phone-fee')?.value,renew:document.querySelector('.phone-renew')?.value,status:document.querySelector('.phone-status')?.value,doc:document.querySelector('.phone-doc')?.selectedOptions?.[0]?.textContent||''})")
  expect(pre.label === '13700137000' && pre.carrier === '联通' && pre.prov === '浙江' && pre.city === '杭州' && pre.fee === '79' && pre.renew === '2027-03-01' && pre.status === '在用' && pre.doc.includes('身份证'), '手机号编辑未回填 ' + JSON.stringify(pre))
  await setV('.phone-status', '停机'); await clickBtnText('保存手机号'); await sleep(650)
  expect(((await rowTexts())[0] || '').includes('停机'), '编辑手机号后状态未更新')
  await fillSearch('.identity-toolbar', ''); await clickSearch('.identity-toolbar'); await sleep(300)

  // ---- B. 微信 ----
  group('B 微信：校验/新增/回填/重复')
  await clickTab('微信'); await sleep(300)
  expect((await js("document.querySelector('.identity-toolbar .add-btn')?.innerText.trim()")) === '＋ 新增微信', '微信标签新增按钮不对')
  await clickSel('.identity-toolbar .add-btn'); await sleep(300)
  expect((await dialogText()).includes('新增微信'), '未打开新增微信弹框')
  await clickBtnText('保存微信'); await sleep(200)
  expect((await dlgErr()).includes('微信号不能为空'), '微信空微信号未提示')
  await setV('.wechat-label', 'wx_guoyuan'); await setV('.wechat-nickname', '元宝'); await pickOption('.wechat-phone', '13700137000')
  await clickBtnText('保存微信'); await sleep(650)
  await fillSearch('.identity-toolbar', 'wx_guoyuan'); await clickSearch('.identity-toolbar'); await sleep(300)
  expect(await tabRows() === 1, '按微信号搜索不对')
  let rt = (await rowTexts())[0] || ''
  for (const m of ['wx_guoyuan', '元宝', '在用', '注册手机号 13700137000']) expect(rt.includes(m), '微信行缺「' + m + '」: ' + rt)
  await rowBtn('编辑'); await sleep(300)
  expect((await js("document.querySelector('.wechat-label')?.value")) === 'wx_guoyuan' && (await js("document.querySelector('.wechat-nickname')?.value")) === '元宝' && (await selText('.wechat-phone')).includes('13700137000'), '微信编辑未回填')
  await clickBtnText('取消'); await sleep(200)
  await clickSel('.identity-toolbar .add-btn'); await sleep(250); await setV('.wechat-label', 'wx_guoyuan'); await clickBtnText('保存微信'); await sleep(250)
  expect((await dlgErr()).includes('这个微信号已经记过了'), '微信重复未提示'); await clickBtnText('取消'); await sleep(200)

  // ---- C. 邮箱 ----
  group('C 邮箱：校验/来源/独立注册')
  await clickTab('邮箱'); await sleep(300)
  await clickSel('.identity-toolbar .add-btn'); await sleep(300)
  await clickBtnText('保存邮箱'); await sleep(200)
  expect((await dlgErr()).includes('邮箱地址不能为空'), '邮箱空地址未提示')
  await setV('.email-label', 'abc'); await clickBtnText('保存邮箱'); await sleep(200)
  expect((await dlgErr()).includes('邮箱地址格式不正确'), '邮箱格式未提示')
  await setV('.email-label', 'guoyuan@qq.com'); await setV('.email-provider', 'QQ邮箱'); await pickOption('.email-source', '手机号'); await sleep(250)
  await pickOption('.email-source-id', '13700137000'); await clickBtnText('保存邮箱'); await sleep(650)
  await fillSearch('.identity-toolbar', 'guoyuan'); await clickSearch('.identity-toolbar'); await sleep(300)
  expect(await tabRows() === 1, '按邮箱搜索不对')
  rt = (await rowTexts())[0] || ''
  for (const m of ['guoyuan@qq.com', 'QQ邮箱', '手机号 · 13700137000']) expect(rt.includes(m), '邮箱行缺「' + m + '」: ' + rt)
  await clickSel('.identity-toolbar .add-btn'); await sleep(300)
  await setV('.email-label', 'independent@163.com'); await setV('.email-provider', '163邮箱'); await clickBtnText('保存邮箱'); await sleep(650)
  body = await text()
  expect(body.includes('independent@163.com') && body.includes('独立注册'), '独立注册邮箱保存/显示不对')
  await fillSearch('.identity-toolbar', ''); await clickSearch('.identity-toolbar'); await sleep(250)

  // ---- D. 银行卡 ----
  group('D 银行卡：校验/新增/显示/搜索/重复')
  await clickTab('银行卡'); await sleep(300)
  await clickSel('.identity-toolbar .add-btn'); await sleep(300)
  await clickBtnText('保存银行卡'); await sleep(200)
  expect((await dlgErr()).includes('银行不能为空'), '银行卡空银行未提示')
  await setV('.bank-name', '招商银行'); await setV('.bank-number', '123'); await clickBtnText('保存银行卡'); await sleep(200)
  expect((await dlgErr()).includes('卡号须为 8-23 位数字'), '银行卡卡号格式未提示')
  await setV('.bank-branch', '深圳科技园支行'); await pickOption('.bank-type', '储蓄卡'); await setV('.bank-number', '6214 8300 1234 5678')
  await setV('.bank-currency', 'CNY'); await setV('.bank-expiry', '2030-12'); await pickOption('.bank-reserved-phone', '13700137000'); await pickOption('.bank-doc', '身份证')
  await clickBtnText('保存银行卡'); await sleep(650)
  await fillSearch('.identity-toolbar', '招商'); await clickSearch('.identity-toolbar'); await sleep(300)
  expect(await tabRows() === 1, '按银行名搜索不对')
  rt = (await rowTexts())[0] || ''
  for (const m of ['招商银行 · 深圳科技园支行', '6214 8300 1234 5678', '2030-12', '预留手机号 13700137000', '开卡证件 身份证'])
    expect(rt.includes(m), '银行卡行缺「' + m + '」: ' + rt)
  await clickSel('.identity-toolbar .add-btn'); await sleep(300)
  await setV('.bank-name', '工商银行'); await pickOption('.bank-type', '信用卡'); await setV('.bank-number', '6222020012345678')
  await clickBtnText('保存银行卡'); await sleep(650)
  await clickSel('.identity-toolbar .add-btn'); await sleep(300)
  await setV('.bank-name', '招商银行'); await setV('.bank-number', '6214830012345678'); await clickBtnText('保存银行卡'); await sleep(250)
  expect((await dlgErr()).includes('这张卡已经记过了'), '银行卡重复未提示'); await clickBtnText('取消'); await sleep(200)
  await fillSearch('.identity-toolbar', ''); await clickSearch('.identity-toolbar'); await sleep(250)

  // ---- E. 支付方式（钱包）：绑多张银行卡 ----
  group('E 支付方式：多绑卡/计数/重复')
  await clickTab('支付方式'); await sleep(300)
  await clickSel('.identity-toolbar .add-btn'); await sleep(300)
  await clickBtnText('保存支付方式'); await sleep(200)
  expect((await dlgErr()).includes('支付方式名称不能为空'), '支付方式空名称未提示')
  await setV('.pay-label', '微信支付'); await pickOption('.pay-channel', '微信支付')
  expect(await toggleCheck('招商银行'), '支付方式弹框缺招商银行勾选'); await toggleCheck('工商银行')
  expect((await checkedLabels()).length === 2, '支付方式勾选两张卡失败: ' + JSON.stringify(await checkedLabels()))
  await clickBtnText('保存支付方式'); await sleep(650)
  await fillSearch('.identity-toolbar', '工商银行'); await clickSearch('.identity-toolbar'); await sleep(300)
  expect(await tabRows() === 1, '按绑定银行卡搜支付方式不对')
  rt = (await rowTexts())[0] || ''
  for (const m of ['微信支付', '渠道 微信支付', '绑定银行卡 2 张', '招商银行', '工商银行']) expect(rt.includes(m), '支付方式行缺「' + m + '」: ' + rt)
  await fillSearch('.identity-toolbar', ''); await clickSearch('.identity-toolbar'); await sleep(250)
  await clickSel('.identity-toolbar .add-btn'); await sleep(300)
  await setV('.pay-label', '支付宝'); await pickOption('.pay-channel', '支付宝'); await toggleCheck('招商银行')
  await clickBtnText('保存支付方式'); await sleep(650)
  await fillSearch('.identity-toolbar', '支付宝'); await clickSearch('.identity-toolbar'); await sleep(300)
  expect(((await rowTexts())[0] || '').includes('绑定银行卡 1 张'), '支付宝绑 1 张卡显示不对')
  await clickSel('.identity-toolbar .add-btn'); await sleep(300); await setV('.pay-label', '微信支付'); await clickBtnText('保存支付方式'); await sleep(250)
  expect((await dlgErr()).includes('这个支付方式已经记过了'), '支付方式重复未提示'); await clickBtnText('取消'); await sleep(200)
  await fillSearch('.identity-toolbar', ''); await clickSearch('.identity-toolbar'); await sleep(250)
  body = await text()
  expect(body.includes('微信支付 1') && body.includes('支付宝 1'), '支付方式标签统计不对: ' + body.slice(0, 200))

  // ---- F. App 页：注册手机号 / 微信 / 邮箱 / 支付方式 + 搜索 + 编辑 + 删除 ----
  group('F App页：新增/显示/通道统计/搜索/编辑/删除')
  await clickNav('App'); await sleep(400)
  body = await text()
  expect((await js("document.querySelectorAll('.app-table tbody tr.app-row').length")) === 10 && body.includes('个 App') && body.includes('＋ 新增 App'), 'App 页未显示种子 App 或新增按钮')
  await clickSel('.app-toolbar .add-btn'); await sleep(300)
  await clickBtnText('保存 App'); await sleep(200)
  expect((await dlgErr()).includes('App 名称不能为空'), 'App 空名称未提示')
  await setV('.app-form-name', '美团'); await setV('.app-form-username', 'meituan_gy')
  await pickOption('.app-form-phone', '13700137000'); await pickOption('.app-form-wechat', 'wx_guoyuan'); await pickOption('.app-form-email', 'guoyuan@qq.com')
  expect(await toggleCheck('微信支付'), 'App 弹框缺微信支付勾选'); await toggleCheck('支付宝')
  await clickBtnText('保存 App'); await sleep(700)
  let apps = await appRows()
  let meituan = apps.find(a => a.name === '美团')
  expect(!!meituan, '保存后 App 列表无美团')
  if (meituan) {
    expect(meituan.phone === '13700137000', '美团注册手机号显示不对: ' + meituan.text)
    expect(meituan.wechatEmail === 'wx_guoyuan / guoyuan@qq.com', '美团微信/邮箱显示不对: ' + meituan.text)
    expect(meituan.payments === '微信支付、支付宝', '美团支付方式显示不对: ' + meituan.text)
    expect(meituan.text.includes('美团 · 中国大陆 · meituan_gy'), '美团公司/地区/用户名显示不对: ' + meituan.text)
  }
  body = await text()
  expect(body.includes('微信支付 1 个') && body.includes('支付宝 1 个'), 'App 通道统计不对: ' + body.slice(0, 260))
  // 搜索：名称 / 手机号 / 微信 / 支付方式
  for (const [q, want] of [['美团', ['美团']], ['13700137000', ['美团']], ['wx_guoyuan', ['美团']], ['支付宝', ['美团', '支付宝']]]) {
    await fillSearch('.app-toolbar', q); await clickSearch('.app-toolbar'); await sleep(350)
    apps = await appRows(); const names = apps.map(a => a.name)
    for (const w of want) expect(names.includes(w), `App 搜索「${q}」缺 ${w}: ` + JSON.stringify(names))
    if (q !== '支付宝') expect(names.length === 1, `App 搜索「${q}」条数不对: ` + JSON.stringify(names))
  }
  await fillSearch('.app-toolbar', ''); await clickSearch('.app-toolbar'); await sleep(300)
  // 再加京东（手机号+邮箱+微信支付）与抖音（只手机号）
  await clickSel('.app-toolbar .add-btn'); await sleep(250)
  await setV('.app-form-name', '京东'); await pickOption('.app-form-phone', '13700137000'); await pickOption('.app-form-email', 'independent@163.com'); await toggleCheck('微信支付')
  await clickBtnText('保存 App'); await sleep(650)
  await clickSel('.app-toolbar .add-btn'); await sleep(250)
  await setV('.app-form-name', '抖音'); await pickOption('.app-form-phone', '13700137000')
  await clickBtnText('保存 App'); await sleep(650)
  body = await text()
  expect(body.includes('微信支付 2 个') && body.includes('支付宝 1 个'), 'App 通道统计（3 个 App）不对: ' + body.slice(0, 260))
  // 编辑美团：回填 + 去掉微信支付只留支付宝 → 统计同步变化
  expect(await appAction('美团', '编辑'), '找不到美团编辑按钮'); await sleep(350)
  const preApp = await js("({name:document.querySelector('.app-form-name')?.value,phone:document.querySelector('.app-form-phone')?.selectedOptions?.[0]?.textContent||'',wechat:document.querySelector('.app-form-wechat')?.selectedOptions?.[0]?.textContent||'',email:document.querySelector('.app-form-email')?.selectedOptions?.[0]?.textContent||'',checked:document.querySelectorAll('.dialog .checks label.check input:checked').length})")
  expect(preApp.name === '美团' && preApp.phone.includes('13700137000') && preApp.wechat.includes('wx_guoyuan') && preApp.email.includes('guoyuan@qq.com') && preApp.checked === 2, 'App 编辑未回填 ' + JSON.stringify(preApp))
  await toggleCheck('微信支付'); await clickBtnText('保存 App'); await sleep(650)
  apps = await appRows(); meituan = apps.find(a => a.name === '美团')
  expect(meituan && meituan.payments === '支付宝', '编辑 App 支付方式未更新: ' + JSON.stringify(meituan))
  body = await text()
  expect(body.includes('微信支付 1 个') && body.includes('支付宝 1 个'), '编辑后 App 通道统计未更新: ' + body.slice(0, 260))
  // 删除抖音
  await showAllApps()
  expect(await appAction('抖音', '删除'), '找不到抖音删除'); await sleep(300)
  expect((await dialogText()).includes('删除 App「抖音」'), '删除 App 确认文案不对')
  await confirmDelete()
  await showAllApps(); apps = await appRows(); expect(!apps.some(a => a.name === '抖音'), '删除抖音后仍在列表')

  // ---- F2. App 页：分页 + 编辑校验 ----
  group('F2 App页：分页/编辑校验')
  await showAllApps()
  const pagerTxt = () => js("[...document.querySelectorAll('.pager span')].map(e=>e.innerText.trim()).join('|')")
  const hintTxt = await js("document.querySelector('section .hint')?.innerText || ''")
  const totalApps = Number((hintTxt.match(/共 (\d+) 个 App/) || [])[1] || 0)
  expect(totalApps >= 25, 'App 总数提示不对: ' + hintTxt)
  let pgT = await pagerTxt()
  expect(pgT.includes('第 1 / ' + Math.ceil(totalApps / 10) + ' 页') && pgT.includes('共' + totalApps + '条'), 'App 分页文案不对: ' + pgT)
  const firstRowName = (await appRows())[0]?.name
  expect(await clickIn('button.page-btn', '下一页'), '找不到 App 下一页按钮'); await sleep(350)
  pgT = await pagerTxt(); const page2Rows = await appRows()
  expect(pgT.includes('第 2 / ') && page2Rows.length > 0 && page2Rows[0].name !== firstRowName, 'App 翻到第二页内容不对: ' + pgT + ' ' + JSON.stringify(page2Rows.map(a => a.name)))
  expect(await clickIn('button.page-btn', '上一页'), '找不到 App 上一页按钮'); await sleep(350)
  expect((await pagerTxt()).includes('第 1 / ') && (await appRows())[0]?.name === firstRowName, 'App 返回第一页内容不对')
  // 编辑校验：空名称 / 过长名称 / 过长公司；取消后数据不变
  expect(await appAction('美团', '编辑'), '找不到美团编辑按钮'); await sleep(350)
  await setV('.app-form-name', '   '); await clickBtnText('保存 App'); await sleep(220)
  expect((await dlgErr()).includes('App 名称不能为空'), 'App 编辑空名称未提示')
  await setV('.app-form-name', '超'.repeat(61)); await clickBtnText('保存 App'); await sleep(220)
  expect((await dlgErr()).includes('App 名称过长'), 'App 编辑过长名称未提示')
  await setV('.app-form-name', '美团'); await setV('.app-form-company', '公'.repeat(31)); await clickBtnText('保存 App'); await sleep(220)
  expect((await dlgErr()).includes('平台/公司过长'), 'App 编辑过长公司未提示')
  await clickBtnText('取消'); await sleep(300)
  await showAllApps(); meituan = await appGet('美团')
  expect(meituan && meituan.payments === '支付宝' && meituan.name === '美团', '取消 App 编辑后数据被改: ' + JSON.stringify(meituan))

  // ---- F3. 证件页：新增分类+照片上传 + 详情/复制/大图 + 编辑删照片 + 引用联动 + 分页 + 删除 ----
  group('F3 证件页：分类/照片上传/详情/复制/大图/编辑/引用联动/分页/删除')
  await clickNav('证件'); await sleep(1000)
  const docRows = () => js("[...document.querySelectorAll('.data-table tbody tr')].filter(r=>!r.querySelector('.empty-cell')).map(r=>r.innerText.replace(/\\s+/g,' ').trim())")
  const docRowBtn = (contains, label) => js(`(()=>{const r=[...document.querySelectorAll('.data-table tbody tr')].find(e=>!e.querySelector('.empty-cell')&&e.innerText.includes(${JSON.stringify(contains)}));if(!r)return false;const b=[...r.querySelectorAll('button')].find(e=>e.innerText.trim()===${JSON.stringify(label)});if(!b)return false;b.click();return true})()`)
  const docPager = () => js("[...document.querySelectorAll('.pager span')].map(e=>e.innerText.trim()).join('|')")
  let dr = await docRows()
  expect(dr.length === 1 && dr[0].includes('身份证') && dr[0].includes('惠平平') && dr[0].includes('正面') && dr[0].includes('反面'), '证件页种子证件显示不对: ' + JSON.stringify(dr))
  expect((await text()).includes('共 1 件'), '证件页初始计数不对')
  await clickSel('.list-toolbar .add-btn'); await sleep(350)
  dt = await dialogText()
  for (const m of ['新增证件', '证件分类', '照片张数', '姓名', '证件号', '有效期', '发证机关', '保存证件']) expect(dt.includes(m), '新增证件弹框缺「' + m + '」')
  await setV('.doc-type', ''); await clickBtnText('保存证件'); await sleep(220)
  expect((await dlgErr()).includes('证件分类不能为空'), '证件空分类未提示')
  await setV('.doc-type', '居住证（测试）'); await sleep(180)
  await setV('.doc-count', '2'); await sleep(180)
  await setV('.doc-holder', '郭元'); await setV('.doc-pinyin', 'GuoYuan'); await setV('.doc-number', 'X12345678')
  await setV('.doc-expiry', '2032-05-01'); await setV('.doc-issuer', '杭州市公安局'); await setV('.doc-note', '假证件测试')
  expect(await clickBtnText('上传第1张照片'), '找不到上传第1张照片按钮'); await sleep(300)
  await clickBtnText('上传第2张照片'); await sleep(300)
  expect((await js("document.querySelectorAll('.dialog img.doc-preview').length")) === 2, '上传 2 张照片后预览数不对: ' + await js("document.querySelectorAll('.dialog img.doc-preview').length"))
  await clickBtnText('＋ 新增字段'); await sleep(220)
  await setV('.dialog .formrow input[placeholder="字段名"]', '签发次数'); await setV('.dialog .formrow input[placeholder="值"]', '2')
  await clickBtnText('保存证件'); await sleep(1000)
  expect((await dialogText()).length === 0, '保存证件后弹框未关闭: ' + (await dialogText()).slice(0, 120) + ' err=' + (await text()).slice(0, 120))
  dr = await docRows()
  expect(dr.length === 2 && (await text()).includes('共 2 件'), '新增证件后列表条数不对: ' + JSON.stringify(dr))
  let rz = dr.find(r => r.includes('居住证（测试）')) || ''
  for (const m of ['居住证（测试）', '郭元', 'GuoYuan', 'X12345678', '2032-05-01', '第1张', '第2张']) expect(rz.includes(m), '新增证件行缺「' + m + '」: ' + rz)
  const thumbCount = await js("(()=>{const r=[...document.querySelectorAll('.data-table tbody tr')].find(r=>r.innerText.includes('居住证（测试）'));return r?[...r.querySelectorAll('img.doc-thumb')].filter(i=>/^data:image\\//.test(i.getAttribute('src')||'')).length:0})()")
  expect(thumbCount === 2, '新增证件缩略图未加载 2 张: ' + thumbCount)
  // 搜索：证件号 / 自定义字段 / 无匹配 / 按分类筛选
  await fillSearch('.list-toolbar', 'X12345678'); await clickSearch('.list-toolbar'); await sleep(350)
  dr = await docRows(); expect(dr.length === 1 && dr[0].includes('郭元'), '证件按证件号搜索不对: ' + JSON.stringify(dr))
  await fillSearch('.list-toolbar', '签发次数'); await clickSearch('.list-toolbar'); await sleep(350)
  dr = await docRows(); expect(dr.length === 1, '证件按自定义字段搜索不对: ' + JSON.stringify(dr))
  await fillSearch('.list-toolbar', '不存在的证件zzz'); await clickSearch('.list-toolbar'); await sleep(350)
  expect((await docRows()).length === 0 && (await text()).includes('还没有证件或没有匹配结果'), '证件搜索无匹配空态不对')
  await fillSearch('.list-toolbar', ''); await sleep(150)
  expect(await pickOption('.list-toolbar select', '居住证（测试）'), '证件分类下拉没有新增的分类')
  await clickSearch('.list-toolbar'); await sleep(350)
  dr = await docRows(); expect(dr.length === 1 && dr[0].includes('居住证（测试）'), '证件按分类筛选不对: ' + JSON.stringify(dr))
  expect(await pickOption('.list-toolbar select', '证件分类'), '找不到「证件分类」空选项'); await clickSearch('.list-toolbar'); await sleep(350)
  dr = await docRows(); expect(dr.length === 2, '清空证件分类筛选后条数不对: ' + JSON.stringify(dr))
  // 详情 + 复制证件号
  expect(await docRowBtn('居住证（测试）', '详情'), '找不到证件详情按钮'); await sleep(350)
  dt = await dialogText()
  for (const m of ['居住证（测试） 详情', '郭元', 'GuoYuan', 'X12345678', '2032-05-01', '杭州市公安局', '签发次数', '复制证件号']) expect(dt.includes(m), '证件详情缺「' + m + '」: ' + dt)
  await clickBtnText('复制证件号'); await sleep(250)
  expect((await dialogText()).includes('已复制'), '复制证件号后按钮未变已复制')
  await clickBtnText('关闭'); await sleep(250)
  expect((await dialogText()).length === 0, '证件详情关闭失败')
  // 点缩略图看大图
  expect(await js("(()=>{const r=[...document.querySelectorAll('.data-table tbody tr')].find(r=>r.innerText.includes('居住证（测试）'));const img=r&&r.querySelector('img.doc-thumb');if(!img)return false;img.click();return true})()"), '找不到证件缩略图'); await sleep(500)
  const bigPhoto = await js("(()=>{const o=document.querySelector('.overlay .dialog');return o?{text:o.innerText,src:o.querySelector('img')?.getAttribute('src')||''}:null})()")
  expect(bigPhoto && bigPhoto.text.includes('居住证（测试）') && bigPhoto.text.includes('第1张') && /^data:image\/png;base64,/.test(bigPhoto.src), '证件大图弹框不对: ' + JSON.stringify(bigPhoto && { text: bigPhoto.text, src: bigPhoto.src.slice(0, 40) }))
  await clickBtnText('关闭'); await sleep(250)
  // 编辑回填 + 删第2张照片 + 保存
  expect(await docRowBtn('居住证（测试）', '编辑'), '找不到证件编辑按钮'); await sleep(450)
  expect((await dialogText()).includes('编辑证件'), '编辑证件弹框标题不对')
  const dpre = await js("({type:document.querySelector('.doc-type')?.value,holder:document.querySelector('.doc-holder')?.value,pinyin:document.querySelector('.doc-pinyin')?.value,number:document.querySelector('.doc-number')?.value,issuer:document.querySelector('.doc-issuer')?.value,count:document.querySelector('.doc-count')?.value,cf:[...document.querySelectorAll('.dialog .formrow input')].map(i=>i.value).filter(Boolean),imgs:document.querySelectorAll('.dialog img.doc-preview').length})")
  expect(dpre.type === '居住证（测试）' && dpre.holder === '郭元' && dpre.pinyin === 'GuoYuan' && dpre.number === 'X12345678' && dpre.issuer === '杭州市公安局' && dpre.count === '2' && dpre.imgs === 2 && dpre.cf.includes('签发次数') && dpre.cf.includes('2'), '证件编辑未回填 ' + JSON.stringify(dpre))
  await js("(()=>{const d=document.querySelectorAll('.doc-drop')[1];const b=d&&[...d.querySelectorAll('button')].find(x=>x.innerText.trim()==='删除照片');if(!b)return false;b.click();return true})()"); await sleep(200)
  expect((await js("document.querySelectorAll('.dialog img.doc-preview').length")) === 1, '删除第2张照片后预览未减少')
  await setV('.doc-holder', '郭元改'); await clickBtnText('保存证件'); await sleep(1000)
  dr = await docRows(); rz = dr.find(r => r.includes('居住证（测试）')) || ''
  expect(rz.includes('郭元改') && rz.includes('无第2张') && rz.includes('第1张'), '删照片/改名后证件行不对: ' + rz)
  expect((await js("(()=>{const r=[...document.querySelectorAll('.data-table tbody tr')].find(r=>r.innerText.includes('居住证（测试）'));return r?r.querySelectorAll('img.doc-thumb').length:0})()")) === 1, '删照片后缩略图数不对')
  // 新建户口本 → 手机号实名证件改指向它 → 删证件 → 手机号显示未关联
  await clickSel('.list-toolbar .add-btn'); await sleep(350)
  await setV('.doc-type', '户口本'); await sleep(180)
  await setV('.doc-count', '1'); await sleep(150)
  await setV('.doc-holder', '测试户口')
  await clickBtnText('保存证件'); await sleep(900)
  expect((await docRows()).length === 3, '新增户口本后条数不对: ' + JSON.stringify(await docRows()))
  await clickNav('数据'); await sleep(450); await clickTab('手机号'); await sleep(350)
  await fillSearch('.identity-toolbar', '13700137000'); await clickSearch('.identity-toolbar'); await sleep(350)
  expect(await rowBtn('编辑'), '找不到手机号编辑按钮'); await sleep(350)
  expect(await pickOption('.phone-doc', '户口本'), '手机号实名证件下拉没有户口本'); await sleep(150)
  await clickBtnText('保存手机号'); await sleep(750)
  expect(((await rowTexts())[0] || '').includes('户口本 · 测试户口'), '手机号实名证件未指向新证件: ' + JSON.stringify(await rowTexts()))
  await clickNav('证件'); await sleep(800)
  expect(await docRowBtn('户口本', '删除'), '找不到户口本删除按钮'); await sleep(300)
  expect((await dialogText()).includes('删除证件 户口本 · 测试户口'), '删除证件确认文案不对: ' + await dialogText())
  await confirmDelete(); await sleep(300)
  expect(!(await docRows()).some(r => r.includes('户口本')), '删除户口本后仍在列表')
  await clickNav('数据'); await sleep(450); await clickTab('手机号'); await sleep(350)
  await fillSearch('.identity-toolbar', '13700137000'); await clickSearch('.identity-toolbar'); await sleep(350)
  expect(((await rowTexts())[0] || '').includes('实名证件 未关联'), '删除证件后手机号实名证件未清空: ' + JSON.stringify(await rowTexts()))
  await fillSearch('.identity-toolbar', ''); await clickSearch('.identity-toolbar'); await sleep(300)
  // 删除测试证件（居住证），只留种子身份证
  await clickNav('证件'); await sleep(800)
  expect(await docRowBtn('居住证（测试）', '删除'), '找不到居住证删除按钮'); await sleep(300)
  await confirmDelete(); await sleep(300)
  dr = await docRows(); expect(dr.length === 1 && dr[0].includes('身份证'), '删除居住证后证件列表不对: ' + JSON.stringify(dr))
  // 证件分页：再加 10 张 → 共 11 张两页 → 上一页/下一页 → 删掉这 10 张
  for (let n = 1; n <= 10; n++) {
    await clickSel('.list-toolbar .add-btn'); await sleep(240)
    await setV('.doc-type', '其他'); await sleep(140)
    await setV('.doc-holder', '分页证件' + n)
    await clickBtnText('保存证件'); await sleep(520)
  }
  expect((await docRows()).length === 10 && (await docPager()).includes('第 1 / 2 页（每页10条，共11条）'), '证件分页第1页不对: ' + await docPager() + ' rows=' + (await docRows()).length)
  expect(await clickIn('button.page-btn', '下一页'), '找不到证件下一页按钮'); await sleep(350)
  dr = await docRows()
  expect(dr.length === 1 && dr[0].includes('分页证件10') && (await docPager()).includes('第 2 / 2 页'), '证件分页第2页不对: ' + JSON.stringify(dr))
  expect(await clickIn('button.page-btn', '上一页'), '找不到证件上一页按钮'); await sleep(350)
  expect((await docPager()).includes('第 1 / 2 页') && (await docRows()).length === 10, '证件返回第1页不对')
  for (let k = 0; k < 12; k++) {
    if (!(await docRows()).some(r => r.includes('分页证件'))) break
    expect(await docRowBtn('分页证件', '删除'), '找不到分页证件删除按钮'); await sleep(280)
    await confirmDelete()
  }
  dr = await docRows(); expect(dr.length === 1 && dr[0].includes('身份证'), '分页测试证件未删净: ' + JSON.stringify(dr))
  await clickNav('数据'); await sleep(400); await clickTab('手机号'); await sleep(300)
  await fillSearch('.identity-toolbar', ''); await clickSearch('.identity-toolbar'); await sleep(300)
  expect((await tabRows()) >= 1, '回到手机号标签列表异常')

  // ---- G. 删除引用联动：删手机号/微信/邮箱/银行卡/支付方式，App 同步清引用 ----
  group('G 删除联动：手机号/微信/邮箱/银行卡/支付方式 → App 清引用')
  await clickNav('数据'); await sleep(350); await clickTab('手机号'); await sleep(250)
  await fillSearch('.identity-toolbar', '13700137000'); await clickSearch('.identity-toolbar'); await sleep(300)
  await rowBtn('删除'); await sleep(300)
  dt = await dialogText(); expect(dt.includes('删除手机号') && dt.includes('13700137000'), '删除手机号确认文案不对: ' + dt)
  await confirmDelete()
  expect(await tabRows() === 0, '删除手机号后仍在列表')
  await clickNav('App'); await sleep(350)
  meituan = await appGet('美团'); let jd = await appGet('京东')
  expect(meituan && meituan.phone === '—', '删手机号后美团未清注册手机号引用: ' + JSON.stringify(meituan))
  expect(jd && jd.phone === '—', '删手机号后京东未清注册手机号引用: ' + JSON.stringify(jd))
  // 删微信
  await clickNav('数据'); await sleep(300); await clickTab('微信'); await sleep(250)
  await fillSearch('.identity-toolbar', 'wx_guoyuan'); await clickSearch('.identity-toolbar'); await sleep(300)
  await rowBtn('删除'); await sleep(300)
  expect((await dialogText()).includes('删除微信'), '删除微信确认文案不对'); await confirmDelete()
  expect(await tabRows() === 0, '删除微信后仍在列表')
  await clickNav('App'); await sleep(350)
  meituan = await appGet('美团')
  expect(meituan && meituan.wechatEmail === 'guoyuan@qq.com', '删微信后美团微信未清: ' + JSON.stringify(meituan))
  // 删邮箱 guoyuan@qq.com
  await clickNav('数据'); await sleep(300); await clickTab('邮箱'); await sleep(250)
  await fillSearch('.identity-toolbar', 'guoyuan'); await clickSearch('.identity-toolbar'); await sleep(300)
  await rowBtn('删除'); await sleep(300)
  expect((await dialogText()).includes('删除邮箱'), '删除邮箱确认文案不对'); await confirmDelete()
  await clickNav('App'); await sleep(350)
  meituan = await appGet('美团'); jd = await appGet('京东')
  expect(meituan && meituan.wechatEmail === '—', '删邮箱后美团邮箱/微信未清: ' + JSON.stringify(meituan))
  expect(jd && jd.wechatEmail === 'independent@163.com', '删 guoyuan 邮箱误伤京东的独立邮箱: ' + JSON.stringify(jd))
  // 删工商银行卡 → 微信支付只绑 1 张（招商）
  await clickNav('数据'); await sleep(300); await clickTab('银行卡'); await sleep(250)
  await fillSearch('.identity-toolbar', '工商'); await clickSearch('.identity-toolbar'); await sleep(300)
  await rowBtn('删除'); await sleep(300)
  expect((await dialogText()).includes('删除银行卡'), '删除银行卡确认文案不对'); await confirmDelete()
  await clickTab('支付方式'); await sleep(300)
  let payRows = await rowTexts()
  let wxpay = payRows.find(r => r.startsWith('微信支付'))
  expect(wxpay && wxpay.includes('绑定银行卡 1 张') && wxpay.includes('招商银行') && !wxpay.includes('工商银行'), '删工商银行卡后微信支付绑卡未更新: ' + wxpay)
  // 删支付宝 → App 美团支付方式清空、统计不再有支付宝
  await fillSearch('.identity-toolbar', '支付宝'); await clickSearch('.identity-toolbar'); await sleep(250)
  await rowBtn('删除'); await sleep(300)
  expect((await dialogText()).includes('删除支付方式'), '删除支付方式确认文案不对: ' + await dialogText()); await confirmDelete()
  await clickNav('App'); await sleep(350)
  meituan = await appGet('美团')
  expect(meituan && meituan.payments === '—', '删支付宝后美团支付方式未清: ' + JSON.stringify(meituan))
  expect(!(await text()).includes('支付宝 1 个'), '删支付宝后统计仍显示支付宝')
  // 删微信支付 → 京东支付方式清空、统计不再有微信支付
  await clickNav('数据'); await sleep(300); await clickTab('支付方式'); await sleep(250)
  await fillSearch('.identity-toolbar', '微信支付'); await clickSearch('.identity-toolbar'); await sleep(250)
  await rowBtn('删除'); await sleep(300); await confirmDelete()
  await clickNav('App'); await sleep(350)
  jd = await appGet('京东')
  expect(jd && jd.payments === '—', '删微信支付后京东支付方式未清: ' + JSON.stringify(jd))
  expect(!(await text()).includes('微信支付 1 个'), '删微信支付后统计仍显示微信支付')
  // 删 App 美团、京东
  for (const nm of ['美团', '京东']) {
    expect(await appAction(nm, '删除'), '找不到 ' + nm + ' 删除按钮'); await sleep(250)
    expect((await dialogText()).includes('删除 App「' + nm + '」'), '删除 ' + nm + ' 确认文案不对'); await confirmDelete()
  }
  expect(!(await appGet('美团')) && !(await appGet('京东')), '删除 App 后仍在列表')
  await showAllApps(); apps = await appRows()
  console.log('[render-check] domestic flow ok, apps left:', apps.length)

  // ---- I. 数据页「其他」标签：基础信息动态字段 / 记忆模板 / 编辑 / 删除 ----
  group('I 其他标签：基础信息动态字段/模板记忆/编辑/删除')
  await clickNav('数据'); await sleep(450)
  await clickTab('其他'); await sleep(400)
  expect((await js("document.querySelector('.identity-toolbar .add-btn')?.innerText.trim()")) === '＋ 新增基础信息', '其他标签新增按钮不是新增基础信息')
  expect((await text()).includes('还没有其他，点右上角新增'), '其他标签空态提示不对')
  await clickSel('.identity-toolbar .add-btn'); await sleep(350)
  expect((await dialogText()).includes('新增基础信息'), '未打开新增基础信息弹框')
  await clickBtnText('保存'); await sleep(220)
  expect((await dlgErr()).includes('至少填一个字段'), '基础信息空字段未提示')
  const setBasic = (i, idx, val) => js(`(()=>{const el=document.querySelectorAll('.dialog .basic-field-row')[${i}].querySelectorAll('input')[${idx}];const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(el,${JSON.stringify(val)});el.dispatchEvent(new Event('input',{bubbles:true}));return true})()`)
  await setBasic(0, 0, '车牌号'); await setBasic(0, 1, '浙A·12345')
  await clickBtnText('＋ 新增字段'); await sleep(220)
  await setBasic(1, 0, 'ETC'); await setBasic(1, 1, '已开通')
  await clickBtnText('保存'); await sleep(750)
  let brts = await rowTexts()
  expect(brts.length === 1 && brts[0].includes('车牌号') && brts[0].includes('浙A·12345') && brts[0].includes('ETC') && brts[0].includes('已开通'), '基础信息保存后显示不对: ' + JSON.stringify(brts))
  expect((await text()).replace(/\s+/g, '').includes('其他1'), '其他标签计数未变成 1: ' + (await js("[...document.querySelectorAll('.data-tab')].map(e=>e.innerText.replace(/\\s+/g,'')).join('|')")))
  // 再新增：自动带出上次学到的字段名
  await clickSel('.identity-toolbar .add-btn'); await sleep(350)
  const learnedNames = await js("[...document.querySelectorAll('.dialog .basic-field-row')].map(r=>r.querySelectorAll('input')[0].value)")
  expect(learnedNames.includes('车牌号') && learnedNames.includes('ETC'), '新增基础信息未带出已学字段: ' + JSON.stringify(learnedNames))
  await setBasic(0, 1, '浙B·67890'); await clickBtnText('保存'); await sleep(750)
  brts = await rowTexts(); expect(brts.length === 2, '第二条基础信息保存后条数不对: ' + JSON.stringify(brts))
  expect(brts.some(r => r.includes('浙B·67890') && !r.includes('ETC ')), '只填一个字段时不应多加空字段: ' + JSON.stringify(brts))
  // 搜索 / 编辑 / 删除
  await fillSearch('.identity-toolbar', '浙A'); await clickSearch('.identity-toolbar'); await sleep(350)
  brts = await rowTexts(); expect(brts.length === 1 && brts[0].includes('浙A·12345'), '基础信息搜索不对: ' + JSON.stringify(brts))
  expect(await rowBtn('编辑'), '找不到基础信息编辑按钮'); await sleep(350)
  expect((await dialogText()).includes('编辑基础信息'), '编辑基础信息弹框标题不对')
  const preBasic = await js("[...document.querySelectorAll('.dialog .basic-field-row')].map(r=>[r.querySelectorAll('input')[0].value,r.querySelectorAll('input')[1].value])")
  expect(preBasic.some(p => p[0] === '车牌号' && p[1] === '浙A·12345') && preBasic.some(p => p[0] === 'ETC' && p[1] === '已开通'), '基础信息编辑未回填: ' + JSON.stringify(preBasic))
  await setBasic(1, 1, '已注销'); await clickBtnText('保存'); await sleep(750)
  brts = await rowTexts(); expect(brts.length === 1 && brts[0].includes('已注销'), '基础信息编辑后未更新: ' + JSON.stringify(brts))
  await fillSearch('.identity-toolbar', ''); await clickSearch('.identity-toolbar'); await sleep(350)
  let delRow = (await rowTexts()).findIndex(r => r.includes('浙B·67890'))
  expect(delRow >= 0, '找不到浙B基础信息行: ' + JSON.stringify(await rowTexts()))
  await js(`document.querySelectorAll('.basic-table tbody tr.identity-card')[${delRow}].querySelector('button.danger').click()`); await sleep(350)
  expect((await dialogText()).includes('删除基础信息'), '删除基础信息确认文案不对: ' + await dialogText())
  await confirmDelete()
  brts = await rowTexts(); expect(brts.length === 1 && brts[0].includes('浙A·12345') && (await text()).replace(/\s+/g, '').includes('其他1'), '删除基础信息后列表/计数不对: ' + JSON.stringify(brts))

  // ---- J. 设置页（普通模式）：自动锁定 / 修改主密码校验 / 日志 / 更新 / 目录 ----
  group('J 设置页：自动锁定/改密校验/日志/检查更新/目录/取消类操作')
  await clickNav('设置 / 安全'); await sleep(650)
  body = await text()
  for (const m of ['安全', '修改主密码', '自动锁定', '立即锁定', 'Touch ID 解锁', '证件照片默认目录', '示例数据', '备份与导出', '数据与日志目录', '关于', '版本 1.0.0', '未检测到触控 ID 设备（stub）'])
    expect(body.includes(m), '设置页缺「' + m + '」')
  expect((await js("document.querySelector('section .card select')?.value")) === '240', '默认自动锁定不是 240')
  await setV('section .card select', '60'); await sleep(700)
  expect((await js("document.querySelector('section .card select')?.value")) === '60' && (await text()).includes('自动锁定已更新'), '自动锁定修改未生效')
  await setV('section .card select', '240'); await sleep(700)
  expect((await js("document.querySelector('section .card select')?.value")) === '240', '自动锁定改回 240 未生效')
  const touchDis = await js("(()=>{const l=[...document.querySelectorAll('section .card label')].find(l=>l.innerText.includes('Touch ID 解锁'));const i=l&&l.querySelector('input');return i?{disabled:i.disabled,checked:i.checked}:null})()")
  expect(touchDis && touchDis.disabled === true && touchDis.checked === false, '无触控 ID 时开关状态不对: ' + JSON.stringify(touchDis))
  await clickIn('button', '修改主密码'); await sleep(300)
  expect((await dialogText()).includes('修改主密码'), '未打开修改主密码弹框')
  const setPw = async (o, n, n2) => { await setV('.dialog input[placeholder="旧主密码"]', o); await setV('.dialog input[placeholder="新主密码（至少6位）"]', n); await setV('.dialog input[placeholder="再输入一次新主密码"]', n2); await clickBtnText('确认修改'); await sleep(300) }
  await setPw('master-123', 'abcdef', 'abcdeg')
  expect((await dlgErr()).includes('两次输入的新主密码不一致'), '改密两次不一致未提示')
  await setPw('wrong-old', 'abcdef', 'abcdef')
  expect((await dlgErr()).includes('旧主密码不正确'), '改密旧密码错误未提示: ' + await dlgErr())
  await setPw('master-123', '123', '123')
  expect((await dlgErr()).includes('新主密码至少 6 位'), '改密新密码过短未提示: ' + await dlgErr())
  await clickBtnText('取消'); await sleep(250)
  await clickIn('button', '查看日志'); await sleep(300)
  expect((await dialogText()).includes('error.log') && (await dialogText()).includes('（暂无日志）'), '查看日志弹框不对: ' + await dialogText())
  await clickBtnText('关闭'); await sleep(220)
  await clickIn('button', '检查更新'); await sleep(450)
  expect((await text()).includes('暂无发布版本，无法确认是否最新'), '检查更新无发布提示不对')
  expect(await clickIn('button', '打开数据目录'), '找不到打开数据目录按钮'); await sleep(300)
  expect(!(await text()).includes('加载失败') && !(await js("!!document.getElementById('pi-global-error')")), '打开数据目录触发错误')
  expect((await js('document.title')) === 'pi-opened-dir', '打开数据目录未真正调用主进程通道')
  await clickIn('button', '导出加密备份'); await sleep(350)
  await clickIn('button', '导入备份恢复'); await sleep(320)
  expect((await dialogText()).includes('导入备份将覆盖当前全部数据'), '未打开导入备份弹框')
  await setV('.dialog input[placeholder="备份主密码"]', 'whatever'); await clickBtnText('确认导入'); await sleep(400)
  expect((await dialogText()).length === 0 && !(await text()).includes('导入失败') && !(await text()).includes('加密备份已导出'), '取消导出/取消导入备份处理不对')

  // ---- H. 证件 / 设置 / 锁定解锁 / 隔离回归 ----
  group('H 锁定解锁/设置文案回归/隔离')
  await clickNav('证件'); await sleep(900); body = await text()
  expect((await js("document.querySelector('.nav.on')?.innerText.trim()")) === '证件', '未切到证件页')
  for (const m of ['身份证', '惠平平', '正面', '反面', '＋ 新增证件']) expect(body.includes(m), '证件页缺「' + m + '」')
  await clickNav('设置 / 安全'); await sleep(450); body = await text()
  for (const m of ['修改主密码', 'Touch ID 解锁', '自动锁定', '清空示例数据', '导出加密备份', '证件照片默认目录']) expect(body.includes(m), '设置页缺「' + m + '」')
  await clickIn('button', '立即锁定'); await sleep(750)
  const lockNow = await js("(()=>{const o=document.querySelector('.lock-overlay');const app=document.querySelector('.app');return {overlay:!!o,appFilter:app?getComputedStyle(app).filter:'',text:o?o.innerText:'',body:document.body.innerText}})()")
  expect(lockNow.overlay && /blur/.test(lockNow.appFilter), '立即锁定无模糊遮罩')
  expect(!lockNow.body.includes('本页数据未解锁或加载失败') && !lockNow.body.includes('郭元信息'), '立即锁定仍露内容/错误文字')
  expect(lockNow.text.includes('输入主密码解锁'), '立即锁定未到解锁画面')
  await js("(()=>{const i=document.querySelector('.lock-overlay input[type=password]');i.focus();document.execCommand('insertText',false,'master-123')})()")
  await js("[...document.querySelectorAll('.lock-overlay button')].find(b=>b.innerText.trim()==='解锁')?.click()"); await sleep(750)
  expect(!(await js("!!document.querySelector('.lock-overlay')")), '解锁成功后遮罩未去掉')
  await clickNav('数据'); await sleep(350); body = await text()
  expect((await js("document.querySelectorAll('.data-tab').length")) === 6 && (await js("!!document.querySelector('.identity-toolbar .add-btn')")), '点数据未回数据页')
  // status 失败隔离
  const win2 = new BrowserWindow({ show: false, width: 1100, height: 760,
    webPreferences: { partition: 'render-check-status-fail-' + Date.now(), preload: stubPreload('status-fail'), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false } })
  await win2.loadFile(INDEX); await sleep(900)
  const body2 = await win2.webContents.executeJavaScript('document.body.innerText')
  for (const m of ['搜索', '状态模块加载失败', '重试']) expect(body2.includes(m), 'status失败隔离缺「' + m + '」')
  win2.destroy()
  const typeLockPw = (w, val, click) => w.webContents.executeJavaScript(`(()=>{const i=document.querySelector('.lock-overlay input[type=password]');if(!i)return false;const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(i,${JSON.stringify(val)});i.dispatchEvent(new Event('input',{bubbles:true}));${click ? "[...document.querySelectorAll('.lock-overlay button')].find(b=>b.innerText.trim()==='解锁')?.click()" : ''};return true})()`)
  // 已开启 Touch ID：自动弹指纹，失败1-2次可重试，满3次出主密码
  const win3 = new BrowserWindow({ show: false, width: 1100, height: 760,
    webPreferences: { partition: 'render-check-locked-touch-' + Date.now(), preload: stubPreload('locked-touch'), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false } })
  await win3.loadFile(INDEX); await sleep(1200)
  const lockState3 = () => win3.webContents.executeJavaScript(`(()=>{const o=document.querySelector('.lock-overlay');const app=document.querySelector('.app');
    return { overlay: !!o, backdrop: o ? getComputedStyle(o).backdropFilter : '', appFilter: app ? getComputedStyle(app).filter : '',
      pwInputs: o ? o.querySelectorAll('input[type=password]').length : -1, text: o ? o.innerText : '' }})()`)
  let ls = await lockState3()
  expect(ls.overlay && /blur/.test(ls.backdrop) && /blur/.test(ls.appFilter), '锁定无模糊遮罩')
  expect(ls.text.includes('按指纹解锁') && ls.text.includes('失败 1 次') && !ls.text.includes('郭元信息'), '指纹锁定页不对: ' + ls.text)
  expect(ls.pwInputs === 0, '指纹失败1次就出现主密码框')
  for (const n of [2, 3]) {
    await win3.webContents.executeJavaScript("[...document.querySelectorAll('.lock-overlay button')].find(b=>b.innerText.includes('按指纹重试'))?.click()"); await sleep(600)
    ls = await lockState3()
    if (n === 2) expect(ls.pwInputs === 0, '指纹失败2次就出现主密码框')
    if (n === 3) expect(ls.pwInputs === 1 && ls.text.includes('输入主密码解锁'), '指纹失败3次未显示主密码')
  }
  // 指纹满 3 次后主密码框：先输错再输对
  expect(await typeLockPw(win3, 'wrong-pw', true), '指纹页没有主密码输入框'); await sleep(500)
  ls = await lockState3()
  expect(ls.overlay && ls.text.includes('主密码不正确'), '指纹3次后主密码错误未提示: ' + ls.text)
  await typeLockPw(win3, 'master-123', true); await sleep(950)
  ls = await lockState3()
  expect(!ls.overlay, '指纹3次后主密码正确仍未解锁')
  win3.destroy()
  const win4 = new BrowserWindow({ show: false, width: 1100, height: 760,
    webPreferences: { partition: 'render-check-locked-pw-' + Date.now(), preload: stubPreload('locked-password'), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false } })
  await win4.loadFile(INDEX); await sleep(1000)
  const ls4 = await win4.webContents.executeJavaScript("(()=>{const o=document.querySelector('.lock-overlay');return {overlay:!!o,pw:o?o.querySelectorAll('input[type=password]').length:-1,text:o?o.innerText:''}})()")
  expect(ls4.overlay && ls4.pw === 1 && ls4.text.includes('输入主密码解锁') && !ls4.text.includes('按指纹解锁') && !ls4.text.includes('郭元信息'), '未开启 Touch ID 锁定页不对 ' + JSON.stringify(ls4))
  await typeLockPw(win4, 'wrong-pw', true); await sleep(500)
  const ls4b = await win4.webContents.executeJavaScript("(()=>{const o=document.querySelector('.lock-overlay');return {overlay:!!o,text:o?o.innerText:''}})()")
  expect(ls4b.overlay && ls4b.text.includes('主密码不正确'), '未开启指纹时主密码错误未提示: ' + JSON.stringify(ls4b))
  await typeLockPw(win4, 'master-123', true); await sleep(950)
  const ls4c = await win4.webContents.executeJavaScript("(()=>{const o=document.querySelector('.lock-overlay');return {overlay:!!o,tabs:document.querySelectorAll('.data-tab').length}})()")
  expect(!ls4c.overlay && ls4c.tabs === 6, '主密码正确后未进入数据页: ' + JSON.stringify(ls4c))
  win4.destroy()

  // ---- K. 设置页全能力（Touch ID 可开关 / 照片目录可选可恢复 / 导出导入备份 / 日志 / 更新三态 / 改密成功）----
  group('K 设置页全能力：Touch ID/照片目录/导出导入备份/日志/更新三态/改密')
  const kw = await openWin('settings-ok', 1100)
  const K = makeApi(kw)
  await K.clickNav('设置 / 安全'); await sleep(650)
  let kb = await K.text()
  const touchBox = () => K.js("(()=>{const l=[...document.querySelectorAll('section .card label')].find(l=>l.innerText.includes('Touch ID 解锁'));const i=l&&l.querySelector('input');return i?{disabled:i.disabled,checked:i.checked,text:l.innerText.replace(/\\s+/g,' ').trim()}:null})()")
  let tb = await touchBox()
  expect(tb && !tb.disabled && !tb.checked && tb.text.includes('未开启'), 'Touch ID 可开启时初始状态不对: ' + JSON.stringify(tb))
  await K.js("[...document.querySelectorAll('section .card label')].find(l=>l.innerText.includes('Touch ID 解锁')).querySelector('input').click()"); await sleep(350)
  expect((await K.dlg()).includes('开启 Touch ID 解锁'), '点 Touch ID 开关未弹验证弹框: ' + await K.dlg())
  await K.setV('.dialog input[placeholder="主密码"]', 'wrong-pw'); await K.clickBtn('验证并开启'); await sleep(300)
  expect((await K.dlgErr()).includes('主密码不正确，未开启'), 'Touch ID 开启主密码错误未提示: ' + await K.dlgErr())
  await K.setV('.dialog input[placeholder="主密码"]', 'master-123'); await K.clickBtn('验证并开启'); await sleep(450)
  tb = await touchBox()
  expect((await K.dlg()).length === 0 && tb.checked === true && tb.text.includes('已开启') && (await K.text()).includes('Touch ID 解锁已开启'), 'Touch ID 开启后状态不对: ' + JSON.stringify(tb))
  await K.js("[...document.querySelectorAll('section .card label')].find(l=>l.innerText.includes('Touch ID 解锁')).querySelector('input').click()"); await sleep(450)
  tb = await touchBox()
  expect(tb.checked === false && tb.text.includes('未开启') && (await K.text()).includes('Touch ID 解锁已关闭'), 'Touch ID 关闭后状态不对: ' + JSON.stringify(tb))
  // 证件照片默认目录
  await K.clickIn('button', '修改默认目录'); await sleep(500)
  kb = await K.text()
  expect(kb.includes('证件照片默认目录已改：/tmp/Downloads/证件照') && kb.includes('当前：/tmp/Downloads/证件照') && kb.includes('恢复为下载目录'), '修改证件照片默认目录未生效: ' + kb.slice(0, 400))
  await K.clickIn('button', '恢复为下载目录'); await sleep(550)
  kb = await K.text()
  expect(kb.includes('证件照片默认目录已恢复为下载目录') && kb.includes('当前：/tmp/Downloads') && !(await K.js("[...document.querySelectorAll('section button')].some(b=>b.innerText.trim()==='恢复为下载目录')")), '恢复默认目录未生效: ' + kb.slice(0, 400))
  // 查看日志（有内容）
  await K.clickIn('button', '查看日志'); await sleep(300)
  expect((await K.dlg()).includes('render-check 假日志行') && (await K.dlg()).includes('error.log'), '查看日志弹框未显示日志内容: ' + await K.dlg())
  await K.clickBtn('关闭'); await sleep(220)
  // 导出备份
  await K.clickIn('button', '导出加密备份'); await sleep(400)
  expect((await K.text()).includes('加密备份已导出：/tmp/PersonalInfo/备份/backup.enc'), '导出备份提示不对')
  // 修改主密码成功（旧 master-123 → 新 master-789）
  await K.clickIn('button', '修改主密码'); await sleep(300)
  await K.setV('.dialog input[placeholder="旧主密码"]', 'master-123'); await K.setV('.dialog input[placeholder="新主密码（至少6位）"]', 'master-789'); await K.setV('.dialog input[placeholder="再输入一次新主密码"]', 'master-789')
  await K.clickBtn('确认修改'); await sleep(450)
  expect((await K.dlg()).length === 0 && (await K.text()).includes('主密码已修改'), '修改主密码成功提示不对')
  // 检查更新三态
  await K.clickIn('button', '检查更新'); await sleep(400)
  expect((await K.text()).includes('暂无发布版本，无法确认是否最新'), '检查更新无发布提示不对')
  await K.clickIn('button', '检查更新'); await sleep(400)
  expect((await K.text()).includes('有新版本 9.9.9，请到 GitHub 下载'), '检查更新有新版本提示不对')
  await K.clickIn('button', '检查更新'); await sleep(400)
  expect((await K.text()).includes('已是最新版本（1.0.0）'), '检查更新已是最新提示不对')
  // 导入备份恢复：错密码提示；对密码覆盖全部数据
  await K.clickIn('button', '导入备份恢复'); await sleep(320)
  await K.setV('.dialog input[placeholder="备份主密码"]', 'bad-pw'); await K.clickBtn('确认导入'); await sleep(380)
  expect((await K.dlgErr()).includes('导入失败：备份密码不正确或文件损坏') && (await K.dlg()).includes('导入备份将覆盖当前全部数据'), '导入备份错误密码提示不对: ' + await K.dlgErr())
  await K.setV('.dialog input[placeholder="备份主密码"]', 'backup-pw'); await K.clickBtn('确认导入'); await sleep(650)
  kb = await K.text()
  expect((await K.dlg()).length === 0 && kb.includes('备份已恢复'), '导入备份成功提示不对')
  await K.clickNav('App'); await sleep(550)
  const impApps = await K.js("[...document.querySelectorAll('.app-table tbody tr.app-row')].map(r=>r.innerText.replace(/\\s+/g,' ').trim())")
  expect(impApps.length === 1 && impApps[0].includes('导入恢复App') && (await K.text()).includes('共 1 个 App'), '导入备份后数据未整体替换: ' + JSON.stringify(impApps))
  await K.clickNav('数据'); await sleep(550)
  const impTabs = await K.js("[...document.querySelectorAll('.data-tab')].map(e=>e.innerText.replace(/\\s+/g,''))")
  expect(impTabs.join('|') === '手机号0|微信0|邮箱0|银行卡0|支付方式0|其他0', '导入备份后数据页计数不对: ' + JSON.stringify(impTabs))
  kw.destroy()

  // ---- L. 空库（没有任何数据）各页空态 + 空库可新增 ----
  group('L 空库：数据/App/证件/设置 空态与新增')
  const ew = await openWin('empty', 1000)
  const E = makeApi(ew)
  const etabs = await E.js("[...document.querySelectorAll('.data-tab')].map(e=>e.innerText.replace(/\\s+/g,''))")
  expect(etabs.join('|') === '手机号0|微信0|邮箱0|银行卡0|支付方式0|其他0', '空库数据页标签计数不对: ' + JSON.stringify(etabs))
  expect((await E.text()).includes('还没有手机号，点右上角新增'), '空库手机号空态提示不对')
  await E.clickSel('.identity-toolbar .add-btn'); await sleep(320)
  await E.setV('.phone-label', '13600136000'); await E.clickBtn('保存手机号'); await sleep(700)
  expect((await E.js("document.querySelectorAll('.basic-table tbody tr.identity-card').length")) === 1 && (await E.text()).includes('13600136000'), '空库新增手机号失败')
  await E.clickNav('App'); await sleep(500)
  let et = await E.text()
  expect(et.includes('还没有 App，点右上角「＋ 新增 App」') && et.includes('共 0 个 App') && et.includes('第 1 / 1 页（每页10条，共0条）'), '空库 App 页空态不对: ' + et.slice(0, 300))
  await E.clickNav('证件'); await sleep(900)
  et = await E.text()
  expect(et.includes('还没有证件或没有匹配结果') && et.includes('共 0 件'), '空库证件页空态不对')
  await E.clickNav('设置 / 安全'); await sleep(500)
  expect((await E.text()).includes('备份与导出'), '空库设置页不可用')
  ew.destroy()

  // ---- M. 首次使用：设置主密码 ----
  group('M 首次设置主密码：校验/成功后进入空库')
  const sw = await openWin('setup', 1100)
  const S = makeApi(sw)
  const setupState = () => S.js("(()=>{const o=document.querySelector('.lock-overlay');return {overlay:!!o,pw:o?o.querySelectorAll('input[type=password]').length:-1,text:o?o.innerText:''}})()")
  let st = await setupState()
  expect(st.overlay && st.text.includes('首次使用：设置主密码') && st.text.includes('设置并进入') && st.pw === 2, '首次设置页不对: ' + JSON.stringify(st))
  const submitSetup = (a, b) => S.js(`(()=>{const ins=document.querySelectorAll('.lock-overlay input[type=password]');const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(ins[0],${JSON.stringify(a)});ins[0].dispatchEvent(new Event('input',{bubbles:true}));setter.call(ins[1],${JSON.stringify(b)});ins[1].dispatchEvent(new Event('input',{bubbles:true}));[...document.querySelectorAll('.lock-overlay button')].find(x=>x.innerText.trim()==='设置并进入').click()})()`)
  await submitSetup('123', '123'); await sleep(400)
  st = await setupState()
  expect(st.overlay && st.text.includes('主密码至少 6 位'), '首次设置短密码未提示: ' + st.text)
  await submitSetup('abc123', 'abc124'); await sleep(400)
  st = await setupState()
  expect(st.overlay && st.text.includes('两次输入的主密码不一致'), '首次设置两次不一致未提示: ' + st.text)
  await submitSetup('abc123', 'abc123'); await sleep(1000)
  const settled = await S.js("(()=>{const o=document.querySelector('.lock-overlay');return {overlay:!!o,tabs:[...document.querySelectorAll('.data-tab')].map(e=>e.innerText.replace(/\\s+/g,''))}})()")
  expect(!settled.overlay && settled.tabs.join('|') === '手机号0|微信0|邮箱0|银行卡0|支付方式0|其他0', '设置主密码后未进入空库数据页: ' + JSON.stringify(settled))
  sw.destroy()

  // ---- N. 保存失败提示：主进程拒绝保存时弹框保留错误、不改数据 ----
  group('N 保存失败：错误显示在弹框且数据不变')
  const fw = await openWin('save-fail', 1000)
  const F = makeApi(fw)
  const rowsBefore = await F.js("document.querySelectorAll('.basic-table tbody tr.identity-card').length")
  await F.clickSel('.identity-toolbar .add-btn'); await sleep(320)
  await F.setV('.phone-label', '13900139000'); await F.clickBtn('保存手机号'); await sleep(500)
  expect((await F.dlgErr()).includes('数据校验失败：模拟主进程拒绝保存'), '保存失败错误未显示在弹框: ' + await F.dlgErr())
  expect((await F.dlg()).includes('新增手机号'), '保存失败后弹框被关闭')
  await F.clickBtn('取消'); await sleep(320)
  const rowsAfter = await F.js("document.querySelectorAll('.basic-table tbody tr.identity-card').length")
  expect(rowsAfter === rowsBefore && !(await F.text()).includes('13900139000'), '保存失败后数据被改了')
  fw.destroy()

  // ---- O. 已开启指纹：锁定后自动指纹解锁成功 ----
  group('O 指纹自动解锁成功')
  const ow = await openWin('locked-touch-ok', 1800)
  const os = await ow.webContents.executeJavaScript("(()=>{const o=document.querySelector('.lock-overlay');return {overlay:!!o,tabs:document.querySelectorAll('.data-tab').length}})()")
  expect(!os.overlay && os.tabs === 6, '指纹解锁成功后未进入数据页: ' + JSON.stringify(os))
  ow.destroy()

  // ---- P. 清空示例数据：只删带示例标记的种子假数据，自建数据保留 ----
  group('P 清空示例数据：只删示例、保留自建数据')
  const pw = await openWin('normal', 1000)
  const P = makeApi(pw)
  await P.clickSel('.identity-toolbar .add-btn'); await sleep(320)
  await P.setV('.phone-label', '13600136001'); await P.clickBtn('保存手机号'); await sleep(750)
  await P.clickNav('App'); await sleep(500)
  const beforeClear = Number(((await P.text()).match(/共 (\d+) 个 App/) || [])[1] || 0)
  expect(beforeClear > 10, '清空前 App 总数不对: ' + beforeClear)
  await P.clickNav('设置 / 安全'); await sleep(500)
  await P.clickIn('button', '清空示例数据'); await sleep(300)
  expect((await P.dlg()).includes('清空示例数据？只删除带示例标记的假账号、身份、证件和支付工具'), '清空示例数据确认文案不对: ' + await P.dlg())
  await P.clickBtn('取消'); await sleep(300)
  await P.clickNav('App'); await sleep(450)
  expect(((await P.text()).match(/共 (\d+) 个 App/) || [])[1] === String(beforeClear), '取消清空示例后数据被改了')
  await P.clickNav('设置 / 安全'); await sleep(450)
  await P.clickIn('button', '清空示例数据'); await sleep(300)
  await P.clickBtn('确认清空示例'); await sleep(1000)
  const clearMsg = await P.text()
  expect(/示例数据已清空（账号\d+、身份\d+、证件\d+）/.test(clearMsg), '清空示例后提示不对: ' + clearMsg.slice(0, 300))
  await P.clickNav('App'); await sleep(500)
  const ptxt = await P.text()
  expect(ptxt.includes('共 0 个 App') && ptxt.includes('还没有 App，点右上角「＋ 新增 App」'), '清空示例后 App 未清空: ' + ptxt.slice(0, 260))
  await P.clickNav('数据'); await sleep(500)
  const ptabs = await P.js("[...document.querySelectorAll('.data-tab')].map(e=>e.innerText.replace(/\\s+/g,''))")
  expect(ptabs.join('|') === '手机号1|微信0|邮箱0|银行卡0|支付方式0|其他0', '清空示例后数据页计数不对（自建手机号应保留）: ' + JSON.stringify(ptabs))
  const prows = await P.js("[...document.querySelectorAll('.basic-table tbody tr.identity-card')].map(r=>r.innerText.replace(/\\s+/g,' ').trim())")
  expect(prows.length === 1 && prows[0].includes('13600136001') && !prows[0].includes('138****0000'), '清空示例后自建手机号丢失或示例残留: ' + JSON.stringify(prows))
  await P.clickNav('证件'); await sleep(900)
  expect((await P.text()).includes('共 0 件'), '清空示例后证件未清空')
  pw.destroy()

  // ---- Q. 载入假数据：设置页一键写入 15 个国内 App 及持有物，界面可看，清空只删假数据 ----
  group('Q 载入假数据：15 个国内 App + 持有物 + 5 份证件可看可查，清空干净')
  const qw = await openWin('normal', 1000)
  const Q = makeApi(qw)
  await Q.clickNav('设置 / 安全'); await sleep(500)
  await Q.clickIn('button', '载入假数据'); await sleep(300)
  expect((await Q.dlg()).includes('写入 15 个国内常用 App') && (await Q.dlg()).includes('5 份证件（身份证/护照/驾照/学生证/学历证）') && (await Q.dlg()).includes('确认载入假数据'), '载入假数据确认文案不对: ' + await Q.dlg())
  await Q.clickBtn('取消'); await sleep(300)
  await Q.clickNav('App'); await sleep(450)
  expect(!(await Q.text()).includes('共 15 个 App'), '取消载入假数据后数据被改了')
  await Q.clickNav('设置 / 安全'); await sleep(450)
  await Q.clickIn('button', '载入假数据'); await sleep(300)
  expect(await Q.clickBtn('确认载入假数据'), '找不到确认载入假数据按钮'); await sleep(1100)
  const demoTxt = await Q.text()
  expect(demoTxt.includes('共 15 个 App；微信支付 13 个 · 支付宝 13 个 · 银行卡 6 个'), '载入假数据后 App 统计不对: ' + demoTxt.slice(0, 420))
  const demoPager1 = await Q.js("document.querySelector('.pager')?.innerText.replace(/\\s+/g,' ') || ''")
  expect(demoPager1.includes('第 1 / 2 页（每页10条，共15条）'), '载入假数据后分页不对: ' + demoPager1)
  const demoRows = await Q.js("[...document.querySelectorAll('.app-table tbody tr.app-row')].map(r=>({name:r.querySelector('.app-name')?.innerText||'',phone:r.querySelector('.app-phone')?.innerText||'',we:r.querySelector('.app-wechat-email')?.innerText||'',pay:r.querySelector('.app-payments')?.innerText||''}))")
  expect(demoRows.length === 10, '假数据第一页应 10 条: ' + demoRows.length)
  const dMeituan = demoRows.find(r => r.name === '美团')
  expect(dMeituan && dMeituan.phone === '13800138000（主号）' && dMeituan.we === 'wx_guoyuan_main' && dMeituan.pay === '微信支付、支付宝', '美团假数据行不对: ' + JSON.stringify(dMeituan))
  const dJd = demoRows.find(r => r.name === '京东')
  expect(dJd && dJd.phone === '13800138000（主号）' && dJd.we === 'guoyuan@163.com' && dJd.pay === '微信支付、银行卡快捷支付', '京东假数据行不对: ' + JSON.stringify(dJd))
  await Q.clickIn('.pager button', '下一页'); await sleep(450)
  const demoRows2 = await Q.js("document.querySelectorAll('.app-table tbody tr.app-row').length")
  expect(demoRows2 === 5, '假数据第二页应 5 条: ' + demoRows2)
  await Q.clickNav('数据'); await sleep(500)
  const demoTabs = await Q.js("[...document.querySelectorAll('.data-tab')].map(e=>e.innerText.replace(/\\s+/g,''))")
  expect(demoTabs.join('|') === '手机号3|微信2|邮箱2|银行卡3|支付方式3|其他0', '载入假数据后数据页计数不对: ' + JSON.stringify(demoTabs))
  await Q.js("(()=>{const el=[...document.querySelectorAll('.data-tab')].find(e=>e.innerText.includes('微信'));if(el)el.click();return !!el})()"); await sleep(400)
  const demoWx = await Q.js("[...document.querySelectorAll('.basic-table tbody tr.identity-card')].map(r=>r.innerText.replace(/\\s+/g,' ').trim())")
  expect(demoWx.length === 2 && demoWx.some(t => t.includes('wx_guoyuan_main') && t.includes('注册手机号 13800138000（主号）')), '微信假数据行不对: ' + JSON.stringify(demoWx))
  // 证件页：5 份演示证件（身份证/护照/驾照/学生证/学历证）+ 默认证件分类
  await Q.clickNav('证件'); await sleep(1000)
  const demoDocs = await Q.js("[...document.querySelectorAll('.data-table tbody tr')].filter(r=>!r.querySelector('.empty-cell')).map(r=>r.innerText.replace(/\\s+/g,' ').trim())")
  expect(demoDocs.length === 5 && ['身份证', '护照', '驾照', '学生证', '学历证'].every(t => demoDocs.some(r => r.includes(t))), '载入假数据后证件列表不对: ' + JSON.stringify(demoDocs))
  expect(demoDocs.some(r => r.includes('身份证') && r.includes('正面') && r.includes('反面')), '身份证正反面显示不对: ' + JSON.stringify(demoDocs[0]))
  const demoThumbs = await Q.js("document.querySelectorAll('.data-table tbody tr img.doc-thumb').length")
  expect(demoThumbs === 9, '假证件缩略图数量不对(应 2+1+2+2+2=9): ' + demoThumbs)
  const demoDocOpts = await Q.js("[...document.querySelectorAll('.list-toolbar select option')].map(o=>o.innerText.trim())")
  expect(['身份证', '护照', '驾照', '学生证', '学历证'].every(t => demoDocOpts.includes(t)), '证件分类下拉缺类型: ' + JSON.stringify(demoDocOpts))
  // 清空示例：假数据全删干净（旧种子也一并被替换掉了）
  await Q.clickNav('设置 / 安全'); await sleep(450)
  await Q.clickIn('button', '清空示例数据'); await sleep(300)
  expect(await Q.clickBtn('确认清空示例'), '找不到确认清空示例按钮'); await sleep(1000)
  expect(/示例数据已清空（账号15、身份13、证件5）/.test(await Q.text()), '清空假数据提示不对: ' + (await Q.text()).slice(0, 300))
  await Q.clickNav('证件'); await sleep(900)
  expect((await Q.text()).includes('共 0 件'), '清空假数据后证件未清空')
  const demoDocOpts2 = await Q.js("[...document.querySelectorAll('.list-toolbar select option')].map(o=>o.innerText.trim())")
  expect(['身份证', '护照', '驾照', '学生证', '学历证'].every(t => demoDocOpts2.includes(t)), '清空后证件分类下拉未保留默认类型: ' + JSON.stringify(demoDocOpts2))
  await Q.clickNav('App'); await sleep(450)
  expect((await Q.text()).includes('共 0 个 App'), '清空假数据后 App 未清空')
  await Q.clickNav('数据'); await sleep(450)
  const demoTabs2 = await Q.js("[...document.querySelectorAll('.data-tab')].map(e=>e.innerText.replace(/\\s+/g,''))")
  expect(demoTabs2.join('|') === '手机号0|微信0|邮箱0|银行卡0|支付方式0|其他0', '清空假数据后数据页计数不对: ' + JSON.stringify(demoTabs2))
  qw.destroy()

  // ---- S. 批量导入 App（CSV）：空库 → 批量导入 → 下载模板 → 选文件预览 → 确认导入 → 列表/统计/自动补建 ----
  group('S 批量导入 App（CSV）：模板/选文件/预览/确认导入/自动补建/跳过重复')
  const iw = await openWin('import-csv', 1100)
  const IW = makeApi(iw)
  await IW.clickNav('App'); await sleep(450)
  expect(await IW.clickIn('.app-toolbar button', '批量导入'), 'App 页找不到「批量导入」按钮'); await sleep(300)
  let sdlg = await IW.dlg()
  for (const m of ['批量导入 App', '下载 CSV 模板', '选择 CSV 文件', 'App名称'])
    expect(sdlg.includes(m), '批量导入弹框缺「' + m + '」: ' + sdlg.slice(0, 160))
  expect(await IW.clickBtn('下载 CSV 模板'), '找不到下载 CSV 模板按钮'); await sleep(350)
  expect((await IW.dlg()).includes('模板已保存'), '下载模板后无保存提示: ' + await IW.dlg())
  expect(await IW.clickBtn('选择 CSV 文件'), '找不到选择 CSV 文件按钮'); await sleep(500)
  sdlg = await IW.dlg()
  expect(sdlg.includes('测试导入.csv') && sdlg.includes('共 4 行，可新增 3 个 App；跳过 1 行'), '导入预览文案不对: ' + sdlg.slice(0, 400))
  expect(sdlg.includes('自动新建手机号：13800138000') && sdlg.includes('自动新建微信：my_wx') && sdlg.includes('自动新建邮箱：qq@qq.com') && sdlg.includes('自动新建支付方式：微信支付、支付宝、Apple Pay'), '自动补建预览不对: ' + sdlg.slice(0, 500))
  expect(sdlg.includes('第 5 行「快手」：已存在同名 App'), '重复行跳过原因不对: ' + sdlg.slice(0, 600))
  expect(await IW.clickBtn('确认导入'), '找不到确认导入按钮'); await sleep(900)
  const sTxt = await IW.text()
  expect(sTxt.includes('已导入 3 个 App，自动新建 手机号 1 个、微信 1 个、邮箱 1 个、支付方式 3 个，跳过 1 行'), '导入结果提示不对: ' + sTxt.slice(0, 300))
  const sRows = await IW.js("[...document.querySelectorAll('.app-table tbody tr.app-row')].map(r=>({name:r.querySelector('.app-name')?.innerText.trim()||'',phone:r.querySelector('.app-phone')?.innerText.trim()||'',we:r.querySelector('.app-wechat-email')?.innerText.trim()||'',pay:r.querySelector('.app-payments')?.innerText.trim()||''}))")
  expect(sRows.length === 3 && sRows.some(r => r.name === '快手') && sRows.some(r => r.name === '腾讯视频') && sRows.some(r => r.name === '哔哩哔哩2'), '导入后 App 列表不对: ' + JSON.stringify(sRows))
  const sKs = sRows.find(r => r.name === '快手'), sTen = sRows.find(r => r.name === '腾讯视频'), sBili = sRows.find(r => r.name === '哔哩哔哩2')
  expect(sKs && sKs.phone === '13800138000' && sKs.we === 'my_wx' && sKs.pay === '微信支付、支付宝', '快手导入行不对: ' + JSON.stringify(sKs))
  expect(sTen && sTen.we === 'qq@qq.com' && sTen.pay === 'Apple Pay', '腾讯视频导入行不对: ' + JSON.stringify(sTen))
  expect(sBili && sBili.we === 'my_wx / qq@qq.com' && sBili.pay === '微信支付', '哔哩哔哩2导入行不对: ' + JSON.stringify(sBili))
  await IW.clickNav('数据'); await sleep(500)
  const sTabs = await IW.js("[...document.querySelectorAll('.data-tab')].map(e=>e.innerText.replace(/\\s+/g,''))")
  expect(sTabs.join('|') === '手机号1|微信1|邮箱1|银行卡0|支付方式3|其他0', '导入后数据页计数不对: ' + JSON.stringify(sTabs))
  iw.destroy()

  // ---- R. 解锁后自动写入假数据：demo.pending 标记 → 直接改真实库，无需手动点「载入假数据」 ----
  group('R 解锁后自动写入假数据：demo.pending 标记 → 自动落库并跳到 App 页，不重复写入')
  const rw = await openWin('demo-auto', 1500)
  const R = makeApi(rw)
  const autoNav = await R.js("document.querySelector('.nav.on')?.innerText.trim() || ''")
  expect(autoNav === 'App', '自动写入假数据后没有跳到 App 页，实际: ' + autoNav)
  const autoTxt = await R.text()
  expect(autoTxt.includes('共 15 个 App；微信支付 13 个 · 支付宝 13 个 · 银行卡 6 个'), '自动写入假数据后 App 统计不对: ' + autoTxt.slice(0, 420))
  const autoRows = await R.js("[...document.querySelectorAll('.app-table tbody tr.app-row')].map(r=>r.querySelector('.app-name')?.innerText||'')")
  expect(autoRows.length === 10 && autoRows.includes('美团') && autoRows.includes('微信') && autoRows.includes('支付宝'), '自动写入假数据第一页不对: ' + JSON.stringify(autoRows))
  await R.clickNav('数据'); await sleep(450)
  const autoTabs = await R.js("[...document.querySelectorAll('.data-tab')].map(e=>e.innerText.replace(/\\s+/g,''))")
  expect(autoTabs.join('|') === '手机号3|微信2|邮箱2|银行卡3|支付方式3|其他0', '自动写入假数据后数据页计数不对: ' + JSON.stringify(autoTabs))
  await R.clickNav('证件'); await sleep(900)
  expect((await R.text()).includes('共 5 件'), '自动写入假数据后证件数不对: ' + (await R.text()).slice(0, 200))
  // 消费标记后再保存/切页不重复叠加（仍 15 个 App）
  await R.clickNav('App'); await sleep(450)
  expect((await R.text()).includes('共 15 个 App') && !(await R.text()).includes('共 30 个 App'), '自动写入假数据重复叠加')
  rw.destroy()

  // ---- T. 四套外观主题：设置页点选 → <html data-theme> 整页联动（页面底/侧栏/文字/选中态/主色）→ 保存后回读 ----
  group('T 四套主题：设置页切换 · 整页联动（底/侧栏/文字/选中态/主色）')
  await clickNav('设置 / 安全'); await sleep(500)
  const themeExpect = {
    indigo: { appBg: 'rgb(255, 255, 255)', side: 'rgb(249, 249, 251)', text: 'rgb(28, 32, 36)', primary: '#3e63dd', on: 'rgb(255, 255, 255)', onText: 'rgb(62, 99, 221)', onIco: 'rgb(62, 99, 221)' },
    cal: { appBg: 'rgb(255, 255, 255)', side: 'rgb(244, 245, 247)', text: 'rgb(7, 13, 14)', primary: '#111c27', on: 'rgb(17, 28, 39)', onText: 'rgb(255, 255, 255)', onIco: 'rgb(255, 255, 255)' },
    violet: { appBg: 'rgb(252, 251, 249)', side: 'rgb(244, 241, 236)', text: 'rgb(33, 32, 28)', primary: '#6e56cf', on: 'rgb(255, 255, 255)', onText: 'rgb(110, 86, 207)', onIco: 'rgb(110, 86, 207)' },
    teal: { appBg: 'rgb(247, 251, 250)', side: 'rgb(227, 243, 239)', text: 'rgb(13, 61, 56)', primary: '#0e8572', on: 'rgb(255, 255, 255)', onText: 'rgb(14, 133, 114)', onIco: 'rgb(14, 133, 114)' },
  }
  const themeOpts = await js("[...document.querySelectorAll('.theme-opt')].map(b=>b.dataset.themeId)")
  expect(JSON.stringify(themeOpts) === JSON.stringify(['indigo', 'cal', 'violet', 'teal']), '设置页主题卡片不是四套: ' + JSON.stringify(themeOpts))
  for (const [tid, exp] of Object.entries(themeExpect)) {
    await js(`document.querySelector('.theme-opt[data-theme-id="${tid}"]').click()`); await sleep(450)
    const got = await js("(()=>{const cs=e=>getComputedStyle(e);const app=document.querySelector('.app'),side=document.querySelector('.side'),nav=document.querySelector('.nav.on'),ico=document.querySelector('.nav.on .nav-ico'),opt=document.querySelector('.theme-opt.on'),card=document.querySelector('.theme-card');return {attr:document.documentElement.dataset.theme,appBg:cs(app).backgroundColor,side:cs(side).backgroundColor,text:cs(document.body).color,primary:cs(document.documentElement).getPropertyValue('--primary').trim(),onBg:cs(nav).backgroundColor,onText:cs(nav).color,onIco:cs(ico).color,active:opt?opt.dataset.themeId:'',cardBg:cs(card).backgroundColor}})()")
    expect(got.attr === tid, '主题 ' + tid + ' 未写入 html[data-theme]: ' + JSON.stringify(got))
    expect(got.appBg === exp.appBg, '主题 ' + tid + ' 页面底色不对: ' + got.appBg)
    expect(got.side === exp.side, '主题 ' + tid + ' 侧栏底色不对: ' + got.side)
    expect(got.text === exp.text, '主题 ' + tid + ' 文字色不对: ' + got.text)
    expect(String(got.primary).toLowerCase() === exp.primary, '主题 ' + tid + ' 主色变量不对: ' + got.primary)
    expect(got.onBg === exp.on && got.onText === exp.onText && got.onIco === exp.onIco, '主题 ' + tid + ' 侧栏选中态不对: ' + JSON.stringify(got))
    expect(got.active === tid, '主题 ' + tid + ' 卡片未标记选中: ' + got.active)
    expect(got.cardBg === 'rgb(255, 255, 255)', '主题 ' + tid + ' 卡片底色不对: ' + got.cardBg)
  }
  // 保存后离开设置页再回来仍生效（applyData 从 settings.theme 回读）；最后切回靛蓝恢复默认
  await clickNav('App'); await sleep(350); await clickNav('设置 / 安全'); await sleep(500)
  expect(await js("document.documentElement.dataset.theme") === 'teal', '切换页面后主题丢失')
  await js("document.querySelector('.theme-opt[data-theme-id=\"indigo\"]').click()"); await sleep(450)
  const backPal = await js("(()=>{const cs=e=>getComputedStyle(e);return {attr:document.documentElement.dataset.theme,bg:cs(document.querySelector('.app')).backgroundColor,on:cs(document.querySelector('.nav.on')).backgroundColor}})()")
  expect(backPal.attr === 'indigo' && backPal.bg === 'rgb(255, 255, 255)' && backPal.on === 'rgb(255, 255, 255)', '切回靛蓝未恢复默认: ' + JSON.stringify(backPal))

  expect(!(await js("!!document.getElementById('pi-global-error')")), '出现全局错误弹框')
  for (const e of consoleErrors) fail('console error: ' + e)
  if (problems.length) finish(1, ['[render-check] FAIL', ...problems.map(p => '  - ' + p)])
  else finish(0, ['[render-check] PASS 全部 ' + groups.length + ' 组功能通过（全部用假数据在隔离内存库里真实点击走完，未写任何截图文件）：', ...groups.map(g => '  ✓ ' + g)])
}).catch(e => finish(2, ['[render-check] FAIL ' + (e && e.message || e), ...consoleErrors.slice(0,8).map(x=>'[console] '+x)]))
