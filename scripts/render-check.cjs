// 启动自检/渲染测试：无头 Electron 真加载 renderer-dist，桩 api 返回种子假数据（已解锁），
// 断言数据页渲染、点击穿透 列表→详情→银行卡→设置，无 console error、无全局错误弹框，并截图总览。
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
setTimeout(() => finish(2, ['[render-check] FAIL 超时30秒']), 30000).unref?.()
function stubPreload(mode = "normal") {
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
  lock: async () => ({ ok: true }), touchIdEnable: async () => ({ ok: false, error: 'stub' }), touchIdDisable: async () => ({ ok: true }), touchIdUnlock: async () => ({ ok: false, code: 'mismatch', error: '指纹不匹配（stub第' + (++touchCalls) + '次）' }), getData: async () => ${JSON.stringify('MODE')}.startsWith('locked-') ? ({ ok: false, error: '已锁定' }) : ({ ok: true, data: pub() }),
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
  await sleep(900)
  const text = () => win.webContents.executeJavaScript('document.body.innerText')
  const clickNav = t => win.webContents.executeJavaScript(`[...document.querySelectorAll('.nav')].find(e=>e.innerText.trim()===${JSON.stringify(t)})?.click(), true`)
  const clickText = t => win.webContents.executeJavaScript(
    `(()=>{const els=[...document.querySelectorAll('button,.nav,.link,.chip,.card,tr,td')];const el=els.find(e=>e.innerText&&e.innerText.trim().startsWith(${JSON.stringify(t)}));if(!el)return false;el.click();return true})()`)
  const problems = []
  const SHOTS = process.env.SHOTS_DIR || ROOT
  const shot = async (name) => { try { win.webContents.invalidate(); await sleep(350)
    await win.webContents.capturePage(); await sleep(150)
    const img = await win.webContents.capturePage()
    fs.writeFileSync(path.join(SHOTS, process.env.SHOTS_DIR ? name : 'screenshot-' + name), img.toPNG()) }
    catch (e) { console.log('[render-check] 截图失败 ' + name + ' ' + e.message) } }
  // 原型89/90：窗口应被 renderer 放大（>980），.main 横竖滚动条常显占位>=10px
  const winSize = win.getSize()
  const sb = await win.webContents.executeJavaScript(`(()=>{const m=document.querySelector('.main');if(!m)return null;const cs=getComputedStyle(m);return {ox:cs.overflowX,oy:cs.overflowY,vw:m.offsetWidth-m.clientWidth,hh:m.offsetHeight-m.clientHeight}})()`)
  console.log('[render-check] window', winSize.join('x'), 'scrollbar', JSON.stringify(sb))
  if (!(winSize[0] > 980)) problems.push('窗口未放大，仍 ' + winSize.join('x'))
  if (!sb || sb.ox !== 'scroll' || sb.oy !== 'scroll') problems.push('.main overflow 不是 scroll: ' + JSON.stringify(sb))
  if (!sb || sb.ox !== 'scroll' || sb.oy !== 'scroll') problems.push('横竖滚动条未常显: ' + JSON.stringify(sb))
  let body = await text()
  // 极简三页：侧栏只有数据/证件/设置安全
  const navs = await win.webContents.executeJavaScript("[...document.querySelectorAll('.nav')].map(e=>e.innerText.trim())")
  console.log('[render-check] sidebar', navs.join('/'))
  if (JSON.stringify(navs) !== JSON.stringify(['数据','证件','设置 / 安全'])) problems.push('侧栏不是三页: ' + JSON.stringify(navs))
  for (const gone of ['账号列表','钱包 / 支付','绑定关系','分类占比']) // 银行卡是旧基础信息数据本身，列表展示不算页面
    if (body.includes(gone)) problems.push('数据页仍有「' + gone + '」')
  // 数据页：列表+搜索框+搜索按钮+只一个新增基础信息按钮，无下拉
  const toolbar = await win.webContents.executeJavaScript("(()=>{const tb=document.querySelector('.identity-toolbar');return {search:!!tb?.querySelector('.search'),selects:tb?tb.querySelectorAll('select').length:-1,btns:tb?[...tb.querySelectorAll('button')].map(b=>b.innerText.trim()):[]}})()")
  console.log('[render-check] toolbar', JSON.stringify(toolbar))
  if (!toolbar.search || toolbar.selects !== 0) problems.push('数据页工具栏不对 ' + JSON.stringify(toolbar))
  if (JSON.stringify(toolbar.btns) !== JSON.stringify(['搜索','＋ 新增手机号','＋ 新增基础信息'])) problems.push('数据页按钮不是搜索+新增手机号+新增基础信息 ' + JSON.stringify(toolbar.btns))
  if (!body.includes('138****0000') && !body.includes('手机号')) problems.push('数据页列表无基础信息')
  const palette = await win.webContents.executeJavaScript("(()=>{const b=getComputedStyle(document.body);const btn=document.querySelector('.btn.pri');return {color:b.color,bg:b.backgroundColor,btnBg:btn?getComputedStyle(btn).backgroundColor:''}})()")
  console.log('[render-check] palette', JSON.stringify(palette))
  if (palette.bg !== 'rgb(245, 247, 246)' || palette.color !== 'rgb(38, 50, 56)') problems.push('不是清灰松石风格 ' + JSON.stringify(palette))
  // 搜索点按才生效：输入不存在词未点搜索仍显示，点搜索后空；清空再搜恢复
  const typeSearch = q => win.webContents.executeJavaScript(`(()=>{const i=document.querySelector('.identity-toolbar .search');i.focus();i.value='';i.dispatchEvent(new Event('input',{bubbles:true}));if(${JSON.stringify('Q')})document.execCommand('insertText',false,${JSON.stringify('Q')})})()`.replaceAll('Q', q))
  const clickSearch = () => win.webContents.executeJavaScript("[...document.querySelectorAll('.identity-toolbar button')].find(b=>b.innerText.trim()==='搜索')?.click()")
  const rows = () => win.webContents.executeJavaScript("document.querySelectorAll('.basic-table tbody tr.identity-card').length")
  const beforeRows = await rows()
  await typeSearch('不存在的字段xyz'); await sleep(300)
  if (await rows() !== beforeRows) problems.push('未点搜索就已筛选')
  await clickSearch(); await sleep(400)
  if (await rows() !== 0) problems.push('点搜索后未筛选')
  await typeSearch(''); await clickSearch(); await sleep(400)
  if (await rows() !== beforeRows) problems.push('清空搜索后未恢复列表')
  win.setSize(1280, 860); await sleep(800)
  await shot('01-数据页-初始.png')
  // 新增基础信息：自定义字段弹框，自己填字段名和值，可加多个；保存后列表出现，下次打开自动带出已学字段
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.identity-toolbar button')].find(b=>b.innerText.includes('新增基础信息'))?.click()"); await sleep(400); body = await text()
  for (const m of ['新增基础信息', '＋ 新增字段', '保存']) if (!body.includes(m)) problems.push('新增弹框缺「' + m + '」')
  if (!await win.webContents.executeJavaScript("[...document.querySelectorAll('.basic-field-row input')].some(i=>i.placeholder.includes('字段名'))")) problems.push('新增弹框缺字段名输入框')
  await shot('02-基础信息弹框.png')
  await win.webContents.executeJavaScript(`(()=>{const rows=document.querySelectorAll('.basic-field-row input');
    const set=(el,v)=>{el.focus();document.execCommand('selectAll',false,null);document.execCommand('insertText',false,v)};
    set(rows[0],'社保号'); set(rows[1],'SB-12345')})()`)
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.dialog button')].find(b=>b.innerText.trim()==='＋ 新增字段')?.click()"); await sleep(300)
  await win.webContents.executeJavaScript(`(()=>{const rows=document.querySelectorAll('.basic-field-row input');
    const set=(el,v)=>{el.focus();document.execCommand('selectAll',false,null);document.execCommand('insertText',false,v)};
    set(rows[2],'参保地'); set(rows[3],'深圳')})()`)
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.dialog button')].find(b=>b.innerText.trim()==='保存')?.click()"); await sleep(600); body = await text()
  if (!body.includes('SB-12345') || !body.includes('参保地')) problems.push('保存基础信息后列表未出现')
  // 搜索字段名/值
  await typeSearch('参保地'); await clickSearch(); await sleep(400)
  if (await rows() !== 1) problems.push('按字段名搜索不对')
  await typeSearch('深圳'); await clickSearch(); await sleep(400)
  if (await rows() !== 1) problems.push('按字段值搜索不对')
  await typeSearch(''); await clickSearch(); await sleep(400)
  // 再次新增：已学字段自动带出
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.identity-toolbar button')].find(b=>b.innerText.includes('新增基础信息'))?.click()"); await sleep(400)
  const learned = await win.webContents.executeJavaScript("[...document.querySelectorAll('.basic-field-row input')].map(i=>i.value)")
  console.log('[render-check] learned fields', JSON.stringify(learned))
  if (!learned.includes('社保号') || !learned.includes('参保地')) problems.push('下次新增未自动带出已学字段 ' + JSON.stringify(learned))
  await clickText('取消'); await sleep(300)
  // 编辑与删除刚加的一条
  await typeSearch('SB-12345'); await clickSearch(); await sleep(400)
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.basic-table button')].find(b=>b.innerText.trim()==='编辑')?.click()"); await sleep(400); body = await text()
  if (!body.includes('编辑基础信息')) problems.push('点编辑未打开弹框')
  await clickText('取消'); await sleep(300)
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.basic-table button')].find(b=>b.innerText.trim()==='删除')?.click()"); await sleep(400)
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.dialog button')].find(b=>b.innerText.trim()==='确认删除')?.click()"); await sleep(600)
  if (await rows() !== 0) problems.push('删除基础信息后仍在列表')
  await typeSearch(''); await clickSearch(); await sleep(400)
  // 第1步 手机号：新增（号码/运营商/归属地/套餐/月费/续费日/状态/实名证件）→ 保存显示 → 搜索 → 编辑回填改状态 → 删除
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.identity-toolbar button')].find(b=>b.innerText.trim()==='＋ 新增手机号')?.click()"); await sleep(400); body = await text()
  for (const m of ['新增手机号', '运营商', '归属地', '套餐', '月费', '续费日', '状态', '实名证件', '保存手机号'])
    if (!body.includes(m)) problems.push('手机号弹框缺「' + m + '」')
  const pf = await win.webContents.executeJavaScript("({label:!!document.querySelector('.phone-label'),carrier:document.querySelector('.phone-carrier')?.options.length,prov:!!document.querySelector('.phone-province'),city:!!document.querySelector('.phone-city'),plan:!!document.querySelector('.phone-plan'),fee:!!document.querySelector('.phone-fee'),renew:!!document.querySelector('.phone-renew'),status:document.querySelector('.phone-status')?.options.length,doc:document.querySelector('.phone-doc')?.options.length})")
  console.log('[render-check] phone-form', JSON.stringify(pf))
  if (!pf.label || pf.carrier !== 6 || !pf.prov || !pf.city || !pf.plan || !pf.fee || !pf.renew || pf.status !== 4 || !(pf.doc >= 2)) problems.push('手机号表单字段/选项不对 ' + JSON.stringify(pf))
  await shot('03-新增手机号-空表单.png')
  const setV = (sel, v) => win.webContents.executeJavaScript(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});const proto=el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;const setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;if(setter)setter.call(el,${JSON.stringify(v)});else el.value=${JSON.stringify(v)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  const clickSavePhone = () => win.webContents.executeJavaScript("[...document.querySelectorAll('.dialog button')].find(b=>b.innerText.trim()==='保存手机号')?.click()")
  const dialogText = () => win.webContents.executeJavaScript("document.querySelector('.dialog')?.innerText || ''")
  // 校验分支：空号码 / 重复号码 / 月费为负 → 中文提示且不保存
  await clickSavePhone(); await sleep(300)
  if (!(await dialogText()).includes('号码不能为空')) problems.push('手机号空号码未提示')
  await setV('.phone-label', '138****0000（主号）'); await clickSavePhone(); await sleep(300)
  if (!(await dialogText()).includes('这个号码已经记过了')) problems.push('手机号重复号码未提示')
  await setV('.phone-label', '13700137000'); await setV('.phone-fee', '-1'); await clickSavePhone(); await sleep(300)
  if (!(await dialogText()).includes('月费须为不小于 0 的数字')) problems.push('手机号负月费未提示')
  await setV('.phone-fee', '')
  await setV('.phone-label', '13700137000'); await setV('.phone-carrier', '联通')
  await setV('.phone-province', '浙江'); await setV('.phone-city', '杭州'); await setV('.phone-plan', '5G冰激凌')
  await setV('.phone-fee', '79'); await setV('.phone-renew', '2027-03-01')
  await win.webContents.executeJavaScript("(()=>{const el=document.querySelector('.phone-doc');const o=[...el.options].find(x=>x.textContent.includes('身份证'));if(o){const setter=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value')?.set;if(setter)setter.call(el,o.value);else el.value=o.value;el.dispatchEvent(new Event('change',{bubbles:true}))}})()")
  await sleep(200); await shot('04-新增手机号-已填写.png')
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.dialog button')].find(b=>b.innerText.trim()==='保存手机号')?.click()"); await sleep(700); body = await text()
  for (const m of ['13700137000', '联通', '浙江 杭州', '5G冰激凌', '79 元/月', '2027-03-01', '在用', '身份证'])
    if (!body.includes(m)) problems.push('保存手机号后列表缺「' + m + '」')
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.basic-table tbody tr')].find(r=>r.innerText.includes('13700137000'))?.scrollIntoView({block:'center'})")
  await shot('05-保存后-列表显示.png')
  await typeSearch('13700137000'); await clickSearch(); await sleep(400)
  if (await rows() !== 1) problems.push('按手机号码搜索不对')
  await shot('06-搜索号码.png')
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.basic-table button')].find(b=>b.innerText.trim()==='编辑')?.click()"); await sleep(400); body = await text()
  if (!body.includes('编辑手机号')) problems.push('点手机号编辑未打开手机号弹框')
  const pre = await win.webContents.executeJavaScript("({label:document.querySelector('.phone-label')?.value,carrier:document.querySelector('.phone-carrier')?.value,prov:document.querySelector('.phone-province')?.value,city:document.querySelector('.phone-city')?.value,fee:document.querySelector('.phone-fee')?.value,renew:document.querySelector('.phone-renew')?.value,status:document.querySelector('.phone-status')?.value,doc:document.querySelector('.phone-doc')?.selectedOptions?.[0]?.textContent||''})")
  console.log('[render-check] phone-edit', JSON.stringify(pre))
  if (pre.label !== '13700137000' || pre.carrier !== '联通' || pre.prov !== '浙江' || pre.city !== '杭州' || pre.fee !== '79' || pre.renew !== '2027-03-01' || pre.status !== '在用' || !pre.doc.includes('身份证')) problems.push('手机号编辑未回填 ' + JSON.stringify(pre))
  await shot('07-编辑手机号-回填.png')
  await setV('.phone-status', '停机')
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.dialog button')].find(b=>b.innerText.trim()==='保存手机号')?.click()"); await sleep(700); body = await text()
  if (!body.includes('停机')) problems.push('编辑手机号后状态未更新')
  await sleep(200); await shot('08-编辑后-状态停机.png')
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.basic-table button')].find(b=>b.innerText.trim()==='删除')?.click()"); await sleep(400); body = await text()
  if (!body.includes('删除手机号')) problems.push('删除手机号确认文案不对')
  await shot('09-删除确认-删除手机号.png')
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.dialog button')].find(b=>b.innerText.trim()==='确认删除')?.click()"); await sleep(600)
  if (await rows() !== 0) problems.push('删除手机号后仍在列表')
  await typeSearch(''); await clickSearch(); await sleep(400)
  // 证件页
  await clickNav('证件'); await sleep(1200); body = await text()
  const onNav = await win.webContents.executeJavaScript("document.querySelector('.nav.on')?.innerText.trim()")
  if (onNav !== '证件') problems.push('未切到证件页，当前 ' + onNav)
  for (const m of ['身份证', '惠平平', '正面', '反面', '＋ 新增证件'])
    if (!body.includes(m)) problems.push('证件页缺「' + m + '」')
  await shot('10-证件页.png')
  // 设置页：分类已删，其他设置不动
  await clickNav('设置 / 安全'); await sleep(500); body = await text()
  for (const m of ['修改主密码', 'Touch ID 解锁', '自动锁定', '清空示例数据', '导出加密备份', '证件照片默认目录'])
    if (!body.includes(m)) problems.push('设置页缺「' + m + '」')
  for (const gone of ['账号分类','公司分类','地区分类','支付分类','支付地区分类','证件分类','scrypt','AES-256','加密算法'])
    if (body.includes(gone)) problems.push('设置页仍有「' + gone + '」')
  const settingsControls = await win.webContents.executeJavaScript("({pw:[...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='修改主密码'),touch:!!document.querySelector('input[type=checkbox]')})")
  if (!settingsControls.pw || !settingsControls.touch) problems.push('设置开关不存在 ' + JSON.stringify(settingsControls))
  await shot('11-设置页.png')
  // 立即锁定：切锁定画面模糊遮罩，不显示未解锁错误文字，不露出设置页内容；主密码解锁后遮罩去掉
  await win.webContents.executeJavaScript("[...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='立即锁定')?.click()"); await sleep(800)
  const lockNowState = await win.webContents.executeJavaScript(`(()=>{const o=document.querySelector('.lock-overlay');const app=document.querySelector('.app');
    return { overlay: !!o, appFilter: app ? getComputedStyle(app).filter : '', text: o ? o.innerText : '', body: document.body.innerText }})()`)
  console.log('[render-check] lock-now', JSON.stringify({overlay:lockNowState.overlay,appFilter:lockNowState.appFilter,text:lockNowState.text}))
  if (!lockNowState.overlay || !/blur/.test(lockNowState.appFilter)) problems.push('立即锁定无模糊遮罩 ' + JSON.stringify(lockNowState))
  if (lockNowState.body.includes('本页数据未解锁或加载失败')) problems.push('立即锁定仍显示未解锁错误文字')
  if (lockNowState.body.includes('郭元信息')) problems.push('锁定页仍展示郭元信息')
  if (!lockNowState.text.includes('输入主密码解锁')) problems.push('立即锁定未到解锁画面 ' + lockNowState.text)
  await win.webContents.executeJavaScript("(()=>{const i=document.querySelector('.lock-overlay input[type=password]');i.focus();document.execCommand('insertText',false,'master-123')})()")
  await win.webContents.executeJavaScript("[...document.querySelectorAll('.lock-overlay button')].find(b=>b.innerText.trim()==='解锁')?.click()"); await sleep(800)
  if (await win.webContents.executeJavaScript("!!document.querySelector('.lock-overlay')")) problems.push('解锁成功后遮罩未去掉')
  await clickNav('数据'); await sleep(500); body = await text()
  if (!body.includes('＋ 新增基础信息')) problems.push('点数据未回数据页')
  // 隔离回归：status 通道失败时数据页仍渲染
  const win2 = new BrowserWindow({ show: false, width: 1100, height: 760,
    webPreferences: { partition: 'render-check-status-fail-' + Date.now(), preload: stubPreload('status-fail'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  await win2.loadFile(INDEX); await sleep(900)
  const body2 = await win2.webContents.executeJavaScript('document.body.innerText')
  for (const m of ['＋ 新增基础信息', '搜索', '状态模块加载失败', '重试'])
    if (!body2.includes(m)) problems.push('status失败隔离数据页缺「' + m + '」')
  win2.destroy()
  // 解锁页129-131：已开启Touch ID锁定打开直接弹指纹（自动调用1次失败），模糊遮罩盖住内容，
  // 失败1-2次无主密码框可重试，失败3次才出主密码；未开启直接主密码
  const win3 = new BrowserWindow({ show: false, width: 1100, height: 760,
    webPreferences: { partition: 'render-check-locked-touch-' + Date.now(), preload: stubPreload('locked-touch'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  await win3.loadFile(INDEX); await sleep(1200)
  const lockState = () => win3.webContents.executeJavaScript(`(()=>{const o=document.querySelector('.lock-overlay');const app=document.querySelector('.app');
    return { overlay: !!o, backdrop: o ? getComputedStyle(o).backdropFilter : '', appFilter: app ? getComputedStyle(app).filter : '',
      pwInputs: o ? o.querySelectorAll('input[type=password]').length : -1, text: o ? o.innerText : '' }})()`)
  let ls = await lockState(); console.log('[render-check] locked-touch auto', JSON.stringify(ls))
  if (!ls.overlay || !/blur/.test(ls.backdrop) || !/blur/.test(ls.appFilter)) problems.push('锁定无模糊遮罩 ' + JSON.stringify(ls))
  if (!ls.text.includes('按指纹解锁') || !ls.text.includes('失败 1 次')) problems.push('打开未自动弹指纹/失败计数不对 ' + ls.text)
  if (ls.text.includes('郭元信息')) problems.push('指纹锁定页仍展示郭元信息')
  if (ls.pwInputs !== 0) problems.push('指纹失败1次就出现主密码框')
  for (const n of [2, 3]) {
    await win3.webContents.executeJavaScript("[...document.querySelectorAll('.lock-overlay button')].find(b=>b.innerText.includes('按指纹重试'))?.click()"); await sleep(600)
    ls = await lockState(); console.log('[render-check] locked-touch fail' + n, JSON.stringify(ls))
    if (n === 2 && ls.pwInputs !== 0) problems.push('指纹失败2次就出现主密码框')
    if (n === 3 && (ls.pwInputs !== 1 || !ls.text.includes('输入主密码解锁'))) problems.push('指纹失败3次未显示主密码 ' + JSON.stringify(ls))
  }
  win3.destroy()
  const win4 = new BrowserWindow({ show: false, width: 1100, height: 760,
    webPreferences: { partition: 'render-check-locked-pw-' + Date.now(), preload: stubPreload('locked-password'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
  await win4.loadFile(INDEX); await sleep(1000)
  const ls4 = await win4.webContents.executeJavaScript("(()=>{const o=document.querySelector('.lock-overlay');return {overlay:!!o,pw:o?o.querySelectorAll('input[type=password]').length:-1,text:o?o.innerText:''}})()")
  console.log('[render-check] locked-password', JSON.stringify(ls4))
  if (!ls4.overlay || ls4.pw !== 1 || !ls4.text.includes('输入主密码解锁') || ls4.text.includes('按指纹解锁')) problems.push('未开启Touch ID未直接主密码 ' + JSON.stringify(ls4))
  if (ls4.text.includes('郭元信息')) problems.push('主密码锁定页仍展示郭元信息')
  win4.destroy()
  const globalError = await win.webContents.executeJavaScript("!!document.getElementById('pi-global-error')")
  if (globalError) problems.push('出现全局错误弹框')
  for (const e of consoleErrors) problems.push('console error: ' + e)
  if (problems.length) finish(1, ['[render-check] FAIL', ...problems.map(p => '  - ' + p)])
  else finish(0, ['[render-check] PASS 极简三页（数据/证件/设置安全），数据页搜索+新增手机号（号码/运营商/归属地/套餐/月费/续费日/状态/实名证件指向证件页）新增/显示/搜索/编辑回填改状态/删除全通，基础信息动态字段新增/保存/搜索/下次带出/编辑/删除全通，status失败隔离数据页仍渲染，console error 0，解锁遮罩自动指纹/失败3次主密码/未开启直接主密码，无全局错误弹框'])
}).catch(e => finish(2, ['[render-check] FAIL ' + (e && e.message || e)]))
