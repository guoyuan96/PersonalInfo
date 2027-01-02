<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import appIcon from './assets/icon.png' // 与桌面图标同图：亮色渐变圆角底+白色粗体M
const APP_VERSION = '1.0.0' // 版本固定 1.0.0，功能迭代不升版本
// App 列表字母头像：按名称哈希取渐变色（纯展示，不改数据）
const APP_AVATAR_GRADIENTS = [
  ['#5B8CFF', '#7B6CFF'], ['#22B8A0', '#3D9BFF'], ['#FF8A5B', '#FF5B8A'],
  ['#9B7BFF', '#5B8CFF'], ['#F0A93B', '#F06A3B'], ['#3DDC97', '#22B8A0'],
]
function appInitial(name) { return Array.from(String(name || '').trim())[0] || '?' }
function appAvatar(name) {
  const str = String(name || ''); let h = 0
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0
  const [a, b] = APP_AVATAR_GRADIENTS[h % APP_AVATAR_GRADIENTS.length]
  return { backgroundImage: 'linear-gradient(135deg, ' + a + ', ' + b + ')' }
}
import { IDENTITY_META, LOGIN_METHODS,
  stats, filterAccounts, compareVersion, normalizeCustomFields,
  BANK_DEFAULTS, normalizeBank, bankSummary, formatCardNumber, filterBanks,
  maskPassword, monthlyCipher,
  CARRIERS, PHONE_DEFAULTS, PHONE_STATUSES, normalizePhone, docRefLabel,
  paymentSummary, filterPayments, paymentChain,
  DOCUMENT_DEFAULTS, filterDocuments, documentLabel, normalizeDocument,
  defaultPhotoCountForType, photoLabel, clampPhotoCount, loadModules, normalizeAppData,
  identityTypeOptions, searchIdentities, identityDetailLines, identityMeta, typeCodeOfInput, learnedFields, withLearnedFields, BASIC_INFO_TYPE, learnedBasicFields, cleanBasicFields, searchBasicInfo, clearSeedData, taxonomyOptions, documentTypeOptions, setTaxonomy, findDuplicateAccounts, unlockMode, nextTouchFailures, TOUCH_MAX_FAILURES,
  WECHAT_STATUSES, WECHAT_DEFAULTS, normalizeWechat, isLegacyIdentity, EMAIL_PROVIDERS, EMAIL_SOURCE_TYPES, EMAIL_DEFAULTS, normalizeEmail,
  PAYMENT_CHANNELS, paymentChannelOf, paymentBankIds, paymentChannelCounts, refLabel, APP_REGIONS, APP_COMPANIES, guessAppCompany,
  appLinksOf, filterApps, appChannelSummary, dataTabsOf, filterDataTab, companyOf, phoneMonthlyTotal, bankLabel, digitsOnly, loadDemoData, planAppImport, buildAppImportTemplate,
  THEMES, DEFAULT_THEME, themeOf } from './logic.js'

const page = ref('overview') // 只保留三页：overview 数据 / documents 证件 / settings 设置安全
// 隔离骨架：status 先给默认值，通道失败也先进首页骨架，失败模块单独红字+重试
const statusSkeleton = () => ({ ok: false, hasVault: true, unlocked: false, version: APP_VERSION,
  dataDir: '', logFile: '', downloadsDir: '', touchId: { ok: false, enabled: false, reason: '状态未加载' } })
const status = ref(statusSkeleton()), data = ref(null), unlockErr = ref(''), masterInput = ref(''), setupInput = ref(''), setupInput2 = ref('')
const booting = ref(true), statusKnown = ref(false)
// 解锁页（原型129-131）：锁定即模糊遮罩；已开启 Touch ID 打开直接弹指纹，失败计数满3才出主密码
const touchFailures = ref(0), touchPrompting = ref(false), lockedOverride = ref(false) // 立即锁定/自动锁定事件先置位，不等 status 刷新，避免露出当前页
const useMasterPassword = ref(false) // 指纹页可随时「改用主密码」，主密码页可「改用指纹解锁」
let autoTouchEpisode = 0, autoTouchDoneEpisode = -1
const locked = computed(() => lockedOverride.value || (!data.value && (booting.value || !status.value.unlocked)))
const unlockView = computed(() => booting.value && !statusKnown.value ? 'loading'
  : unlockMode({ hasVault: statusKnown.value ? status.value.hasVault : true,
      touchEnabled: !!status.value.touchId?.enabled, touchOk: !!status.value.touchId?.ok,
      touchFailures: touchFailures.value, usePassword: useMasterPassword.value }))
const moduleErrors = ref({ status: '', data: '', overview: '', documents: '', settings: '' })
function setModuleError(name, e) {
  moduleErrors.value = { ...moduleErrors.value, [name]: e ? String(e?.message || e) : '' }
  if (e) { try { window.api?.clientError?.({ source: 'module:' + name, message: String(e?.message || e).slice(0, 500) })?.catch?.(() => {}) } catch {} }
}
// 每页计算独立隔离：某页数据/计算出错只回退该页空态并红字，不拖垮首页和其他页
function safeComputed(name, fn, fallback) {
  return computed(() => { try { return fn() } catch (e) {
    if (!moduleErrors.value[name]) queueMicrotask(() => setModuleError(name, e))
    return typeof fallback === 'function' ? fallback() : fallback } })
}
const listMode = ref('all'), listPage = ref(1)
// 搜索草稿与已生效条件分开：改输入/下拉不自动搜，点「搜索」才生效（使用习惯）
const listDraft = ref({ query: '', family: '' })
const listApplied = ref({ query: '', family: '' })
const detailId = ref(null), copied = ref(''), revealed = ref(''), errLine = ref('')
const form = ref(null), formErr = ref(''), formDirty = ref(false)
const cardForm = ref(null), cardErr = ref(''), cardDetailId = ref(null), cardPage = ref(1)
const cardDraft = ref({ query: '', cardType: '', currency: '' }), cardApplied = ref({ query: '', cardType: '', currency: '' })
const payForm = ref(null), payErr = ref(''), payPage = ref(1)
const payDraft = ref({ query: '', region: '', payType: '' }), payApplied = ref({ query: '', region: '', payType: '' })
const docForm = ref(null), docErr = ref(''), docDetailId = ref(null), docPage = ref(1)
const docDraft = ref({ query: '', docType: '' }), docApplied = ref({ query: '', docType: '' })
// 数据页极简：一个下拉（只列已添加类型）+搜索框+搜索按钮，点搜索才展示；草稿/生效分离
const idDraft = ref({ type: '', query: '' }), idApplied = ref({ type: '', query: '' })
// 数据页：持有物按标签分（手机号/微信/邮箱/银行卡/支付方式/其他），搜索草稿与已生效分离
const dataTab = ref('phone'), dataDraft = ref(''), dataApplied = ref('')
// App 页：平台账号 + 注册手机号/微信/邮箱/支付方式
const appDraft = ref(''), appApplied = ref(''), appPage = ref(1)
const appImportMsg = ref('') // 批量导入结果提示
const docThumbs = ref({}), docBigPhoto = ref(null) // 缩略图/大图 dataUrl，锁定即清
const dialog = ref(null) // {kind, ...}
const logText = ref(''), updateMsg = ref(''), settingsMsg = ref('')
// 外观主题（2027-01-02）：四套整套配色挂在 <html data-theme="…">，值随加密库 settings.theme 保存；
// 解锁前先用上次缓存（localStorage）画壳，解锁后以库里的为准，保存失败自动回退。
const themeId = ref(DEFAULT_THEME)
function applyTheme(id) {
  const t = THEMES.some(x => x.id === id) ? id : DEFAULT_THEME
  themeId.value = t
  try { document.documentElement.setAttribute('data-theme', t); localStorage.setItem('pi-theme', t) } catch {}
}
function initTheme() {
  let cached = ''
  try { cached = localStorage.getItem('pi-theme') || '' } catch {}
  applyTheme(cached || DEFAULT_THEME)
}
function themePreviewStyle(t) {
  const s = t.swatch || {}
  return { '--tp-bg': s.bg, '--tp-side': s.side, '--tp-border': s.border, '--tp-ink': s.ink,
    '--tp-primary': s.primary, '--tp-on-bg': s.onBg, '--tp-on-border': s.onBorder }
}
async function setTheme(id) {
  const next = THEMES.find(x => x.id === id)
  if (!next || !data.value || id === themeId.value) return
  const prev = themeId.value
  applyTheme(id) // 立即换色，不等落盘
  const d = cloneData(); d.settings = { ...(d.settings || {}), theme: id }
  if (!(await save(d))) { applyTheme(prev); settingsMsg.value = '主题保存失败，已恢复原主题'; return }
  settingsMsg.value = `主题已切换：${next.no} ${next.name}（${next.source}）· 整页配色已更新`
}
let revealTimer = null, lockTimer = null

const st = safeComputed('overview', () => data.value ? stats(data.value) : null, null)
const detail = computed(() => data.value?.accounts.find(a => a.id === detailId.value) || null)
const filtered = safeComputed('list', () => data.value ? filterAccounts(data.value, { query: listApplied.value.query, mode: listMode.value, family: listApplied.value.family || '全部' }) : [], [])
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / 10)))
const pageRows = computed(() => filtered.value.slice((listPage.value - 1) * 10, listPage.value * 10))
const bankCards = safeComputed('cards', () => data.value ? data.value.identities.filter(i => i.type === 'bank') : [], [])
const shownCards = safeComputed('cards', () => data.value ? filterBanks(data.value, cardApplied.value) : [], [])
const cardPageCount = computed(() => Math.max(1, Math.ceil(shownCards.value.length / 10)))
const cardPageRows = computed(() => shownCards.value.slice((cardPage.value - 1) * 10, cardPage.value * 10))
const cardDetail = computed(() => bankCards.value.find(c => c.id === cardDetailId.value) || null)
const payments = safeComputed('payments', () => data.value ? filterPayments(data.value, payApplied.value) : [], [])
const payPageCount = computed(() => Math.max(1, Math.ceil(payments.value.length / 10)))
const payPageRows = computed(() => payments.value.slice((payPage.value - 1) * 10, payPage.value * 10))
const allPayments = computed(() => data.value ? data.value.identities.filter(i => i.type === 'payment') : [])
const documents = safeComputed('documents', () => data.value ? filterDocuments(data.value, docApplied.value) : [], [])
const docPageCount = computed(() => Math.max(1, Math.ceil(documents.value.length / 10)))
const docPageRows = computed(() => documents.value.slice((docPage.value - 1) * 10, docPage.value * 10))
const allDocuments = computed(() => data.value?.documents || [])
const identityTypes = computed(() => data.value ? identityTypeOptions(data.value) : [])
const shownIdentities = safeComputed('overview', () => data.value ? searchBasicInfo(data.value, idApplied.value.query) : [], [])
function applyIdentitySearch() { idApplied.value = { type: '', query: idDraft.value.query } }
const allPhones = computed(() => data.value ? data.value.identities.filter(i => i.type === 'phone') : [])
const allWechats = computed(() => data.value ? data.value.identities.filter(i => i.type === 'wechat' && !isLegacyIdentity(i)) : [])
const allEmails = computed(() => data.value ? data.value.identities.filter(i => i.type === 'email') : [])
const allBanks = computed(() => data.value ? data.value.identities.filter(i => i.type === 'bank') : [])
const allApps = computed(() => data.value?.accounts || [])
const dataTabs = computed(() => data.value ? dataTabsOf(data.value) : [])
const curTab = computed(() => dataTabs.value.find(t => t.key === dataTab.value) || { key: 'phone', label: '手机号', count: 0 })
const shownTabItems = safeComputed('overview', () => data.value ? filterDataTab(data.value, dataTab.value, dataApplied.value) : [], [])
const addBtnLabel = computed(() => dataTab.value === 'other' ? '新增基础信息' : '新增' + curTab.value.label)
const dataTabHint = computed(() => {
  if (!data.value) return ''
  if (dataTab.value === 'phone') return `共 ${curTab.value.count} 个号码，月费合计 ${phoneMonthlyTotal(data.value)} 元/月（只算填了月费的）；实名证件从证件页选身份证。`
  if (dataTab.value === 'wechat') return `共 ${curTab.value.count} 个微信；微信号、昵称、状态、注册手机号（选自己录的手机号，可不选）。`
  if (dataTab.value === 'email') return `共 ${curTab.value.count} 个邮箱；邮箱地址、服务商、注册来源（独立注册 / 手机号 / 微信）。`
  if (dataTab.value === 'bank') return `共 ${curTab.value.count} 张银行卡；完整卡号只存本地加密库，不记 CVV；预留手机号、开卡证件从已录数据里选。`
  if (dataTab.value === 'payment') {
    const cs = paymentChannelCounts(data.value)
    return `共 ${curTab.value.count} 个支付方式` + (cs.length ? '：' + cs.map(x => x.name + ' ' + x.count).join(' · ') : '；渠道支持：微信支付 / 支付宝 / 银行卡 / Apple Pay；每个支付方式可绑定多张银行卡。')
  }
  return '其他类型（旧版基础信息，自定义字段），保留可编辑、删除。'
})
const filteredApps = computed(() => data.value ? filterApps(data.value, appApplied.value) : [])
const appPageCount = computed(() => Math.max(1, Math.ceil(filteredApps.value.length / 10)))
const appRows = computed(() => filteredApps.value.slice((appPage.value - 1) * 10, appPage.value * 10)
  .map(a => ({ ...a, links: appLinksOf(data.value, a) })))
const appChannelText = computed(() => data.value ? appChannelSummary(data.value) : '')
const docDetail = computed(() => allDocuments.value.find(d => d.id === docDetailId.value) || null)
const categoryOptions = computed(() => data.value ? taxonomyOptions(data.value, 'categories') : [])
const companyOptions = computed(() => data.value ? taxonomyOptions(data.value, 'companies') : [])
const paymentOptions = computed(() => data.value ? [...new Set([...data.value.identities.filter(i => ['payment','bank'].includes(i.type)).map(i => i.label), '微信支付', 'Apple Pay', 'PayPal'])] : [])
const regionOptions = computed(() => data.value ? taxonomyOptions(data.value, 'regions') : [])
const cardTypeOptions = computed(() => data.value ? taxonomyOptions(data.value, 'cardTypes') : [])
const currencyOptions = computed(() => data.value ? taxonomyOptions(data.value, 'currencies') : [])
const payTypeOptions = computed(() => data.value ? taxonomyOptions(data.value, 'paymentTypes') : [])
const payRegionOptions = computed(() => data.value ? taxonomyOptions(data.value, 'paymentRegions') : [])
const docTypes = computed(() => data.value ? documentTypeOptions(data.value) : [])
const uid = p => p + '-' + Math.random().toString(36).slice(2, 9)
const cipherOf = a => monthlyCipher(data.value, a.id) // 每月更新的6位密文显示
function go(p) { if (!['overview','apps','documents','settings'].includes(p)) p = 'overview'; page.value = p; errLine.value = ''; revealed.value = ''; clearTimeout(revealTimer); if (p === 'settings') refreshStatus() } // 离开详情明文立即隐藏；进设置刷新 Touch ID 状态，开关不消失
function openList(mode = 'all', family = '') { listMode.value = mode
  listDraft.value = { query: '', family }; listApplied.value = { ...listDraft.value }; listPage.value = 1; go('list') }
function applyListSearch() { listApplied.value = { ...listDraft.value }; listPage.value = 1 }
function applyCardSearch() { cardApplied.value = { ...cardDraft.value }; cardPage.value = 1 }
function applyPaySearch() { payApplied.value = { ...payDraft.value }; payPage.value = 1 }
function applyDocSearch() { docApplied.value = { ...docDraft.value }; docPage.value = 1 }
function openDetail(id) { detailId.value = id; revealed.value = ''; go('detail') }
// 数据页极简：列表+搜索+一个「新增基础信息」按钮。点新增打开自定义字段弹框，
// 自己填字段名和值，可加多个动态字段；字段名持久化，下次新增自动带出已学字段。
function openBasicInfo(item = null) {
  const learned = learnedBasicFields(data.value)
  const existing = item ? normalizeCustomFields(item.customFields) : []
  const rows = existing.map(f => ({ ...f }))
  for (const name of learned) if (!rows.some(f => f.name === name)) rows.push({ name, value: '' })
  if (!rows.length) rows.push({ name: '', value: '' })
  dialog.value = { kind: 'basic-info', error: '', id: item?.id || null, fields: rows }
}
function basicAddField() { dialog.value.fields.push({ name: '', value: '' }) }
function basicRemoveField(idx) { dialog.value.fields.splice(idx, 1); if (!dialog.value.fields.length) dialog.value.fields.push({ name: '', value: '' }) }
async function confirmBasicInfo() {
  const d = dialog.value
  const fields = cleanBasicFields(d.fields)
  if (!fields.length) return d.error = '至少填一个字段：字段名和值都要填'
  let next = cloneData()
  if (d.id) {
    const item = next.identities.find(i => i.id === d.id)
    if (!item) return d.error = '这条基础信息已不存在'
    item.customFields = fields
    if (item.type === BASIC_INFO_TYPE) item.label = fields[0].value
  } else {
    next.identities.push({ id: uid('id'), type: BASIC_INFO_TYPE, label: fields[0].value, note: '', customFields: fields })
  }
  next = withLearnedFields(next, BASIC_INFO_TYPE, fields.map(f => f.name))
  if (!await save(next)) return d.error = errLine.value
  dialog.value = null
  idDraft.value = { type: '', query: '' }; idApplied.value = { type: '', query: '' }
}
async function deleteBasicInfo(item) {
  const next = cloneData()
  next.identities = next.identities.filter(i => i.id !== item.id)
  next.bindings = next.bindings.filter(b => b.identityId !== item.id)
  if (await save(next)) dialog.value = null
}

// ---- 国内 App 资料整理（2027-01-02）：数据页标签 + 持有物专用表单 + App 关联 ----
function switchDataTab(k) { dataTab.value = k; dataDraft.value = ''; dataApplied.value = '' }
function applyDataSearch() { dataApplied.value = String(dataDraft.value || '').trim() }
const DOMESTIC_TYPE_LABELS = { phone: '手机号', wechat: '微信', email: '邮箱', bank: '银行卡', payment: '支付方式' }
function itemTypeLabel(i) {
  if (!i) return ''
  if (isLegacyIdentity(i)) return '基础信息'
  return DOMESTIC_TYPE_LABELS[i.type] || identityMeta(i.type).label
}
function openDataAdd() {
  if (dataTab.value === 'phone') return openPhoneForm()
  if (dataTab.value === 'wechat') return openWechatForm()
  if (dataTab.value === 'email') return openEmailForm()
  if (dataTab.value === 'bank') return openBankForm()
  if (dataTab.value === 'payment') return openPaymentForm()
  return openBasicInfo()
}
function openDataEdit(i) {
  if (i.type === 'phone') return openPhoneForm(i)
  if (i.type === 'wechat') return isLegacyIdentity(i) ? openBasicInfo(i) : openWechatForm(i)
  if (i.type === 'email') return openEmailForm(i)
  if (i.type === 'bank') return openBankForm(i)
  if (i.type === 'payment') return openPaymentForm(i)
  return openBasicInfo(i)
}
async function deleteIdentityItem(item) {
  if (!item) return
  const next = cloneData()
  next.identities = next.identities.filter(i => i.id !== item.id)
  next.bindings = (next.bindings || []).filter(b => b.identityId !== item.id)
  for (const a of next.accounts || []) {
    if (a.signupPhoneId === item.id) a.signupPhoneId = null
    if (a.wechatId === item.id) a.wechatId = null
    if (a.emailId === item.id) a.emailId = null
    if (Array.isArray(a.paymentIds)) a.paymentIds = a.paymentIds.filter(id => id !== item.id)
  }
  for (const i of next.identities) {
    if (i.type === 'payment') {
      if (i.bankId === item.id) i.bankId = null
      if (Array.isArray(i.bankIds)) i.bankIds = i.bankIds.filter(id => id !== item.id)
    }
    if (i.type === 'email' && i.sourceId === item.id) { i.sourceType = '独立注册'; i.sourceId = null }
    if (i.type === 'wechat' && i.phoneId === item.id) i.phoneId = null
    if (i.type === 'bank') {
      if (i.reservedPhoneId === item.id) i.reservedPhoneId = null
      if (i.docId === item.id) i.docId = null
    }
  }
  if (await save(next)) dialog.value = null
}
// 新增保存后清搜索，让新记录一定可见；App 新增后跳到最后一页（新记录追加在末尾）
function afterNewSaved(isApp) {
  dataDraft.value = ''; dataApplied.value = ''
  if (!isApp) return
  appDraft.value = ''; appApplied.value = ''
  appPage.value = Math.max(1, Math.ceil((data.value.accounts || []).length / 10))
}
// 微信
function openWechatForm(item = null) {
  const w = item ? normalizeWechat(item) : WECHAT_DEFAULTS
  dialog.value = { kind: 'wechat-form', error: '', form: { id: item?.id || null, label: item?.label || '',
    nickname: w.nickname || '', status: w.status, phoneId: w.phoneId || null } }
}
async function saveWechatForm() {
  const d = dialog.value, f = d.form, label = String(f.label || '').trim()
  if (!label) return d.error = '微信号不能为空'
  if (label.length > 64) return d.error = '微信号过长（最多64字）'
  if (!WECHAT_STATUSES.includes(f.status)) return d.error = '状态只能选：' + WECHAT_STATUSES.join(' / ')
  if (f.phoneId && !data.value.identities.some(i => i.id === f.phoneId && i.type === 'phone')) return d.error = '注册手机号不存在，请重新选择'
  const next = cloneData()
  if (next.identities.some(i => i.type === 'wechat' && !isLegacyIdentity(i) && i.id !== f.id && String(i.label || '').trim() === label))
    return d.error = '这个微信号已经记过了'
  const fields = { label, nickname: String(f.nickname || '').trim(), status: f.status, phoneId: f.phoneId || null }
  if (f.id) {
    const item = next.identities.find(i => i.id === f.id)
    if (!item) return d.error = '这条微信已不存在'
    Object.assign(item, fields)
  } else next.identities.push({ id: uid('id'), type: 'wechat', ...fields, customFields: [], note: '' })
  if (!await save(next)) return d.error = errLine.value
  dialog.value = null
  if (!f.id) afterNewSaved(false)
}
// 邮箱
function openEmailForm(item = null) {
  const e = item ? normalizeEmail(item) : EMAIL_DEFAULTS
  dialog.value = { kind: 'email-form', error: '', form: { id: item?.id || null, label: item?.label || '', provider: e.provider || '',
    sourceType: e.sourceType || '独立注册', sourceId: e.sourceId || null } }
}
async function saveEmailForm() {
  const d = dialog.value, f = d.form, label = String(f.label || '').trim()
  if (!label) return d.error = '邮箱地址不能为空'
  if (label.length > 100) return d.error = '邮箱地址过长（最多100字）'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(label)) return d.error = '邮箱地址格式不正确'
  if (!EMAIL_SOURCE_TYPES.includes(f.sourceType)) return d.error = '注册来源只能选：' + EMAIL_SOURCE_TYPES.join(' / ')
  let sourceId = f.sourceId || null
  if (f.sourceType === '独立注册') sourceId = null
  else {
    const want = f.sourceType === '手机号' ? 'phone' : 'wechat'
    if (!sourceId) return d.error = '请选择注册' + f.sourceType + '，或改为独立注册'
    const ok = data.value.identities.some(i => i.id === sourceId && i.type === want && !isLegacyIdentity(i))
    if (!ok) return d.error = f.sourceType + '不存在，请重新选择'
  }
  const next = cloneData()
  if (next.identities.some(i => i.type === 'email' && i.id !== f.id && String(i.label || '').trim().toLowerCase() === label.toLowerCase()))
    return d.error = '这个邮箱已经记过了'
  const fields = { label, provider: String(f.provider || '').trim(), sourceType: f.sourceType, sourceId }
  if (f.id) {
    const item = next.identities.find(i => i.id === f.id)
    if (!item) return d.error = '这个邮箱已不存在'
    Object.assign(item, fields)
  } else next.identities.push({ id: uid('id'), type: 'email', ...fields, customFields: [], note: '' })
  if (!await save(next)) return d.error = errLine.value
  dialog.value = null
  if (!f.id) afterNewSaved(false)
}
// 银行卡
function openBankForm(item = null) {
  const b = item ? normalizeBank(item) : BANK_DEFAULTS
  dialog.value = { kind: 'bank-form', error: '', form: { id: item?.id || null, bank: b.bank || '', branch: b.branch || '',
    cardType: b.cardType || '储蓄卡', cardNumber: b.cardNumber ? formatCardNumber(b.cardNumber) : '', currency: b.currency || 'CNY',
    expiryDate: b.expiryDate || '', reservedPhoneId: b.reservedPhoneId || null, docId: b.docId || null,
    address: b.address || '', phone: b.phone || '' } }
}
async function saveBankForm() {
  const d = dialog.value, f = d.form
  const bank = String(f.bank || '').trim()
  if (!bank) return d.error = '银行不能为空'
  const num = digitsOnly(f.cardNumber)
  if (!num) return d.error = '卡号不能为空'
  if (!/^\d{8,23}$/.test(num)) return d.error = '卡号须为 8-23 位数字'
  const expiryDate = String(f.expiryDate || '').trim()
  if (expiryDate && !/^\d{4}-\d{2}(-\d{2})?$/.test(expiryDate)) return d.error = '到期时间格式须为 YYYY-MM'
  if (f.reservedPhoneId && !data.value.identities.some(i => i.id === f.reservedPhoneId && i.type === 'phone')) return d.error = '预留手机号不存在，请重新选择'
  if (f.docId && !(data.value.documents || []).some(x => x.id === f.docId)) return d.error = '开卡证件不存在，请重新选择'
  const next = cloneData()
  if (next.identities.some(i => i.type === 'bank' && i.id !== f.id && digitsOnly(i.cardNumber) === num)) return d.error = '这张卡已经记过了'
  const fields = { bank, branch: String(f.branch || '').trim(), cardType: f.cardType || '储蓄卡', cardNumber: num, last4: num.slice(-4),
    currency: String(f.currency || '').trim(), expiryDate, reservedPhoneId: f.reservedPhoneId || null, docId: f.docId || null,
    address: String(f.address || '').trim(), phone: String(f.phone || '').trim() }
  if (f.id) {
    const item = next.identities.find(i => i.id === f.id)
    if (!item) return d.error = '这张银行卡已不存在'
    Object.assign(item, fields); item.label = bankLabel({ ...item, ...fields })
  } else next.identities.push({ id: uid('id'), type: 'bank', ...fields, label: bankLabel(fields), customFields: [], note: '' })
  if (!await save(next)) return d.error = errLine.value
  dialog.value = null
  if (!f.id) afterNewSaved(false)
}
// 支付方式（钱包）
function openPaymentForm(item = null) {
  const bankIds = item ? paymentBankIds(item).filter(id => data.value.identities.some(i => i.id === id && i.type === 'bank')) : []
  dialog.value = { kind: 'payment-form', error: '', form: { id: item?.id || null, label: item?.label || '',
    channel: item ? paymentChannelOf(item) : '微信支付', bankIds, note: item?.note || '' } }
}
async function savePaymentForm() {
  const d = dialog.value, f = d.form, label = String(f.label || '').trim()
  if (!label) return d.error = '支付方式名称不能为空'
  if (label.length > 40) return d.error = '名称过长（最多40字）'
  if (!PAYMENT_CHANNELS.includes(f.channel)) return d.error = '渠道只能选：' + PAYMENT_CHANNELS.join(' / ')
  const bankIds = [...new Set((f.bankIds || []).filter(id => data.value.identities.some(i => i.id === id && i.type === 'bank')))]
  const next = cloneData()
  if (next.identities.some(i => i.type === 'payment' && i.id !== f.id && String(i.label || '').trim() === label))
    return d.error = '这个支付方式已经记过了'
  const fields = { label, channel: f.channel, bankIds, bankId: bankIds[0] || null, note: String(f.note || '').trim() }
  if (f.id) {
    const item = next.identities.find(i => i.id === f.id)
    if (!item) return d.error = '这个支付方式已不存在'
    Object.assign(item, fields)
  } else next.identities.push({ id: uid('id'), type: 'payment', ...fields, customFields: [] })
  if (!await save(next)) return d.error = errLine.value
  dialog.value = null
  if (!f.id) afterNewSaved(false)
}
// App（平台账号）
function applyAppSearch() { appApplied.value = String(appDraft.value || '').trim(); appPage.value = 1 }
// ---- 批量导入 App（CSV）：下载模板 → 选文件 → 预览（新增/跳过/自动补建）→ 确认一次写入 ----
function openImportApps() { dialog.value = { kind: 'import-apps', fileName: '', text: '', preview: null, error: '', templateMsg: '' } }
async function downloadImportTemplate() {
  try {
    const r = await window.api.saveImportTemplate(buildAppImportTemplate())
    if (!r || r.ok === false) { if (dialog.value) dialog.value.error = r?.error || '保存模板失败'; return }
    if (r.canceled) return
    if (dialog.value) dialog.value.templateMsg = '模板已保存：' + r.path
  } catch (e) { if (dialog.value) dialog.value.error = '保存模板失败：' + String(e?.message || e) }
}
async function pickImportCsv() {
  try {
    const r = await window.api.pickImportCsv()
    if (!r || r.ok === false) { if (r?.canceled) return; if (dialog.value) dialog.value.error = r?.error || '读取文件失败'; return }
    const plan = planAppImport(data.value, r.text)
    dialog.value = { ...dialog.value, kind: 'import-apps', fileName: r.name || '导入表格.csv', text: r.text, preview: plan.summary, error: plan.error || '', templateMsg: '' }
  } catch (e) { if (dialog.value) dialog.value.error = '读取文件失败：' + String(e?.message || e) }
}
async function confirmImportApps() {
  const d = dialog.value; if (!d?.text) return
  const plan = planAppImport(data.value, d.text)
  if (plan.error) { d.error = plan.error; return }
  const s = plan.summary
  if (!s.willAdd) { d.error = '没有可导入的新 App（同名 App 已存在或名称为空）'; return }
  if (!await save(plan.data)) { d.error = errLine.value; return }
  const c = s.created
  const extra = [c.phone.length ? '手机号 ' + c.phone.length + ' 个' : '', c.wechat.length ? '微信 ' + c.wechat.length + ' 个' : '',
    c.email.length ? '邮箱 ' + c.email.length + ' 个' : '', c.payment.length ? '支付方式 ' + c.payment.length + ' 个' : ''].filter(Boolean).join('、')
  dialog.value = null
  appDraft.value = ''; appApplied.value = ''; appPage.value = 1
  appImportMsg.value = `已导入 ${s.willAdd} 个 App` + (extra ? `，自动新建 ${extra}` : '') + (s.skipped.length ? `，跳过 ${s.skipped.length} 行` : '')
}
function openAppForm(acc = null) {
  const l = acc ? appLinksOf(data.value, acc) : null
  dialog.value = { kind: 'app-form', error: '', form: { id: acc?.id || null, name: acc?.name || '', company: acc?.family || '',
    region: acc?.region || '中国大陆', username: acc?.username || '', note: acc?.note || '',
    signupPhoneId: l?.phone.id || null, wechatId: l?.wechat.id || null, emailId: l?.email.id || null,
    paymentIds: l ? l.payments.filter(p => p.item).map(p => p.id) : [] } }
}
async function saveAppForm() {
  const d = dialog.value, f = d.form, name = String(f.name || '').trim()
  if (!name) return d.error = 'App 名称不能为空'
  if (name.length > 60) return d.error = 'App 名称过长（最多60字）'
  const company = String(f.company || '').trim() || guessAppCompany(name)
  if (company.length > 30) return d.error = '平台/公司过长（最多30字）'
  const region = String(f.region || '').trim()
  if (region.length > 30) return d.error = '地区过长（最多30字）'
  const ids = data.value.identities
  for (const [id, type, msg] of [[f.signupPhoneId, 'phone', '注册手机号不存在，请重新选择'], [f.wechatId, 'wechat', '微信不存在，请重新选择'], [f.emailId, 'email', '邮箱不存在，请重新选择']])
    if (id && !ids.some(i => i.id === id && i.type === type && !(type === 'wechat' && isLegacyIdentity(i)))) return d.error = msg
  const paymentIds = [...new Set((f.paymentIds || []).filter(id => ids.some(i => i.id === id)))]
  const next = cloneData()
  const fields = { name, username: String(f.username || '').trim(), family: company, region, note: String(f.note || '').trim(),
    signupPhoneId: f.signupPhoneId || null, wechatId: f.wechatId || null, emailId: f.emailId || null, paymentIds }
  if (f.id) {
    const a = next.accounts.find(x => x.id === f.id)
    if (!a) return d.error = '这个 App 已不存在'
    Object.assign(a, fields)
    next.bindings = (next.bindings || []).filter(b => b.accountId !== a.id) // 旧的绑定改为显式字段，避免两套口径
  } else {
    next.accounts.push({ id: uid('acc'), name, category: '其他', username: fields.username, note: fields.note, loginMethod: '',
      dependsOnId: null, family: company, region, customFields: [], createdAt: new Date().toISOString(),
      signupPhoneId: fields.signupPhoneId, wechatId: fields.wechatId, emailId: fields.emailId, paymentIds: fields.paymentIds })
  }
  if (!await save(next)) return d.error = errLine.value
  dialog.value = null
  if (!f.id) afterNewSaved(true)
}
async function deleteAppItem(acc) {
  if (!acc) return
  const next = cloneData()
  next.accounts = next.accounts.filter(a => a.id !== acc.id)
  next.bindings = (next.bindings || []).filter(b => b.accountId !== acc.id)
  if (await save(next)) { dialog.value = null; if (appPage.value > appPageCount.value) appPage.value = appPageCount.value }
}
// 启动通道保护+模块隔离：status/data 并行独立加载，任一失败只降级该模块，
// 首页骨架照常渲染，失败模块红字+重试；绝不因一个 error 整页打不开/一直加载中。
function apiCall(name, promise, ms = 5000) {
  if (!window.api?.[name]) return Promise.reject(new Error(`主进程缺少 ${name} 通道，界面与主进程版本不一致，请 Cmd+Q 退出后重新打包再打开`))
  return Promise.race([promise, new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`${name} 通道 5 秒无响应，可能是旧进程未退出，请 Cmd+Q 完全退出后重新打开`)), ms))])
}
function applyData(raw) { lockedOverride.value = false
  const { data: next, errors } = normalizeAppData(raw)
  data.value = next
  applyTheme(themeOf(next))
  for (const [k, v] of Object.entries(errors)) setModuleError(k === 'data' ? 'data' : k, v)
  if (!Object.keys(errors).length) setModuleError('data', '')
  if (!demoAutoChecked) { demoAutoChecked = true; queueMicrotask(autoApplyPendingDemo) }
  return next
}
// 直接把假数据写进真实库：数据目录有 demo.pending 标记时，解锁后自动并入演示数据（一次性，之后可「清空示例数据」删掉）
let demoAutoChecked = false
async function autoApplyPendingDemo() {
  try {
    if (!data.value || typeof window.api?.demoConsume !== 'function') return
    const flag = await window.api.demoConsume()
    if (!flag?.ok || !flag.pending) return
    const { data: next, added } = loadDemoData(cloneData())
    if (await save(next)) {
      appDraft.value = ''; appApplied.value = ''; appPage.value = 1; dataDraft.value = ''; dataApplied.value = ''
      settingsMsg.value = `已直接写入假数据：${added.accounts} 个国内 App、${added.identities} 条持有物、${added.documents} 份证件；看完在「设置 / 安全 → 清空示例数据」一键删除`
      go('apps')
    }
  } catch (e) { setModuleError('data', e) }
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
      try { window.api?.onLocked?.(() => { data.value = null; revealed.value = ''; docThumbs.value = {}; docBigPhoto.value = null; touchFailures.value = 0; useMasterPassword.value = false; lockedOverride.value = true; autoTouchEpisode++; refreshStatus() }) } catch {} }
    // status 与 data 互不等待、互不拖垮：status 挂了 data 照常进首页，反之亦然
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
// 窗口放大（原型89，热更新）：主进程默认 980x680 太小，renderer 层一次性放大到 1280x860
// （不超屏幕可用区域），只放大不缩小；localStorage 标记后不再干预用户手动尺寸，不打包。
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
// 打开/锁定后：已开启 Touch ID 且设备可用，直接弹指纹，不让用户先选（每轮锁定只自动弹一次，失败后手动重试）
watch([booting, statusKnown, data, unlockView], () => {
  if (booting.value || data.value || unlockView.value !== 'fingerprint') return
  if (autoTouchDoneEpisode === autoTouchEpisode) return
  autoTouchDoneEpisode = autoTouchEpisode
  touchIdUnlock()
})
onMounted(() => { initTheme(); enlargeWindow(); boot() })
onUnmounted(() => { clearTimeout(revealTimer); clearTimeout(lockTimer) })
// 自动锁定由主进程从解锁起计时（默认4小时），点X隐藏不重置；界面不再按活动顺延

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
  if (!r.ok) return unlockErr.value = '主密码不正确' // 原型⑬红字一行，不弹窗
  touchFailures.value = 0; useMasterPassword.value = false; applyData(r.data); masterInput.value = ''; refreshStatus(); go('overview')
}
async function lockNow() {
  lockedOverride.value = true; dialog.value = null; page.value = 'overview' // 立即切锁定画面，不露出设置页/错误文字
  try { await window.api.lock() } catch (e) { setModuleError('status', e) }
  data.value = null; revealed.value = ''; docThumbs.value = {}; docBigPhoto.value = null; docForm.value = null
  touchFailures.value = 0; useMasterPassword.value = false; autoTouchEpisode++; await refreshStatus() }
async function touchIdUnlock() {
  if (touchPrompting.value || data.value) return
  touchPrompting.value = true; unlockErr.value = ''
  try {
    const r = await window.api.touchIdUnlock()
    if (!r.ok) { // 只有指纹不匹配计数：失败1-2次留在指纹页可重试，满3次才显示主密码；取消不计失败
      touchFailures.value = nextTouchFailures(touchFailures.value, r.code)
      unlockErr.value = r.code === 'cancelled' ? '已取消指纹验证，不计失败次数'
        : touchFailures.value >= TOUCH_MAX_FAILURES ? '指纹不匹配3次，请输入主密码'
        : (r.error || '指纹验证失败，请重试')
      return
    }
    touchFailures.value = 0; applyData(r.data); refreshStatus(); go('overview')
  } catch (e) {
    touchFailures.value = nextTouchFailures(touchFailures.value, 'unknown')
    unlockErr.value = '指纹验证失败，请重试'
  } finally { touchPrompting.value = false }
}
async function confirmTouchIdEnable(master) {
  const r = await window.api.touchIdEnable(master)
  if (!r.ok) { dialog.value = { kind: 'touchid-enable', error: r.error }; return }
  dialog.value = null; settingsMsg.value = 'Touch ID 解锁已开启'; await refreshStatus()
}
async function touchIdDisable() {
  const r = await window.api.touchIdDisable()
  if (r.ok) { settingsMsg.value = 'Touch ID 解锁已关闭，钥匙串条目已删除'; await refreshStatus() }
}

async function clearSeed() {
  const { data: next, removed } = clearSeedData(cloneData())
  dialog.value = null
  if (await save(next)) settingsMsg.value = `示例数据已清空（账号${removed.accounts}、身份${removed.identities}、证件${removed.documents}），真实数据保留`
}
async function loadDemo() {
  const { data: next, added } = loadDemoData(cloneData())
  dialog.value = null
  if (await save(next)) {
    appDraft.value = ''; appApplied.value = ''; appPage.value = 1; dataDraft.value = ''; dataApplied.value = ''
    settingsMsg.value = `已载入假数据：${added.accounts} 个国内 App、${added.identities} 条持有物（手机号/微信/邮箱/银行卡/支付方式）、${added.documents} 份证件（身份证/护照/驾照/学生证/学历证），可在「清空示例数据」一键删除`
    go('apps')
  }
}
async function save(next) {
  if (!data.value) { errLine.value = '数据未加载完成，已隔离保存，避免覆盖原数据'; return false }
  const r = await window.api.saveData(JSON.parse(JSON.stringify(next)))
  if (!r.ok) { errLine.value = r.error; return false }
  applyData(r.data); return true
}
const cloneData = () => JSON.parse(JSON.stringify({ accounts: data.value.accounts, identities: data.value.identities,
  bindings: data.value.bindings, documents: data.value.documents || [], settings: data.value.settings }))
// 自定义字段编辑：字段名+值，可增删改（账号与全部身份共用）
const cfClone = e => normalizeCustomFields(e?.customFields).map(f => ({ ...f }))
const cfClean = list => normalizeCustomFields(list)
function cfAdd(holder) { holder.customFields = holder.customFields || []; holder.customFields.push({ name: '', value: '' }); formDirty.value = true }
function cfRemove(holder, idx) { holder.customFields.splice(idx, 1); formDirty.value = true }

// ---- 表单 41-50 ----
function openForm(account) {
  formErr.value = ''; formDirty.value = false
  form.value = account ? { id: account.id, name: account.name, category: account.category,
      username: account.username || '', password: '', note: account.note || '',
      loginMethod: account.loginMethod || '', paymentMethod: account.paymentMethod || '', family: account.family || '', region: account.region || '',
      customFields: cfClone(account) }
    : { id: null, name: '', category: categoryOptions.value[0] || '', username: '', password: '', note: '',
      loginMethod: '', paymentMethod: '', family: '', region: '', customFields: [] }
  go('form')
}
async function saveForm(force = false) {
  formErr.value = ''
  if (!form.value.name.trim()) return formErr.value = '账号名称不能为空' // 原型㊿
  const dups = findDuplicateAccounts(data.value, { id: form.value.id, name: form.value.name, username: form.value.username, identityLabels: [] })
  if (dups.length && !force) { dialog.value = { kind: 'dup-account',
    message: `已存在：${form.value.name.trim()} 已有相同用户名/邮箱/手机号（${[...new Set(dups.flatMap(d => d.values))].join('、')}），重复保存会多一条。` }; return }
  const next = cloneData()
  let accId = form.value.id
  if (accId) {
    const a = next.accounts.find(x => x.id === accId)
    Object.assign(a, { name: form.value.name.trim(), category: form.value.category,
      username: form.value.username.trim(), note: form.value.note.trim(),
      loginMethod: form.value.loginMethod || '', paymentMethod: form.value.paymentMethod.trim(),
      family: form.value.family.trim(), region: form.value.region.trim(),
      customFields: cfClean(form.value.customFields) })
  } else {
    accId = uid('acc')
    next.accounts.push({ id: accId, name: form.value.name.trim(), category: form.value.category,
      username: form.value.username.trim(), note: form.value.note.trim(),
      loginMethod: form.value.loginMethod || '', paymentMethod: form.value.paymentMethod.trim(),
      family: form.value.family.trim(), region: form.value.region.trim(),
      customFields: cfClean(form.value.customFields), createdAt: new Date().toISOString() })
  }
  // 旧绑定数据原样保留在库里，界面已下线，不删用户数据
  if (!await save(next)) return formErr.value = errLine.value
  if (form.value.password) {
    const r = await window.api.setPassword(accId, form.value.password)
    if (!r.ok) return formErr.value = r.error
    applyData(r.data)
  }
  dialog.value = null; openDetail(accId)
}
function cancelForm() {
  if (formDirty.value) dialog.value = { kind: 'discard' }
  else go(form.value.id ? 'detail' : 'list')
}
// 手机号表单（第1步，2027-01-01）：号码、运营商、归属地、套餐、月费、续费日、状态、实名证件（指向证件页）
function openPhoneForm(identity = null) {
  const base = identity ? normalizePhone(identity) : { ...PHONE_DEFAULTS, label: '' }
  dialog.value = { kind: 'phone-form', error: '', form: { id: identity?.id || null,
    label: identity ? (identity.label || '') : '', carrier: base.carrier || '', province: base.province || '',
    city: base.city || '', planName: base.planName || '', monthlyFee: base.monthlyFee ?? '',
    renewDate: base.renewDate || '', status: base.status || PHONE_DEFAULTS.status, docId: base.docId || null } }
}
async function savePhoneForm() {
  const d = dialog.value, f = d.form
  const label = String(f.label || '').trim()
  if (!label) return d.error = '号码不能为空'
  if (label.length > 40) return d.error = '号码过长（最多40字）'
  if (f.carrier && !CARRIERS.includes(f.carrier)) return d.error = '运营商只能选：' + CARRIERS.join(' / ')
  if (!PHONE_STATUSES.includes(f.status)) return d.error = '状态只能选：' + PHONE_STATUSES.join(' / ')
  if (f.monthlyFee !== '' && f.monthlyFee != null && !(Number.isFinite(Number(f.monthlyFee)) && Number(f.monthlyFee) >= 0))
    return d.error = '月费须为不小于 0 的数字'
  if (f.renewDate && !/^\d{4}-\d{2}-\d{2}$/.test(f.renewDate)) return d.error = '续费日格式须为 YYYY-MM-DD'
  if (f.docId && !(data.value.documents || []).some(x => x.id === f.docId)) return d.error = '实名证件不存在，请重新选择'
  const next = cloneData()
  if (next.identities.some(i => i.type === 'phone' && i.id !== f.id && String(i.label || '').trim() === label))
    return d.error = '这个号码已经记过了'
  const fields = { label, carrier: f.carrier || '', province: String(f.province || '').trim(),
    city: String(f.city || '').trim(), planName: String(f.planName || '').trim(),
    monthlyFee: f.monthlyFee === '' || f.monthlyFee == null ? null : Number(f.monthlyFee),
    renewDate: f.renewDate || '', status: f.status, docId: f.docId || null }
  if (f.id) {
    const item = next.identities.find(i => i.id === f.id)
    if (!item || item.type !== 'phone') return d.error = '这条手机号已不存在'
    Object.assign(item, fields)
  } else {
    next.identities.push({ id: uid('id'), type: 'phone', ...PHONE_DEFAULTS, ...fields, customFields: [] })
  }
  if (!await save(next)) return d.error = errLine.value
  dialog.value = null
  if (!f.id) { idDraft.value = { type: '', query: '' }; idApplied.value = { type: '', query: '' }; dataDraft.value = ''; dataApplied.value = '' } // 新增后清搜索看全表；编辑保留当前搜索
}
// 微信/邮箱等身份资料编辑（显示名+自定义字段）
function openIdentityForm(identity) {
  dialog.value = { kind: 'identity-form', error: '', form: { id: identity.id, type: identity.type,
    label: identity.label, note: identity.note || '', customFields: cfClone(identity) } }
}
async function saveIdentityForm() {
  const f = dialog.value.form
  if (!f.label.trim()) return dialog.value.error = '显示名不能为空'
  let next = cloneData()
  Object.assign(next.identities.find(i => i.id === f.id), { label: f.label.trim(), note: (f.note || '').trim(), customFields: cfClean(f.customFields) })
  next = withLearnedFields(next, f.type, cfClean(f.customFields).map(x => x.name))
  if (!await save(next)) return dialog.value.error = errLine.value
  dialog.value = null
}
// ---- 详情 24-32 ----
async function copyText(text, key) {
  await window.api.copyText(text); copied.value = key
  setTimeout(() => { if (copied.value === key) copied.value = '' }, 2000)
}
async function copyPassword() {
  const r = await window.api.copyPassword(detail.value.id)
  if (!r.ok) return errLine.value = r.error
  copied.value = 'password'; setTimeout(() => copied.value = '', 2000)
}
function showRevealed(pw) {
  dialog.value = null; revealed.value = pw
  clearTimeout(revealTimer); revealTimer = setTimeout(() => revealed.value = '', 15000) // 单条明文15秒隐藏
}
// 点查看：1小时免验期内直接显示；过期先调指纹，无指纹/失败才弹主密码
async function revealPassword() {
  errLine.value = ''
  const r = await window.api.revealPassword(detail.value.id)
  if (r.ok) return showRevealed(r.password)
  if (r.needMaster) { dialog.value = { kind: 'reveal', error: r.error || '' }; return }
  errLine.value = r.error
}
async function confirmReveal(master) {
  const r = await window.api.revealPassword(detail.value.id, master)
  if (!r.ok) { dialog.value = { kind: 'reveal', error: r.error }; return }
  showRevealed(r.password)
}
async function deleteAccount() {
  const next = cloneData()
  next.accounts = next.accounts.filter(a => a.id !== detail.value.id)
  next.bindings = next.bindings.filter(b => b.accountId !== detail.value.id)
  for (const a of next.accounts) if (a.dependsOnId === detail.value.id) a.dependsOnId = null
  if (!await save(next)) return
  await window.api.setPassword(detail.value.id, '')
  const r = await window.api.getData(); if (r.ok) applyData(r.data)
  dialog.value = null; go('list')
}
function rowContextMenu(e, a) {
  e.preventDefault()
  dialog.value = { kind: 'row-menu', account: a, x: e.clientX, y: e.clientY }
}
// ---- 银行卡 51-58：完整卡号可存（整库加密），CVV 不记录；列表主显银行+支行，详情显完整卡号 ----
function openCardForm(card) {
  cardErr.value = ''
  cardForm.value = card ? { id: card.id, ...normalizeBank(card), customFields: cfClone(card) }
    : { id: null, ...BANK_DEFAULTS, customFields: [] }
}
async function saveCard() {
  cardErr.value = ''
  const f = cardForm.value
  if (!f.bank.trim()) return cardErr.value = '银行名字不能为空'
  const num = String(f.cardNumber || '').replace(/[\s-]/g, '')
  if (num && !/^\d{8,23}$/.test(num)) return cardErr.value = '卡号须为8-23位数字'
  if (f.interbankNo.trim() && !/^[0-9A-Za-z-]{4,20}$/.test(f.interbankNo.trim())) return cardErr.value = '联行号格式不正确'
  if (f.expiryDate && !/^\d{4}-\d{2}(-\d{2})?$/.test(f.expiryDate)) return cardErr.value = '到期时间格式须为 YYYY-MM'
  const fields = normalizeBank({ bank: f.bank.trim(), branch: f.branch.trim(), cardType: f.cardType,
    cardNumber: num, interbankNo: f.interbankNo.trim(), address: f.address.trim(), phone: f.phone.trim(),
    expiryDate: f.expiryDate, currency: f.currency.trim(), customFields: cfClean(f.customFields) })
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
  if (await save(next)) { dialog.value = null; if (cardDetailId.value === card.id) cardDetailId.value = null }
}
// ---- 钱包/支付层：银行卡->钱包/平台->App付款 ----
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
  if (f.tail && !/^\d{4}$/.test(f.tail.trim())) return payErr.value = '尾号只能是4位数字（只记后四位）'
  for (const v of [f.label, f.platform, f.note, f.tail, ...cfClean(f.customFields).map(x => x.value)]) if (looksSecret(v))
    return payErr.value = '禁止保存完整卡号/私钥/助记词，只记尾号和平台'
  const fields = { label: f.label.trim(), payType: f.payType, region: f.region, currency: f.currency.trim(),
    tail: f.tail.trim(), bankId: f.bankId || null, platform: f.platform.trim(), note: f.note.trim(), customFields: cfClean(f.customFields) }
  const next = cloneData()
  if (f.id) Object.assign(next.identities.find(i => i.id === f.id), fields)
  else next.identities.push({ id: uid('id'), type: 'payment', ...fields })
  if (await save(next)) payForm.value = null; else payErr.value = errLine.value
}
async function deletePayment(pay) {
  const next = cloneData()
  next.identities = next.identities.filter(i => i.id !== pay.id)
  next.bindings = next.bindings.filter(b => b.identityId !== pay.id)
  if (await save(next)) dialog.value = null
}
// ---- 证件照片（最重要）：按类型定张数，只有身份证分正反面，其余按上传顺序编号 ----
// 新增类型与新增证件同一大弹框：先选/新增分类、选张数1-10，再填信息一次保存；照片随整库加密，解锁才看。
const docTypeOptions = computed(() => docTypes.value.map(t => t.name))
const docPhotoSlots = computed(() => docForm.value
  ? Array.from({ length: clampPhotoCount(docForm.value.photoCount) }, (_, i) => i) : [])
function onDocTypeChange() {
  if (!docForm.value) return
  // 选已知类型自动带默认张数；自定义类型保留用户选的张数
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
  // 每张照片独立隔离：一张取图失败只红字提示，其余缩略图和证件页照常显示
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
  } else { const t = docTypes.value[0] || { name: '', photoCount: 1 }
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
  // 手机号的实名证件指向已删证件时清空引用，不留悬空 id
  for (const i of next.identities) {
    if (i.type === 'phone' && i.docId === doc.id) i.docId = null
    if (i.type === 'bank' && i.docId === doc.id) i.docId = null
  }
  if (await save(next)) { dialog.value = null; if (docDetailId.value === doc.id) docDetailId.value = null; await loadDocThumbs() }
}
async function showBigPhoto(doc, index) {
  try {
    const r = await window.api.getPhoto(doc.id, index)
    if (r.ok) docBigPhoto.value = { dataUrl: r.dataUrl, title: documentLabel(doc) + ' ' + photoLabel(doc.docType, index) }
    else setModuleError('documents', r.error)
  } catch (e) { setModuleError('documents', e) }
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
// 分类/类型维护：值从数据派生，新增/删除写回 settings.taxonomies，界面不写死标签
const taxDraft = ref({ categories: '', companies: '', regions: '', paymentTypes: '', paymentRegions: '', documentType: '', documentPhotoCount: 1 })
async function addTaxonomy(kind) {
  const v = String(taxDraft.value[kind] || '').trim(); if (!v) return
  const cur = taxonomyOptions(data.value, kind)
  if (!cur.includes(v) && await save(setTaxonomy(cloneData(), kind, [...cur, v]))) taxDraft.value[kind] = ''
}
async function removeTaxonomy(kind, v) {
  await save(setTaxonomy(cloneData(), kind, taxonomyOptions(data.value, kind).filter(x => x !== v)))
}
async function addDocumentType(name, photoCount) {
  const n = String(name || '').trim(); if (!n) return false
  const cur = documentTypeOptions(data.value)
  if (cur.some(t => t.name === n)) return true
  return save(setTaxonomy(cloneData(), 'documentTypes', [...cur, { name: n, photoCount: clampPhotoCount(photoCount) }]))
}
async function removeDocumentType(name) {
  await save(setTaxonomy(cloneData(), 'documentTypes', documentTypeOptions(data.value).filter(t => t.name !== name)))
}
// ---- 设置 59-68 ----
async function setLockMinutes(v) {
  const next = cloneData(); next.settings = { ...next.settings, lockMinutes: Number(v) }
  if (await save(next)) settingsMsg.value = '自动锁定已更新'
}
async function confirmChangePassword(oldPw, newPw, newPw2) {
  if (newPw !== newPw2) { dialog.value = { kind: 'change-pw', error: '两次输入的新主密码不一致' }; return }
  const r = await window.api.changePassword(oldPw, newPw)
  if (!r.ok) { dialog.value = { kind: 'change-pw', error: r.error }; return }
  dialog.value = null; settingsMsg.value = '主密码已修改'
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
// 模板里不能直接写 window.api（模板表达式取不到 window，点击会抛 TypeError），统一走方法
async function openDataDir() {
  try {
    const r = await window.api.openDataDir()
    if (r && r.ok === false) settingsMsg.value = r.error || '打开数据目录失败'
  } catch (e) { settingsMsg.value = '打开数据目录失败：' + String(e?.message || e) }
}
async function checkUpdate() {
  updateMsg.value = '正在检查…'
  const r = await window.api.checkUpdate()
  if (!r.ok) return updateMsg.value = r.error
  if (r.status === 'no-release') return updateMsg.value = '暂无发布版本，无法确认是否最新'
  updateMsg.value = compareVersion(r.latest, APP_VERSION) > 0
    ? `有新版本 ${r.latest}，请到 GitHub 下载` : `已是最新版本（${APP_VERSION}）`
}
</script>
<template>
  <!-- 首页骨架永远先渲染：status/data 任一模块失败只在该模块红字+重试，不整页打不开 -->
  <div class="app" :class="{ 'locked-blur': locked }">
    <aside class="side">
      <div v-if="!locked" class="brand"><img class="brand-icon" :src="appIcon" alt="">MyInfo</div>
      <div class="nav" :class="{ on: page === 'overview' }" @click="go('overview')">
        <svg class="nav-ico" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.6"/><rect x="11" y="3" width="6" height="6" rx="1.6"/><rect x="3" y="11" width="6" height="6" rx="1.6"/><rect x="11" y="11" width="6" height="6" rx="1.6"/></svg>
        <span>数据</span></div>
      <div class="nav" :class="{ on: page === 'apps' }" @click="go('apps')">
        <svg class="nav-ico" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle cx="6.2" cy="6.2" r="1.9"/><circle cx="13.8" cy="6.2" r="1.9"/><circle cx="6.2" cy="13.8" r="1.9"/><circle cx="13.8" cy="13.8" r="1.9"/></svg>
        <span>App</span></div>
      <div class="nav" :class="{ on: page === 'documents' }" @click="openDocuments">
        <svg class="nav-ico" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4.5" width="15" height="11" rx="2.6"/><circle cx="7.2" cy="9.4" r="1.7"/><path d="M10.6 8.6h4.2M10.6 11.4h3.2M5.2 13.8c.6-1.1 1.7-1.7 3-1.7s2.4.6 3 1.7"/></svg>
        <span>证件</span></div>
      <div class="nav" :class="{ on: page === 'settings' }" @click="go('settings')">
        <svg class="nav-ico" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2.5l6 2.3v4.7c0 3.7-2.5 6.6-6 7.9-3.5-1.3-6-4.2-6-7.9V4.8L10 2.5z"/><path d="M7.4 10l1.8 1.8 3.5-3.6"/></svg>
        <span>设置 / 安全</span></div>
      <div v-if="!locked" class="side-foot"><span class="side-dot"></span>本地加密 · 不上云</div>
    </aside>
    <main class="main">
      <div v-if="errLine" class="err">{{ errLine }}</div>
      <template v-for="(msg, name) in moduleErrors" :key="name"><div v-if="msg" class="err module-err">
        {{ { status: '状态模块', data: '数据模块', overview: '数据模块', documents: '证件模块', settings: '设置模块' }[name] || name }}加载失败：{{ msg }}
        <button class="btn sm" @click="retryModule(name)">重试</button>
      </div></template>
      <!-- 数据页：持有物按标签分（手机号/微信/邮箱/银行卡/支付方式/其他），点搜索才筛选 -->
      <section v-if="page === 'overview' && data && st">
        <header class="page-header"><h1 class="page-title">数据</h1><p class="page-desc">手机号、微信、邮箱、银行卡与支付方式，一处集中管理</p></header>
        <div class="data-tabs">
          <button v-for="t in dataTabs" :key="t.key" class="data-tab" :class="{ on: dataTab === t.key }" @click="switchDataTab(t.key)">{{ t.label }}<span class="n">{{ t.count }}</span></button>
        </div>
        <div class="list-toolbar identity-toolbar">
          <input v-model="dataDraft" class="search" :placeholder="'搜索' + curTab.label + '（名称 / 字段 / 号码）…'" @keyup.enter="applyDataSearch">
          <button class="btn pri search-btn" @click="applyDataSearch">搜索</button>
          <button class="btn add-btn" @click="openDataAdd">＋ {{ addBtnLabel }}</button>
        </div>
        <p class="hint">{{ dataTabHint }}</p>
        <div class="table-wrap"><table class="data-table basic-table">
          <thead><tr><th>名称</th><th>字段</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="i in shownTabItems" :key="i.id" class="identity-card">
              <td><b>{{ i.label }}</b><span class="small phone-type-tag">{{ itemTypeLabel(i) }}</span></td>
              <td><span v-for="[k, v] in identityDetailLines(data, i)" :key="k" class="basic-field"><span class="id-key">{{ k }}</span> {{ v }}</span>
                <span v-if="!identityDetailLines(data, i).length" class="small">（无字段）</span></td>
              <td class="basic-actions"><button class="btn sm" @click="openDataEdit(i)">编辑</button>
                <button class="btn sm danger" @click="dialog = { kind: 'delete-identity', item: i }">删除</button></td>
            </tr>
            <tr v-if="!shownTabItems.length"><td colspan="3" class="empty-cell">{{ dataApplied ? '没有匹配的' + curTab.label : '还没有' + curTab.label + '，点右上角新增' }}</td></tr>
          </tbody></table></div>
      </section>

      <!-- App 页：国内常用 App 的账号资料整理（注册手机号 / 微信 / 邮箱 / 支付方式） -->
      <section v-if="page === 'apps' && data">
        <header class="page-header"><h1 class="page-title">App</h1><p class="page-desc">国内常用 App：用哪个手机号注册、绑了哪些账号、钱包能怎么付</p></header>
        <div class="list-toolbar app-toolbar">
          <input v-model="appDraft" class="search" placeholder="搜索 App / 手机号 / 微信 / 邮箱 / 支付方式…" @keyup.enter="applyAppSearch">
          <button class="btn pri search-btn" @click="applyAppSearch">搜索</button>
          <button class="btn import-btn" @click="openImportApps">批量导入</button>
          <button class="btn add-btn" @click="openAppForm()">＋ 新增 App</button>
        </div>
        <p class="hint">共 {{ allApps.length }} 个 App<span v-if="appChannelText">；{{ appChannelText }}</span>。每条 App 记录用哪个手机号注册、绑了哪个微信/邮箱、钱包可用哪些支付方式；支付方式在「数据 → 支付方式」维护，可绑多张银行卡。App 多时用「批量导入」一次读入 CSV 表格。</p>
        <p v-if="appImportMsg" class="hint hint-success import-msg">{{ appImportMsg }}</p>
        <div class="table-wrap"><table class="data-table app-table">
          <thead><tr><th>App</th><th>注册手机号</th><th>微信 / 邮箱</th><th>支付方式</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="a in appRows" :key="a.id" class="app-row">
              <td><div class="app-cell"><span class="app-avatar" :style="appAvatar(a.name)">{{ appInitial(a.name) }}</span><span class="app-cell-text"><b class="app-name">{{ a.name }}</b><span class="small app-sub">{{ companyOf(a) }}<template v-if="a.region"> · {{ a.region }}</template><template v-if="a.username"> · {{ a.username }}</template></span></span></div></td>
              <td class="app-phone">{{ a.links.labels.phone }}</td>
              <td class="app-wechat-email">{{ a.links.labels.wechatEmail }}</td>
              <td class="app-payments">{{ a.links.labels.payments }}</td>
              <td class="basic-actions"><button class="btn sm" @click="openAppForm(a)">编辑</button>
                <button class="btn sm danger" @click="dialog = { kind: 'delete-app', item: a }">删除</button></td>
            </tr>
            <tr v-if="!appRows.length"><td colspan="5" class="empty-cell">{{ appApplied ? '没有匹配的 App' : '还没有 App，点右上角「＋ 新增 App」' }}</td></tr>
          </tbody></table></div>
        <div class="pager"><button class="btn page-btn" :disabled="appPage <= 1" @click="appPage--">上一页</button>
          <span>第 {{ appPage }} / {{ appPageCount }} 页（每页10条，共{{ filteredApps.length }}条）</span>
          <button class="btn page-btn" :disabled="appPage >= appPageCount" @click="appPage++">下一页</button></div>
      </section>

      <!-- 证件页：按类型张数保存照片，只有身份证分正反面，其余按上传顺序编号 -->
      <section v-if="data && page === 'documents'">
        <div class="page-head"><button class="btn back-btn" @click="go('overview')">← 返回数据</button><h1 class="page-title">证件</h1></div>
        <div class="list-toolbar">
          <input v-model="docDraft.query" class="search" placeholder="搜索证件类型 / 姓名 / 证件号 / 自定义字段…" @keyup.enter="applyDocSearch">
          <select v-if="docTypes.length" v-model="docDraft.docType"><option value="">证件分类</option><option v-for="t in docTypes" :key="t.name">{{ t.name }}</option></select>
          <button class="btn pri search-btn" @click="applyDocSearch">搜索</button>
          <button class="btn add-btn" @click="openDocForm(null)">＋ 新增证件</button>
        </div>
        <p class="hint">共 {{ allDocuments.length }} 件，当前筛选 {{ documents.length }} 件；新增证件在同一弹框里选/新增分类并选照片张数。</p>
        <div class="table-wrap"><table class="data-table doc-table"><thead><tr><th>证件类型</th><th>姓名</th><th>拼音</th><th>证件号</th><th>有效期</th><th>照片</th><th>操作</th></tr></thead><tbody>
          <tr v-for="d in docPageRows" :key="d.id"><td>{{ d.docType }}</td><td>{{ d.holderName }}</td><td>{{ d.holderPinyin || '' }}</td>
            <td>{{ d.docNumber || '' }}</td><td>{{ d.expiryDate || '' }}</td>
            <td><span v-for="i in Array.from({ length: clampPhotoCount(d.photoCount || defaultPhotoCountForType(d.docType)) }, (_, x) => x)" :key="i" style="display:inline-block;margin-right:6px;text-align:center">
              <img v-if="docThumbs[d.id + ':' + i]" :src="docThumbs[d.id + ':' + i]" class="doc-thumb click" :alt="photoLabel(d.docType, i)" @click="showBigPhoto(d, i)">
              <span v-else class="doc-thumb empty-thumb">无{{ photoLabel(d.docType, i) }}</span><br><small>{{ photoLabel(d.docType, i) }}</small></span></td>
            <td><button class="btn sm" @click="docDetailId = d.id">详情</button>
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
          <input v-model="docForm.docType" class="doc-type" list="doc-type-list" placeholder="选已有分类，或直接输入新增分类" @change="onDocTypeChange">
          <datalist id="doc-type-list"><option v-for="t in docTypes" :key="t.name" :value="t.name"></option></datalist>
          <span class="lb" style="width:76px">照片张数</span>
          <select class="doc-count" :value="docForm.photoCount" @change="setDocPhotoCount($event.target.value)">
            <option v-for="n in 10" :key="n" :value="n">{{ n }}张</option>
          </select>
          <p class="hint">同一弹框完成：先选/新增证件分类、选照片张数（1-10张），再填证件信息一次保存。只有身份证分正反面，其他按上传顺序编号。</p>
          <span class="lb" style="width:56px">姓名</span><input v-model="docForm.holderName" class="doc-holder" placeholder="惠平平">
          <span class="lb" style="width:56px">拼音</span><input v-model="docForm.holderPinyin" class="doc-pinyin" placeholder="HuiPingping"><br>
          <span class="lb">证件号</span><input v-model="docForm.docNumber" class="doc-number" style="min-width:280px" placeholder="整库加密，日志不写证件号">
          <span class="lb" style="width:56px">有效期</span><input v-model="docForm.expiryDate" class="doc-expiry" type="date"><br>
          <span class="lb">发证机关</span><input v-model="docForm.issuer" class="doc-issuer" style="min-width:280px">
          <span class="lb" style="width:56px">备注</span><input v-model="docForm.note" class="doc-note" style="min-width:220px">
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
          <small>选图默认打开{{ data.settings?.photoDir ? '你设置的目录' : '下载目录' }}（设置页可改）；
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

      <!-- 第7页 设置/安全：控件永远渲染，数据未加载时禁用并灰字提示，不因热更新/模块失败消失 -->
      <section v-if="page === 'settings'">
        <div class="page-head"><button class="btn back-btn" @click="go('overview')">← 返回数据</button><h1 class="page-title">设置与安全</h1></div>
        <div v-if="settingsMsg" class="ok-line">{{ settingsMsg }}</div>
        <p v-if="!data" class="hint hint-warning">数据未解锁或加载失败，设置控件先显示，解锁后可用。</p>
        <div class="card theme-card"><b class="t">外观主题</b>
          <p class="hint">四套整套配色，换的是整页：页面底色、侧栏、卡片、描边、文字、主色、选中态一起换。点一下立即生效，随加密库保存。</p>
          <div class="theme-grid">
            <button v-for="t in THEMES" :key="t.id" type="button" class="theme-opt" :class="{ on: themeId === t.id }"
              :data-theme-id="t.id" :disabled="!data" @click="setTheme(t.id)">
              <span class="theme-prev" :style="themePreviewStyle(t)" aria-hidden="true">
                <span class="tp-side"><i class="on"></i><i></i><i></i></span>
                <span class="tp-main"><i class="l1"></i><i class="l2"></i><i class="pri"></i></span>
              </span>
              <span class="theme-opt-text"><b>{{ t.no }} {{ t.name }}<i>{{ t.source }}</i></b><small>{{ t.desc }}</small></span>
              <span class="theme-check" aria-hidden="true">✓</span>
            </button>
          </div></div>
        <div class="card" style="margin-top:10px"><b class="t">安全</b>
          <button class="btn" :disabled="!data" @click="dialog = { kind: 'change-pw' }">修改主密码</button>
          <label>自动锁定：<select :disabled="!data" :value="data?.settings?.lockMinutes ?? 240" @change="setLockMinutes($event.target.value)">
            <option :value="60">1小时</option><option :value="120">2小时</option><option :value="240">4小时</option>
            <option :value="480">8小时</option><option :value="0">不自动</option></select></label>
          <button class="btn" :disabled="!data" @click="lockNow">立即锁定</button><br>
          <label>Touch ID 解锁：
            <input type="checkbox" :checked="status.touchId?.enabled" :disabled="!data || !status.touchId?.ok"
              @change="$event.target.checked ? dialog = { kind: 'touchid-enable' } : touchIdDisable()">
            {{ status.touchId?.enabled ? '已开启' : '未开启' }}</label>
          <p class="hint">点 X 只隐藏窗口不锁定；退出 App 立即锁定。Touch ID 开启时先验主密码和指纹，改主密码后需重新开启。</p>
          <p v-if="!status.touchId?.ok" class="hint">{{ status.touchId?.reason || 'Touch ID 状态未加载' }}</p></div>
        <div class="card" style="margin-top:10px"><b class="t">证件照片默认目录</b>
          当前：{{ data?.settings?.photoDir || status.downloadsDir || '下载目录' }}<br>
          <button class="btn" :disabled="!data" @click="choosePhotoDir">修改默认目录</button>
          <button class="btn" v-if="data?.settings?.photoDir" @click="resetPhotoDir">恢复为下载目录</button>
          <p class="hint">上传证件照片时，选图窗口默认打开这个目录。</p></div>
        <div class="card" style="margin-top:10px"><b class="t">示例数据</b>
          <button class="btn" :disabled="!data" @click="dialog = { kind: 'load-seed' }">载入假数据</button>
          <button class="btn danger" :disabled="!data" @click="dialog = { kind: 'clear-seed' }">清空示例数据</button>
          <p class="hint">「载入假数据」写入 15 个国内常用 App（微信/淘宝/京东/美团/抖音等）及对应的手机号、微信、邮箱、银行卡、支付方式，另有 5 份证件（身份证/护照/驾照/学生证/学历证），全部带示例标记，只用于看界面效果，不影响你自己录入的数据；看完用「清空示例数据」一键删掉假数据，真实数据保留。</p>
          <p class="hint hint-danger">危险操作：清空示例只删除带示例标记的假账号、身份、银行卡、证件和支付工具，删除后不可恢复。</p></div>
        <div class="card" style="margin-top:10px"><b class="t">备份与导出</b>
          <button class="btn" :disabled="!data" @click="exportBackup">导出加密备份</button>
          <button class="btn" :disabled="!data" @click="dialog = { kind: 'import' }">导入备份恢复</button>
          <p class="hint">备份文件同样加密；导入会覆盖当前全部数据。</p></div>
        <div class="card" style="margin-top:10px"><b class="t">数据与日志目录</b>
          数据：{{ status.dataDir }}/vault.enc<br>日志：{{ status.logFile }}<br>
          <button class="btn" @click="openDataDir">打开数据目录</button>
          <button class="btn" @click="viewLog">查看日志</button></div>
        <div class="card" style="margin-top:10px"><b class="t">关于</b> 版本 {{ APP_VERSION }}
          <button class="btn" @click="checkUpdate">检查更新</button>
          <span v-if="updateMsg" class="small">{{ updateMsg }}</span></div>
      </section>
    </main>

    <!-- 隐藏弹框：删除/密码/改密/导入/右键/新身份/日志 -->
    <div v-if="dialog && data" class="overlay" @click.self="dialog = null">
      <div class="dialog card" :class="{ 'phone-form-dialog': String(dialog.kind || '').endsWith('-form') }">
        <template v-if="dialog.kind === 'load-seed'">
          <p>载入假数据？写入 15 个国内常用 App（微信/淘宝/京东/美团/抖音等）、对应的 3 个手机号、2 个微信、2 个邮箱、3 张银行卡、3 种支付方式，以及 5 份证件（身份证/护照/驾照/学生证/学历证）。全部带示例标记，不影响你自己录入的真实数据，之后可用「清空示例数据」一键删除。</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn" @click="loadDemo">确认载入假数据</button>
        </template>
        <template v-else-if="dialog.kind === 'clear-seed'">
          <p>清空示例数据？只删除带示例标记的假账号、身份、证件和支付工具，你自己录入的真实数据保留。此操作不可恢复。</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="clearSeed">确认清空示例</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-document'">
          <p>删除证件 {{ dialog.doc.docType }} · {{ dialog.doc.holderName }}？全部照片一并删除，此操作不可恢复</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deleteDocument(dialog.doc)">确认删除</button>
        </template>
        <template v-else-if="dialog.kind === 'phone-form'">
          <p><b>{{ dialog.form.id ? '编辑手机号' : '新增手机号' }}</b></p>
          <div class="phone-row"><span class="lb">号码*</span><input v-model="dialog.form.label" class="phone-label" placeholder="如 13800138000"></div>
          <div class="phone-row"><span class="lb">运营商</span><select v-model="dialog.form.carrier" class="phone-carrier"><option value="">未选择</option><option v-for="c in CARRIERS" :key="c">{{ c }}</option></select></div>
          <div class="phone-row"><span class="lb">归属地</span><div class="two"><input v-model="dialog.form.province" class="phone-province" placeholder="省，如 广东"><input v-model="dialog.form.city" class="phone-city" placeholder="市，如 深圳"></div></div>
          <div class="phone-row"><span class="lb">套餐</span><input v-model="dialog.form.planName" class="phone-plan" placeholder="如 5G 套餐"></div>
          <div class="phone-row"><span class="lb">月费</span><input v-model="dialog.form.monthlyFee" class="phone-fee" type="number" min="0" step="0.01" placeholder="如 79"><span class="small">元/月</span></div>
          <div class="phone-row"><span class="lb">续费日</span><input v-model="dialog.form.renewDate" class="phone-renew" type="date"></div>
          <div class="phone-row"><span class="lb">状态</span><select v-model="dialog.form.status" class="phone-status"><option v-for="s in PHONE_STATUSES" :key="s">{{ s }}</option></select></div>
          <div class="phone-row"><span class="lb">实名证件</span><select v-model="dialog.form.docId" class="phone-doc"><option :value="null">未关联</option><option v-for="doc in allDocuments" :key="doc.id" :value="doc.id">{{ docRefLabel(doc) }}</option></select></div>
          <p class="hint">实名证件来自证件页（主要选身份证）<span v-if="!allDocuments.length">；证件页还没有证件，可先去证件页新增</span>。</p>
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="savePhoneForm">保存手机号</button>
        </template>
        <template v-else-if="dialog.kind === 'wechat-form'">
          <p><b>{{ dialog.form.id ? '编辑微信' : '新增微信' }}</b></p>
          <div class="phone-row"><span class="lb">微信号*</span><input v-model="dialog.form.label" class="wechat-label" placeholder="如 wxid_abc 或微信号"></div>
          <div class="phone-row"><span class="lb">昵称</span><input v-model="dialog.form.nickname" class="wechat-nickname" placeholder="微信昵称"></div>
          <div class="phone-row"><span class="lb">状态</span><select v-model="dialog.form.status" class="wechat-status"><option v-for="s in WECHAT_STATUSES" :key="s">{{ s }}</option></select></div>
          <div class="phone-row"><span class="lb">注册手机号</span><select v-model="dialog.form.phoneId" class="wechat-phone"><option :value="null">未关联</option><option v-for="p in allPhones" :key="p.id" :value="p.id">{{ p.label }}</option></select></div>
          <p class="hint">注册手机号从「数据 → 手机号」里选，可不选；只记录，不在这里做绑定。<span v-if="!allPhones.length">还没有手机号，先去手机号标签录一个。</span></p>
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="saveWechatForm">保存微信</button>
        </template>
        <template v-else-if="dialog.kind === 'email-form'">
          <p><b>{{ dialog.form.id ? '编辑邮箱' : '新增邮箱' }}</b></p>
          <div class="phone-row"><span class="lb">邮箱地址*</span><input v-model="dialog.form.label" class="email-label" placeholder="如 name@qq.com"></div>
          <div class="phone-row"><span class="lb">服务商</span><input v-model="dialog.form.provider" class="email-provider" list="email-provider-list" placeholder="QQ邮箱 / 163邮箱 / Gmail…"><datalist id="email-provider-list"><option v-for="p in EMAIL_PROVIDERS" :key="p" :value="p"></option></datalist></div>
          <div class="phone-row"><span class="lb">注册来源</span><select v-model="dialog.form.sourceType" class="email-source" @change="dialog.form.sourceId = null"><option v-for="t in EMAIL_SOURCE_TYPES" :key="t">{{ t }}</option></select></div>
          <div v-if="dialog.form.sourceType === '手机号'" class="phone-row"><span class="lb">注册手机号</span><select v-model="dialog.form.sourceId" class="email-source-id"><option :value="null">请选择</option><option v-for="p in allPhones" :key="p.id" :value="p.id">{{ p.label }}</option></select></div>
          <div v-else-if="dialog.form.sourceType === '微信'" class="phone-row"><span class="lb">注册微信</span><select v-model="dialog.form.sourceId" class="email-source-id"><option :value="null">请选择</option><option v-for="w in allWechats" :key="w.id" :value="w.id">{{ w.label }}</option></select></div>
          <p class="hint">选「独立注册」不依赖手机号/微信，可直接保存；注册来源只存引用。</p>
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="saveEmailForm">保存邮箱</button>
        </template>
        <template v-else-if="dialog.kind === 'bank-form'">
          <p><b>{{ dialog.form.id ? '编辑银行卡' : '新增银行卡' }}</b></p>
          <div class="phone-row"><span class="lb">银行*</span><input v-model="dialog.form.bank" class="bank-name" placeholder="如 招商银行"></div>
          <div class="phone-row"><span class="lb">支行</span><input v-model="dialog.form.branch" class="bank-branch" placeholder="如 深圳科技园支行"></div>
          <div class="phone-row"><span class="lb">卡种</span><select v-model="dialog.form.cardType" class="bank-type"><option>储蓄卡</option><option>信用卡</option><option>其他</option></select></div>
          <div class="phone-row"><span class="lb">完整卡号*</span><input v-model="dialog.form.cardNumber" class="bank-number" placeholder="8-23 位数字，可带空格"></div>
          <div class="phone-row"><span class="lb">币种</span><input v-model="dialog.form.currency" class="bank-currency" placeholder="CNY"></div>
          <div class="phone-row"><span class="lb">到期日</span><input v-model="dialog.form.expiryDate" class="bank-expiry" placeholder="YYYY-MM，如 2030-12"></div>
          <div class="phone-row"><span class="lb">预留手机号</span><select v-model="dialog.form.reservedPhoneId" class="bank-reserved-phone"><option :value="null">未关联</option><option v-for="p in allPhones" :key="p.id" :value="p.id">{{ p.label }}</option></select></div>
          <div class="phone-row"><span class="lb">开卡证件</span><select v-model="dialog.form.docId" class="bank-doc"><option :value="null">未关联</option><option v-for="d in allDocuments" :key="d.id" :value="d.id">{{ docRefLabel(d) }}</option></select></div>
          <div class="phone-row"><span class="lb">地址</span><input v-model="dialog.form.address" class="bank-address" placeholder="可选"></div>
          <div class="phone-row"><span class="lb">电话</span><input v-model="dialog.form.phone" class="bank-phone" placeholder="可选"></div>
          <p class="hint">完整卡号只存本地加密库，不记 CVV；卡号里的空格横线自动去掉，同一卡号不能重复。</p>
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="saveBankForm">保存银行卡</button>
        </template>
        <template v-else-if="dialog.kind === 'payment-form'">
          <p><b>{{ dialog.form.id ? '编辑支付方式' : '新增支付方式' }}</b></p>
          <div class="phone-row"><span class="lb">名称*</span><input v-model="dialog.form.label" class="pay-label" placeholder="如 微信支付 / 支付宝 / 招行信用卡"></div>
          <div class="phone-row"><span class="lb">渠道</span><select v-model="dialog.form.channel" class="pay-channel"><option v-for="c in PAYMENT_CHANNELS" :key="c">{{ c }}</option></select></div>
          <div class="phone-row"><span class="lb">绑定银行卡</span><div class="checks">
            <label v-for="b in allBanks" :key="b.id" class="check"><input type="checkbox" :value="b.id" v-model="dialog.form.bankIds"> {{ b.label }}<span v-if="b.last4" class="small">（尾号 {{ b.last4 }}）</span></label>
            <span v-if="!allBanks.length" class="small">还没有银行卡，可先到「数据 → 银行卡」添加</span></div></div>
          <div class="phone-row"><span class="lb">备注</span><input v-model="dialog.form.note" class="pay-note" placeholder="可选"></div>
          <p class="hint">微信支付 / 支付宝 / 银行卡 / Apple Pay 是渠道；「绑定银行卡」勾几张，这个钱包就绑几张卡（例如微信支付绑 2 张卡）。</p>
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="savePaymentForm">保存支付方式</button>
        </template>
        <template v-else-if="dialog.kind === 'app-form'">
          <p><b>{{ dialog.form.id ? '编辑 App' : '新增 App' }}</b></p>
          <div class="phone-row"><span class="lb">App 名称*</span><input v-model="dialog.form.name" class="app-form-name" placeholder="如 淘宝 / 美团 / 抖音"></div>
          <div class="phone-row"><span class="lb">平台/公司</span><input v-model="dialog.form.company" class="app-form-company" list="app-company-list" placeholder="不填按名称自动归类"><datalist id="app-company-list"><option v-for="c in APP_COMPANIES" :key="c" :value="c"></option></datalist></div>
          <div class="phone-row"><span class="lb">地区</span><input v-model="dialog.form.region" class="app-form-region" list="app-region-list" placeholder="中国大陆"><datalist id="app-region-list"><option v-for="r in APP_REGIONS" :key="r" :value="r"></option></datalist></div>
          <div class="phone-row"><span class="lb">用户名</span><input v-model="dialog.form.username" class="app-form-username" placeholder="可选"></div>
          <div class="phone-row"><span class="lb">注册手机号</span><select v-model="dialog.form.signupPhoneId" class="app-form-phone"><option :value="null">未关联</option><option v-for="p in allPhones" :key="p.id" :value="p.id">{{ p.label }}</option></select></div>
          <div class="phone-row"><span class="lb">绑定微信</span><select v-model="dialog.form.wechatId" class="app-form-wechat"><option :value="null">未关联</option><option v-for="w in allWechats" :key="w.id" :value="w.id">{{ w.label }}</option></select></div>
          <div class="phone-row"><span class="lb">绑定邮箱</span><select v-model="dialog.form.emailId" class="app-form-email"><option :value="null">未关联</option><option v-for="e in allEmails" :key="e.id" :value="e.id">{{ e.label }}</option></select></div>
          <div class="phone-row"><span class="lb">支付方式</span><div class="checks">
            <label v-for="p in allPayments" :key="p.id" class="check"><input type="checkbox" :value="p.id" v-model="dialog.form.paymentIds"> {{ p.label }}<span class="small">（{{ paymentChannelOf(p) }}）</span></label>
            <span v-if="!allPayments.length" class="small">还没有支付方式，先到「数据 → 支付方式」添加（微信支付 / 支付宝 / 银行卡 / Apple Pay）</span></div></div>
          <div class="phone-row"><span class="lb">备注</span><input v-model="dialog.form.note" class="app-form-note" placeholder="可选"></div>
          <p class="hint">注册手机号/微信/邮箱从已录数据里选，只存引用；支付方式可多选（比如同时支持微信支付和支付宝）。</p>
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="saveAppForm">保存 App</button>
        </template>
        <template v-else-if="dialog.kind === 'import-apps'">
          <p><b>批量导入 App</b></p>
          <p class="hint">CSV 表格一行一个 App，上百条一次导入。列：App名称（必填）、类别、公司、地区、用户名、注册手机号、绑定微信、绑定邮箱、支付方式（多个用 | 分隔）、备注。手机号/微信/邮箱/支付方式写已录的会自动匹配，没录过的自动补建；已存在的同名 App 自动跳过。</p>
          <div class="import-actions">
            <button class="btn sm" @click="downloadImportTemplate">下载 CSV 模板</button>
            <button class="btn pri sm" @click="pickImportCsv">选择 CSV 文件</button>
          </div>
          <p v-if="dialog.templateMsg" class="hint hint-success">{{ dialog.templateMsg }}</p>
          <div v-if="dialog.preview" class="import-summary">
            <p>文件：<b>{{ dialog.fileName }}</b></p>
            <p>共 {{ dialog.preview.rowCount }} 行，可新增 <b>{{ dialog.preview.willAdd }}</b> 个 App；跳过 {{ dialog.preview.skipped.length }} 行。</p>
            <p v-if="dialog.preview.created.phone.length || dialog.preview.created.wechat.length || dialog.preview.created.email.length || dialog.preview.created.payment.length" class="import-created">
              <template v-if="dialog.preview.created.phone.length">自动新建手机号：{{ dialog.preview.created.phone.join('、') }}<br></template>
              <template v-if="dialog.preview.created.wechat.length">自动新建微信：{{ dialog.preview.created.wechat.join('、') }}<br></template>
              <template v-if="dialog.preview.created.email.length">自动新建邮箱：{{ dialog.preview.created.email.join('、') }}<br></template>
              <template v-if="dialog.preview.created.payment.length">自动新建支付方式：{{ dialog.preview.created.payment.join('、') }}</template>
            </p>
            <template v-if="dialog.preview.skipped.length">
              <p class="small">跳过明细（前 6 条）：</p>
              <ul class="import-skips"><li v-for="s in dialog.preview.skipped.slice(0, 6)" :key="s.row">第 {{ s.row }} 行{{ s.name ? '「' + s.name + '」' : '' }}：{{ s.reason }}</li></ul>
              <p v-if="dialog.preview.skipped.length > 6" class="small">还有 {{ dialog.preview.skipped.length - 6 }} 行被跳过。</p>
            </template>
          </div>
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" :disabled="!dialog.preview || !dialog.preview.willAdd" @click="confirmImportApps">确认导入</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-identity'">
          <p>删除{{ itemTypeLabel(dialog.item) }}「{{ dialog.item?.label }}」？引用它的 App / 记录会同步清除引用，此操作不可恢复</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deleteIdentityItem(dialog.item)">确认删除</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-app'">
          <p>删除 App「{{ dialog.item?.name }}」？只删这条 App 记录，不删手机号/微信/银行卡；此操作不可恢复</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deleteAppItem(dialog.item)">确认删除</button>
        </template>
        <template v-else-if="dialog.kind === 'basic-info'">
          <p><b>{{ dialog.id ? '编辑基础信息' : '新增基础信息' }}</b></p>
          <div v-for="(f, idx) in dialog.fields" :key="idx" class="row basic-field-row">
            <input v-model="f.name" placeholder="字段名，如 手机号" style="flex:1;min-width:0">
            <input v-model="f.value" placeholder="值" style="flex:1;min-width:0" @keyup.enter="confirmBasicInfo">
            <button class="btn sm danger" @click="basicRemoveField(idx)">删</button></div>
          <button class="btn sm" @click="basicAddField">＋ 新增字段</button>
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="confirmBasicInfo">保存</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-basic'">
          <p>{{ dialog.item?.type === 'phone' ? '删除手机号' : '删除这条基础信息' }}？此操作不可恢复</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deleteBasicInfo(dialog.item)">确认删除</button>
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
        <template v-else-if="dialog.kind === 'log'">
          <p><b>error.log</b>（只读）</p>
          <pre class="log-view">{{ logText }}</pre>
          <button class="btn" @click="dialog = null">关闭</button>
        </template>
      </div>
    </div>
  </div>
    <!-- 解锁遮罩（原型129-131）：锁定全屏模糊，看不到里面信息；指纹优先，失败3次才出主密码 -->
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
          <div class="fingerprint-icon" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M24 7.5c-9.1 0-16.5 7.4-16.5 16.5 0 2.6.6 5 1.6 7.2"/><path d="M24 13.5c-5.8 0-10.5 4.7-10.5 10.5 0 3.1.8 6.1 2.1 8.8"/><path d="M24 13.5c5.8 0 10.5 4.7 10.5 10.5 0 5.6.8 9.1 2.7 11.9"/><path d="M24 19.5c-2.5 0-4.5 2-4.5 4.5 0 5.5 1.3 10.7 3.5 15.2"/><path d="M24 19.5c2.5 0 4.5 2 4.5 4.5 0 5.5 1.4 10.7 3.8 15.3"/><path d="M18.2 33.2c1.7 3.2 3.9 5.9 6.6 8"/></svg></div>
          <p class="lock-title">按指纹解锁</p>
          <p v-if="touchPrompting" class="small">等待指纹验证…</p>
          <p v-else-if="touchFailures" class="small">指纹验证失败 {{ touchFailures }} 次，还可重试 {{ TOUCH_MAX_FAILURES - touchFailures }} 次</p>
          <div v-if="unlockErr" class="err">{{ unlockErr }}</div>
          <button v-if="!touchPrompting && touchFailures" class="btn pri" @click="touchIdUnlock">按指纹重试</button>
          <button class="btn sm" :disabled="touchPrompting" @click="useMasterPassword = true; unlockErr = ''">改用主密码</button>
        </template>
        <template v-else>
          <p>{{ moduleErrors.status ? '状态模块失败，可直接输入主密码解锁' : '输入主密码解锁' }}</p>
          <input v-model="masterInput" type="password" placeholder="主密码" @keyup.enter="doUnlock">
          <div v-if="unlockErr" class="err">{{ unlockErr }}</div>
          <button class="btn pri" @click="doUnlock">解锁</button>
          <button v-if="status.touchId?.enabled && status.touchId?.ok" class="btn sm" @click="useMasterPassword = false; touchFailures = 0; unlockErr = ''">改用指纹解锁</button>
          <p v-if="status.touchId?.enabled && status.touchId?.ok" class="small">主密码解锁后指纹保持开启</p>
          <p v-if="status.touchId?.enabled && !status.touchId?.ok" class="small">{{ status.touchId.reason }}，请用主密码解锁</p>
        </template>
      </div>
    </div>
</template>

<style>
/* MyInfo 视觉（2027-01-02 v7 四套主题）：配色不再写死，整套颜色/描边/光晕/选中态都在 src/tokens.css，
   由 <html data-theme="indigo|cal|violet|teal"> 切换；内容区、侧栏、卡片、弹框全引用变量，整页同步换。
   结构：侧栏 + 白色圆角卡片（细描边 + 柔影）+ 主色渐变按钮 + 字母头像 + 弹框。 */
* { box-sizing: border-box; font-family: var(--font); }
html, body { height: 100%; overflow: hidden; }
body { margin: 0; color: var(--text); background: var(--bg); font-size: var(--fs-body); line-height: 1.6;
  -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; font-variant-numeric: tabular-nums; }
button, input, select { font-family: var(--font); }
::selection { background: var(--primary-border); }

/* 滚动条：细滑块、透明轨道 */
* { scrollbar-width: auto; scrollbar-color: var(--scroll-thumb) transparent; }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: var(--scroll-thumb); border-radius: 999px; border: 3px solid transparent; background-clip: content-box; }
::-webkit-scrollbar-thumb:hover { background: var(--scroll-thumb-hover); border: 3px solid transparent; background-clip: content-box; }
::-webkit-scrollbar-corner { background: transparent; }

/* 外壳：纯白底 + 三处极淡彩晕 */
.app { display: flex; height: 100vh;
  background:
    radial-gradient(920px 500px at 92% -10%, var(--glow-1), transparent 62%),
    radial-gradient(760px 460px at 0% 108%, var(--glow-2), transparent 62%),
    radial-gradient(620px 380px at 100% 100%, var(--glow-3), transparent 60%),
    var(--bg); }

/* 侧栏：淡靛蓝面板 + 细分隔线 */
.side { width: var(--sidebar-w); flex: none; display: flex; flex-direction: column;
  background: var(--sidebar); border-right: 1px solid var(--border);
  padding: 24px 14px 16px; overflow-y: auto; overflow-x: hidden; scrollbar-gutter: stable; }
@media (max-width: 980px) { .side { width: 196px; } }
.brand { display: flex; align-items: center; gap: 11px; margin: 2px 8px 24px; font-family: var(--font-display);
  font-size: 19px; font-weight: 700; letter-spacing: -.02em; color: var(--text); white-space: nowrap; }
.brand-icon { width: 34px; height: 34px; border-radius: 10px; box-shadow: var(--brand-shadow); }
.nav { display: flex; align-items: center; gap: 10px; height: 40px; padding: 0 12px; margin: 2px 0;
  border: 1px solid transparent; border-radius: 11px; color: var(--text-2); font-size: var(--fs-body); font-weight: 500;
  cursor: pointer; user-select: none; transition: background .15s, color .15s, border-color .15s; }
.nav:hover { background: var(--nav-hover); color: var(--text); }
.nav.on { background: var(--nav-on-bg); border-color: var(--nav-on-border); color: var(--nav-on-text); font-weight: 600;
  box-shadow: var(--nav-on-shadow); }
.nav-ico { width: 17px; height: 17px; flex: none; opacity: .72; }
.nav.on .nav-ico { opacity: 1; color: var(--nav-on-ico, var(--primary)); }
.side-foot { margin-top: auto; padding: 14px 8px 0; display: flex; align-items: center; gap: 7px;
  border-top: 1px solid var(--border); color: var(--faint); font-size: 11px; letter-spacing: .01em; white-space: nowrap; }
.side-dot { width: 6px; height: 6px; border-radius: 50%; flex: none; background: var(--success);
  box-shadow: 0 0 0 3px var(--accent-soft); }

/* 主区域 */
.main { flex: 1; min-width: 0; padding: 34px var(--page-pad) 64px; overflow-x: scroll; overflow-y: scroll; scrollbar-gutter: stable; }
.main > section { max-width: var(--content-max); margin: 0 auto; }
.page-header { margin: 0 0 22px; }
.page-title { margin: 0; font-family: var(--font-display); font-size: var(--fs-heading); font-weight: 700;
  letter-spacing: -.03em; line-height: 1.2; color: var(--text); }
.page-desc { margin: 7px 0 0; font-size: var(--fs-small); color: var(--muted); }
.page-head { display: flex; align-items: center; gap: 14px; margin-bottom: 20px; }
.page-head .page-title { font-size: 25px; }
.back-btn { height: 34px; padding: 0 13px; border-radius: 10px; background: var(--surface); border: 1px solid var(--border-strong);
  color: var(--text-2); font-weight: 500; font-size: 12.5px; box-shadow: var(--shadow); }
.back-btn:hover { background: var(--fill-1); color: var(--text); }

/* 卡片（设置页分组） */
.card { border: 1px solid var(--border); border-radius: var(--radius-card); padding: 20px 22px;
  background: var(--surface); box-shadow: var(--shadow-card); flex: 1; min-width: 0; color: var(--text-2); }
.card b.t { display: block; font-family: var(--font-display); font-size: 15px; font-weight: 600;
  color: var(--text); letter-spacing: -.01em; line-height: 1.5; margin-bottom: 10px; }
.card label { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fs-small); color: var(--text-2);
  vertical-align: middle; margin-right: 12px; }
.card > .btn { margin-top: 4px; }

/* 设置页 · 外观主题：四套整页配色卡片（左侧迷你页面预览由主题色块实时拼出） */
.theme-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
@media (max-width: 1120px) { .theme-grid { grid-template-columns: 1fr; } }
.theme-opt { display: flex; align-items: center; gap: 12px; padding: 10px 12px; text-align: left; font: inherit;
  border: 1px solid var(--border); border-radius: 14px; background: var(--surface-2); color: var(--text); cursor: pointer;
  transition: border-color .15s, box-shadow .15s, background .15s, transform .05s; }
.theme-opt:hover:not(:disabled) { border-color: var(--border-strong); background: var(--fill-1); }
.theme-opt:active:not(:disabled) { transform: translateY(1px); }
.theme-opt.on { border-color: var(--primary); background: var(--surface); box-shadow: var(--ring); }
.theme-opt:disabled { opacity: .55; cursor: default; }
.theme-opt-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
.theme-opt-text b { font-size: var(--fs-body); font-weight: 600; color: var(--text); line-height: 1.45; white-space: nowrap; }
.theme-opt-text b i { font-style: normal; font-weight: 500; font-size: 11px; color: var(--muted); margin-left: 5px; }
.theme-opt-text small { font-size: var(--fs-caption); color: var(--muted); line-height: 1.5; }
.theme-check { width: 22px; height: 22px; border-radius: 50%; flex: none; display: inline-flex; align-items: center; justify-content: center;
  font-size: 12px; font-weight: 700; color: transparent; border: 1.5px solid var(--border-strong); background: var(--surface); }
.theme-opt.on .theme-check { background: var(--primary); border-color: var(--primary); color: #FFFFFF; }
.theme-prev { flex: none; width: 86px; height: 56px; border-radius: 9px; overflow: hidden; display: flex;
  border: 1px solid var(--tp-border, var(--border)); background: var(--tp-bg, #FFFFFF); }
.tp-side { width: 26px; flex: none; background: var(--tp-side, #F5F5F5); border-right: 1px solid var(--tp-border, #E5E5E5);
  padding: 7px 4px; display: flex; flex-direction: column; gap: 4px; }
.tp-side i { display: block; height: 4px; border-radius: 2px; background: var(--tp-ink, #333333); opacity: .22; }
.tp-side i.on { height: 11px; border-radius: 4px; opacity: 1; background: var(--tp-on-bg, #FFFFFF);
  border: 1px solid var(--tp-on-border, transparent); }
.tp-main { flex: 1; min-width: 0; padding: 9px 7px 8px; display: flex; flex-direction: column; gap: 5px; }
.tp-main i { display: block; height: 4px; border-radius: 2px; background: var(--tp-ink, #333333); }
.tp-main i.l1 { width: 62%; opacity: .85; height: 6px; }
.tp-main i.l2 { width: 92%; opacity: .26; }
.tp-main i.pri { margin-top: auto; width: 36px; height: 10px; border-radius: 4px; opacity: 1; background: var(--tp-primary, #3E63DD); }
.pair-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--gap-card); }
.big { font-family: var(--font-display); font-size: var(--fs-number); line-height: 1.2; font-weight: 700; color: var(--primary); margin: 6px 0; }
.red { color: var(--error); }

/* 按钮：默认白底描边；pri 靛蓝渐变主操作；danger 浅红 */
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 36px; padding: 0 16px;
  border: 1px solid var(--border-strong); border-radius: var(--radius-control); background: var(--surface); color: var(--text);
  font-size: var(--fs-small); font-weight: 600; line-height: 1; white-space: nowrap; cursor: pointer; margin: 3px 8px 3px 0;
  box-shadow: var(--shadow); transition: background .15s, border-color .15s, box-shadow .15s, transform .05s; }
.btn:hover { background: var(--fill-1); }
.btn:active { transform: translateY(1px) scale(.99); }
.btn:focus-visible { outline: none; box-shadow: var(--ring); }
.btn.pri { background-color: var(--primary); background-image: var(--btn-grad); border-color: transparent; color: #FFFFFF;
  box-shadow: var(--btn-shadow); }
.btn.pri:hover { background-color: var(--primary-hover); border-color: transparent; }
.btn.danger { background: var(--error-soft); border-color: var(--error-border); color: var(--error); box-shadow: none; }
.btn.danger:hover { background: var(--error-soft-hover); }
.btn.sm { height: 28px; padding: 0 11px; font-size: var(--fs-caption); border-radius: 8px; margin: 2px 6px 2px 0; font-weight: 500; }
.btn:disabled { opacity: .45; cursor: default; box-shadow: none; }

.chip { display: inline-block; border-radius: 999px; padding: 3px 10px; margin: 4px; font-size: var(--fs-caption);
  background: var(--fill-1); color: var(--text-2); border: 1px solid var(--border); font-weight: 500; }
.chip.b, .chip.y { background: var(--primary-soft); color: var(--primary); border-color: var(--primary-border); }
.chip.r { background: var(--error-soft); color: var(--error); border-color: var(--error-border); }
.chip-x { border: none; background: none; color: var(--muted); cursor: pointer; font-weight: 700; padding: 0 0 0 4px; }
.chip-x:hover { color: var(--error); }
.click { cursor: pointer; }

/* 表格：白色圆角卡片、细描边、行悬浮淡底 */
table { width: 100%; border-collapse: separate; border-spacing: 0; }
td, th { text-align: left; }
.table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface);
  box-shadow: var(--shadow-card); }
table.data-table { width: 100%; min-width: 0; font-size: var(--fs-small); }
table.data-table th { background: var(--surface-2); color: var(--muted); font-size: 11.5px; font-weight: 600;
  letter-spacing: .02em; padding: 12px 18px; border-bottom: 1px solid var(--border); white-space: nowrap; text-align: left; }
table.data-table td { padding: 14px 18px; border-bottom: 1px solid var(--border); vertical-align: middle;
  color: var(--text-2); text-align: left; }
table.data-table tbody tr:last-child td { border-bottom: none; }
table.data-table tbody tr:hover td, table.data-table tr.click:hover td { background: var(--row-hover); }
.basic-table { min-width: 0; }
.empty-cell { text-align: center; color: var(--muted); padding: 40px 0; font-size: var(--fs-small); }

/* 数据行 */
.basic-field { display: inline-block; margin: 2px 18px 2px 0; font-size: 12.5px; line-height: 1.75; color: var(--text-2); }
.id-key { color: var(--faint); font-weight: 500; font-size: 11.5px; margin-right: 4px; }
.id-val { text-align: right; word-break: break-all; }
.phone-type-tag { display: inline-block; width: fit-content; margin-left: 8px; padding: 1px 8px; border-radius: 999px;
  background: var(--primary-soft); color: var(--primary); border: 1px solid var(--primary-border); font-size: 11px;
  font-weight: 600; line-height: 1.7; white-space: nowrap; vertical-align: 1px; }
.basic-table td:first-child b { color: var(--text); font-weight: 600; white-space: nowrap; }
.basic-actions { width: 150px; white-space: nowrap; }
.basic-field-row { align-items: center; margin: 6px 0; }

/* 输入控件：浅底、聚焦白底 + 蓝边 + 光环 */
input:not([type=checkbox]):not([type=radio]), select { height: 38px; padding: 0 12px; border: 1px solid var(--border);
  border-radius: var(--radius-control); background: var(--fill-1); color: var(--text); font-size: var(--fs-small);
  line-height: 1.4; min-width: 180px; margin: 3px 8px 3px 0; outline: none; transition: background .15s, border-color .15s, box-shadow .15s; }
input:not([type=checkbox]):not([type=radio]):hover, select:hover { border-color: var(--border-strong); }
input:not([type=checkbox]):not([type=radio])::placeholder { color: var(--placeholder); }
input:not([type=checkbox]):not([type=radio]):focus, select:focus { background: var(--surface); border-color: var(--primary); box-shadow: var(--ring); }
input:not([type=checkbox]):not([type=radio]).invalid { border-color: var(--error); box-shadow: 0 0 0 3px var(--error-soft); }
input[type=checkbox] { accent-color: var(--primary); width: 16px; height: 16px; margin: 0; cursor: pointer; }
input[type=date] { color-scheme: light; }
select option { background: var(--surface); color: var(--text); }
input.search { min-width: 220px; }
.lb { display: inline-block; width: 96px; color: var(--muted); font-weight: 500; font-size: var(--fs-caption); }
.formrow { margin: 10px 0; font-size: var(--fs-small); color: var(--text-2); }
.hint { color: var(--muted); font-size: var(--fs-caption); line-height: 1.75; margin: 10px 2px; }
.hint-danger { color: var(--error); font-weight: 500; }
.hint-warning { color: var(--warning); font-weight: 500; }
.hint-success { color: var(--success); font-weight: 500; }
small, .small { color: var(--muted); font-size: var(--fs-caption); line-height: 1.65; }
.err { color: var(--error); font-size: var(--fs-small); font-weight: 500; margin: 8px 0; padding: 10px 13px;
  background: var(--error-soft); border: 1px solid var(--error-border); border-radius: 11px; }
.ok-line { color: var(--success); font-size: var(--fs-small); font-weight: 500; margin: 8px 0; }
.empty { text-align: center; padding: 48px 24px; color: var(--muted); line-height: 1.7; }
.detail-title { font-family: var(--font-display); font-size: var(--fs-heading); font-weight: 700; color: var(--text); margin-bottom: 12px; line-height: 1.3; }
.stat-row { display: flex; justify-content: space-between; gap: 14px; padding: 8px 2px; border-bottom: 1px solid var(--border); color: var(--text); font-size: var(--fs-body); }
.stat-num { font-weight: 700; color: var(--primary); font-size: var(--fs-title); }
.identity-grid { align-items: start; }
.toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }
.link { color: var(--primary); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.center { text-align: center; padding: 80px 0; color: var(--muted); }
.bar { height: 12px; border-radius: 999px; background: var(--fill-2); overflow: hidden; }
.bar i { display: block; height: 100%; background: var(--primary); }
.center-node { text-align: center; border: 1px solid var(--border); border-radius: var(--radius-card); padding: 12px;
  background: var(--surface); box-shadow: var(--shadow-card); font-size: var(--fs-title); font-weight: 600; color: var(--primary); margin: 14px 120px; }

/* 列表页工具栏：浅底搜索框 + 描边次按钮 + 靛蓝渐变主按钮 */
.list-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 0; margin-bottom: 4px;
  background: transparent; border: none; border-radius: 0; box-shadow: none; }
.list-toolbar input.search { flex: 1 1 280px; margin: 0; min-width: 200px; height: 40px; border-radius: 12px; background: var(--surface); }
.list-toolbar select { margin: 0; min-width: 140px; background: var(--surface); }
.list-toolbar .btn { margin: 0; }
.list-toolbar .search-btn { margin-left: auto; background: transparent; border-color: transparent; color: var(--primary);
  box-shadow: none; padding: 0 12px; }
.list-toolbar .search-btn:hover { background: var(--soft-hover); border-color: transparent; color: var(--primary-hover); }
.list-toolbar .import-btn { background: var(--surface); border-color: var(--border-strong); color: var(--text); }
.list-toolbar .import-btn:hover { background: var(--fill-1); }
.list-toolbar .add-btn { background-color: var(--primary); background-image: var(--btn-grad); border-color: transparent;
  color: #FFFFFF; font-weight: 600; box-shadow: var(--btn-shadow); }
.list-toolbar .add-btn:hover { background-color: var(--primary-hover); border-color: transparent; }

/* 数据页类型标签：白底槽 + 白色选中块 + 靛蓝字 */
.data-tabs { display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 4px; margin-bottom: 14px; background: var(--fill-1);
  border: 1px solid var(--border); border-radius: 13px; }
.data-tab { display: inline-flex; align-items: center; border: 1px solid transparent; background: transparent; color: var(--text-2);
  border-radius: 9px; padding: 7px 13px; font-size: var(--fs-small); font-weight: 500; line-height: 1.4; cursor: pointer;
  transition: background .15s, color .15s, border-color .15s; }
.data-tab:hover { color: var(--text); background: var(--surface); }
.data-tab.on { background: var(--tab-on-bg); border-color: var(--border); color: var(--primary); font-weight: 600;
  box-shadow: var(--tab-on-shadow); }
.data-tab .n { margin-left: 6px; padding: 1px 7px; border-radius: 999px; font-size: 11px; line-height: 1.5; color: var(--muted);
  background: var(--fill-2); font-weight: 600; }
.data-tab.on .n { background: var(--primary-soft); color: var(--primary); }
.identity-toolbar { margin-bottom: 12px; }

/* App 页：字母头像 + 名称/副标题两行 */
.app-cell { display: flex; align-items: center; gap: 11px; min-width: 0; }
.app-avatar { width: 34px; height: 34px; flex: none; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center;
  color: #FFFFFF; font-weight: 700; font-size: 14px; line-height: 1; letter-spacing: 0;
  box-shadow: var(--avatar-shadow); }
.app-cell-text { display: flex; flex-direction: column; min-width: 0; }
.app-sub { display: block; margin-top: 2px; font-size: 11.5px; color: var(--muted); }
.app-name { font-size: 14px; font-weight: 600; letter-spacing: -.005em; color: var(--text); }
.app-table td { vertical-align: middle; }
.app-phone, .app-wechat-email { color: var(--text-2); }
.app-payments { color: var(--text); }

/* 批量导入 */
.import-msg { margin-top: 4px; }
.import-actions { display: flex; gap: 8px; margin: 12px 0 6px; }
.import-summary { margin: 12px 0; padding: 14px 16px; background: var(--fill-1); border: 1px solid var(--border);
  border-radius: 12px; font-size: var(--fs-small); color: var(--text-2); }
.import-summary p { margin: 0 0 5px; }
.import-created { color: var(--text-2); line-height: 1.85; }
.import-skips { margin: 4px 0 4px 18px; padding: 0; color: var(--muted); font-size: var(--fs-caption); line-height: 1.85; }

/* 分页 */
.pager { display: flex; align-items: center; gap: 10px; margin-top: 16px; font-size: var(--fs-caption); font-weight: 500; color: var(--muted); }
.page-btn { min-width: 84px; margin: 0; height: 32px; padding: 0 12px; border-radius: 9px; font-weight: 500; }

/* 弹框：白色圆角卡片 + 大阴影 */
.overlay { position: fixed; inset: 0; z-index: 999; background: var(--overlay); display: flex; align-items: center; justify-content: center;
  padding: 24px; backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }
.dialog { flex: none; width: 460px; max-width: 100%; max-height: 86vh; overflow-y: auto; overflow-x: hidden;
  background: var(--dialog-bg); border: 1px solid var(--border);
  border-radius: var(--radius-dialog); padding: 24px 26px; box-shadow: var(--shadow-pop); color: var(--text-2); font-size: var(--fs-small); }
.dialog p { margin: 0 0 12px; line-height: 1.75; }
.dialog p b { font-family: var(--font-display); font-size: var(--fs-title); font-weight: 700; letter-spacing: -.01em; color: var(--text); }
.dialog input:not([type=checkbox]):not([type=radio]) { display: block; width: 100%; margin: 10px 0; height: 40px; }
.dialog .row input { min-width: 0; }
.dialog.form-dialog { width: min(980px, 94vw); max-height: 90vh; }
.phone-form-dialog, .dialog.phone-form-dialog { width: min(600px, 94vw); }
.phone-row { display: flex; align-items: center; gap: 10px; margin: 10px 0; }
.phone-row .lb { width: 78px; flex: none; margin: 0; }
.phone-row input:not([type=checkbox]):not([type=radio]), .phone-row select { display: inline-block; width: auto; flex: 1; min-width: 0; margin: 0; }
.phone-row .two { display: flex; gap: 8px; flex: 1; min-width: 0; }
.checks { display: flex; flex-wrap: wrap; gap: 6px 8px; flex: 1; min-width: 0; align-items: center; }
.checks .check { display: inline-flex; align-items: center; gap: 6px; margin: 0; padding: 6px 11px 6px 9px; border: 1px solid var(--border);
  border-radius: 9px; background: var(--surface); font-size: 12.5px; font-weight: 500; color: var(--text-2); cursor: pointer;
  line-height: 1.5; transition: background .15s, border-color .15s; }
.checks .check:hover { background: var(--fill-1); border-color: var(--border-strong); }
.checks .check:has(input:checked) { background: var(--check-on-bg); border-color: var(--check-on-border); color: var(--text); }
.checks .check input { display: inline-block; width: auto; min-width: 0; margin: 0; }

/* 证件 */
.doc-thumb { width: 106px; height: 68px; object-fit: cover; border-radius: 10px; border: 1px solid var(--border);
  display: inline-block; background: var(--fill-1); }
.doc-thumb.click { transition: border-color .15s, transform .15s; }
.doc-thumb.click:hover { border-color: var(--primary); }
table.doc-table td:nth-child(2), table.doc-table td:nth-child(3), table.doc-table td:nth-child(4), table.doc-table td:nth-child(5) { white-space: nowrap; }
table.doc-table td:last-child { white-space: nowrap; width: 176px; }
.empty-thumb { display: inline-flex; align-items: center; justify-content: center; color: var(--faint); background: var(--fill-1);
  font-size: var(--fs-caption); text-align: center; }
.doc-drop { flex: 1; border: 1px dashed var(--border-strong); border-radius: 14px; padding: 14px; background: var(--fill-1); }
.doc-preview { width: 100%; max-width: 420px; height: 220px; object-fit: contain; border-radius: 12px; border: 1px solid var(--border);
  display: flex; margin: 8px 0; background: var(--surface); color: var(--muted); }
.log-view { white-space: pre-wrap; word-break: break-all; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--fs-caption); max-height: 50vh; overflow-y: auto; background: var(--fill-1); border: 1px solid var(--border);
  border-radius: 12px; padding: 12px 14px; color: var(--text-2); }

/* 旧结构保留（历史页面如仍引用） */
.unlock-wrap { display: flex; align-items: center; justify-content: center; height: 100vh; overflow: auto; }
.unlock { flex: none; width: 360px; padding: 24px; text-align: left; }
.unlock input { display: block; width: 100%; margin: 8px 0; }
.context-menu { position: fixed; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-control);
  padding: 6px 0; min-width: 140px; box-shadow: var(--shadow-pop); }
.context-menu div { padding: 6px 14px; cursor: pointer; }
.context-menu div:hover { background: var(--surface-2); }
.pick-list { max-height: 300px; overflow: auto; margin: 8px 0; }
.pick { padding: 7px 10px; cursor: pointer; border-bottom: 1px solid var(--border); }
.pick:hover { background: var(--surface-2); }

/* 锁定遮罩：亮色磨砂 + 白色卡片 */
.app.locked-blur { filter: blur(14px) saturate(.7); pointer-events: none; user-select: none; }
.lock-overlay { position: fixed; inset: 0; z-index: 1200; display: flex; align-items: center; justify-content: center;
  background: var(--lock-overlay);
  backdrop-filter: blur(20px) saturate(.9); -webkit-backdrop-filter: blur(20px) saturate(.9); }
.lock-card { width: min(380px, 92vw); padding: 32px 30px; text-align: center; border-radius: 24px;
  background: var(--lock-bg); border: 1px solid var(--border);
  box-shadow: var(--shadow-pop); color: var(--text-2); }
.lock-card input:not([type=checkbox]):not([type=radio]) { display: block; width: 100%; margin: 10px 0; height: 42px; border-radius: 12px; }
.lock-card .btn { margin: 8px 4px 0; }
.lock-card .btn.pri { width: 100%; height: 42px; margin: 12px 0 4px; border-radius: 12px; background-image: var(--btn-grad); }
.lock-card p { margin: 6px 0; }
.lock-title { font-family: var(--font-display); font-size: 20px; font-weight: 700; color: var(--text); margin: 10px 0 4px; letter-spacing: -.01em; }
.fingerprint-icon { display: flex; align-items: center; justify-content: center; width: 78px; height: 78px; margin: 0 auto 12px;
  border-radius: 24px; color: var(--primary); background: var(--primary-soft); border: 1px solid var(--primary-border);
  box-shadow: var(--brand-shadow); }
.fingerprint-icon svg { width: 40px; height: 40px; }
</style>
