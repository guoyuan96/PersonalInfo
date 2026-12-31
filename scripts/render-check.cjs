// 启动自检/渲染测试：无头 Electron 真加载 renderer-dist，桩 api 返回种子数据（已解锁），
// 覆盖完整 PRD 功能：数据页身份切换/搜索、账号列表搜索/新增/详情/编辑/删除/主身份/解绑、
// 绑定关系增删、银行卡/钱包支付增删与详情、证件页、设置与锁定遮罩、status 失败隔离、无全局错误。
const fs = require('fs'), os = require('os'), path = require('path')
const ROOT = path.join(__dirname, '..')
const INDEX = path.join(ROOT, 'renderer-dist', 'index.html')
if (!process.versions.electron) {
  const { spawnSync } = require('child_process')
  let bin = process.env.ELECTRON_BIN || ''
  if (!bin) { try { bin = require('electron') } catch { bin = '' } }
  if (!bin || typeof bin !== 'string' || !fs.existsSync(bin)) { console.error('[render-check] FAIL 找不到 Electron，先跑 npm install'); process.exit(2) }
  const args = [__filename, '--disable-gpu', '--no-sandbox', '--disable-setuid-sandbox']
  let cmd = bin, cmdArgs = args
  if (process.platform === 'linux' && !process.env.DISPLAY) { cmd = 'xvfb-run'; cmdArgs = ['-a', bin, ...args] }
  const childEnv = { ...process.env }; delete childEnv.ELECTRON_RUN_AS_NODE
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', env: childEnv })
  if (r.error) { console.error('[render-check] FAIL 启动失败：' + r.error.message); process.exit(2) }
  process.exit(r.status === null ? 2 : r.status)
}
const { app, BrowserWindow } = require('electron')
app.disableHardwareAcceleration()
const consoleErrors = []
let finished = false
const finish = (code, lines) => { if (finished) return; finished = true
  for (const l of lines) (code === 0 ? console.log : console.error)(l); app.exit(code) }
setTimeout(() => finish(2, ['[render-check] FAIL 超时60秒']), 60000).unref?.()
function stubPreload(mode = 'normal') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-render-'))
  const file = path.join(dir, 'preload.cjs')
  const seed = JSON.stringify(require(path.join(ROOT, 'vault.cjs')).seedData())
  fs.writeFileSync(file, (`
const { contextBridge } = require('electron')
let data = ${seed}
let touchCalls = 0
const pub = () => { const { passwords, ...rest } = data
  const documents = (data.documents || []).map(d => ({ ...d, photos: (Array.isArray(d.photos) ? d.photos : [d.photos?.front, d.photos?.back]).map(p => p ? { name: p.name, mime: p.mime, size: p.size, has: true } : null) }))
  return { ...rest, documents, hasPassword: Object.fromEntries(data.accounts.map(a => [a.id, true])) } }
contextBridge.exposeInMainWorld('api', {
  status: async () => { const m = ${JSON.stringify('MODE')}; if (m === 'status-fail') throw new Error('status 通道模拟失败');
    const lockedMode = m.startsWith('locked-')
    return ({ ok: true, hasVault: true, unlocked: !lockedMode, version: '1.0.0',
    dataDir: '/tmp/PersonalInfo', logFile: '/tmp/PersonalInfo/logs/error.log', downloadsDir: '/tmp/Downloads',
    touchId: m === 'locked-touch' ? { ok: true, enabled: true, reason: '' } : { ok: false, enabled: false, reason: '未检测到触控 ID 设备（stub）' } }) },
  setup: async () => ({ ok: true, data: pub() }), unlock: async () => ({ ok: true, data: pub() }),
  lock: async () => ({ ok: true }), touchIdEnable: async () => ({ ok: false, error: 'stub' }), touchIdDisable: async () => ({ ok: true }), touchIdUnlock: async () => ({ ok: false, code: 'mismatch', error: '指纹不匹配（stub第' + (++touchCalls) + '次）' }),
  getData: async () => ${JSON.stringify('MODE')}.startsWith('locked-') ? ({ ok: false, error: '已锁定' }) : ({ ok: true, data: pub() }),
  saveData: async (next) => { const oldDocs = data.documents || []; data = { ...next, passwords: {} }; data.documents = (data.documents || []).map(d => { const old = oldDocs.find(x => x.id === d.id); return old ? { ...d, photos: (d.photos || []).map((p, i) => p && !p.data && old.photos?.[i]?.data ? old.photos[i] : p) } : d }); return { ok: true, data: pub() } },
  pickPhoto: async () => ({ ok: false, canceled: true }),
  getPhoto: async (docId, index) => { const doc = (data.documents || []).find(d => d.id === docId); const p = Array.isArray(doc?.photos) ? doc.photos[index] : doc?.photos?.[index === 1 ? 'back' : 'front']
    return p?.data ? { ok: true, dataUrl: 'data:' + p.mime + ';base64,' + p.data } : { ok: false, error: '没有这张照片' } },
  choosePhotoDir: async () => ({ ok: false, canceled: true }),
  setPassword: async () => ({ ok: true, data: pub() }),
  revealPassword: async () => ({ ok: true, password: 'stub-plain-pw' }), onLocked: () => {},
  copyPassword: async () => ({ ok: true }), copyText: async () => ({ ok: true }),
  changePassword: async () => ({ ok: true }), exportBackup: async () => ({ ok: false, canceled: true }),
  importBackup: async () => ({ ok: false, canceled: true }), openDataDir: async () => ({ ok: true }),
  readLog: async () => ({ ok: true, text: '' }),
  checkUpdate: async () => ({ ok: true, status: 'no-release' }),
  clientError: async () => ({ ok: true }),
})`).replaceAll('MODE', mode))
  return file
}
app.whenReady().then(async () => {
  if (!fs.existsSync(INDEX)) return finish(2, ['[render-check] FAIL 缺 renderer-dist，先跑 npm run build'])
  const win = new BrowserWindow({ show: false, width: 980, height: 680,
    webPreferences: { partition: 'render-check-' + Date.now(), preload: stubPreload(), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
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
  const problems = []
  const check = (cond, msg) => { if (!cond) problems.push(msg) }
  const shot = async name => { try { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(ROOT, name), img.toPNG()) } catch (e) { problems.push('截图失败 ' + name + ' ' + e.message) } }
  const clickNav = async t => { await js(`(()=>{const e=[...document.querySelectorAll('.nav')].find(e=>e.innerText.trim()===${JSON.stringify(t)}); if(e) e.click(); return !!e})()`); await sleep(450) }
  const clickBtn = async (scopeSel, label) => { const ok = await js(`(()=>{const root=document.querySelector(${JSON.stringify(scopeSel)})||document; const b=[...root.querySelectorAll('button')].find(e=>e.innerText.trim()===${JSON.stringify(label)}||e.innerText.trim().startsWith(${JSON.stringify(label)})); if(!b) return false; b.click(); return true})()`); await sleep(350); return ok }
  const setInput = async (sel, val) => { const r = await js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return 'missing:'+${JSON.stringify(sel)}; const proto=el.tagName==='SELECT'?HTMLSelectElement.prototype:el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype; const setter=Object.getOwnPropertyDescriptor(proto,'value').set; setter.call(el, ${JSON.stringify(val)}); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); return 'ok'})()`); await sleep(120); return r }

  // 窗口与滚动条
  const winSize = win.getSize()
  const sb = await js(`(()=>{const m=document.querySelector('.main');if(!m)return null;const cs=getComputedStyle(m);return {ox:cs.overflowX,oy:cs.overflowY,vw:m.offsetWidth-m.clientWidth,hh:m.offsetHeight-m.clientHeight}})()`)
  console.log('[render-check] window', winSize.join('x'), 'scrollbar', JSON.stringify(sb))
  check(winSize[0] > 980, '窗口未放大，仍 ' + winSize.join('x'))
  check(sb && sb.ox === 'scroll' && sb.oy === 'scroll', '.main overflow 不是 scroll: ' + JSON.stringify(sb))

  // 侧栏七个入口
  let body = await text()
  const navs = await js("[...document.querySelectorAll('.nav')].map(e=>e.innerText.trim())")
  console.log('[render-check] sidebar', navs.join('/'))
  check(JSON.stringify(navs) === JSON.stringify(['数据', '账号', '绑定关系', '银行卡', '钱包 / 支付', '证件', '设置 / 安全']), '侧栏入口不对: ' + JSON.stringify(navs))

  // 数据页：默认手机号，类型切换按钮，点搜索才生效
  check(body.includes('138****0000（主号）'), '数据页默认未显示手机号身份')
  check(!body.includes('汇丰银行 · 示例支行'), '数据页默认不应显示银行卡')
  const segTexts = await js("[...document.querySelectorAll('.seg-btn')].map(e=>e.innerText.replace(/\\s+/g,' ').trim())")
  console.log('[render-check] seg', JSON.stringify(segTexts))
  for (const t of ['全部', '手机号', '微信', '邮箱', '银行卡', '支付工具']) check(segTexts.some(x => x.startsWith(t)), '数据页缺类型按钮 ' + t)
  const palette = await js("(()=>{const b=getComputedStyle(document.body);const btn=document.querySelector('.btn.pri');return {color:b.color,bg:b.backgroundColor,btnBg:btn?getComputedStyle(btn).backgroundColor:''}})()")
  check(palette.bg === 'rgb(245, 247, 246)' && palette.color === 'rgb(38, 50, 56)', '不是清灰松石风格 ' + JSON.stringify(palette))
  await js("[...document.querySelectorAll('.seg-btn')].find(e=>e.innerText.trim().startsWith('银行卡')).click()"); await sleep(300)
  body = await text()
  check(body.includes('汇丰银行') && !body.includes('138****0000（主号）'), '切到银行卡后身份卡未按类型筛选')
  await js("[...document.querySelectorAll('.seg-btn')].find(e=>e.innerText.trim().startsWith('手机号')).click()"); await sleep(300)
  const cards = () => js("document.querySelectorAll('.identity-card').length")
  const beforeCards = await cards()
  await setInput('.identity-toolbar .search', '不存在的字段xyz')
  check(await cards() === beforeCards, '未点搜索就已筛选身份')
  await clickBtn('.identity-toolbar', '搜索'); await sleep(300)
  check(await cards() === 0, '点搜索后身份未筛选')
  await setInput('.identity-toolbar .search', ''); await clickBtn('.identity-toolbar', '搜索'); await sleep(300)
  check(await cards() === beforeCards, '清空搜索后身份未恢复')
  await shot('screenshot-overview.png')

  // 账号列表：搜索、点击进详情、查看密码、右键菜单
  await clickNav('账号'); body = await text()
  check(body.includes('账号列表') && body.includes('Google / Chrome') && body.includes('Facebook'), '账号列表未渲染种子账号')
  check((await js("document.querySelectorAll('.account-row').length")) === 10, '账号列表每页不是10条')
  check(body.includes('第 1 /'), '账号分页未显示')
  await setInput('.account-toolbar .search', 'ChatGPT'); await clickBtn('.account-toolbar', '搜索'); await sleep(300)
  check((await js("document.querySelectorAll('.account-row').length")) === 1, '账号搜索 ChatGPT 不是1条')
  await js("document.querySelector('.account-row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:120,clientY:120}))"); await sleep(200)
  check(await js("!!document.querySelector('.context-menu')"), '账号行右键菜单未出现')
  await js("document.querySelector('.ctx-backdrop').click()"); await sleep(200)
  await js("document.querySelector('.account-row .row-actions button').click()"); await sleep(450); body = await text()
  check(body.includes('账号信息') && body.includes('主身份') && body.includes('绑定身份'), '账号详情未渲染')
  check(body.includes('登录方式') || body.includes('找回/验证'), '详情缺关联类型分组')
  await clickBtn('section', '查看'); await sleep(350); body = await text()
  check(body.includes('stub-plain-pw'), '查看明文密码未显示')
  await clickBtn('section', '← 返回账号列表'); await sleep(300)
  await setInput('.account-toolbar .search', ''); await clickBtn('.account-toolbar', '搜索'); await sleep(300)

  // 新增账号：自定义分类/公司/地区 + 绑定手机号并设为主身份
  await js("document.querySelector('.add-account-btn').click()"); await sleep(400); body = await text()
  check(body.includes('添加账号') && body.includes('绑定身份与主身份'), '新增账号表单未打开')
  await setInput('#account-name', '测试平台'); await setInput('#account-company', '测试公司'); await setInput('#account-region', '中国香港'); await setInput('#account-category', '测试分类'); await setInput('#account-username', 'test@example.com')
  await clickBtn('.form-card', '＋ 添加绑定身份'); await sleep(250)
  await js("(()=>{const sel=document.querySelector('.bind-id-select'); const opt=[...sel.options].find(o=>o.textContent.includes('手机号')); sel.value=opt.value; sel.dispatchEvent(new Event('change',{bubbles:true})); return true})()"); await sleep(200)
  check(await js("(()=>{const r=document.querySelector('.main-radio input'); return !!r && r.checked})()"), '选身份后主身份未自动选中')
  await shot('screenshot-account-form.png')
  await js("document.querySelector('.save-btn').click()"); await sleep(800); body = await text()
  check(body.includes('测试平台') && body.includes('test@example.com') && body.includes('主身份'), '保存账号后详情不正确')
  // 编辑账号（改用户名）
  await clickBtn('section', '编辑账号'); await sleep(400)
  check((await text()).includes('编辑账号'), '编辑账号表单未打开')
  await setInput('#account-username', 'test2@example.com')
  await js("document.querySelector('.save-btn').click()"); await sleep(800); body = await text()
  check(body.includes('test2@example.com'), '编辑账号未保存')
  // 返回列表搜索新账号
  await clickBtn('section', '← 返回账号列表'); await sleep(350)
  await setInput('.account-toolbar .search', '测试平台'); await clickBtn('.account-toolbar', '搜索'); await sleep(350)
  check((await js("document.querySelectorAll('.account-row').length")) === 1, '新增账号列表搜索不到')
  await shot('screenshot-accounts.png')
  // 删除新账号
  await js("document.querySelector('.account-row .row-actions button.danger').click()"); await sleep(350)
  await clickBtn('.dialog', '确认删除'); await sleep(700)
  check((await js("document.querySelectorAll('.account-row').length")) === 0, '删除账号后仍在列表')
  await setInput('.account-toolbar .search', ''); await clickBtn('.account-toolbar', '搜索'); await sleep(350)

  // 绑定关系页：默认身份绑定账号、添加绑定、解绑
  await clickNav('绑定关系'); body = await text()
  check(body.includes('绑定的账号') && body.includes('Google / Chrome'), '绑定关系页未显示身份与绑定账号')
  const relBefore = await js("document.querySelectorAll('.rel-account-row').length")
  const addedName = await js("(()=>{const sel=document.querySelector('.rel-add-row select'); const opt=[...sel.options].find(o=>o.value); sel.value=opt.value; sel.dispatchEvent(new Event('change',{bubbles:true})); return opt.textContent.trim()})()"); await sleep(200)
  await clickBtn('.rel-add-row', '添加绑定'); await sleep(650)
  const relAfter = await js("document.querySelectorAll('.rel-account-row').length")
  check(relAfter === relBefore + 1, '绑定关系添加绑定失败 ' + relBefore + '→' + relAfter)
  await js(`(()=>{const row=[...document.querySelectorAll('.rel-account-row')].find(r=>r.innerText.includes(${JSON.stringify(addedName)})); if(!row) return false; const b=[...row.querySelectorAll('button')].find(x=>x.innerText.trim()==='解绑'); if(!b) return false; b.click(); return true})()`); await sleep(350)
  await clickBtn('.dialog', '确认解绑'); await sleep(650)
  check((await js("document.querySelectorAll('.rel-account-row').length")) === relBefore, '解绑后数量未恢复')
  await shot('screenshot-relations.png')

  // 银行卡：列表/详情完整卡号/新增/删除
  await clickNav('银行卡'); body = await text()
  check(body.includes('汇丰银行') && body.includes('众安银行'), '银行卡页未显示种子银行卡')
  await js("[...document.querySelectorAll('.bank-table .row-actions button')].find(b=>b.innerText.trim()==='详情').click()"); await sleep(350); body = await text()
  check(body.includes('4111 1111 1111 1111') && body.includes('完整卡号'), '银行卡详情未显示完整卡号')
  await clickBtn('.dialog', '关闭'); await sleep(250)
  await js("document.querySelector('.add-card-btn').click()"); await sleep(350); body = await text()
  check(body.includes('新增银行卡') && body.includes('完整卡号'), '新增银行卡弹框未打开')
  await setInput('#card-bank', '测试银行'); await setInput('#card-number', '6222020202020202')
  await js("document.querySelector('.save-card-btn').click()"); await sleep(700); body = await text()
  check(body.includes('测试银行'), '新增银行卡后列表未出现')
  await js("(()=>{const row=[...document.querySelectorAll('.bank-table tbody tr')].find(r=>r.innerText.includes('测试银行')); const b=[...row.querySelectorAll('button')].find(x=>x.innerText.trim()==='删除'); b.click(); return true})()"); await sleep(350)
  await clickBtn('.dialog', '确认删除'); await sleep(650)
  check(!(await text()).includes('测试银行'), '删除银行卡后仍在列表')

  // 钱包 / 支付：列表/详情/新增/删除
  await clickNav('钱包 / 支付'); body = await text()
  check(body.includes('Apple Pay') && body.includes('PayPal'), '支付页未显示种子支付工具')
  await js("[...document.querySelectorAll('.pay-table .row-actions button')].find(b=>b.innerText.trim()==='详情').click()"); await sleep(350); body = await text()
  check(body.includes('支付链') && body.includes('汇丰银行'), '支付详情未显示支付链')
  await clickBtn('.dialog', '关闭'); await sleep(250)
  await js("document.querySelector('.add-pay-btn').click()"); await sleep(350)
  check((await text()).includes('新增支付工具'), '新增支付工具弹框未打开')
  await setInput('#pay-label', '测试钱包'); await js("document.querySelector('.save-pay-btn').click()"); await sleep(700)
  check((await text()).includes('测试钱包'), '新增支付工具后列表未出现')
  await js("(()=>{const row=[...document.querySelectorAll('.pay-table tbody tr')].find(r=>r.innerText.includes('测试钱包')); const b=[...row.querySelectorAll('button')].find(x=>x.innerText.trim()==='删除'); b.click(); return true})()"); await sleep(350)
  await clickBtn('.dialog', '确认删除'); await sleep(650)
  check(!(await text()).includes('测试钱包'), '删除支付工具后仍在列表')
  await shot('screenshot-payments.png')

  // 证件页
  await clickNav('证件'); await sleep(1000); body = await text()
  for (const m of ['身份证', '惠平平', '正面', '反面', '＋ 新增证件']) check(body.includes(m), '证件页缺「' + m + '」')
  await shot('screenshot-documents.png')

  // 设置页
  await clickNav('设置 / 安全'); body = await text()
  for (const m of ['修改主密码', 'Touch ID 解锁', '自动锁定', '清空示例数据', '导出加密备份', '证件照片默认目录']) check(body.includes(m), '设置页缺「' + m + '」')
  for (const gone of ['scrypt', 'AES-256', '加密算法']) check(!body.includes(gone), '设置页仍有「' + gone + '」')
  const settingsControls = await js("({pw:[...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='修改主密码'),touch:!!document.querySelector('input[type=checkbox]')})")
  check(settingsControls.pw && settingsControls.touch, '设置开关不存在 ' + JSON.stringify(settingsControls))
  await shot('screenshot-settings.png')

  // 立即锁定与解锁
  await clickBtn('section', '立即锁定'); await sleep(800)
  const lockNowState = await js(`(()=>{const o=document.querySelector('.lock-overlay');const app=document.querySelector('.app');
    return { overlay: !!o, appFilter: app ? getComputedStyle(app).filter : '', text: o ? o.innerText : '', body: document.body.innerText }})()`)
  check(lockNowState.overlay && /blur/.test(lockNowState.appFilter), '立即锁定无模糊遮罩 ' + JSON.stringify(lockNowState))
  check(!lockNowState.body.includes('本页数据未解锁或加载失败'), '立即锁定仍显示未解锁错误文字')
  check(!lockNowState.body.includes('郭元信息'), '锁定页仍展示郭元信息')
  check(lockNowState.text.includes('输入主密码解锁'), '立即锁定未到解锁画面')
  await js("(()=>{const i=document.querySelector('.lock-overlay input[type=password]');i.focus();document.execCommand('insertText',false,'master-123')})()")
  await clickBtn('.lock-overlay', '解锁'); await sleep(800)
  check(!(await js("!!document.querySelector('.lock-overlay')")), '解锁成功后遮罩未去掉')
  await clickNav('数据'); body = await text()
  check(body.includes('＋ 新增身份') && body.includes('手机号'), '解锁后未回到数据页')

  // status 通道失败隔离：数据页仍渲染
  const win2 = new BrowserWindow({ show: false, width: 1100, height: 760,
    webPreferences: { partition: 'render-check-status-fail-' + Date.now(), preload: stubPreload('status-fail'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  await win2.loadFile(INDEX); await sleep(1000)
  const body2 = await win2.webContents.executeJavaScript('document.body.innerText')
  for (const m of ['＋ 新增身份', '手机号', '状态模块加载失败', '重试']) check(body2.includes(m), 'status失败隔离数据页缺「' + m + '」')
  win2.destroy()

  // 解锁页：已开启 Touch ID 自动弹指纹，失败1-2次重试，第3次才出主密码
  const win3 = new BrowserWindow({ show: false, width: 1100, height: 760,
    webPreferences: { partition: 'render-check-locked-touch-' + Date.now(), preload: stubPreload('locked-touch'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  await win3.loadFile(INDEX); await sleep(1200)
  const lockState = () => win3.webContents.executeJavaScript(`(()=>{const o=document.querySelector('.lock-overlay');const app=document.querySelector('.app');
    return { overlay: !!o, backdrop: o ? getComputedStyle(o).backdropFilter : '', appFilter: app ? getComputedStyle(app).filter : '',
      pwInputs: o ? o.querySelectorAll('input[type=password]').length : -1, text: o ? o.innerText : '' }})()`)
  let ls = await lockState()
  check(ls.overlay && /blur/.test(ls.backdrop) && /blur/.test(ls.appFilter), '锁定无模糊遮罩 ' + JSON.stringify(ls))
  check(ls.text.includes('按指纹解锁') && ls.text.includes('指纹不匹配 1 次'), '打开未自动弹指纹/失败计数不对 ' + ls.text)
  check(!ls.text.includes('郭元信息'), '指纹锁定页仍展示郭元信息')
  check(ls.pwInputs === 0, '指纹失败1次就出现主密码框')
  for (const n of [2, 3]) {
    await win3.webContents.executeJavaScript("[...document.querySelectorAll('.lock-overlay button')].find(b=>b.innerText.includes('按指纹重试'))?.click()"); await sleep(600)
    ls = await lockState()
    if (n === 2) check(ls.pwInputs === 0, '指纹失败2次就出现主密码框')
    if (n === 3) check(ls.pwInputs === 1 && ls.text.includes('输入主密码解锁'), '指纹失败3次未显示主密码 ' + JSON.stringify(ls))
  }
  win3.destroy()
  const win4 = new BrowserWindow({ show: false, width: 1100, height: 760,
    webPreferences: { partition: 'render-check-locked-pw-' + Date.now(), preload: stubPreload('locked-password'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  await win4.loadFile(INDEX); await sleep(1000)
  const ls4 = await win4.webContents.executeJavaScript("(()=>{const o=document.querySelector('.lock-overlay');return {overlay:!!o,pw:o?o.querySelectorAll('input[type=password]').length:-1,text:o?o.innerText:''}})()")
  check(ls4.overlay && ls4.pw === 1 && ls4.text.includes('输入主密码解锁') && !ls4.text.includes('按指纹解锁'), '未开启Touch ID未直接主密码 ' + JSON.stringify(ls4))
  check(!ls4.text.includes('郭元信息'), '主密码锁定页仍展示郭元信息')
  win4.destroy()

  const globalError = await js("!!document.getElementById('pi-global-error')")
  check(!globalError, '出现全局错误弹框')
  for (const e of consoleErrors) problems.push('console error: ' + e)
  if (problems.length) finish(1, ['[render-check] FAIL', ...problems.map(p => '  - ' + p)])
  else finish(0, ['[render-check] PASS 完整界面：侧栏七页、数据页身份切换/搜索、账号列表搜索/详情/查看密码/新增/编辑/删除/主身份/绑定、绑定关系增删、银行卡与钱包支付增删详情、证件页、设置锁定解锁、status失败隔离、console error 0，无全局错误弹框；截图 screenshot-overview/accounts/account-form/relations/payments/documents/settings.png'])
}).catch(e => finish(2, ['[render-check] FAIL ' + (e && e.stack || e)]))
