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
  copyPassword: async () => ({ ok: false, error: 'stub' }), copyText: async () => ({ ok: true }),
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
  const dialogText = () => js("document.querySelector('.dialog')?.innerText || ''")
  const dlgErr = () => js("document.querySelector('.dialog .err')?.innerText || ''")
  const problems = []
  const fail = m => problems.push(m)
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

  // 窗口、滚动条、配色
  const winSize = win.getSize()
  const sb = await js("(()=>{const m=document.querySelector('.main');if(!m)return null;const cs=getComputedStyle(m);return {ox:cs.overflowX,oy:cs.overflowY}})()")
  console.log('[render-check] window', winSize.join('x'), 'scrollbar', JSON.stringify(sb))
  expect(winSize[0] > 980, '窗口未放大，仍 ' + winSize.join('x'))
  expect(sb && sb.ox === 'scroll' && sb.oy === 'scroll', '.main overflow 不是 scroll: ' + JSON.stringify(sb))
  const palette = await js("(()=>{const b=getComputedStyle(document.body);const btn=document.querySelector('.btn.pri');return {color:b.color,bg:b.backgroundColor,btnBg:btn?getComputedStyle(btn).backgroundColor:''}})()")
  expect(palette.bg === 'rgb(245, 247, 246)' && palette.color === 'rgb(38, 50, 56)', '不是清灰松石风格 ' + JSON.stringify(palette))

  // 侧栏四页 + 数据页标签
  const navs = await js("[...document.querySelectorAll('.nav')].map(e=>e.innerText.trim())")
  console.log('[render-check] sidebar', navs.join('/'))
  expect(JSON.stringify(navs) === JSON.stringify(['数据', 'App', '证件', '设置 / 安全']), '侧栏不是四页: ' + JSON.stringify(navs))
  const tabs0 = await js("[...document.querySelectorAll('.data-tab')].map(e=>e.innerText.replace(/\\s+/g,' ').trim())")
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

  // ---- G. 删除引用联动：删手机号/微信/邮箱/银行卡/支付方式，App 同步清引用 ----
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

  // ---- H. 证件 / 设置 / 锁定解锁 / 隔离回归 ----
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
    webPreferences: { partition: 'render-check-status-fail-' + Date.now(), preload: stubPreload('status-fail'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  await win2.loadFile(INDEX); await sleep(900)
  const body2 = await win2.webContents.executeJavaScript('document.body.innerText')
  for (const m of ['搜索', '状态模块加载失败', '重试']) expect(body2.includes(m), 'status失败隔离缺「' + m + '」')
  win2.destroy()
  // 已开启 Touch ID：自动弹指纹，失败1-2次可重试，满3次出主密码
  const win3 = new BrowserWindow({ show: false, width: 1100, height: 760,
    webPreferences: { partition: 'render-check-locked-touch-' + Date.now(), preload: stubPreload('locked-touch'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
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
  win3.destroy()
  const win4 = new BrowserWindow({ show: false, width: 1100, height: 760,
    webPreferences: { partition: 'render-check-locked-pw-' + Date.now(), preload: stubPreload('locked-password'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  await win4.loadFile(INDEX); await sleep(1000)
  const ls4 = await win4.webContents.executeJavaScript("(()=>{const o=document.querySelector('.lock-overlay');return {overlay:!!o,pw:o?o.querySelectorAll('input[type=password]').length:-1,text:o?o.innerText:''}})()")
  expect(ls4.overlay && ls4.pw === 1 && ls4.text.includes('输入主密码解锁') && !ls4.text.includes('按指纹解锁') && !ls4.text.includes('郭元信息'), '未开启 Touch ID 锁定页不对 ' + JSON.stringify(ls4))
  win4.destroy()
  expect(!(await js("!!document.getElementById('pi-global-error')")), '出现全局错误弹框')
  for (const e of consoleErrors) fail('console error: ' + e)
  if (problems.length) finish(1, ['[render-check] FAIL', ...problems.map(p => '  - ' + p)])
  else finish(0, ['[render-check] PASS 数据页五类持有物（手机号/微信/邮箱/银行卡/支付方式）专用表单与引用、App 页（注册手机号/微信/邮箱/支付方式、支付通道统计、搜索、编辑、删除）、删除引用联动（手机号/微信/邮箱/银行卡/支付方式→App 显示 已删除/清空）、证件/设置/锁定解锁/隔离回归通过，console error 0'])
}).catch(e => finish(2, ['[render-check] FAIL ' + (e && e.message || e)]))
