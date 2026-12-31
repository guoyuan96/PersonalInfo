<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import appIcon from './assets/icon.png' // 与桌面图标同图：亮色渐变圆角底+白色粗体M
const APP_VERSION = '1.0.0' // 版本固定 1.0.0，功能迭代不升版本
import { IDENTITY_META, RELATION_META, RELATION_KINDS, LOGIN_METHODS,
  stats, filterAccounts, compareVersion, normalizeCustomFields, companyOf, guessCompany,
  BANK_DEFAULTS, normalizeBank, formatCardNumber, filterBanks,
  maskPassword, monthlyCipher,
  CARRIERS, PHONE_DEFAULTS, normalizePhone, phoneMonthlyTotal,
  filterPayments, paymentChain, paymentsOfBank,
  DOCUMENT_DEFAULTS, filterDocuments, documentLabel, normalizeDocument,
  defaultPhotoCountForType, photoLabel, clampPhotoCount, loadModules, normalizeAppData,
  identityTypeOptions, searchIdentities, identityDetailLines, identityMeta,
  withLearnedFields, clearSeedData, taxonomyOptions, documentTypeOptions, setTaxonomy,
  findDuplicateAccounts, unlockMode, nextTouchFailures, TOUCH_MAX_FAILURES,
  mainIdentityOf, accountsMissingMain, accountBindings, identityAccounts,
  relationsByKind, dependencyChain, dependentsOf, wouldCycle } from './logic.js'

// 页面：数据 / 账号列表 / 账号详情 / 账号表单 / 绑定关系 / 银行卡 / 钱包支付 / 证件 / 设置安全
const page = ref('overview')
const PAGES = ['overview', 'list', 'detail', 'form', 'relations', 'banks', 'payments', 'documents', 'settings']
const statusSkeleton = () => ({ ok: false, hasVault: true, unlocked: false, version: APP_VERSION,
  dataDir: '', logFile: '', downloadsDir: '', touchId: { ok: false, enabled: false, reason: '状态未加载' } })
const status = ref(statusSkeleton()), data = ref(null), unlockErr = ref(''), masterInput = ref(''), setupInput = ref(''), setupInput2 = ref('')
const booting = ref(true), statusKnown = ref(false)
const touchFailures = ref(0), touchPrompting = ref(false), usePassword = ref(false), lockedOverride = ref(false)
let autoTouchEpisode = 0, autoTouchDoneEpisode = -1
const locked = computed(() => lockedOverride.value || (!data.value && (booting.value || !status.value.unlocked)))
const unlockView = computed(() => booting.value && !statusKnown.value ? 'loading'
  : unlockMode({ hasVault: statusKnown.value ? status.value.hasVault : true,
      touchEnabled: !!status.value.touchId?.enabled, touchOk: !!status.value.touchId?.ok,
      touchFailures: touchFailures.value, usePassword: usePassword.value }))
const moduleErrors = ref({ status: '', data: '', overview: '', list: '', detail: '', relations: '', banks: '', payments: '', documents: '', settings: '' })
function setModuleError(name, e) {
  moduleErrors.value = { ...moduleErrors.value, [name]: e ? String(e?.message || e) : '' }
  if (e) { try { window.api?.clientError?.({ source: 'module:' + name, message: String(e?.message || e).slice(0, 500) })?.catch?.(() => {}) } catch {} }
}
function safeComputed(name, fn, fallback) {
  return computed(() => { try { return fn() } catch (e) {
    if (!moduleErrors.value[name]) queueMicrotask(() => setModuleError(name, e))
    return typeof fallback === 'function' ? fallback() : fallback } })
}
const errLine = ref(''), copied = ref(''), revealed = ref('')
const dialog = ref(null), logText = ref(''), updateMsg = ref(''), settingsMsg = ref(''), ctxMenu = ref(null)
let revealTimer = null

// ---------- 通用 ----------
const uid = p => p + '-' + Math.random().toString(36).slice(2, 9)
const cloneData = () => JSON.parse(JSON.stringify({ accounts: data.value.accounts, identities: data.value.identities,
  bindings: data.value.bindings, documents: data.value.documents || [], settings: data.value.settings, hasPassword: data.value.hasPassword || {} }))
const cipherOf = a => monthlyCipher(data.value, a.id)
const hasPassword = id => !!(data.value?.hasPassword && data.value.hasPassword[id])
const bindCount = id => data.value ? identityAccounts(data.value, id).length : 0
function go(p) { if (!PAGES.includes(p)) p = 'overview'; page.value = p; errLine.value = ''; revealed.value = ''; clearTimeout(revealTimer); if (p === 'settings') refreshStatus() }
function copyText(text, key) { window.api.copyText(text).then(() => { copied.value = key; setTimeout(() => { if (copied.value === key) copied.value = '' }, 2000) }) }

// ---------- 启动 / 模块隔离 ----------
function apiCall(name, promise, ms = 5000) {
  if (!window.api?.[name]) return Promise.reject(new Error(`主进程缺少 ${name} 通道，界面与主进程版本不一致，请 Cmd+Q 退出后重新打包再打开`))
  return Promise.race([promise, new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`${name} 通道 5 秒无响应，可能是旧进程未退出，请 Cmd+Q 完全退出后重新打开`)), ms))])
}
function applyData(raw) { lockedOverride.value = false
  const { data: next, errors } = normalizeAppData(raw)
  data.value = next
  for (const [k, v] of Object.entries(errors)) setModuleError(k === 'data' ? 'data' : k, v)
  if (!Object.keys(errors).length) setModuleError('data', '')
  return next
}
async function refreshStatus() {
  try {
    const r = await apiCall('status', window.api.status())
    status.value = { ...statusSkeleton(), ...r }; statusKnown.value = true; setModuleError('status', '')
    return true
  } catch (e) { setModuleError('status', e); return false }
}
async function loadDataModule() {
  try {
    const r = await apiCall('getData', window.api.getData())
    if (r.ok) { applyData(r.data); return true }
    if (r.error !== '已锁定') setModuleError('data', r.error || '数据加载失败')
    return false
  } catch (e) { setModuleError('data', e); return false }
}
let lockedHooked = false
async function boot() {
  booting.value = true
  try {
    if (!lockedHooked) { lockedHooked = true
      try { window.api?.onLocked?.(() => { data.value = null; revealed.value = ''; docThumbs.value = {}; docBigPhoto.value = null; touchFailures.value = 0; usePassword.value = false; lockedOverride.value = true; autoTouchEpisode++; refreshStatus() }) } catch {} }
    await loadModules({ status: refreshStatus, data: loadDataModule })
  } catch (e) { setModuleError('data', e) }
  finally { booting.value = false }
}
async function retryModule(name) {
  if (name === 'status') await refreshStatus()
  else if (name === 'data') await loadDataModule()
  else if (name === 'documents') await loadDocThumbs()
  else setModuleError(name, '')
}
function enlargeWindow() {
  try {
    if (localStorage.getItem('pi-window-enlarged-v1')) return
    const tw = Math.min(1280, window.screen.availWidth || 1280)
    const th = Math.min(860, window.screen.availHeight || 860)
    const w = Math.max(window.outerWidth, tw), h = Math.max(window.outerHeight, th)
    if (w !== window.outerWidth || h !== window.outerHeight) {
      window.resizeTo(w, h)
      window.moveTo(Math.max(0, ((window.screen.availWidth || w) - w) / 2), Math.max(0, ((window.screen.availHeight || h) - h) / 2))
    }
    localStorage.setItem('pi-window-enlarged-v1', '1')
  } catch {}
}
watch([booting, statusKnown, data, unlockView], () => {
  if (booting.value || data.value || unlockView.value !== 'fingerprint') return
  if (autoTouchDoneEpisode === autoTouchEpisode) return
  autoTouchDoneEpisode = autoTouchEpisode
  touchIdUnlock()
})
onMounted(() => { enlargeWindow(); boot() })
onUnmounted(() => { clearTimeout(revealTimer) })

async function doSetup() {
  unlockErr.value = ''
  if (setupInput.value.length < 6) return unlockErr.value = '主密码至少 6 位'
  if (setupInput.value !== setupInput2.value) return unlockErr.value = '两次输入的主密码不一致'
  const r = await window.api.setup(setupInput.value)
  if (!r.ok) return unlockErr.value = r.error
  applyData(r.data); setupInput.value = setupInput2.value = ''; refreshStatus(); go('overview')
}
async function doUnlock() {
  unlockErr.value = ''
  const r = await window.api.unlock(masterInput.value)
  if (!r.ok) return unlockErr.value = '主密码不正确'
  touchFailures.value = 0; usePassword.value = false; applyData(r.data); masterInput.value = ''
  await refreshStatus(); go('overview')
  if (r.touchNotice) dialog.value = { kind: 'notice', text: r.touchNotice }
}
async function lockNow() {
  lockedOverride.value = true; dialog.value = null; page.value = 'overview'
  try { await window.api.lock() } catch (e) { setModuleError('status', e) }
  data.value = null; revealed.value = ''; docThumbs.value = {}; docBigPhoto.value = null; docForm.value = null; cardForm.value = null; payForm.value = null; form.value = null
  touchFailures.value = 0; usePassword.value = false; autoTouchEpisode++; await refreshStatus() }
async function touchIdUnlock() {
  if (touchPrompting.value || data.value) return
  touchPrompting.value = true; unlockErr.value = ''
  try {
    const r = await window.api.touchIdUnlock()
    if (!r.ok) {
      touchFailures.value = nextTouchFailures(touchFailures.value, r.code)
      if (touchFailures.value >= TOUCH_MAX_FAILURES) unlockErr.value = '指纹不匹配3次，请输入主密码'
      else if (r.code === 'cancelled') unlockErr.value = '已取消指纹验证，不计失败次数'
      else unlockErr.value = r.error || '指纹验证未完成，请重试或改用主密码'
      if (['lockout', 'entry-invalid', 'entry-stale', 'unavailable', 'disabled'].includes(r.code)) usePassword.value = true
      return
    }
    touchFailures.value = 0; usePassword.value = false; applyData(r.data); refreshStatus(); go('overview')
  } catch (e) {
    unlockErr.value = '指纹验证未完成，不计失败次数，请重试或改用主密码'
  } finally { touchPrompting.value = false }
}
function useMasterPassword() { usePassword.value = true; unlockErr.value = '' }
function useFingerprint() { usePassword.value = false; unlockErr.value = ''; touchIdUnlock() }
async function confirmTouchIdEnable(master) {
  const r = await window.api.touchIdEnable(master)
  if (!r.ok) { dialog.value = { kind: 'touchid-enable', error: r.error }; return }
  dialog.value = null; settingsMsg.value = 'Touch ID 解锁已开启'; await refreshStatus()
}
async function touchIdDisable() {
  const r = await window.api.touchIdDisable()
  if (r.ok) { settingsMsg.value = 'Touch ID 解锁已关闭，钥匙串条目已删除'; await refreshStatus() }
}
async function save(next) {
  if (!data.value) { errLine.value = '数据未加载完成，已隔离保存，避免覆盖原数据'; return false }
  const r = await window.api.saveData(JSON.parse(JSON.stringify(next)))
  if (!r.ok) { errLine.value = r.error; return false }
  applyData(r.data); return true
}
const cfClone = e => normalizeCustomFields(e?.customFields).map(f => ({ ...f }))
const cfClean = list => normalizeCustomFields(list)
function cfAdd(holder) { holder.customFields = holder.customFields || []; holder.customFields.push({ name: '', value: '' }) }
function cfRemove(holder, idx) { holder.customFields.splice(idx, 1) }

// ---------- 分类/选项（从数据派生，可自由输入自定义） ----------
const identityTypes = computed(() => data.value ? identityTypeOptions(data.value) : [])
function opts(kind, fallback = []) { const list = data.value ? taxonomyOptions(data.value, kind) : []; return [...new Set([...list, ...fallback].filter(Boolean))] }
const companyOptions = computed(() => opts('companies', data.value ? data.value.accounts.map(a => companyOf(a)) : []))
const regionOptions = computed(() => opts('regions', ['中国大陆', '中国香港', '中国澳门', '中国台湾', '美国', '日本', '其他']))
const categoryOptions = computed(() => opts('categories', ['互联网', 'AI', '银行', '证券', '邮箱', '系统', '购物', '出行', '其他']))
const cardTypeOptions = computed(() => opts('cardTypes', ['信用卡', '储蓄卡', '借记卡']))
const currencyOptions = computed(() => opts('currencies', ['CNY', 'HKD', 'USD', 'EUR', 'GBP', 'JPY', 'USDT']))
const payTypeOptions = computed(() => opts('paymentTypes', ['手机钱包', '支付平台', '加密货币', '交通卡', '银行转账', '其他']))
const payRegionOptions = computed(() => opts('paymentRegions', ['中国大陆', '中国香港', '美国', '日本', '韩国', '新加坡', '欧洲', '其他']))
const payMethodOptions = computed(() => [...new Set([...(data.value?.identities || []).filter(i => ['payment', 'bank'].includes(i.type)).map(i => i.label), '微信支付', '支付宝', 'Apple Pay', 'PayPal'])])

// ---------- 数据页：身份切换 + 搜索 + 卡片 ----------
const idType = ref('phone'), idDraft = ref({ query: '' }), idApplied = ref({ query: '' })
const idTabs = computed(() => {
  const list = data.value?.identities || []
  const fixed = Object.entries(IDENTITY_META).map(([type, m]) => ({ type, label: m.label, count: list.filter(i => i.type === type).length }))
  const custom = [...new Set(list.map(i => i.type).filter(t => t && !IDENTITY_META[t]))].map(type => ({ type, label: identityMeta(type).label, count: list.filter(i => i.type === type).length }))
  return [{ type: 'all', label: '全部', count: list.length }, ...fixed, ...custom]
})
const overviewIdentities = safeComputed('overview', () => data.value ? searchIdentities(data.value, { type: idType.value === 'all' ? '' : idType.value, query: idApplied.value.query }) : [], [])
const phoneTotal = computed(() => data.value ? phoneMonthlyTotal(data.value) : 0)
function switchIdentityType(t) { idType.value = t }
function applyIdentitySearch() { idApplied.value = { query: idDraft.value.query } }
function openIdentityAdd() {
  dialog.value = { kind: 'pick-identity-type', type: idType.value !== 'all' && IDENTITY_META[idType.value] ? idType.value : (idType.value !== 'all' ? '__custom' : 'phone'),
    customType: idType.value !== 'all' && !IDENTITY_META[idType.value] ? identityMeta(idType.value).label : '', error: '' }
}
function confirmPickIdentityType() {
  const d = dialog.value
  const t = d.type === '__custom' ? String(d.customType || '').trim() : d.type
  if (!t) return d.error = '请填写身份类型'
  dialog.value = null
  if (t === 'bank') { go('banks'); openCardForm(null) }
  else if (t === 'payment') { go('payments'); openPayForm(null) }
  else if (t === 'phone') openPhoneForm(null)
  else openIdentityForm({ id: null, type: t, label: '', boundPhone: '', service: '', note: '', customFields: [] })
}
function openIdentityEdit(i) {
  if (!i) return
  if (i.type === 'phone') return openPhoneForm(i)
  if (i.type === 'bank') { go('banks'); openCardForm(i) }
  else if (i.type === 'payment') { go('payments'); openPayForm(i) }
  else openIdentityForm(i)
}
async function deleteIdentity() {
  const item = dialog.value.item
  const next = cloneData()
  next.identities = next.identities.filter(i => i.id !== item.id)
  next.bindings = next.bindings.filter(b => b.identityId !== item.id)
  for (const i of next.identities) if (i.type === 'payment' && i.bankId === item.id) i.bankId = null
  for (const a of next.accounts) if (a.mainIdentityId === item.id) a.mainIdentityId = null
  if (await save(next)) dialog.value = null
}
// 手机号资料表单
function openPhoneForm(identity, inline = false) {
  const base = identity ? normalizePhone(identity) : { ...PHONE_DEFAULTS, label: '' }
  dialog.value = { kind: 'phone-form', inline, error: '', form: { id: identity?.id || null,
    label: base.label || '', country: base.country, dialCode: base.dialCode, province: base.province,
    city: base.city, carrier: base.carrier, planName: base.planName,
    monthlyFee: base.monthlyFee ?? '', dataGB: base.dataGB ?? '', voiceMinutes: base.voiceMinutes ?? '',
    renewDate: base.renewDate || '', note: identity?.note || '', customFields: cfClone(identity) } }
}
async function savePhoneForm() {
  const f = dialog.value.form
  const num = v => v === '' ? null : Number(v)
  if (!f.label.trim()) return dialog.value.error = '手机号显示名不能为空'
  for (const [k, name] of [['monthlyFee', '月费'], ['dataGB', '流量'], ['voiceMinutes', '通话分钟']])
    if (f[k] !== '' && !(Number.isFinite(Number(f[k])) && Number(f[k]) >= 0))
      return dialog.value.error = name + '须为不小于0的数字'
  if (f.renewDate && !/^\d{4}-\d{2}-\d{2}$/.test(f.renewDate))
    return dialog.value.error = '套餐到期/续费日格式须为 YYYY-MM-DD'
  const fields = { label: f.label.trim(), country: (f.country || '').trim() || '中国', dialCode: (f.dialCode || '').trim() || '+86',
    province: (f.province || '').trim(), city: (f.city || '').trim(), carrier: f.carrier, planName: (f.planName || '').trim(),
    monthlyFee: num(f.monthlyFee), dataGB: num(f.dataGB), voiceMinutes: num(f.voiceMinutes), renewDate: f.renewDate,
    note: (f.note || '').trim(), customFields: cfClean(f.customFields) }
  let next = cloneData(); let id = f.id
  if (id) Object.assign(next.identities.find(i => i.id === id), fields)
  else { id = uid('id'); next.identities.push({ id, type: 'phone', ...fields }) }
  next = withLearnedFields(next, 'phone', fields.customFields.map(x => x.name))
  if (!await save(next)) return dialog.value.error = errLine.value
  dialog.value = null
}
// 微信 / 邮箱 / 自定义身份表单
function openIdentityForm(identity) {
  dialog.value = { kind: 'identity-form', error: '', form: { id: identity.id || null, type: identity.type,
    label: identity.label || '', boundPhone: identity.boundPhone || '', service: identity.service || '',
    note: identity.note || '', customFields: cfClone(identity) } }
}
async function saveIdentityForm() {
  const f = dialog.value.form
  if (!f.label.trim()) return dialog.value.error = '显示名不能为空'
  const fields = { label: f.label.trim(), note: (f.note || '').trim(), customFields: cfClean(f.customFields) }
  if (f.type === 'wechat') fields.boundPhone = String(f.boundPhone || '').trim()
  if (f.type === 'email') fields.service = String(f.service || '').trim()
  let next = cloneData(); let id = f.id
  if (id) Object.assign(next.identities.find(i => i.id === id), fields)
  else { id = uid('id'); next.identities.push({ id, type: f.type, ...fields }) }
  next = withLearnedFields(next, f.type, fields.customFields.map(x => x.name))
  if (!await save(next)) return dialog.value.error = errLine.value
  dialog.value = null
}

// ---------- 账号列表 ----------
const listDraft = ref({ query: '', family: '', region: '', main: 'all' }), listApplied = ref({ query: '', family: '', region: '', main: 'all' }), listPage = ref(1)
const filtered = safeComputed('list', () => data.value ? filterAccounts(data.value, { query: listApplied.value.query, family: listApplied.value.family || '全部', region: listApplied.value.region || '全部', main: listApplied.value.main }) : [], [])
const listPageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / 10)))
const pageRows = computed(() => filtered.value.slice((listPage.value - 1) * 10, listPage.value * 10))
const missingMainCount = computed(() => data.value ? accountsMissingMain(data.value).length : 0)
function applyListSearch() { listApplied.value = { ...listDraft.value }; listPage.value = 1 }
function filterMissingMain() { listDraft.value = { ...listDraft.value, main: 'missing' }; applyListSearch() }
function mainLabel(a) { const m = mainIdentityOf(data.value, a); return m ? m.label : '待补' }
function depLabel(a) { if (!a.dependsOnId) return '—'; return data.value?.accounts.find(x => x.id === a.dependsOnId)?.name || '—' }
function rowContextMenu(e, a) { e.preventDefault(); ctxMenu.value = { account: a, x: e.clientX, y: e.clientY } }
function ctxEdit() { const a = ctxMenu.value?.account; ctxMenu.value = null; if (a) openAccountForm(a) }
function ctxCopy() { const a = ctxMenu.value?.account; ctxMenu.value = null; if (a?.username) copyText(a.username, 'ctx-' + a.id) }
function ctxDelete() { const a = ctxMenu.value?.account; ctxMenu.value = null; if (a) askDeleteAccount(a) }

// ---------- 账号详情 ----------
const detailId = ref(null)
const detailAccount = computed(() => data.value?.accounts.find(a => a.id === detailId.value) || null)
const detailMain = computed(() => detailAccount.value ? mainIdentityOf(data.value, detailAccount.value) : null)
const detailGroups = computed(() => data.value && detailAccount.value ? relationsByKind(data.value, detailAccount.value.id) : [])
const detailDependsOn = computed(() => detailAccount.value?.dependsOnId ? data.value?.accounts.find(a => a.id === detailAccount.value.dependsOnId) || null : null)
const detailDependents = computed(() => data.value && detailAccount.value ? dependentsOf(data.value, detailAccount.value.id) : [])
const detailChainNames = computed(() => data.value && detailAccount.value ? dependencyChain(data.value, detailAccount.value.id).map(a => a.name).join(' → ') : '')
const bindAddVisible = ref(false), bindAdd = ref({ identityId: '', kinds: ['login'] })
function openDetail(id) { detailId.value = id; revealed.value = ''; bindAddVisible.value = false; bindAdd.value = { identityId: '', kinds: ['login'] }; go('detail') }
const detailBindOptions = computed(() => {
  if (!data.value || !detailAccount.value) return []
  const bound = new Set(accountBindings(data.value, detailAccount.value.id).map(b => b.identityId))
  return data.value.identities.filter(i => !bound.has(i.id))
})
async function setMainIdentity(account, identity) {
  const next = cloneData(); const a = next.accounts.find(x => x.id === account.id); if (!a) return
  a.mainIdentityId = identity.id
  if (await save(next)) settingsMsg.value = '已设为主身份'
}
async function addDetailBinding() {
  const b = bindAdd.value
  if (!b.identityId) return errLine.value = '请选择要绑定的身份'
  const kinds = [...new Set((b.kinds || []).filter(k => RELATION_KINDS.includes(k)))]
  if (!kinds.length) return errLine.value = '至少选一种关联类型'
  const next = cloneData(); const a = next.accounts.find(x => x.id === detailAccount.value.id); if (!a) return
  const ex = next.bindings.find(x => x.accountId === a.id && x.identityId === b.identityId)
  if (ex) ex.kinds = kinds; else next.bindings.push({ accountId: a.id, identityId: b.identityId, kinds })
  if (!a.mainIdentityId) a.mainIdentityId = b.identityId
  if (!await save(next)) return errLine.value = errLine.value
  bindAddVisible.value = false; bindAdd.value = { identityId: '', kinds: ['login'] }
}
async function removeBinding(accountId, identityId) {
  const next = cloneData(); const a = next.accounts.find(x => x.id === accountId)
  next.bindings = next.bindings.filter(b => !(b.accountId === accountId && b.identityId === identityId))
  if (a && a.mainIdentityId === identityId) a.mainIdentityId = null
  if (await save(next)) dialog.value = null
}

// ---------- 账号表单 ----------
const form = ref(null), formErr = ref('')
function openAccountForm(account) {
  formErr.value = ''; revealed.value = ''
  if (account) {
    const bs = accountBindings(data.value, account.id).map(b => ({ identityId: b.identityId, kinds: [...(b.kinds || ['login'])] }))
    form.value = { id: account.id, name: account.name, category: account.category || '', family: account.family || companyOf(account),
      region: account.region || '', username: account.username || '', password: '', loginMethod: account.loginMethod || '',
      paymentMethod: account.paymentMethod || '', note: account.note || '', dependsOnId: account.dependsOnId || '',
      mainIdentityId: account.mainIdentityId || '', bindings: bs, customFields: cfClone(account) }
  } else {
    form.value = { id: null, name: '', category: categoryOptions.value[0] || '其他', family: '', region: '', username: '',
      password: '', loginMethod: '', paymentMethod: '', note: '', dependsOnId: '', mainIdentityId: '', bindings: [], customFields: [] }
  }
  page.value = 'form'; errLine.value = ''
}
const dependOptions = computed(() => {
  if (!data.value || !form.value) return []
  return data.value.accounts.filter(a => a.id !== form.value.id && !wouldCycle(data.value, form.value.id || '__new__', a.id))
})
function identityOptionsFor(currentId) {
  if (!data.value) return []
  const used = new Set((form.value?.bindings || []).map(b => b.identityId).filter(x => x && x !== currentId))
  return data.value.identities.filter(i => !used.has(i.id) || i.id === currentId)
}
function formAddBinding() {
  if (!form.value) return
  form.value.bindings.push({ identityId: '', kinds: ['login'] })
}
function formRemoveBinding(idx) {
  const f = form.value; const b = f.bindings[idx]; if (!b) return
  if (b.identityId && f.mainIdentityId === b.identityId) f.mainIdentityId = ''
  f.bindings.splice(idx, 1)
}
function onBindingIdentityChange(b) {
  const f = form.value; if (!f || !b.identityId) return
  if (!f.mainIdentityId) f.mainIdentityId = b.identityId
}
function toggleKind(b, k) {
  const i = b.kinds.indexOf(k)
  if (i >= 0) { if (b.kinds.length > 1) b.kinds.splice(i, 1) }
  else b.kinds.push(k)
}
function cancelForm() { const id = form.value?.id; form.value = null; if (id) openDetail(id); else go('list') }
async function saveAccount(force = false) {
  formErr.value = ''
  const f = form.value
  if (!f.name.trim()) return formErr.value = '账号名称不能为空'
  const bindRows = []
  for (const b of f.bindings) {
    if (!b.identityId) continue
    const kinds = [...new Set((b.kinds || []).filter(k => RELATION_KINDS.includes(k)))]
    const ex = bindRows.find(x => x.identityId === b.identityId)
    if (ex) ex.kinds = [...new Set([...ex.kinds, ...kinds])]
    else bindRows.push({ identityId: b.identityId, kinds: kinds.length ? kinds : ['login'] })
  }
  const mainId = f.mainIdentityId && bindRows.some(b => b.identityId === f.mainIdentityId) ? f.mainIdentityId : null
  const identityLabels = bindRows.map(b => data.value.identities.find(i => i.id === b.identityId)?.label).filter(Boolean)
  const dups = findDuplicateAccounts(data.value, { id: f.id, name: f.name, username: f.username, identityLabels })
  if (dups.length && !force) { dialog.value = { kind: 'dup-account',
    message: `已存在：${f.name.trim()} 已有相同用户名/邮箱/手机号（${[...new Set(dups.flatMap(d => d.values))].join('、')}），重复保存会多一条。` }; return }
  const fields = { name: f.name.trim(), category: (f.category || '').trim() || '其他',
    family: (f.family || '').trim() || guessCompany(f.name), region: (f.region || '').trim(),
    username: (f.username || '').trim(), loginMethod: f.loginMethod || '', paymentMethod: (f.paymentMethod || '').trim(),
    note: (f.note || '').trim(), dependsOnId: f.dependsOnId || null, mainIdentityId: mainId, customFields: cfClean(f.customFields) }
  const next = cloneData(); let accId = f.id
  if (accId) {
    const a = next.accounts.find(x => x.id === accId); if (!a) return formErr.value = '账号不存在'
    if (fields.dependsOnId && wouldCycle(next, accId, fields.dependsOnId)) return formErr.value = '依赖关系不能成环'
    Object.assign(a, fields)
  } else {
    accId = uid('acc')
    next.accounts.push({ id: accId, ...fields, createdAt: new Date().toISOString() })
  }
  next.bindings = next.bindings.filter(b => b.accountId !== accId).concat(bindRows.map(b => ({ accountId: accId, identityId: b.identityId, kinds: b.kinds })))
  if (!await save(next)) return formErr.value = errLine.value
  if (f.password) {
    const r = await window.api.setPassword(accId, f.password)
    if (!r.ok) return formErr.value = r.error
    applyData(r.data)
  }
  dialog.value = null
  openDetail(accId)
}
function askDeleteAccount(a) { dialog.value = { kind: 'delete-account', account: a } }
async function deleteAccount() {
  const a = dialog.value.account
  const next = cloneData()
  next.accounts = next.accounts.filter(x => x.id !== a.id)
  next.bindings = next.bindings.filter(b => b.accountId !== a.id)
  for (const x of next.accounts) if (x.dependsOnId === a.id) x.dependsOnId = null
  if (!await save(next)) return
  await window.api.setPassword(a.id, '')
  const r = await window.api.getData(); if (r.ok) applyData(r.data)
  dialog.value = null
  if (page.value === 'detail' || page.value === 'form') go('list')
}
// 密码查看/复制/设置
async function copyPassword() {
  const r = await window.api.copyPassword(detailAccount.value.id)
  if (!r.ok) return errLine.value = r.error
  copied.value = 'password'; setTimeout(() => { if (copied.value === 'password') copied.value = '' }, 2000)
}
function showRevealed(pw) { dialog.value = null; revealed.value = pw; clearTimeout(revealTimer); revealTimer = setTimeout(() => revealed.value = '', 15000) }
async function revealPassword() {
  errLine.value = ''
  const r = await window.api.revealPassword(detailAccount.value.id)
  if (r.ok) return showRevealed(r.password)
  if (r.needMaster) { dialog.value = { kind: 'reveal', error: r.error || '' }; return }
  errLine.value = r.error
}
async function confirmReveal(master) {
  const r = await window.api.revealPassword(detailAccount.value.id, master)
  if (!r.ok) { dialog.value = { kind: 'reveal', error: r.error }; return }
  showRevealed(r.password)
}
async function confirmSetPassword(id, pw) {
  if (!pw) { dialog.value = { kind: 'set-password', id, error: '密码不能为空' }; return }
  const r = await window.api.setPassword(id, pw)
  if (!r.ok) { dialog.value = { kind: 'set-password', id, error: r.error }; return }
  applyData(r.data); dialog.value = null
}

// ---------- 绑定关系页 ----------
const relIdentityId = ref(null), relSearch = ref(''), relErr = ref(''), relAdd = ref({ accountId: '', kinds: ['login'] })
const identityName = i => i.label
const relIdentity = computed(() => data.value?.identities.find(i => i.id === relIdentityId.value) || null)
const relIdentityGroups = computed(() => {
  if (!data.value) return []
  const q = relSearch.value.trim().toLowerCase()
  const list = data.value.identities.filter(i => !q || [i.label, identityMeta(i.type).label, i.note].filter(Boolean).join(' ').toLowerCase().includes(q))
  const types = [...new Set(list.map(i => i.type))]
  return types.map(type => ({ type, label: identityMeta(type).label, items: list.filter(i => i.type === type) }))
})
const relAccounts = computed(() => data.value && relIdentityId.value ? identityAccounts(data.value, relIdentityId.value) : [])
const relAddOptions = computed(() => {
  if (!data.value || !relIdentityId.value) return []
  const bound = new Set(relAccounts.value.map(r => r.account.id))
  return data.value.accounts.filter(a => !bound.has(a.id))
})
watch(relIdentityId, () => { relErr.value = ''; relAdd.value = { accountId: '', kinds: ['login'] } })
watch([page, data], () => {
  if (page.value !== 'relations') return
  if (relIdentityId.value && data.value?.identities.some(i => i.id === relIdentityId.value)) return
  relIdentityId.value = data.value?.identities[0]?.id || null
})
function saveRelAdd() {
  relErr.value = ''
  if (!relIdentityId.value) return relErr.value = '请先在左侧选择身份'
  if (!relAdd.value.accountId) return relErr.value = '请选择账号'
  const kinds = [...new Set((relAdd.value.kinds || []).filter(k => RELATION_KINDS.includes(k)))]
  if (!kinds.length) return relErr.value = '至少选一种关联类型'
  const next = cloneData(); const a = next.accounts.find(x => x.id === relAdd.value.accountId); if (!a) return relErr.value = '账号不存在'
  if (next.bindings.some(b => b.accountId === a.id && b.identityId === relIdentityId.value)) return relErr.value = '已经绑定过这个身份'
  next.bindings.push({ accountId: a.id, identityId: relIdentityId.value, kinds })
  if (!a.mainIdentityId) a.mainIdentityId = relIdentityId.value
  save(next).then(ok => { if (ok) relAdd.value = { accountId: '', kinds: ['login'] }; else relErr.value = errLine.value })
}
function openBindingEdit(account) {
  const b = data.value.bindings.find(x => x.accountId === account.id && x.identityId === relIdentityId.value)
  dialog.value = { kind: 'binding-edit', identityId: relIdentityId.value, accountId: account.id, accountName: account.name, kinds: [...(b?.kinds || ['login'])], error: '' }
}
async function saveBindingEdit() {
  const d = dialog.value
  if (!d.kinds.length) return d.error = '至少选一种关联类型'
  const next = cloneData()
  const b = next.bindings.find(x => x.accountId === d.accountId && x.identityId === d.identityId)
  if (!b) return d.error = '绑定关系已不存在'
  b.kinds = [...new Set(d.kinds)]
  if (!await save(next)) return d.error = errLine.value
  dialog.value = null
}

// ---------- 银行卡 ----------
const cardForm = ref(null), cardErr = ref(''), cardDetailId = ref(null), cardPage = ref(1)
const cardDraft = ref({ query: '', cardType: '', currency: '' }), cardApplied = ref({ query: '', cardType: '', currency: '' })
const shownCards = safeComputed('banks', () => data.value ? filterBanks(data.value, cardApplied.value) : [], [])
const cardPageCount = computed(() => Math.max(1, Math.ceil(shownCards.value.length / 10)))
const cardPageRows = computed(() => shownCards.value.slice((cardPage.value - 1) * 10, cardPage.value * 10))
const cardDetail = computed(() => data.value?.identities.find(i => i.id === cardDetailId.value && i.type === 'bank') || null)
const bankPayments = computed(() => cardDetail.value && data.value ? paymentsOfBank(data.value, cardDetail.value.id) : [])
function applyCardSearch() { cardApplied.value = { ...cardDraft.value }; cardPage.value = 1 }
function openCardForm(card) {
  cardErr.value = ''
  cardForm.value = card ? { id: card.id, ...normalizeBank(card), note: card.note || '', customFields: cfClone(card) }
    : { id: null, ...BANK_DEFAULTS, note: '', customFields: [] }
}
async function saveCard() {
  cardErr.value = ''
  const f = cardForm.value
  if (!f.bank.trim()) return cardErr.value = '银行名字不能为空'
  const num = String(f.cardNumber || '').replace(/[\s-]/g, '')
  if (num && !/^\d{8,23}$/.test(num)) return cardErr.value = '卡号须为8-23位数字'
  if ((f.interbankNo || '').trim() && !/^[0-9A-Za-z-]{4,20}$/.test(f.interbankNo.trim())) return cardErr.value = '联行号格式不正确'
  if (f.expiryDate && !/^\d{4}-\d{2}(-\d{2})?$/.test(f.expiryDate)) return cardErr.value = '到期时间格式须为 YYYY-MM'
  const fields = normalizeBank({ bank: f.bank.trim(), branch: (f.branch || '').trim(), cardType: f.cardType || '信用卡',
    cardNumber: num, interbankNo: (f.interbankNo || '').trim(), address: (f.address || '').trim(), phone: (f.phone || '').trim(),
    expiryDate: f.expiryDate || '', currency: (f.currency || '').trim(), note: (f.note || '').trim(), customFields: cfClean(f.customFields) })
  const next = cloneData()
  if (f.id) Object.assign(next.identities.find(i => i.id === f.id), fields)
  else next.identities.push({ id: uid('id'), type: 'bank', ...fields })
  if (await save(next)) cardForm.value = null; else cardErr.value = errLine.value
}
async function deleteCard(card) {
  const next = cloneData()
  next.identities = next.identities.filter(i => i.id !== card.id)
  next.bindings = next.bindings.filter(b => b.identityId !== card.id)
  for (const i of next.identities) if (i.type === 'payment' && i.bankId === card.id) i.bankId = null
  for (const a of next.accounts) if (a.mainIdentityId === card.id) a.mainIdentityId = null
  if (await save(next)) { dialog.value = null; if (cardDetailId.value === card.id) cardDetailId.value = null; if (cardForm.value?.id === card.id) cardForm.value = null }
}

// ---------- 钱包 / 支付 ----------
const payForm = ref(null), payErr = ref(''), payDetailId = ref(null), payPage = ref(1)
const payDraft = ref({ query: '', region: '', payType: '' }), payApplied = ref({ query: '', region: '', payType: '' })
const payments = safeComputed('payments', () => data.value ? filterPayments(data.value, payApplied.value) : [], [])
const payPageCount = computed(() => Math.max(1, Math.ceil(payments.value.length / 10)))
const payPageRows = computed(() => payments.value.slice((payPage.value - 1) * 10, payPage.value * 10))
const payDetail = computed(() => data.value?.identities.find(i => i.id === payDetailId.value && i.type === 'payment') || null)
const payDetailChain = computed(() => payDetail.value && data.value ? paymentChain(data.value, payDetail.value.id) : null)
const bankOptions = computed(() => (data.value?.identities || []).filter(i => i.type === 'bank'))
function applyPaySearch() { payApplied.value = { ...payDraft.value }; payPage.value = 1 }
const looksSecret = v => { const t = String(v ?? '').trim(); if (!t) return false
  if (/^\d{13,19}$/.test(t.replace(/[\s-]/g, ''))) return true
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(t) || /^0x[0-9a-fA-F]{40,}$/.test(t)) return true
  if (/私钥|助记词|private\s*key|mnemonic|seed\s*phrase/i.test(t)) return true
  const w = t.split(/\s+/); return (w.length === 12 || w.length === 24) && w.every(x => /^[a-z]+$/.test(x)) }
function openPayForm(pay) {
  payErr.value = ''
  payForm.value = pay ? { id: pay.id, label: pay.label, payType: pay.payType || '支付平台', region: pay.region || '',
      currency: pay.currency || '', tail: pay.tail || '', bankId: pay.bankId || '', platform: pay.platform || '', note: pay.note || '', customFields: cfClone(pay) }
    : { id: null, label: '', payType: payTypeOptions.value[0] || '', region: payRegionOptions.value[0] || '', currency: currencyOptions.value[0] || '', tail: '', bankId: '', platform: '', note: '', customFields: [] }
}
async function savePayment() {
  payErr.value = ''
  const f = payForm.value
  if (!f.label.trim()) return payErr.value = '支付工具名称不能为空'
  if (f.tail && !/^\d{4}$/.test(String(f.tail).trim())) return payErr.value = '尾号只能是4位数字（只记后四位）'
  for (const v of [f.label, f.platform, f.note, f.tail, ...cfClean(f.customFields).map(x => x.value)]) if (looksSecret(v))
    return payErr.value = '禁止保存完整卡号/私钥/助记词，只记尾号和平台'
  const fields = { label: f.label.trim(), payType: f.payType, region: f.region, currency: (f.currency || '').trim(),
    tail: (f.tail || '').trim(), bankId: f.bankId || null, platform: (f.platform || '').trim(), note: (f.note || '').trim(), customFields: cfClean(f.customFields) }
  const next = cloneData()
  if (f.id) Object.assign(next.identities.find(i => i.id === f.id), fields)
  else next.identities.push({ id: uid('id'), type: 'payment', ...fields })
  if (await save(next)) payForm.value = null; else payErr.value = errLine.value
}
async function deletePayment(pay) {
  const next = cloneData()
  next.identities = next.identities.filter(i => i.id !== pay.id)
  next.bindings = next.bindings.filter(b => b.identityId !== pay.id)
  for (const a of next.accounts) if (a.mainIdentityId === pay.id) a.mainIdentityId = null
  if (await save(next)) { dialog.value = null; if (payDetailId.value === pay.id) payDetailId.value = null; if (payForm.value?.id === pay.id) payForm.value = null }
}

// ---------- 证件：按类型定张数，只有身份证分正反面，其余按上传顺序编号 ----------
const docForm = ref(null), docErr = ref(''), docDetailId = ref(null), docPage = ref(1)
const docDraft = ref({ query: '', docType: '' }), docApplied = ref({ query: '', docType: '' })
const docThumbs = ref({}), docBigPhoto = ref(null)
const docTypes = computed(() => data.value ? documentTypeOptions(data.value) : [])
const documents = safeComputed('documents', () => data.value ? filterDocuments(data.value, docApplied.value) : [], [])
const docPageCount = computed(() => Math.max(1, Math.ceil(documents.value.length / 10)))
const docPageRows = computed(() => documents.value.slice((docPage.value - 1) * 10, docPage.value * 10))
const allDocuments = computed(() => data.value?.documents || [])
const docDetail = computed(() => allDocuments.value.find(d => d.id === docDetailId.value) || null)
const docPhotoSlots = computed(() => docForm.value
  ? Array.from({ length: clampPhotoCount(docForm.value.photoCount) }, (_, i) => i) : [])
function applyDocSearch() { docApplied.value = { ...docDraft.value }; docPage.value = 1 }
function onDocTypeChange() {
  if (!docForm.value) return
  const known = docTypes.value.find(t => t.name === docForm.value.docType)
  if (known) setDocPhotoCount(known.photoCount)
}
function setDocPhotoCount(n) {
  if (!docForm.value) return
  const count = clampPhotoCount(n), f = docForm.value
  f.photoCount = count
  f.photos = Array.from({ length: count }, (_, i) => f.photos?.[i] || null)
  f.previews = Array.from({ length: count }, (_, i) => f.previews?.[i] || '')
}
async function loadDocThumbs() {
  const next = {}; let failed = ''
  for (const d of allDocuments.value) {
    const doc = normalizeDocument(d)
    for (let i = 0; i < doc.photos.length; i++) {
      if (!doc.photos[i]?.has && !doc.photos[i]?.data) continue
      try {
        const r = await window.api.getPhoto(doc.id, i)
        if (r.ok) next[doc.id + ':' + i] = r.dataUrl
        else failed = r.error || '个别证件照片加载失败'
      } catch (e) { failed = String(e?.message || e) }
    }
  }
  docThumbs.value = next; setModuleError('documents', failed)
}
async function openDocuments() { go('documents'); try { await loadDocThumbs() } catch (e) { setModuleError('documents', e) } }
function openDocForm(doc) {
  docErr.value = ''
  if (doc) {
    const d = normalizeDocument(doc)
    docForm.value = { id: d.id, docType: d.docType, photoCount: d.photoCount, holderName: d.holderName || '',
      holderPinyin: d.holderPinyin || '', docNumber: d.docNumber || '', expiryDate: d.expiryDate || '',
      issuer: d.issuer || '', note: d.note || '', customFields: cfClone(d),
      photos: d.photos.map(p => p ? { ...p } : null),
      previews: d.photos.map((p, i) => docThumbs.value[d.id + ':' + i] || '') }
  } else { const t = docTypes.value[0] || { name: '其他', photoCount: 1 }
    docForm.value = { id: null, ...DOCUMENT_DEFAULTS, docType: t.name, photoCount: t.photoCount,
      photos: Array.from({ length: t.photoCount }, () => null), previews: Array.from({ length: t.photoCount }, () => ''), customFields: [] } }
}
async function pickDocPhoto(index) {
  try {
    const r = await window.api.pickPhoto()
    if (!r.ok) { if (!r.canceled) docErr.value = r.error; return }
    docForm.value.photos[index] = r.photo
    docForm.value.previews[index] = 'data:' + r.photo.mime + ';base64,' + r.photo.data
  } catch (e) { docErr.value = String(e?.message || e) }
}
function dropDocPhoto(index, e) {
  e.preventDefault()
  const f = e.dataTransfer?.files?.[0]; if (!f) return
  if (!f.type.startsWith('image/')) return docErr.value = '只能拖入图片文件'
  if (f.size > 12 * 1024 * 1024) return docErr.value = '照片过大（单张不超过12MB），请压缩后再上传'
  const reader = new FileReader()
  reader.onload = () => {
    const dataUrl = String(reader.result)
    docForm.value.photos[index] = { name: f.name, mime: f.type, size: f.size, data: dataUrl.split(',')[1] }
    docForm.value.previews[index] = dataUrl
  }
  reader.readAsDataURL(f)
}
function removeDocPhoto(index) { docForm.value.photos[index] = null; docForm.value.previews[index] = '' }
async function saveDocument() {
  docErr.value = ''
  const f = docForm.value
  if (!f.docType.trim()) return docErr.value = '证件分类不能为空'
  if (f.expiryDate && !/^\d{4}-\d{2}(-\d{2})?$/.test(f.expiryDate)) return docErr.value = '有效期格式须为 YYYY-MM-DD'
  const photoCount = clampPhotoCount(f.photoCount)
  const fields = { docType: f.docType.trim(), photoCount, holderName: f.holderName.trim(), holderPinyin: f.holderPinyin.trim(),
    docNumber: f.docNumber.trim(), expiryDate: f.expiryDate, issuer: f.issuer.trim(), note: f.note.trim(),
    customFields: cfClean(f.customFields),
    photos: Array.from({ length: photoCount }, (_, i) => f.photos?.[i] || null) }
  let next = cloneData()
  if (!documentTypeOptions(next).some(t => t.name === fields.docType))
    next = setTaxonomy(next, 'documentTypes', [...documentTypeOptions(next), { name: fields.docType, photoCount }])
  if (f.id) Object.assign(next.documents.find(d => d.id === f.id), fields)
  else next.documents.push({ id: uid('doc'), ...fields })
  if (await save(next)) { docForm.value = null; await loadDocThumbs() } else docErr.value = errLine.value
}
async function deleteDocument(doc) {
  const next = cloneData()
  next.documents = next.documents.filter(d => d.id !== doc.id)
  if (await save(next)) { dialog.value = null; if (docDetailId.value === doc.id) docDetailId.value = null; await loadDocThumbs() }
}
async function showBigPhoto(doc, index) {
  try {
    const r = await window.api.getPhoto(doc.id, index)
    if (r.ok) docBigPhoto.value = { dataUrl: r.dataUrl, title: documentLabel(doc) + ' ' + photoLabel(doc.docType, index) }
    else setModuleError('documents', r.error)
  } catch (e) { setModuleError('documents', e) }
}

// ---------- 设置 ----------
async function setLockMinutes(v) {
  const next = cloneData(); next.settings = { ...next.settings, lockMinutes: Number(v) }
  if (await save(next)) settingsMsg.value = '自动锁定已更新'
}
async function confirmChangePassword(oldPw, newPw, newPw2) {
  if (newPw !== newPw2) { dialog.value = { kind: 'change-pw', error: '两次输入的新主密码不一致' }; return }
  const r = await window.api.changePassword(oldPw, newPw)
  if (!r.ok) { dialog.value = { kind: 'change-pw', error: r.error }; return }
  dialog.value = null; settingsMsg.value = '主密码已修改' + (r.touchNotice ? '；' + r.touchNotice : ''); refreshStatus()
}
async function exportBackup() {
  const r = await window.api.exportBackup()
  settingsMsg.value = r.ok ? '加密备份已导出：' + r.path : (r.canceled ? '' : r.error)
}
async function confirmImport(password) {
  const r = await window.api.importBackup(password)
  if (!r.ok) { if (!r.canceled) dialog.value = { kind: 'import', error: r.error }; else dialog.value = null; return }
  applyData(r.data); dialog.value = null; settingsMsg.value = '备份已恢复'
}
async function viewLog() { const r = await window.api.readLog(); logText.value = r.text || '（暂无日志）'; dialog.value = { kind: 'log' } }
async function checkUpdate() {
  updateMsg.value = '正在检查…'
  const r = await window.api.checkUpdate()
  if (!r.ok) return updateMsg.value = r.error
  if (r.status === 'no-release') return updateMsg.value = '暂无发布版本，无法确认是否最新'
  updateMsg.value = compareVersion(r.latest, APP_VERSION) > 0
    ? `有新版本 ${r.latest}，请到 GitHub 下载` : `已是最新版本（${APP_VERSION}）`
}
function openDataDir() { window.api.openDataDir() }
async function clearSeed() {
  const { data: next, removed } = clearSeedData(cloneData())
  dialog.value = null
  if (await save(next)) settingsMsg.value = `示例数据已清空（账号${removed.accounts}、身份${removed.identities}、证件${removed.documents}），真实数据保留`
}
async function choosePhotoDir() {
  const r = await window.api.choosePhotoDir()
  if (r.ok) { applyData(r.data); settingsMsg.value = '证件照片默认目录已改：' + r.photoDir }
  else if (!r.canceled) settingsMsg.value = r.error
}
async function resetPhotoDir() {
  const next = cloneData(); next.settings = { ...next.settings, photoDir: '' }
  if (await save(next)) settingsMsg.value = '证件照片默认目录已恢复为下载目录'
}
const settingsDocTypes = computed(() => docTypes.value)
function activeNav() {
  if (['list', 'detail', 'form'].includes(page.value)) return 'list'
  return page.value
}
</script>

<template>
  <div class="app" :class="{ 'locked-blur': locked }">
    <aside class="side">
      <div v-if="!locked" class="brand"><img class="brand-icon" :src="appIcon" alt="">MyInfo</div>
      <div class="nav" :class="{ on: activeNav() === 'overview' }" @click="go('overview')">数据</div>
      <div class="nav" :class="{ on: activeNav() === 'list' }" @click="go('list')">账号</div>
      <div class="nav" :class="{ on: activeNav() === 'relations' }" @click="go('relations')">绑定关系</div>
      <div class="nav" :class="{ on: activeNav() === 'banks' }" @click="go('banks')">银行卡</div>
      <div class="nav" :class="{ on: activeNav() === 'payments' }" @click="go('payments')">钱包 / 支付</div>
      <div class="nav" :class="{ on: activeNav() === 'documents' }" @click="openDocuments">证件</div>
      <div class="nav" :class="{ on: activeNav() === 'settings' }" @click="go('settings')">设置 / 安全</div>
    </aside>
    <main class="main">
      <div v-if="errLine" class="err">{{ errLine }}</div>
      <template v-for="(msg, name) in moduleErrors" :key="name"><div v-if="msg" class="err module-err">
        {{ { status: '状态模块', data: '数据模块', overview: '数据模块', documents: '证件模块', settings: '设置模块', list: '账号模块', detail: '账号模块', relations: '绑定关系模块', banks: '银行卡模块', payments: '支付模块' }[name] || name }}加载失败：{{ msg }}
        <button class="btn sm" @click="retryModule(name)">重试</button>
      </div></template>

      <!-- ========== 数据页：身份切换 + 搜索 + 卡片 ========== -->
      <section v-if="data && page === 'overview'">
        <div class="page-title-row">
          <h2 class="page-title">数据</h2>
          <span v-if="idType === 'phone' && overviewIdentities.length" class="hint">手机号月费合计：<b>{{ phoneTotal }}</b> 元/月</span>
        </div>
        <div class="toolbar-card identity-toolbar">
          <div class="seg">
            <button v-for="t in idTabs" :key="t.type" class="btn sm seg-btn" :class="{ on: idType === t.type }" @click="switchIdentityType(t.type)">{{ t.label }}<span class="cnt">{{ t.count }}</span></button>
          </div>
          <input v-model="idDraft.query" class="search" placeholder="搜索身份信息（名称 / 字段名 / 值）…" @keyup.enter="applyIdentitySearch">
          <button class="btn pri search-btn" @click="applyIdentitySearch">搜索</button>
          <button class="btn add-btn" @click="openIdentityAdd">＋ 新增身份</button>
        </div>
        <div class="identity-grid adaptive-grid" style="margin-top:14px">
          <div v-for="i in overviewIdentities" :key="i.id" class="card identity-card">
            <div class="card-head"><b class="card-title">{{ i.label }}</b><span class="badge">{{ identityMeta(i.type).label }}</span></div>
            <div class="info-row" v-for="[k, v] in identityDetailLines(data, i)" :key="k"><span class="id-key">{{ k }}</span><span class="id-val">{{ v }}</span></div>
            <div class="info-row"><span class="id-key">已绑定</span><span class="id-val"><span class="link" @click="relIdentityId = i.id; go('relations')">{{ bindCount(i.id) }} 个账号</span></span></div>
            <div class="card-actions">
              <button class="btn sm" @click="openIdentityEdit(i)">编辑</button>
              <button class="btn sm danger" @click="dialog = { kind: 'delete-identity', item: i, typeLabel: identityMeta(i.type).label }">删除</button>
            </div>
          </div>
        </div>
        <div v-if="!overviewIdentities.length" class="empty card">还没有{{ idType === 'all' ? '' : identityMeta(idType).label }}信息，点「＋ 新增身份」添加。</div>
      </section>

      <!-- ========== 账号列表 ========== -->
      <section v-if="data && page === 'list'">
        <div class="page-title-row">
          <h2 class="page-title">账号列表</h2>
          <button class="btn pri add-account-btn" @click="openAccountForm(null)">＋ 新增账号</button>
        </div>
        <div class="list-toolbar account-toolbar">
          <input v-model="listDraft.query" class="search" placeholder="搜索账号 / 用户名 / 手机号 / 邮箱 / 自定义字段…" @keyup.enter="applyListSearch">
          <select v-model="listDraft.family"><option value="">全部公司</option><option v-for="c in companyOptions" :key="c">{{ c }}</option></select>
          <select v-model="listDraft.region"><option value="">全部地区</option><option v-for="r in regionOptions" :key="r">{{ r }}</option></select>
          <select v-model="listDraft.main"><option value="all">全部归属</option><option value="set">已有主身份</option><option value="missing">待补主身份</option></select>
          <button class="btn pri search-btn" @click="applyListSearch">搜索</button>
        </div>
        <div v-if="missingMainCount" class="banner-warning">有 {{ missingMainCount }} 个账号还没设置主身份（未归属，点开账号编辑可指定）。<span class="link" @click="filterMissingMain">只看待补</span></div>
        <div class="table-wrap" style="margin-top:12px"><table class="data-table account-table">
          <thead><tr><th>账号</th><th>公司</th><th>地区</th><th>用户名</th><th>主身份</th><th>登录方式</th><th>依赖</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="a in pageRows" :key="a.id" class="click account-row" @click="openDetail(a.id)" @contextmenu="rowContextMenu($event, a)">
              <td><b>{{ a.name }}</b><span v-if="!mainIdentityOf(data, a)" class="tag-warn">待补主身份</span></td>
              <td>{{ companyOf(a) || '—' }}</td><td>{{ a.region || '—' }}</td><td>{{ a.username || '—' }}</td>
              <td>{{ mainLabel(a) }}</td><td>{{ a.loginMethod || '—' }}</td><td>{{ depLabel(a) }}</td>
              <td class="row-actions" @click.stop>
                <button class="btn sm" @click="openDetail(a.id)">详情</button>
                <button class="btn sm" @click="openAccountForm(a)">编辑</button>
                <button class="btn sm danger" @click="askDeleteAccount(a)">删除</button>
              </td>
            </tr>
            <tr v-if="!pageRows.length"><td colspan="8" class="empty-cell">还没有账号或没有匹配结果，点「＋ 新增账号」添加。</td></tr>
          </tbody></table></div>
        <div class="pager"><button class="btn page-btn" :disabled="listPage <= 1" @click="listPage--">上一页</button>
          <span>第 {{ listPage }} / {{ listPageCount }} 页（每页10条，共{{ filtered.length }}条）</span>
          <button class="btn page-btn" :disabled="listPage >= listPageCount" @click="listPage++">下一页</button></div>
      </section>

      <!-- ========== 账号详情 ========== -->
      <section v-if="data && page === 'detail' && detailAccount">
        <div class="page-head"><button class="btn back-btn" @click="go('list')">← 返回账号列表</button></div>
        <div class="detail-hero card">
          <div class="detail-hero-main">
            <h2 class="detail-title">{{ detailAccount.name }}</h2>
            <div class="chips"><span class="badge">公司 {{ companyOf(detailAccount) }}</span><span class="badge">地区 {{ detailAccount.region || '未填' }}</span><span class="badge">分类 {{ detailAccount.category }}</span><span v-if="detailAccount.loginMethod" class="badge">登录 {{ detailAccount.loginMethod }}</span></div>
          </div>
          <div class="detail-hero-actions">
            <button class="btn" @click="openAccountForm(detailAccount)">编辑账号</button>
            <button class="btn danger" @click="askDeleteAccount(detailAccount)">删除账号</button>
          </div>
        </div>
        <div class="detail-grid">
          <div class="card">
            <b class="t">账号信息</b>
            <div class="kv"><span class="lb">用户名</span><span class="kv-val">{{ detailAccount.username || '未填' }}</span>
              <button v-if="detailAccount.username" class="btn sm" @click="copyText(detailAccount.username, 'username')">{{ copied === 'username' ? '已复制' : '复制' }}</button></div>
            <div class="kv"><span class="lb">密码</span>
              <span v-if="revealed" class="kv-val plain-pw">{{ revealed }}</span>
              <span v-else class="kv-val">{{ maskPassword(hasPassword(detailAccount.id), cipherOf(detailAccount)) }}</span>
              <template v-if="hasPassword(detailAccount.id)">
                <button class="btn sm" @click="revealPassword">查看</button>
                <button class="btn sm" @click="copyPassword">{{ copied === 'password' ? '已复制' : '复制密码' }}</button>
              </template>
              <button class="btn sm" @click="dialog = { kind: 'set-password', id: detailAccount.id, error: '' }">{{ hasPassword(detailAccount.id) ? '改密码' : '设置密码' }}</button>
            </div>
            <div class="kv"><span class="lb">主身份</span><span class="kv-val" v-if="detailMain"><span class="badge">{{ identityMeta(detailMain.type).label }}</span> {{ detailMain.label }}</span><span class="kv-val" v-else><span class="tag-warn">待补主身份</span></span></div>
            <div class="kv"><span class="lb">付款方式</span><span class="kv-val">{{ detailAccount.paymentMethod || '未填' }}</span></div>
            <div class="kv"><span class="lb">依赖账号</span><span class="kv-val">{{ detailDependsOn ? detailDependsOn.name : '无' }}</span></div>
            <div class="kv"><span class="lb">依赖链</span><span class="kv-val">{{ detailChainNames }}</span></div>
            <div class="kv"><span class="lb">备注</span><span class="kv-val">{{ detailAccount.note || '未填' }}</span></div>
            <div v-for="f in detailAccount.customFields || []" :key="f.name" class="kv"><span class="lb">{{ f.name }}</span><span class="kv-val">{{ f.value }}</span></div>
          </div>
          <div class="card">
            <b class="t">绑定身份</b>
            <div v-for="g in detailGroups" :key="g.kind" class="rel-group">
              <div class="rel-kind">{{ g.label }}</div>
              <div v-for="i in g.identities" :key="i.id" class="rel-item">
                <span><span class="badge">{{ identityMeta(i.type).label }}</span> {{ i.label }}</span>
                <span class="rel-item-actions">
                  <span v-if="detailAccount.mainIdentityId === i.id" class="badge badge-main">主身份</span>
                  <button v-else class="btn sm" @click="setMainIdentity(detailAccount, i)">设为主身份</button>
                  <button class="btn sm danger" @click="dialog = { kind: 'remove-binding', accountId: detailAccount.id, identityId: i.id, label: i.label }">解绑</button>
                </span>
              </div>
            </div>
            <div v-if="!detailGroups.length" class="hint">还没有绑定任何身份。</div>
            <div v-if="bindAddVisible && detailBindOptions.length" class="bind-add-box">
              <select v-model="bindAdd.identityId"><option value="">选择要绑定的身份…</option><option v-for="i in detailBindOptions" :key="i.id" :value="i.id">{{ identityMeta(i.type).label }} · {{ i.label }}</option></select>
              <span class="kind-checks"><label v-for="k in RELATION_KINDS" :key="k" class="kind-check"><input type="checkbox" :value="k" v-model="bindAdd.kinds"> {{ RELATION_META[k].label }}</label></span>
              <button class="btn pri sm" @click="addDetailBinding">确认添加</button>
              <button class="btn sm" @click="bindAddVisible = false">取消</button>
            </div>
            <div v-else-if="!detailBindOptions.length && !detailGroups.length" class="hint">还没有任何身份，请先到「数据」页新增身份。</div>
            <button v-if="!bindAddVisible && detailBindOptions.length" class="btn sm pri" style="margin-top:10px" @click="bindAddVisible = true">＋ 添加绑定身份</button>
            <template v-if="detailDependents.length">
              <hr><b class="t">谁依赖我（{{ detailDependents.length }}）</b>
              <div v-for="d in detailDependents" :key="d.id" class="rel-item"><span class="link" @click="openDetail(d.id)">{{ d.name }}</span></div>
            </template>
          </div>
        </div>
      </section>

      <!-- ========== 账号表单 ========== -->
      <section v-if="data && page === 'form' && form">
        <div class="page-head"><button class="btn back-btn" @click="cancelForm">← 返回</button></div>
        <h2 class="page-title">{{ form.id ? '编辑账号' : '添加账号' }}</h2>
        <div class="form-card card">
          <div class="form-grid">
            <label class="field"><span>账号名称 *</span><input id="account-name" v-model="form.name" placeholder="如 ChatGPT"></label>
            <label class="field"><span>公司</span><input id="account-company" v-model="form.family" list="company-list" placeholder="如 Google，可自定义"><datalist id="company-list"><option v-for="c in companyOptions" :key="c" :value="c"></option></datalist></label>
            <label class="field"><span>地区</span><input id="account-region" v-model="form.region" list="region-list" placeholder="如 美国 / 中国大陆，可自定义"><datalist id="region-list"><option v-for="r in regionOptions" :key="r" :value="r"></option></datalist></label>
            <label class="field"><span>分类</span><input id="account-category" v-model="form.category" list="category-list" placeholder="如 互联网 / 银行，可自定义"><datalist id="category-list"><option v-for="c in categoryOptions" :key="c" :value="c"></option></datalist></label>
            <label class="field"><span>用户名</span><input id="account-username" v-model="form.username" placeholder="用户名 / 邮箱 / 手机号"></label>
            <label class="field"><span>登录方式</span><select id="account-login-method" v-model="form.loginMethod"><option value="">未填</option><option v-for="m in LOGIN_METHODS" :key="m">{{ m }}</option></select></label>
            <label class="field"><span>{{ form.id ? '新密码（留空则不修改）' : '密码（可选）' }}</span><input id="account-password" v-model="form.password" type="password" placeholder="整库加密保存"></label>
            <label class="field"><span>付款方式</span><input v-model="form.paymentMethod" list="paymethod-list" placeholder="如 微信支付 / Apple Pay"><datalist id="paymethod-list"><option v-for="p in payMethodOptions" :key="p" :value="p"></option></datalist></label>
            <label class="field"><span>依赖账号</span><select id="account-depends" v-model="form.dependsOnId"><option value="">无</option><option v-for="a in dependOptions" :key="a.id" :value="a.id">{{ a.name }}</option></select></label>
          </div>
          <div class="sub-card">
            <div class="sub-head"><b class="t">绑定身份与主身份</b><span class="hint">主身份决定账号归属；没有主身份的账号视为未归属，会提示补齐。</span></div>
            <div v-for="(b, idx) in form.bindings" :key="idx" class="bind-row">
              <select v-model="b.identityId" class="bind-id-select" @change="onBindingIdentityChange(b)">
                <option value="">选择身份…</option>
                <option v-for="i in identityOptionsFor(b.identityId)" :key="i.id" :value="i.id">{{ identityMeta(i.type).label }} · {{ i.label }}</option>
              </select>
              <span class="kind-checks"><label v-for="k in RELATION_KINDS" :key="k" class="kind-check"><input type="checkbox" :checked="b.kinds.includes(k)" @change="toggleKind(b, k)"> {{ RELATION_META[k].label }}</label></span>
              <label class="main-radio"><input type="radio" name="mainIdentity" :value="b.identityId" :checked="form.mainIdentityId === b.identityId" :disabled="!b.identityId" @change="form.mainIdentityId = b.identityId"> 主身份</label>
              <button class="btn sm danger" @click="formRemoveBinding(idx)">移除</button>
            </div>
            <div v-if="!form.bindings.length" class="hint">还没有绑定身份。</div>
            <button class="btn sm" @click="formAddBinding">＋ 添加绑定身份</button>
          </div>
          <div class="sub-card">
            <div class="sub-head"><b class="t">自定义字段</b><button class="btn sm" @click="cfAdd(form)">＋ 新增字段</button></div>
            <div v-for="(f, idx) in form.customFields" :key="idx" class="cf-row">
              <input v-model="f.name" placeholder="字段名"><input v-model="f.value" placeholder="值"><button class="btn sm danger" @click="cfRemove(form, idx)">删字段</button>
            </div>
            <div v-if="!form.customFields.length" class="hint">字段不够就自己加。</div>
          </div>
          <label class="field"><span>备注</span><textarea v-model="form.note" rows="2" placeholder="备注"></textarea></label>
          <div v-if="formErr" class="err">{{ formErr }}</div>
          <div class="form-actions"><button class="btn pri save-btn" @click="saveAccount(false)">保存账号</button><button class="btn" @click="cancelForm">取消</button></div>
        </div>
      </section>

      <!-- ========== 绑定关系 ========== -->
      <section v-if="data && page === 'relations'">
        <div class="page-title-row"><h2 class="page-title">绑定关系</h2><span class="hint">以身份为中心：看它绑了哪些账号，可增删绑定、选关联类型。</span></div>
        <div class="rel-layout">
          <aside class="card rel-side">
            <input v-model="relSearch" class="search" placeholder="搜索身份…">
            <div class="rel-id-list">
              <div v-for="grp in relIdentityGroups" :key="grp.type" class="rel-id-group">
                <div class="rel-id-type">{{ grp.label }} <small>{{ grp.items.length }}</small></div>
                <div v-for="i in grp.items" :key="i.id" class="rel-id-item" :class="{ on: relIdentityId === i.id }" @click="relIdentityId = i.id">{{ i.label }}<span class="cnt">{{ bindCount(i.id) }}</span></div>
              </div>
              <div v-if="!relIdentityGroups.length" class="hint">还没有身份，请先到「数据」页新增。</div>
            </div>
          </aside>
          <div class="card rel-main" v-if="relIdentity">
            <div class="card-head"><b class="card-title">{{ relIdentity.label }}</b><span class="badge">{{ identityMeta(relIdentity.type).label }}</span><span class="hint">共绑定 {{ relAccounts.length }} 个账号</span></div>
            <div class="info-row" v-for="[k, v] in identityDetailLines(data, relIdentity)" :key="k"><span class="id-key">{{ k }}</span><span class="id-val">{{ v }}</span></div>
            <hr>
            <b class="t">绑定的账号</b>
            <div v-for="r in relAccounts" :key="r.account.id" class="rel-account-row">
              <span class="link" @click="openDetail(r.account.id)">{{ r.account.name }}</span>
              <span class="kind-tags"><span v-for="k in r.kinds" :key="k" class="badge">{{ RELATION_META[k].short }}</span></span>
              <span class="rel-account-actions"><button class="btn sm" @click="openBindingEdit(r.account)">改类型</button><button class="btn sm danger" @click="dialog = { kind: 'delete-binding', identityId: relIdentity.id, accountId: r.account.id, accountName: r.account.name }">解绑</button></span>
            </div>
            <div v-if="!relAccounts.length" class="hint">这个身份还没绑定任何账号。</div>
            <div class="rel-add-row">
              <select v-model="relAdd.accountId"><option value="">选择账号…</option><option v-for="a in relAddOptions" :key="a.id" :value="a.id">{{ a.name }}</option></select>
              <span class="kind-checks"><label v-for="k in RELATION_KINDS" :key="k" class="kind-check"><input type="checkbox" :value="k" v-model="relAdd.kinds"> {{ RELATION_META[k].label }}</label></span>
              <button class="btn pri" @click="saveRelAdd">添加绑定</button>
            </div>
            <div v-if="relErr" class="err">{{ relErr }}</div>
          </div>
          <div class="card rel-main" v-else><div class="empty">左侧选择一个身份，查看它绑定的账号。</div></div>
        </div>
      </section>

      <!-- ========== 银行卡 ========== -->
      <section v-if="data && page === 'banks'">
        <div class="page-title-row"><h2 class="page-title">银行卡</h2><button class="btn pri add-card-btn" @click="openCardForm(null)">＋ 新增银行卡</button></div>
        <div class="list-toolbar">
          <input v-model="cardDraft.query" class="search" placeholder="搜索银行 / 支行 / 卡号 / 联行号 / 自定义字段…" @keyup.enter="applyCardSearch">
          <select v-model="cardDraft.cardType"><option value="">全部卡种</option><option v-for="t in cardTypeOptions" :key="t">{{ t }}</option></select>
          <select v-model="cardDraft.currency"><option value="">全部币种</option><option v-for="c in currencyOptions" :key="c">{{ c }}</option></select>
          <button class="btn pri search-btn" @click="applyCardSearch">搜索</button>
        </div>
        <div class="table-wrap" style="margin-top:12px"><table class="data-table bank-table">
          <thead><tr><th>银行 / 开户行支行</th><th>卡种</th><th>币种</th><th>到期时间</th><th>出钱给</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="c in cardPageRows" :key="c.id">
              <td><b>{{ (normalizeBank(c).bank || '银行卡') }}</b><span v-if="c.branch"> · {{ c.branch }}</span></td>
              <td>{{ c.cardType || '—' }}</td><td>{{ c.currency || '—' }}</td><td>{{ c.expiryDate || '—' }}</td>
              <td>{{ (paymentsOfBank(data, c.id).map(p => p.label).join('、')) || '—' }}</td>
              <td class="row-actions">
                <button class="btn sm" @click="cardDetailId = c.id">详情</button>
                <button class="btn sm" @click="openCardForm(c)">编辑</button>
                <button class="btn sm danger" @click="dialog = { kind: 'delete-card', card: c }">删除</button>
              </td>
            </tr>
            <tr v-if="!cardPageRows.length"><td colspan="6" class="empty-cell">还没有银行卡或没有匹配结果。</td></tr>
          </tbody></table></div>
        <div class="pager"><button class="btn page-btn" :disabled="cardPage <= 1" @click="cardPage--">上一页</button>
          <span>第 {{ cardPage }} / {{ cardPageCount }} 页（每页10条，共{{ shownCards.length }}条）</span>
          <button class="btn page-btn" :disabled="cardPage >= cardPageCount" @click="cardPage++">下一页</button></div>
        <div v-if="cardDetail" class="overlay" @click.self="cardDetailId = null"><div class="dialog card form-dialog">
          <b class="t">{{ normalizeBank(cardDetail).bank || '银行卡' }} 详情</b>
          <div class="formrow"><span class="lb">开户行支行</span> {{ cardDetail.branch || '—' }}</div>
          <div class="formrow"><span class="lb">卡种 / 币种</span> {{ cardDetail.cardType || '—' }} · {{ cardDetail.currency || '—' }}</div>
          <div class="formrow"><span class="lb">完整卡号</span> {{ formatCardNumber(cardDetail.cardNumber) || '—' }}
            <button v-if="cardDetail.cardNumber" class="btn sm" @click="copyText(cardDetail.cardNumber, 'cardno')">{{ copied === 'cardno' ? '已复制' : '复制卡号' }}</button></div>
          <div class="formrow"><span class="lb">联行号</span> {{ cardDetail.interbankNo || '—' }}</div>
          <div class="formrow"><span class="lb">到期时间</span> {{ cardDetail.expiryDate || '—' }}</div>
          <div class="formrow"><span class="lb">地址</span> {{ cardDetail.address || '—' }}</div>
          <div class="formrow"><span class="lb">电话</span> {{ cardDetail.phone || '—' }}</div>
          <div class="formrow"><span class="lb">备注</span> {{ cardDetail.note || '—' }}</div>
          <div v-for="f in cardDetail.customFields || []" :key="f.name" class="formrow"><span class="lb">{{ f.name }}</span> {{ f.value }}</div>
          <div v-if="bankPayments.length" class="formrow"><span class="lb">出钱给</span> {{ bankPayments.map(p => p.label).join('、') }}</div>
          <button class="btn" @click="cardDetailId = null">关闭</button>
        </div></div>
        <div v-if="cardForm" class="overlay"><div class="dialog card form-dialog">
          <b class="t">{{ cardForm.id ? '编辑银行卡' : '新增银行卡' }}</b>
          <div class="form-grid two">
            <label class="field"><span>银行名字 *</span><input id="card-bank" v-model="cardForm.bank" placeholder="如 汇丰银行"></label>
            <label class="field"><span>开户行支行</span><input v-model="cardForm.branch" placeholder="如 深圳分行"></label>
            <label class="field"><span>卡种</span><input v-model="cardForm.cardType" list="cardtype-list" placeholder="信用卡 / 储蓄卡"><datalist id="cardtype-list"><option v-for="t in cardTypeOptions" :key="t" :value="t"></option></datalist></label>
            <label class="field"><span>币种</span><input v-model="cardForm.currency" list="currency-list" placeholder="CNY / HKD / USD"><datalist id="currency-list"><option v-for="c in currencyOptions" :key="c" :value="c"></option></datalist></label>
            <label class="field"><span>完整卡号</span><input id="card-number" v-model="cardForm.cardNumber" placeholder="8-23位数字"></label>
            <label class="field"><span>联行号</span><input v-model="cardForm.interbankNo" placeholder="如 102584000012"></label>
            <label class="field"><span>到期时间</span><input v-model="cardForm.expiryDate" placeholder="YYYY-MM"></label>
            <label class="field"><span>地址</span><input v-model="cardForm.address" placeholder="账单地址"></label>
            <label class="field"><span>电话</span><input v-model="cardForm.phone" placeholder="预留手机号"></label>
            <label class="field"><span>备注</span><input v-model="cardForm.note" placeholder="备注"></label>
          </div>
          <div class="sub-card">
            <div class="sub-head"><b class="t">自定义字段</b><button class="btn sm" @click="cfAdd(cardForm)">＋ 新增字段</button></div>
            <div v-for="(f, idx) in cardForm.customFields" :key="idx" class="cf-row"><input v-model="f.name" placeholder="字段名"><input v-model="f.value" placeholder="值"><button class="btn sm danger" @click="cfRemove(cardForm, idx)">删字段</button></div>
          </div>
          <div v-if="cardErr" class="err">{{ cardErr }}</div>
          <div class="form-actions"><button class="btn pri save-card-btn" @click="saveCard">保存银行卡</button><button class="btn" @click="cardForm = null">取消</button></div>
        </div></div>
      </section>

      <!-- ========== 钱包 / 支付 ========== -->
      <section v-if="data && page === 'payments'">
        <div class="page-title-row"><h2 class="page-title">钱包 / 支付</h2><button class="btn pri add-pay-btn" @click="openPayForm(null)">＋ 新增支付工具</button></div>
        <div class="list-toolbar">
          <input v-model="payDraft.query" class="search" placeholder="搜索支付工具 / 平台 / 地区 / 自定义字段…" @keyup.enter="applyPaySearch">
          <select v-model="payDraft.region"><option value="">全部地区</option><option v-for="r in payRegionOptions" :key="r">{{ r }}</option></select>
          <select v-model="payDraft.payType"><option value="">全部类型</option><option v-for="t in payTypeOptions" :key="t">{{ t }}</option></select>
          <button class="btn pri search-btn" @click="applyPaySearch">搜索</button>
        </div>
        <div class="table-wrap" style="margin-top:12px"><table class="data-table pay-table">
          <thead><tr><th>支付工具</th><th>类型</th><th>地区 / 币种</th><th>尾号</th><th>出钱银行卡</th><th>付款 App</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="p in payPageRows" :key="p.id">
              <td><b>{{ p.label }}</b><span v-if="p.platform" class="small"> · {{ p.platform }}</span></td>
              <td>{{ p.payType || '—' }}</td><td>{{ [p.region, p.currency].filter(Boolean).join(' · ') || '—' }}</td>
              <td>{{ p.tail ? '····' + p.tail : '—' }}</td>
              <td>{{ (() => { const ch = paymentChain(data, p.id); return ch?.bank ? ch.bank.label : '余额/未绑卡' })() }}</td>
              <td>{{ (() => { const ch = paymentChain(data, p.id); return ch?.apps?.length ? ch.apps.map(a => a.name).join('、') : '—' })() }}</td>
              <td class="row-actions">
                <button class="btn sm" @click="payDetailId = p.id">详情</button>
                <button class="btn sm" @click="openPayForm(p)">编辑</button>
                <button class="btn sm danger" @click="dialog = { kind: 'delete-payment', pay: p }">删除</button>
              </td>
            </tr>
            <tr v-if="!payPageRows.length"><td colspan="7" class="empty-cell">还没有支付工具或没有匹配结果。</td></tr>
          </tbody></table></div>
        <div class="pager"><button class="btn page-btn" :disabled="payPage <= 1" @click="payPage--">上一页</button>
          <span>第 {{ payPage }} / {{ payPageCount }} 页（每页10条，共{{ payments.length }}条）</span>
          <button class="btn page-btn" :disabled="payPage >= payPageCount" @click="payPage++">下一页</button></div>
        <div v-if="payDetail" class="overlay" @click.self="payDetailId = null"><div class="dialog card form-dialog">
          <b class="t">{{ payDetail.label }} 详情</b>
          <div class="formrow"><span class="lb">类型</span> {{ payDetail.payType || '—' }}</div>
          <div class="formrow"><span class="lb">地区 / 币种</span> {{ [payDetail.region, payDetail.currency].filter(Boolean).join(' · ') || '—' }}</div>
          <div class="formrow"><span class="lb">尾号</span> {{ payDetail.tail ? '····' + payDetail.tail : '—' }}</div>
          <div class="formrow"><span class="lb">平台</span> {{ payDetail.platform || '—' }}</div>
          <div class="formrow"><span class="lb">出钱银行卡</span> {{ payDetailChain?.bank ? payDetailChain.bank.label : '余额/未绑卡' }}</div>
          <div class="formrow"><span class="lb">付款 App</span> {{ payDetailChain?.apps?.length ? payDetailChain.apps.map(a => a.name).join('、') : '未绑 App' }}</div>
          <div class="formrow"><span class="lb">支付链</span> {{ payDetailChain?.text || '—' }}</div>
          <div class="formrow"><span class="lb">备注</span> {{ payDetail.note || '—' }}</div>
          <div v-for="f in payDetail.customFields || []" :key="f.name" class="formrow"><span class="lb">{{ f.name }}</span> {{ f.value }}</div>
          <button class="btn" @click="payDetailId = null">关闭</button>
        </div></div>
        <div v-if="payForm" class="overlay"><div class="dialog card form-dialog">
          <b class="t">{{ payForm.id ? '编辑支付工具' : '新增支付工具' }}</b>
          <div class="form-grid two">
            <label class="field"><span>名称 *</span><input id="pay-label" v-model="payForm.label" placeholder="如 Apple Pay / PayPal"></label>
            <label class="field"><span>类型</span><input v-model="payForm.payType" list="paytype-list" placeholder="手机钱包 / 支付平台"><datalist id="paytype-list"><option v-for="t in payTypeOptions" :key="t" :value="t"></option></datalist></label>
            <label class="field"><span>国家 / 地区</span><input v-model="payForm.region" list="payregion-list" placeholder="如 中国香港 / 美国"><datalist id="payregion-list"><option v-for="r in payRegionOptions" :key="r" :value="r"></option></datalist></label>
            <label class="field"><span>币种</span><input v-model="payForm.currency" list="paycurr-list" placeholder="HKD / USD"><datalist id="paycurr-list"><option v-for="c in currencyOptions" :key="c" :value="c"></option></datalist></label>
            <label class="field"><span>尾号（后四位）</span><input v-model="payForm.tail" maxlength="4" placeholder="4位数字，可不填"></label>
            <label class="field"><span>出钱银行卡</span><select v-model="payForm.bankId"><option value="">余额 / 不绑卡</option><option v-for="b in bankOptions" :key="b.id" :value="b.id">{{ normalizeBank(b).bank || b.label }}{{ b.branch ? ' · ' + b.branch : '' }}</option></select></label>
            <label class="field"><span>平台</span><input v-model="payForm.platform" placeholder="如 Apple 钱包 / 交易所名称"></label>
            <label class="field"><span>备注</span><input v-model="payForm.note" placeholder="备注"></label>
          </div>
          <div class="sub-card">
            <div class="sub-head"><b class="t">自定义字段</b><button class="btn sm" @click="cfAdd(payForm)">＋ 新增字段</button></div>
            <div v-for="(f, idx) in payForm.customFields" :key="idx" class="cf-row"><input v-model="f.name" placeholder="字段名"><input v-model="f.value" placeholder="值"><button class="btn sm danger" @click="cfRemove(payForm, idx)">删字段</button></div>
          </div>
          <div v-if="payErr" class="err">{{ payErr }}</div>
          <div class="form-actions"><button class="btn pri save-pay-btn" @click="savePayment">保存支付工具</button><button class="btn" @click="payForm = null">取消</button></div>
        </div></div>
      </section>

      <!-- ========== 证件 ========== -->
      <section v-if="data && page === 'documents'">
        <div class="page-head"><button class="btn back-btn" @click="go('overview')">← 返回数据</button></div>
        <div class="page-title-row"><h2 class="page-title">证件</h2></div>
        <div class="list-toolbar">
          <input v-model="docDraft.query" class="search" placeholder="搜索证件类型 / 姓名 / 证件号 / 自定义字段…" @keyup.enter="applyDocSearch">
          <select v-if="docTypes.length" v-model="docDraft.docType"><option value="">证件分类</option><option v-for="t in docTypes" :key="t.name">{{ t.name }}</option></select>
          <button class="btn pri search-btn" @click="applyDocSearch">搜索</button>
          <button class="btn add-btn" @click="openDocForm(null)">＋ 新增证件</button>
        </div>
        <p class="hint">共 {{ allDocuments.length }} 件，当前筛选 {{ documents.length }} 件；只有身份证分正反面，其他证件按上传顺序编号。</p>
        <div class="table-wrap"><table class="data-table doc-table"><thead><tr><th>证件类型</th><th>姓名</th><th>拼音</th><th>证件号</th><th>有效期</th><th>照片</th><th>操作</th></tr></thead><tbody>
          <tr v-for="d in docPageRows" :key="d.id"><td>{{ d.docType }}</td><td>{{ d.holderName }}</td><td>{{ d.holderPinyin || '' }}</td>
            <td>{{ d.docNumber || '' }}</td><td>{{ d.expiryDate || '' }}</td>
            <td><span v-for="i in Array.from({ length: clampPhotoCount(d.photoCount || defaultPhotoCountForType(d.docType)) }, (_, x) => x)" :key="i" style="display:inline-block;margin-right:6px;text-align:center">
              <img v-if="docThumbs[d.id + ':' + i]" :src="docThumbs[d.id + ':' + i]" class="doc-thumb click" :alt="photoLabel(d.docType, i)" @click="showBigPhoto(d, i)">
              <span v-else class="doc-thumb empty-thumb">无{{ photoLabel(d.docType, i) }}</span><br><small>{{ photoLabel(d.docType, i) }}</small></span></td>
            <td class="row-actions"><button class="btn sm" @click="docDetailId = d.id">详情</button>
              <button class="btn sm" @click="openDocForm(d)">编辑</button>
              <button class="btn sm danger" @click="dialog = { kind: 'delete-document', doc: d }">删除</button></td></tr>
          <tr v-if="!docPageRows.length"><td colspan="7" class="empty-cell">还没有证件或没有匹配结果</td></tr>
        </tbody></table></div>
        <div class="pager"><button class="btn page-btn" :disabled="docPage <= 1" @click="docPage--">上一页</button>
          <span>第 {{ docPage }} / {{ docPageCount }} 页（每页10条，共{{ documents.length }}条）</span>
          <button class="btn page-btn" :disabled="docPage >= docPageCount" @click="docPage++">下一页</button></div>
        <div v-if="docDetail" class="overlay" @click.self="docDetailId = null"><div class="dialog card form-dialog"><b class="t">{{ docDetail.docType }} 详情</b>
          <div class="formrow"><span class="lb">姓名</span> {{ docDetail.holderName }}<span v-if="docDetail.holderPinyin">（{{ docDetail.holderPinyin }}）</span></div>
          <div class="formrow"><span class="lb">证件号</span> {{ docDetail.docNumber || '' }}
            <button v-if="docDetail.docNumber" class="btn sm" @click="copyText(docDetail.docNumber, 'docnumber')">{{ copied === 'docnumber' ? '已复制' : '复制证件号' }}</button></div>
          <div class="formrow"><span class="lb">有效期</span> {{ docDetail.expiryDate || '' }}</div>
          <div class="formrow"><span class="lb">发证机关</span> {{ docDetail.issuer || '' }}</div>
          <div v-for="f in docDetail.customFields || []" :key="f.name" class="formrow"><span class="lb">{{ f.name }}</span> {{ f.value }}</div>
          <p class="hint">点缩略图看大图；照片只在解锁后显示。</p>
          <button class="btn" @click="docDetailId = null">关闭</button>
        </div></div>
        <div v-if="docForm" class="overlay"><div class="dialog card form-dialog"><b class="t">{{ docForm.id ? '编辑证件' : '新增证件' }}</b><br>
          <span class="lb">证件分类*</span>
          <input v-model="docForm.docType" list="doc-type-list" placeholder="选已有分类，或直接输入新增分类" @change="onDocTypeChange">
          <datalist id="doc-type-list"><option v-for="t in docTypes" :key="t.name" :value="t.name"></option></datalist>
          <span class="lb" style="width:76px">照片张数</span>
          <select :value="docForm.photoCount" @change="setDocPhotoCount($event.target.value)">
            <option v-for="n in 10" :key="n" :value="n">{{ n }}张</option>
          </select>
          <p class="hint">同一弹框完成：先选/新增证件分类、选照片张数（1-10张），再填证件信息一次保存。只有身份证分正反面，其他按上传顺序编号。</p>
          <span class="lb" style="width:56px">姓名</span><input v-model="docForm.holderName" placeholder="惠平平">
          <span class="lb" style="width:56px">拼音</span><input v-model="docForm.holderPinyin" placeholder="HuiPingping"><br>
          <span class="lb">证件号</span><input v-model="docForm.docNumber" style="min-width:280px" placeholder="整库加密，日志不写证件号">
          <span class="lb" style="width:56px">有效期</span><input v-model="docForm.expiryDate" type="date"><br>
          <span class="lb">发证机关</span><input v-model="docForm.issuer" style="min-width:280px">
          <span class="lb" style="width:56px">备注</span><input v-model="docForm.note" style="min-width:220px">
          <div class="row" style="margin-top:10px;flex-wrap:wrap">
            <div v-for="i in docPhotoSlots" :key="i" class="doc-drop"
              @dragover.prevent @drop="dropDocPhoto(i, $event)">
              <b class="t">{{ photoLabel(docForm.docType, i) }}照片</b><br>
              <img v-if="docForm.previews[i]" :src="docForm.previews[i]" class="doc-preview" :alt="photoLabel(docForm.docType, i)">
              <div v-else class="doc-preview empty-thumb">把照片拖到这里<br>或点下方按钮选图</div><br>
              <button class="btn sm pri" @click="pickDocPhoto(i)">上传{{ photoLabel(docForm.docType, i) }}照片</button>
              <button v-if="docForm.photos[i]" class="btn sm danger" @click="removeDocPhoto(i)">删除照片</button>
            </div>
          </div>
          <small>选图默认打开{{ data.settings?.photoDir ? '你设置的目录' : '下载目录' }}（设置页可改）。
            从 iPhone 上传：点上传后在文件窗口右键，找「从 iPhone 导入」拍照或选照片（macOS 连续互通）；
            菜单里没有这一项时，先隔空投送到下载目录再选。App 不能自动拉取 iPhone 相册。</small>
          <div style="margin-top:8px"><b class="t">自定义字段（字段不够就自己加）</b>
            <div v-for="(f, idx) in docForm.customFields" :key="idx" class="formrow">
              <input v-model="f.name" placeholder="字段名" style="min-width:140px">
              <input v-model="f.value" placeholder="值" style="min-width:220px">
              <button class="btn sm danger" @click="cfRemove(docForm, idx)">删字段</button></div>
            <button class="btn sm" @click="cfAdd(docForm)">＋ 新增字段</button></div>
          <div v-if="docErr" class="err">{{ docErr }}</div>
          <div style="margin-top:8px"><button class="btn pri" @click="saveDocument">保存证件</button>
            <button class="btn" @click="docForm = null">取消</button></div>
        </div></div>
        <div v-if="docBigPhoto" class="overlay" @click.self="docBigPhoto = null">
          <div class="dialog card" style="width:min(920px,92vw)">
            <p><b>{{ docBigPhoto.title }}</b></p>
            <img :src="docBigPhoto.dataUrl" style="max-width:100%;max-height:72vh;display:block;margin:0 auto" alt="证件大图">
            <button class="btn" @click="docBigPhoto = null">关闭</button>
          </div>
        </div>
      </section>

      <!-- ========== 设置 / 安全 ========== -->
      <section v-if="page === 'settings'">
        <div class="page-head"><button class="btn back-btn" @click="go('overview')">← 返回数据</button></div>
        <h2 class="page-title">设置 / 安全</h2>
        <div v-if="settingsMsg" class="ok-line">{{ settingsMsg }}</div>
        <p v-if="!data" class="hint hint-warning">数据未解锁或加载失败，设置控件先显示，解锁后可用。</p>
        <div class="card"><b class="t">安全</b><br>
          <button class="btn" :disabled="!data" @click="dialog = { kind: 'change-pw' }">修改主密码</button>
          <label>自动锁定：<select :disabled="!data" :value="data?.settings?.lockMinutes ?? 240" @change="setLockMinutes($event.target.value)">
            <option :value="60">1小时</option><option :value="120">2小时</option><option :value="240">4小时</option>
            <option :value="480">8小时</option><option :value="0">不自动</option></select></label>
          <button class="btn" :disabled="!data" @click="lockNow">立即锁定</button><br>
          <label>Touch ID 解锁：
            <input type="checkbox" :checked="status.touchId?.enabled" :disabled="!data || !status.touchId?.ok"
              @change="$event.target.checked ? dialog = { kind: 'touchid-enable' } : touchIdDisable()">
            {{ status.touchId?.enabled ? '已开启' : '未开启' }}</label>
          <p class="hint">点 X 只隐藏窗口不锁定；退出 App 立即锁定。Touch ID 开启时先验主密码和指纹，取消指纹不计失败；主密码解锁和改主密码后指纹保持开启。</p>
          <p v-if="!status.touchId?.ok" class="hint">{{ status.touchId?.reason || 'Touch ID 状态未加载' }}</p></div>
        <div class="card" style="margin-top:10px"><b class="t">证件照片默认目录</b><br>
          当前：{{ data?.settings?.photoDir || status.downloadsDir || '下载目录' }}<br>
          <button class="btn" :disabled="!data" @click="choosePhotoDir">修改默认目录</button>
          <button class="btn" v-if="data?.settings?.photoDir" @click="resetPhotoDir">恢复为下载目录</button></div>
        <div class="card" style="margin-top:10px"><b class="t">示例数据</b><br>
          <button class="btn danger" :disabled="!data" @click="dialog = { kind: 'clear-seed' }">清空示例数据</button>
          <p class="hint hint-danger">只删除带示例标记的假账号、身份、银行卡、证件和支付工具，真实数据保留，删除后不可恢复。</p></div>
        <div class="card" style="margin-top:10px"><b class="t">备份与导出</b><br>
          <button class="btn" :disabled="!data" @click="exportBackup">导出加密备份</button>
          <button class="btn" :disabled="!data" @click="dialog = { kind: 'import' }">导入备份恢复</button>
          <p class="hint">备份文件同样加密；导入会覆盖当前全部数据。</p></div>
        <div class="card" style="margin-top:10px"><b class="t">数据与日志目录</b><br>
          数据：{{ status.dataDir }}/vault.enc<br>日志：{{ status.logFile }}<br>
          <button class="btn" @click="openDataDir()">打开数据目录</button>
          <button class="btn" @click="viewLog">查看日志</button></div>
        <div class="card" style="margin-top:10px"><b class="t">关于</b> 版本 {{ APP_VERSION }}
          <button class="btn" @click="checkUpdate">检查更新</button>
          <span v-if="updateMsg" class="small">{{ updateMsg }}</span></div>
      </section>
    </main>

    <!-- 账号列表右键菜单 -->
    <div v-if="ctxMenu" class="ctx-backdrop" @click="ctxMenu = null" @contextmenu.prevent="ctxMenu = null"></div>
    <div v-if="ctxMenu" class="context-menu" :style="{ left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' }">
      <div @click="ctxEdit">编辑</div>
      <div @click="ctxCopy">复制用户名</div>
      <div class="danger-item" @click="ctxDelete">删除</div>
    </div>

    <!-- 全局弹框 -->
    <div v-if="dialog && data" class="overlay" @click.self="dialog = null">
      <div class="dialog card">
        <template v-if="dialog.kind === 'clear-seed'">
          <p>清空示例数据？只删除带示例标记的假账号、身份、证件和支付工具，你自己录入的真实数据保留。此操作不可恢复。</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="clearSeed">确认清空示例</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-document'">
          <p>删除证件 {{ dialog.doc.docType }} · {{ dialog.doc.holderName }}？全部照片一并删除，此操作不可恢复</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deleteDocument(dialog.doc)">确认删除</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-account'">
          <p>删除账号「{{ dialog.account.name }}」？它的绑定关系一并删除，依赖它的账号会清掉依赖标记，此操作不可恢复。</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deleteAccount">确认删除</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-identity'">
          <p>删除这条{{ dialog.typeLabel }}「{{ dialog.item.label }}」？相关绑定关系会一并删除，支付工具/主身份引用会被清掉，此操作不可恢复。</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deleteIdentity">确认删除</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-binding'">
          <p>解除「{{ dialog.accountName }}」与这个身份的绑定？</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="removeBinding(dialog.accountId, dialog.identityId)">确认解绑</button>
        </template>
        <template v-else-if="dialog.kind === 'remove-binding'">
          <p>解除「{{ dialog.label }}」的绑定？若它是主身份，主身份会清空为待补。</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="removeBinding(dialog.accountId, dialog.identityId)">确认解绑</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-card'">
          <p>删除银行卡「{{ normalizeBank(dialog.card).bank || '银行卡' }}」？绑定的钱包会清掉出钱银行卡，此操作不可恢复。</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deleteCard(dialog.card)">确认删除</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-payment'">
          <p>删除支付工具「{{ dialog.pay.label }}」？相关绑定关系会一并删除，此操作不可恢复。</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deletePayment(dialog.pay)">确认删除</button>
        </template>
        <template v-else-if="dialog.kind === 'binding-edit'">
          <p><b>{{ dialog.accountName }}</b> 与该身份的关联类型</p>
          <div class="kind-checks" style="display:block">
            <label v-for="k in RELATION_KINDS" :key="k" class="kind-check" style="display:block"><input type="checkbox" :value="k" v-model="dialog.kinds"> {{ RELATION_META[k].label }}</label>
          </div>
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="saveBindingEdit">保存</button>
        </template>
        <template v-else-if="dialog.kind === 'dup-account'">
          <p>{{ dialog.message }}</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="dialog = null; saveAccount(true)">仍然保存</button>
        </template>
        <template v-else-if="dialog.kind === 'reveal'">
          <p>查看明文密码：请输入主密码验证（验证一次 1 小时内免验）</p>
          <input ref="revealMaster" type="password" placeholder="主密码">
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="confirmReveal($refs.revealMaster.value)">验证并查看</button>
        </template>
        <template v-else-if="dialog.kind === 'set-password'">
          <p>设置账号密码（整库加密保存）</p>
          <input ref="setPwInput" type="password" placeholder="新密码">
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="confirmSetPassword(dialog.id, $refs.setPwInput.value)">保存密码</button>
        </template>
        <template v-else-if="dialog.kind === 'pick-identity-type'">
          <p><b>新增身份</b></p>
          <p class="hint">先选身份类型；类别可自定义。</p>
          <select v-model="dialog.type" style="display:block;width:100%;margin:8px 0">
            <option value="phone">手机号</option><option value="wechat">微信</option><option value="email">邮箱</option>
            <option value="bank">银行卡</option><option value="payment">支付工具 / 钱包</option><option value="__custom">自定义类型…</option>
          </select>
          <input v-if="dialog.type === '__custom'" v-model="dialog.customType" placeholder="自定义类型名称，如 会员卡 / 社保">
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="confirmPickIdentityType">下一步</button>
        </template>
        <template v-else-if="dialog.kind === 'phone-form'">
          <p><b>{{ dialog.form.id ? '编辑手机号' : '新增手机号' }}</b></p>
          <div class="form-grid two">
            <label class="field"><span>显示名 / 号码 *</span><input id="phone-label" v-model="dialog.form.label" placeholder="如 138****0000（主号）"></label>
            <label class="field"><span>国家</span><input v-model="dialog.form.country" placeholder="中国"></label>
            <label class="field"><span>区号</span><input v-model="dialog.form.dialCode" placeholder="+86"></label>
            <label class="field"><span>运营商</span><select v-model="dialog.form.carrier"><option value="">未填</option><option v-for="c in CARRIERS" :key="c">{{ c }}</option></select></label>
            <label class="field"><span>省</span><input v-model="dialog.form.province" placeholder="如 广东"></label>
            <label class="field"><span>市</span><input v-model="dialog.form.city" placeholder="如 深圳"></label>
            <label class="field"><span>套餐名称</span><input v-model="dialog.form.planName" placeholder="套餐名"></label>
            <label class="field"><span>月费（元）</span><input v-model="dialog.form.monthlyFee" type="number" min="0" placeholder="如 39"></label>
            <label class="field"><span>流量（GB）</span><input v-model="dialog.form.dataGB" type="number" min="0" placeholder="如 400"></label>
            <label class="field"><span>通话（分钟）</span><input v-model="dialog.form.voiceMinutes" type="number" min="0" placeholder="如 300"></label>
            <label class="field"><span>到期 / 续费日</span><input v-model="dialog.form.renewDate" type="date"></label>
            <label class="field"><span>备注</span><input v-model="dialog.form.note" placeholder="备注"></label>
          </div>
          <div class="sub-card">
            <div class="sub-head"><b class="t">自定义字段</b><button class="btn sm" @click="cfAdd(dialog.form)">＋ 新增字段</button></div>
            <div v-for="(f, idx) in dialog.form.customFields" :key="idx" class="cf-row"><input v-model="f.name" placeholder="字段名"><input v-model="f.value" placeholder="值"><button class="btn sm danger" @click="cfRemove(dialog.form, idx)">删字段</button></div>
          </div>
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri save-phone-btn" @click="savePhoneForm">保存</button>
        </template>
        <template v-else-if="dialog.kind === 'identity-form'">
          <p><b>{{ dialog.form.id ? '编辑' : '新增' }}{{ identityMeta(dialog.form.type).label }}</b></p>
          <label class="field"><span>{{ dialog.form.type === 'email' ? '邮箱地址 *' : dialog.form.type === 'wechat' ? '微信号 *' : '名称 / 号码 *' }}</span><input id="identity-label" v-model="dialog.form.label"></label>
          <label v-if="dialog.form.type === 'wechat'" class="field"><span>绑定手机号</span><input v-model="dialog.form.boundPhone" placeholder="如 138****0000"></label>
          <label v-if="dialog.form.type === 'email'" class="field"><span>所属服务</span><input v-model="dialog.form.service" placeholder="如 Gmail / QQ邮箱"></label>
          <label class="field"><span>备注</span><input v-model="dialog.form.note" placeholder="备注"></label>
          <div class="sub-card">
            <div class="sub-head"><b class="t">自定义字段</b><button class="btn sm" @click="cfAdd(dialog.form)">＋ 新增字段</button></div>
            <div v-for="(f, idx) in dialog.form.customFields" :key="idx" class="cf-row"><input v-model="f.name" placeholder="字段名"><input v-model="f.value" placeholder="值"><button class="btn sm danger" @click="cfRemove(dialog.form, idx)">删字段</button></div>
          </div>
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri save-identity-btn" @click="saveIdentityForm">保存</button>
        </template>
        <template v-else-if="dialog.kind === 'change-pw'">
          <p>修改主密码</p>
          <input ref="oldPw" type="password" placeholder="旧主密码">
          <input ref="newPw" type="password" placeholder="新主密码（至少6位）">
          <input ref="newPw2" type="password" placeholder="再输入一次新主密码">
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="confirmChangePassword($refs.oldPw.value, $refs.newPw.value, $refs.newPw2.value)">确认修改</button>
        </template>
        <template v-else-if="dialog.kind === 'touchid-enable'">
          <p>开启 Touch ID 解锁：先输入主密码验证，再按指纹确认</p>
          <input ref="touchMaster" type="password" placeholder="主密码">
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="confirmTouchIdEnable($refs.touchMaster.value)">验证并开启</button>
        </template>
        <template v-else-if="dialog.kind === 'import'">
          <p>导入备份将覆盖当前全部数据。输入备份的主密码后选择文件。</p>
          <input ref="importPw" type="password" placeholder="备份主密码">
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="confirmImport($refs.importPw.value)">确认导入</button>
        </template>
        <template v-else-if="dialog.kind === 'notice'">
          <p>{{ dialog.text }}</p>
          <button class="btn pri" @click="dialog = null">知道了</button>
        </template>
        <template v-else-if="dialog.kind === 'log'">
          <p><b>error.log</b>（只读）</p>
          <pre class="log-view">{{ logText }}</pre>
          <button class="btn" @click="dialog = null">关闭</button>
        </template>
      </div>
    </div>
  </div>
  <!-- 解锁遮罩 -->
  <div v-if="locked" class="lock-overlay">
    <div class="lock-card card">
      <template v-if="unlockView === 'loading'">
        <p>正在加载…</p>
      </template>
      <template v-else-if="unlockView === 'setup'">
        <p>首次使用：设置主密码。数据本地加密存储，不上云。<br>主密码忘了数据无法恢复，请记牢。</p>
        <input v-model="setupInput" type="password" placeholder="设置主密码（至少6位）" @keyup.enter="doSetup">
        <input v-model="setupInput2" type="password" placeholder="再输入一次" @keyup.enter="doSetup">
        <div v-if="unlockErr" class="err">{{ unlockErr }}</div>
        <button class="btn pri" @click="doSetup">设置并进入</button>
      </template>
      <template v-else-if="unlockView === 'fingerprint'">
        <div class="fingerprint-icon" aria-hidden="true">👆</div>
        <p class="lock-title">按指纹解锁</p>
        <p v-if="touchPrompting" class="small">等待指纹验证…</p>
        <p v-else-if="touchFailures" class="small">指纹不匹配 {{ touchFailures }} 次，还可重试 {{ TOUCH_MAX_FAILURES - touchFailures }} 次</p>
        <div v-if="unlockErr" class="err">{{ unlockErr }}</div>
        <button v-if="!touchPrompting" class="btn pri" @click="touchIdUnlock">按指纹重试</button>
        <button v-if="!touchPrompting" class="btn" @click="useMasterPassword">改用主密码</button>
      </template>
      <template v-else>
        <p>{{ moduleErrors.status ? '状态模块失败，可直接输入主密码解锁' : '输入主密码解锁' }}</p>
        <input v-model="masterInput" type="password" placeholder="主密码" @keyup.enter="doUnlock">
        <div v-if="unlockErr" class="err">{{ unlockErr }}</div>
        <button class="btn pri" @click="doUnlock">解锁</button>
        <button v-if="status.touchId?.enabled && status.touchId?.ok && touchFailures < TOUCH_MAX_FAILURES" class="btn" @click="useFingerprint">改用指纹解锁</button>
        <p v-if="status.touchId?.enabled" class="small">主密码解锁后指纹保持开启，不会关闭</p>
        <p v-if="status.touchId?.enabled && !status.touchId?.ok" class="small">{{ status.touchId.reason }}，请用主密码解锁</p>
      </template>
    </div>
  </div>
</template>

<style>
/* UI 素材库第二套风格「清灰松石」：颜色/字号/间距/圆角全部引用 src/tokens.css 变量，不写裸色值、裸字号。 */
* { box-sizing: border-box; font-family: var(--font); }
html, body { height: 100%; overflow: hidden; }
* { scrollbar-width: auto; scrollbar-color: var(--scroll-thumb) var(--sidebar); }
::-webkit-scrollbar { width: 12px; height: 12px; }
::-webkit-scrollbar-track { background: var(--sidebar); }
::-webkit-scrollbar-thumb { background: var(--scroll-thumb); border-radius: 6px; border: 3px solid var(--sidebar); }
::-webkit-scrollbar-thumb:hover { background: var(--primary); }
::-webkit-scrollbar-corner { background: var(--sidebar); }
body { margin: 0; color: var(--text); background: var(--bg); font-size: var(--fs-body); line-height: 1.65; font-variant-numeric: tabular-nums; }
.app { display: flex; height: 100vh; }
.side { width: var(--sidebar-w); flex: none; background: var(--sidebar); padding: 18px 12px; overflow-y: scroll; overflow-x: hidden; scrollbar-gutter: stable; }
@media (max-width: 960px) { .side { width: 176px; } }
.brand { font-weight: 700; color: var(--text); font-size: var(--fs-title); white-space: nowrap; margin: 4px 6px 20px; display: flex; align-items: center; gap: 8px; }
.brand-icon { width: 28px; height: 28px; border-radius: 7px; }
.nav { font-size: var(--fs-body); padding: 11px 14px; border-radius: var(--radius-control); margin: 4px 0; color: var(--text); cursor: pointer; white-space: nowrap; }
.nav:hover { background: var(--surface); }
.nav.on { background: var(--primary); color: var(--surface); font-weight: 600; }
.main { flex: 1; padding: var(--page-pad); min-width: 0; overflow-x: scroll; overflow-y: scroll; scrollbar-gutter: stable; }
.row { display: flex; gap: var(--gap-card); }
.adaptive-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--gap-card); align-items: stretch; }
@media (min-width: 1120px) { .adaptive-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
.card { border: 1px solid var(--border); border-radius: var(--radius-card); padding: 20px; background: var(--surface); box-shadow: var(--shadow); flex: 1; min-width: 0; }
.card b.t { color: var(--text); font-size: var(--fs-title); font-weight: 600; line-height: 1.4; }
.btn { display: inline-block; border: 1px solid var(--border); color: var(--text); border-radius: var(--radius-control);
  padding: 10px 20px; margin: 4px; background: var(--surface); font-size: var(--fs-body); cursor: pointer; font-weight: 600; transition: none; }
.btn:hover { background: var(--sidebar); }
.btn:active { transform: translateY(1px); }
.btn.pri { background: var(--primary); border-color: var(--primary); color: var(--surface); }
.btn.pri:hover { background: var(--primary-hover); }
.btn.danger { border-color: var(--error); color: var(--error); background: var(--surface); }
.btn.danger:hover { background: var(--bg); }
.btn.sm { padding: 6px 14px; font-size: var(--fs-small); }
.btn:disabled { opacity: .45; cursor: default; }
.badge { display: inline-block; border-radius: 999px; padding: 2px 10px; font-size: var(--fs-caption); background: var(--sidebar); color: var(--text); border: 1px solid var(--border); font-weight: 600; white-space: nowrap; }
.badge-main { background: var(--primary); color: var(--surface); border-color: var(--primary); }
.link { color: var(--primary); cursor: pointer; text-decoration: underline; font-weight: 600; }
.click { cursor: pointer; }
table { width: 100%; min-width: 920px; border-collapse: collapse; font-size: var(--fs-small); }
td, th { border-bottom: 1px solid var(--border); padding: 10px 12px; text-align: left; }
th { background: var(--sidebar); color: var(--text); font-weight: 600; }
input, select, textarea { border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--surface);
  color: var(--text); min-width: 160px; margin: 4px; font-size: var(--fs-body); padding: 9px 12px; outline: none; font-family: var(--font); }
input:focus, select:focus, textarea:focus { border-color: var(--primary); }
input.search { min-width: 220px; }
textarea { width: 100%; resize: vertical; display: block; }
.lb { display: inline-block; width: 96px; color: var(--muted); font-weight: 600; font-size: var(--fs-small); }
.formrow { margin: 8px 0; }
small, .small { color: var(--muted); font-size: var(--fs-small); line-height: 1.6; }
.hint { color: var(--muted); font-size: var(--fs-caption); line-height: 1.6; margin: 8px 2px; }
.hint-danger { color: var(--error); font-weight: 600; }
.hint-warning { color: var(--warning); font-weight: 600; }
.err { color: var(--error); margin: 6px 0; font-weight: 600; }
.ok-line { color: var(--success); margin: 6px 0; font-weight: 600; }
.empty { text-align: center; padding: 48px 24px; color: var(--muted); line-height: 1.65; }
.empty-cell { text-align: center; color: var(--muted); padding: 24px 0; }
.page-title-row { display: flex; align-items: center; gap: 14px; margin-bottom: 12px; flex-wrap: wrap; }
.page-title { font-size: var(--fs-heading); font-weight: 700; color: var(--text); margin: 0 0 12px; line-height: 1.3; }
.page-title-row .page-title { margin: 0; margin-right: auto; }
.page-head { margin-bottom: 8px; }
.back-btn { border-color: var(--border); color: var(--text); }
.toolbar-card { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 14px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); }
.seg { display: flex; flex-wrap: wrap; gap: 6px; margin-right: auto; }
.seg-btn { margin: 0; }
.seg-btn.on { background: var(--primary); border-color: var(--primary); color: var(--surface); }
.seg-btn .cnt { margin-left: 6px; font-size: var(--fs-caption); opacity: .85; }
.identity-toolbar .search { flex: 1 1 200px; }
.card-head { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
.card-title { font-size: var(--fs-title); font-weight: 600; color: var(--text); line-height: 1.4; margin-right: auto; word-break: break-all; }
.info-row { display: flex; justify-content: space-between; gap: 14px; padding: 6px 2px; border-bottom: 1px solid var(--border); font-size: var(--fs-small); }
.id-key { color: var(--muted); font-weight: 600; flex: none; }
.id-val { text-align: right; word-break: break-all; }
.card-actions { margin-top: 12px; display: flex; gap: 6px; flex-wrap: wrap; }
.card-actions .btn { margin: 0; }
.list-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 14px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); }
.list-toolbar .search { flex: 1 1 240px; }
.list-toolbar select { min-width: 130px; }
.list-toolbar .search-btn { margin-left: auto; }
.list-toolbar .add-btn, .add-account-btn, .add-card-btn, .add-pay-btn { border-color: var(--primary); color: var(--primary); font-weight: 700; background: var(--surface); }
.banner-warning { margin-top: 12px; padding: 10px 14px; border: 1px solid var(--warning); border-radius: var(--radius-control); color: var(--warning); background: var(--surface); font-weight: 600; font-size: var(--fs-small); }
.banner-warning .link { margin-left: 10px; }
.table-wrap { overflow-x: scroll; overflow-y: hidden; border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); }
table.data-table { width: 100%; min-width: 0; border-collapse: collapse; font-size: var(--fs-small); }
table.data-table th, table.data-table td { border: 1px solid var(--border); padding: 10px 12px; text-align: left; vertical-align: middle; }
table.data-table th { white-space: nowrap; background: var(--sidebar); color: var(--text); font-weight: 700; }
table.data-table tbody tr:hover { background: var(--bg); }
.row-actions { white-space: nowrap; }
.row-actions .btn { margin: 2px; padding: 6px 10px; }
.tag-warn { display: inline-block; margin-left: 8px; padding: 1px 8px; border: 1px solid var(--warning); color: var(--warning); border-radius: 999px; font-size: var(--fs-caption); font-weight: 600; }
.pager { display: flex; align-items: center; gap: 12px; margin-top: 12px; font-weight: 600; }
.page-btn { font-weight: 700; min-width: 92px; }
.detail-hero { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 14px; }
.detail-title { font-size: var(--fs-heading); font-weight: 700; color: var(--text); margin: 0 0 8px; line-height: 1.3; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.detail-hero-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.detail-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--gap-card); align-items: start; }
@media (max-width: 960px) { .detail-grid { grid-template-columns: minmax(0, 1fr); } }
.kv { display: flex; align-items: flex-start; gap: 10px; padding: 8px 2px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
.kv .lb { width: 84px; flex: none; padding-top: 2px; }
.kv-val { flex: 1; min-width: 120px; word-break: break-all; }
.plain-pw { font-weight: 700; color: var(--primary); letter-spacing: 1px; }
.rel-group { margin-bottom: 10px; }
.rel-kind { font-size: var(--fs-small); font-weight: 700; color: var(--muted); margin: 6px 0; }
.rel-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 2px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
.rel-item-actions { display: flex; gap: 6px; align-items: center; }
.bind-add-box { margin-top: 10px; padding: 10px; border: 1px dashed var(--scroll-thumb); border-radius: var(--radius-control); background: var(--bg); display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.sub-card { margin: 14px 0; padding: 14px; border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--bg); }
.sub-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
.form-card .field { display: flex; flex-direction: column; gap: 4px; margin: 6px 0; }
.field > span { font-size: var(--fs-small); color: var(--muted); font-weight: 600; }
.field input, .field select, .field textarea { width: 100%; margin: 0; min-width: 0; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 18px; }
.form-grid.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (max-width: 960px) { .form-grid, .form-grid.two { grid-template-columns: minmax(0, 1fr); } }
.bind-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; padding: 8px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-control); }
.bind-row select { margin: 0; }
.kind-checks { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.kind-check { display: inline-flex; align-items: center; gap: 4px; font-size: var(--fs-small); font-weight: 600; }
.kind-check input { min-width: 0; width: auto; margin: 0; padding: 0; }
.main-radio { display: inline-flex; align-items: center; gap: 4px; font-size: var(--fs-small); font-weight: 600; }
.main-radio input { min-width: 0; width: auto; margin: 0; padding: 0; }
.cf-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 6px; }
.cf-row input { flex: 1 1 160px; margin: 0; min-width: 0; }
.form-actions { display: flex; gap: 8px; margin-top: 12px; }
.rel-layout { display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: var(--gap-card); align-items: start; }
@media (max-width: 960px) { .rel-layout { grid-template-columns: minmax(0, 1fr); } }
.rel-side { padding: 14px; }
.rel-side .search { width: 100%; margin: 0 0 10px; min-width: 0; }
.rel-id-list { max-height: 62vh; overflow-y: scroll; overflow-x: hidden; }
.rel-id-type { font-size: var(--fs-caption); color: var(--muted); font-weight: 700; margin: 10px 4px 4px; }
.rel-id-item { display: flex; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: var(--radius-control); cursor: pointer; font-size: var(--fs-small); word-break: break-all; }
.rel-id-item:hover { background: var(--bg); }
.rel-id-item.on { background: var(--primary); color: var(--surface); font-weight: 700; }
.rel-id-item .cnt { flex: none; font-weight: 700; opacity: .85; }
.rel-main { padding: 20px; }
.rel-main hr, .card hr { border: none; border-top: 1px solid var(--border); margin: 14px 0; }
.rel-account-row { display: flex; align-items: center; gap: 10px; padding: 8px 2px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
.kind-tags { display: flex; gap: 4px; flex-wrap: wrap; margin-right: auto; }
.rel-account-actions { display: flex; gap: 6px; }
.rel-add-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); }
.overlay { position: fixed; inset: 0; z-index: 999; background: var(--overlay); display: flex; align-items: center; justify-content: center; }
.dialog { flex: none; width: 420px; max-height: 84vh; overflow-x: scroll; overflow-y: scroll; background: var(--surface); border-radius: var(--radius-dialog); }
.dialog.form-dialog { width: min(880px, 94vw); max-height: 90vh; }
.dialog .field { display: flex; flex-direction: column; gap: 4px; margin: 6px 0; }
.dialog input, .dialog select { display: block; width: 100%; margin: 6px 0; }
.dialog .field input, .dialog .field select { margin: 0; }
.dialog .cf-row input { display: inline-block; width: auto; margin: 0; }
.dialog .formrow input { display: inline-block; width: auto; margin: 4px; }
.kind-checks input[type="checkbox"], .main-radio input[type="radio"] { display: inline-block; width: auto; }
.ctx-backdrop { position: fixed; inset: 0; z-index: 998; }
.context-menu { position: fixed; z-index: 1000; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 6px 0; min-width: 140px; box-shadow: var(--shadow); }
.context-menu div { padding: 6px 14px; cursor: pointer; font-size: var(--fs-small); }
.context-menu div:hover { background: var(--sidebar); }
.context-menu .danger-item { color: var(--error); }
.doc-thumb { width: 132px; height: 84px; object-fit: cover; border-radius: 8px; border: 1px solid var(--border); display: inline-block; }
.empty-thumb { display: inline-flex; align-items: center; justify-content: center; color: var(--muted); background: var(--bg); font-size: var(--fs-caption); text-align: center; }
.doc-drop { flex: 1; border: 1px dashed var(--scroll-thumb); border-radius: var(--radius-card); padding: 12px; background: var(--bg); }
.doc-preview { width: 100%; max-width: 420px; height: 220px; object-fit: contain; border-radius: 8px; border: 1px solid var(--border); display: flex; margin: 6px 0; }
.log-view { white-space: pre-wrap; word-break: break-all; font-size: var(--fs-caption); max-height: 50vh; overflow-x: scroll; overflow-y: scroll; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 8px; }
.app.locked-blur { filter: blur(14px) saturate(.7); pointer-events: none; user-select: none; }
.lock-overlay { position: fixed; inset: 0; z-index: 1200; display: flex; align-items: center; justify-content: center;
  background: color-mix(in srgb, var(--bg) 55%, transparent);
  backdrop-filter: blur(18px) saturate(.8); -webkit-backdrop-filter: blur(18px) saturate(.8); }
.lock-card { width: min(380px, 92vw); padding: 28px; text-align: center; }
.lock-card input { display: block; width: 100%; margin: 8px 0; text-align: left; }
.lock-card .btn { margin-top: 8px; }
.fingerprint-icon { font-size: 56px; line-height: 1.2; }
.lock-title { font-size: var(--fs-title); font-weight: 700; color: var(--text); margin: 6px 0; }
</style>
