// 纯逻辑：统计对账、筛选、自定义字段。Vue 界面与单元测试共用同一份，避免两处算法不一致。
// 用户名与银行卡不脱敏（用户2026-12-27定：自己的数据整库加密）；密码以每月更新的6位密文显示。
// 旧常量仅兼容历史数据/测试；界面分类、公司、地区、类型一律从数据与用户设置读取，不写死标签。
export const CATEGORIES = []
// 公司分类（2026-12-27）：按公司看账号，不把解释用的“系列”写成分类；
// 补充完善各公司主要产品清单（用户纠正：统计完、补充上去）。family 字段名保留兼容旧数据。
export const COMPANIES = []
// 各公司主要产品清单（仅自动归类依据，数据页公司行不展示产品文字，只显示公司名+账号计数）
export const COMPANY_PRODUCTS = {
  Google: ['YouTube', 'Gmail', 'Photos', 'Chrome', 'Gemini'],
  Meta: ['Facebook', 'Instagram', 'WhatsApp', 'Threads'],
  '字节': ['TikTok', '抖音', '飞书'],
  '苹果': ['iCloud', 'App Store'],
  '微软': ['Microsoft', 'Outlook', 'OneDrive', 'Office'],
  '腾讯': ['微信', 'QQ', 'QQ邮箱'],
  '阿里': ['支付宝', '淘宝'],
  '马斯克': ['X', '特斯拉', '星链'],
  'AI公司': ['ChatGPT', 'Claude', 'WorkBuddy'],
  '其他': [],
}
export const FAMILIES = COMPANIES // 兼容旧引用，界面统一显示“公司”
export const REGIONS = []
const COMPANY_ALIASES = {
  '谷歌系列': 'Google', '谷歌': 'Google', 'Google系列': 'Google',
  'Meta系列': 'Meta', '苹果系列': '苹果', '字节系列': '字节',
  '微软系列': '微软', '腾讯系列': '腾讯', '阿里系列': '阿里', 'AI系列': 'AI公司',
}
export function companyOf(accountOrValue) {
  const raw = String((accountOrValue && typeof accountOrValue === 'object'
    ? accountOrValue.family : accountOrValue) || '').trim()
  if (!raw) return '其他'
  return COMPANY_ALIASES[raw] || raw.replace(/系列$/, '') || '其他'
}
const COMPANY_GUESS = [
  [/google|youtube|gmail|chrome|gemini|photos|谷歌|油管/i, 'Google'],
  [/facebook|instagram|whatsapp|threads|meta|脸书/i, 'Meta'],
  [/apple|icloud|app store|苹果/i, '苹果'],
  [/抖音|tiktok|飞书|feishu|lark|字节/i, '字节'],
  [/microsoft|微软|outlook|onedrive|office/i, '微软'],
  [/微信|qq|腾讯|wechat/i, '腾讯'],
  [/支付宝|淘宝|阿里|alipay|taobao/i, '阿里'],
  [/特斯拉|tesla|星链|starlink|马斯克|musk|^x$/i, '马斯克'],
  [/chatgpt|claude|workbuddy/i, 'AI公司'],
]
export function guessCompany(name) {
  for (const [re, f] of COMPANY_GUESS) if (re.test(String(name || ''))) return f
  return '其他'
}
export const guessFamily = guessCompany // 兼容旧引用
export function familyStats(data) {
  const total = data.accounts.length
  const names = [...new Set(data.accounts.map(a => companyOf(a)).filter(Boolean))]
  return names.map(name => { const count = data.accounts.filter(a => companyOf(a) === name).length
    return { name, products: COMPANY_PRODUCTS[name] || [], count, pct: total ? Math.round(count / total * 100) : 0 } }).filter(s => s.count > 0)
}
export const IDENTITY_META = {
  phone: { label: '手机号', icon: '📱', chip: 'b' },
  wechat: { label: '微信', icon: '💬', chip: '' },
  email: { label: '邮箱', icon: '✉', chip: 'y' },
  bank: { label: '银行卡', icon: '💳', chip: 'r' },
  payment: { label: '支付工具', icon: '👛', chip: 'y' },
}
// ---- 自定义字段扩展（2026-12-27）：账号与全部身份都可新增字段名+值，增删改、详情显示、搜索可查 ----
export function normalizeCustomFields(list) {
  if (!Array.isArray(list)) return []
  return list.filter(f => f && String(f.name || '').trim())
    .map(f => ({ name: String(f.name).trim().slice(0, 50), value: String(f.value ?? '').slice(0, 500) }))
    .slice(0, 50)
}
export const customFieldText = e => normalizeCustomFields(e?.customFields)
  .map(f => f.name + ' ' + f.value).join(' ')
export function searchTextOf(e) {
  const photoText = Array.isArray(e?.photos)
    ? e.photos.map((p, i) => [photoLabel(e?.docType, i), p?.name].filter(Boolean).join(' ')).join(' ')
    : ''
  return [e?.name, e?.username, e?.label, e?.note, companyOf(e), e?.family, e?.region, e?.docType, e?.holderName, e?.holderPinyin, e?.docNumber, e?.issuer, e?.paymentMethod, e?.loginMethod, photoText, customFieldText(e)]
    .filter(Boolean).join(' ').toLowerCase()
}
export function bindingsOf(data, accountId) {
  const ids = new Set(data.bindings.filter(b => b.accountId === accountId).map(b => b.identityId))
  return data.identities.filter(i => ids.has(i.id))
}
export function accountsOfIdentity(data, identityId) {
  const ids = new Set(data.bindings.filter(b => b.identityId === identityId).map(b => b.accountId))
  return data.accounts.filter(a => ids.has(a.id))
}
// 绑定完整度口径（原型⑧）：已绑手机或微信的账号占比；待补⑨：手机/微信/邮箱都没绑
export function stats(data) {
  const total = data.accounts.length
  const byCategory = [...new Set(data.accounts.map(a => a.category).filter(Boolean))].map(c => ({ name: c, count: data.accounts.filter(a => a.category === c).length }))
  let bound = 0, unbound = 0
  for (const a of data.accounts) {
    const types = new Set(bindingsOf(data, a.id).map(i => i.type))
    if (types.has('phone') || types.has('wechat')) bound++
    if (!types.has('phone') && !types.has('wechat') && !types.has('email')) unbound++
  }
  const identityCounts = Object.keys(IDENTITY_META).map(t => ({
    type: t, count: data.identities.filter(i => i.type === t).length }))
  const roots = rootAccounts(data)
  const byFamily = familyStats(data)
  return { total, byCategory, bound, unbound,
    coverage: total ? Math.round(bound / total * 100) : 0, identityCounts,
    byFamily,
    phoneCount: data.identities.filter(i => i.type === 'phone').length,
    phoneMonthlyFee: phoneMonthlyTotal(data),
    rootCount: roots.length, dependentCount: roots.reduce((n, r) => n + r.dependents.length, 0),
    paymentCount: data.identities.filter(i => i.type === 'payment').length,
    documentCount: (data.documents || []).length,
    byPaymentRegion: paymentRegionStats(data) }
}
// 密码密文显示（2026-12-27）：每月更新一次的6位组合，只作显示层，
// 不改变整库加密与主密码；界面不写规则说明。同月同账号稳定，跨月自动换。
export const PASSWORD_MASK = '••••••••••' // 兼容保留
export function cipherPool(data) {
  const parts = ['HuiPingping']
  for (const d of data?.documents || []) {
    parts.push(d.holderPinyin, d.holderName, d.docNumber, d.expiryDate)
    // 身份证号中间生日段一并入池（只取数字片段，不单独展示）
    const num = String(d.docNumber || '').replace(/\D/g, '')
    if (num.length >= 14) parts.push(num.slice(6, 14))
    for (const f of normalizeCustomFields(d.customFields)) parts.push(f.value)
  }
  const pool = parts.filter(Boolean).join('').replace(/[^A-Za-z0-9]/g, '')
  return pool.length >= 6 ? pool : pool + 'HuiPingping0123456789'
}
function hashSeed(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } return h >>> 0 }
export function monthlyCipher(data, accountId, date = new Date()) {
  const pool = cipherPool(data)
  const month = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0')
  let h = hashSeed(month + '|' + accountId + '|' + pool.length)
  const next = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h }
  let out = ''
  for (let i = 0; i < 6; i++) out += pool[next() % pool.length]
  return out
}
export const maskPassword = (has, cipher) => has ? (cipher || PASSWORD_MASK) : '未设置'
// 会话时效（纯逻辑，主进程与测试共用口径）
export const REVEAL_VALID_MS = 60 * 60 * 1000 // 查看明文验证一次有效1小时
export const DEFAULT_LOCK_MINUTES = 240 // 默认4小时自动锁定
export const revealValid = (until, now = Date.now()) => !!until && now < until
export const grantReveal = (now = Date.now()) => now + REVEAL_VALID_MS
// 兼容保留：界面已不用（用户名完整显示）
export function maskUsername(u) {
  const s = String(u || '')
  if (!s) return ''
  const at = s.indexOf('@')
  if (at > 2) return s.slice(0, 2) + '***' + s.slice(at)
  if (/^\d{11}$/.test(s)) return s.slice(0, 3) + '****' + s.slice(7)
  return s.length > 4 ? s.slice(0, 4) + '***' : s
}
export function filterAccounts(data, { query = '', category = '全部', mode = 'all', family = '全部', region = '全部' } = {}) {
  const q = query.trim().toLowerCase()
  return data.accounts.filter(a => {
    if (category !== '全部' && a.category !== category) return false
    if (family !== '全部' && companyOf(a) !== companyOf(family)) return false
    if (region !== '全部' && (a.region || '') !== region) return false
    if (q && !(searchTextOf(a) + ' ' + bindingsOf(data, a.id).map(i => i.label || '').join(' ').toLowerCase()).includes(q)) return false
    if (mode !== 'all') {
      const types = new Set(bindingsOf(data, a.id).map(i => i.type))
      const isBound = types.has('phone') || types.has('wechat')
      const isUnbound = !types.has('phone') && !types.has('wechat') && !types.has('email')
      if (mode === 'bound' && !isBound) return false
      if (mode === 'unbound' && !isUnbound) return false
    }
    return true
  })
}
// 唯一性：同一平台（账号名相同）用户名/邮箱/手机号重复时警告，不静默重复
export function findDuplicateAccounts(data, { id = null, name = '', username = '', identityLabels = [] } = {}) {
  const norm = v => String(v || '').trim().toLowerCase()
  const platform = norm(name), mine = new Set([username, ...identityLabels].map(norm).filter(Boolean))
  if (!platform || !mine.size) return []
  return (data?.accounts || []).filter(a => a.id !== id && norm(a.name) === platform)
    .map(a => { const theirs = new Set([a.username, ...bindingsOf(data, a.id).map(i => i.label)].map(norm).filter(Boolean))
      const hit = [...mine].filter(v => theirs.has(v)); return hit.length ? { account: a, values: hit } : null })
    .filter(Boolean)
}
export function compareVersion(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(Number)
  const pb = String(b).replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0) }
  return 0
}

// ---- 69-74 关联类型层 ----
export const RELATION_META = {
  login: { label: '登录方式', short: '登录' },
  recovery: { label: '找回/验证', short: '找回' },
  payment: { label: '付款方式', short: '付款' },
  notify: { label: '联系/通知', short: '通知' },
}
export const RELATION_KINDS = Object.keys(RELATION_META)
export const LOGIN_METHODS = ['账号密码', '手机号验证码', '邮箱验证码', '微信扫码',
  'Google 登录', 'Apple 登录', '微软登录', 'Facebook 登录', '其他']
export const defaultKinds = type => (type === 'bank' || type === 'payment') ? ['payment'] : ['login']
// 与 vault.cjs migrateData 同规则：旧绑定无 kinds 时银行卡=付款、其余=登录
export function migrateData(d) {
  if (!d || typeof d !== 'object') return d
  for (const i of d.identities || []) {
    if (i.type === 'phone') Object.assign(i, { ...PHONE_DEFAULTS, ...i })
    if (i.type === 'payment') Object.assign(i, { ...PAYMENT_DEFAULTS, ...i })
    if (i.type === 'bank') Object.assign(i, normalizeBank(i))
    i.customFields = normalizeCustomFields(i.customFields)
  }
  const typeOf = new Map((d.identities || []).map(i => [i.id, i.type]))
  for (const a of d.accounts || []) {
    if (a.dependsOnId === undefined) a.dependsOnId = null
    if (a.loginMethod === undefined) a.loginMethod = ''
    if (!a.family) a.family = guessFamily(a.name)
    if (a.region === undefined) a.region = ''
    a.customFields = normalizeCustomFields(a.customFields)
  }
  if (!Array.isArray(d.documents)) d.documents = []
  for (const doc of d.documents) Object.assign(doc, normalizeDocument(doc))
  d.settings = { lockMinutes: DEFAULT_LOCK_MINUTES, photoDir: '', ...(d.settings || {}) }
  if (d.settings.lockMinutes === 5) d.settings.lockMinutes = DEFAULT_LOCK_MINUTES // 旧默认5分钟迁到4小时
  for (const b of d.bindings || []) {
    const kinds = Array.isArray(b.kinds) ? [...new Set(b.kinds.filter(k => RELATION_KINDS.includes(k)))] : []
    b.kinds = kinds.length ? kinds : defaultKinds(typeOf.get(b.identityId))
  }
  return d
}
export function kindsOf(data, accountId, identityId) {
  const b = data.bindings.find(x => x.accountId === accountId && x.identityId === identityId)
  return b ? (b.kinds || []) : []
}
export const kindLabels = kinds => (kinds || []).map(k => RELATION_META[k]?.short || k)
// 详情分组：按关联类型分组列出身份（同一身份可出现在多组）
export function relationsByKind(data, accountId) {
  return RELATION_KINDS.map(kind => ({
    kind, label: RELATION_META[kind].label,
    identities: data.bindings
      .filter(b => b.accountId === accountId && (b.kinds || []).includes(kind))
      .map(b => data.identities.find(i => i.id === b.identityId)).filter(Boolean),
  })).filter(g => g.identities.length)
}
// 73 根账号：被其他账号依赖的账号 + 依赖它的账号列表
export function dependentsOf(data, accountId) {
  return data.accounts.filter(a => a.dependsOnId === accountId)
}
export function rootAccounts(data) {
  return data.accounts
    .map(a => ({ account: a, dependents: dependentsOf(data, a.id) }))
    .filter(r => r.dependents.length)
    .sort((x, y) => y.dependents.length - x.dependents.length)
}
// 依赖链：从该账号一路到根，如 [Gemini, Google]
export function dependencyChain(data, accountId) {
  const byId = new Map(data.accounts.map(a => [a.id, a]))
  const chain = [], seen = new Set()
  let cur = byId.get(accountId)
  while (cur && !seen.has(cur.id)) { chain.push(cur); seen.add(cur.id); cur = cur.dependsOnId ? byId.get(cur.dependsOnId) : null }
  return chain
}
// 把 accountId 的依赖设为 dependsOnId 是否成环
export function wouldCycle(data, accountId, dependsOnId) {
  if (!dependsOnId) return false
  if (dependsOnId === accountId) return true
  return dependencyChain(data, dependsOnId).some(a => a.id === accountId)
}

// ---- 手机号字段（第1步，2027-01-01）：号码、运营商、归属地（省/市）、套餐、月费、续费日、状态、实名证件 ----
// 实名证件 docId 指向证件页里的证件（主要用身份证）；暂不存明文证件号副本，只存引用
export const CARRIERS = ['移动', '联通', '电信', '广电', '其他']
export const PHONE_STATUSES = ['在用', '停机', '欠费', '销号']
export const PHONE_DEFAULTS = { country: '中国', dialCode: '+86', province: '', city: '',
  carrier: '', planName: '', monthlyFee: null, dataGB: null, voiceMinutes: null, renewDate: '',
  status: '在用', docId: null }
const numOrNull = v => (v === '' || v == null || Number.isNaN(Number(v))) ? null : Number(v)
export function normalizePhone(i) {
  const p = { ...PHONE_DEFAULTS, ...(i || {}) }
  return { ...p,
    status: PHONE_STATUSES.includes(p.status) ? p.status : PHONE_DEFAULTS.status,
    docId: p.docId || null,
    monthlyFee: numOrNull(p.monthlyFee), dataGB: numOrNull(p.dataGB), voiceMinutes: numOrNull(p.voiceMinutes) }
}
// 实名证件显示：证件类型 · 姓名（尾号 1234）；未关联/已删除都明确写出来
export function docRefLabel(doc) {
  if (!doc) return '未关联'
  const tail = doc.docNumber ? '（尾号 ' + String(doc.docNumber).slice(-4) + '）' : ''
  return [doc.docType, doc.holderName].filter(Boolean).join(' · ') + tail
}
// 月费合计：只算填了月费的手机号，没填的不猜、不按 0 混算人数
export function phoneMonthlyTotal(data) {
  return data.identities.filter(i => i.type === 'phone')
    .reduce((n, i) => n + (numOrNull(i.monthlyFee) || 0), 0)
}
export const fmtNum = v => { const n = numOrNull(v); return n == null ? '' : String(n) }
// 一行摘要： 中国 +86 · 广东深圳 · 移动 · 示例套餐 39元/月 · 400GB流量 · 300分钟通话 · 续费 2027-01-01
export function phoneSummary(i) {
  if (!i || i.type !== 'phone') return ''
  const p = normalizePhone(i), parts = []
  parts.push([p.country, p.dialCode].filter(Boolean).join(' '))
  if (p.province || p.city) parts.push(p.province + p.city)
  if (p.carrier) parts.push(p.carrier)
  const plan = [p.planName, p.monthlyFee != null ? p.monthlyFee + '元/月' : ''].filter(Boolean).join(' ')
  if (plan) parts.push(plan)
  if (p.dataGB != null) parts.push(p.dataGB + 'GB流量')
  if (p.voiceMinutes != null) parts.push(p.voiceMinutes + '分钟通话')
  if (p.renewDate) parts.push('到期/续费 ' + p.renewDate)
  return parts.filter(Boolean).join(' · ')
}

// ---- 银行卡字段（2026-12-27）：完整卡号可存（整库加密），CVV/CV2 不记录、无此字段；
// 列表主显银行名+开户行支行，卡号只在详情显示可复制，日志绝不写卡号 ----
export const BANK_DEFAULTS = { bank: '', branch: '', cardType: '信用卡', cardNumber: '', last4: '',
  interbankNo: '', address: '', phone: '', expiryDate: '', currency: '' }
export const digitsOnly = v => String(v ?? '').replace(/[\s-]/g, '')
export function bankLabel(i) {
  const b = { ...BANK_DEFAULTS, ...i }
  return [b.bank, b.branch].filter(x => String(x || '').trim()).join(' · ') || b.label || '银行卡'
}
export function normalizeBank(i) {
  const b = { ...BANK_DEFAULTS, ...i }
  b.cardNumber = digitsOnly(b.cardNumber)
  if (b.cardNumber) b.last4 = b.cardNumber.slice(-4)
  b.reservedPhoneId = b.reservedPhoneId || null
  b.docId = b.docId || null
  b.label = bankLabel(b)
  return b
}
export const formatCardNumber = v => digitsOnly(v).replace(/(\d{4})(?=\d)/g, '$1 ')
export function bankSummary(i) {
  if (!i || i.type !== 'bank') return ''
  const b = normalizeBank(i)
  return [b.bank, b.branch, b.cardType, b.currency, b.expiryDate ? '到期 ' + b.expiryDate : '']
    .filter(Boolean).join(' · ')
}
export function filterBanks(data, query = '') {
  const o = typeof query === 'object' && query ? query : { query }
  const q = String(o.query || '').trim().toLowerCase()
  return data.identities.filter(i => i.type === 'bank'
    && (!o.cardType || i.cardType === o.cardType)
    && (!o.currency || i.currency === o.currency)
    && (!q || [searchTextOf(i), i.bank, i.branch, i.cardNumber, i.interbankNo, i.address, i.phone, i.expiryDate, i.currency]
      .filter(Boolean).join(' ').toLowerCase().includes(q)))
}

// ---- 钱包/支付/银行卡关系层（2026-12-27）----
// 关系链：银行卡(出钱) -> 钱包/支付平台(Apple Pay/Google Pay/PayPal/Wise/八达通/USDT) -> 商家/App付款。
// 支付工具是 identity 新类型 payment，与手机/微信/邮箱/银行卡同表；bankId 记哪张卡出钱，
// 账号绑定 kinds 含 payment 记给哪个 App 付款。支付工具只记尾号/平台，绝不存私钥/助记词；完整卡号只存银行卡实体。
export const PAYMENT_TYPES = [] // 界面类型从数据/设置读取
export const PAYMENT_REGIONS = []
export const CURRENCIES = []
export const PAYMENT_DEFAULTS = { payType: '支付平台', region: '', currency: '', tail: '', bankId: null, platform: '', note: '' }
export function paymentSummary(i) {
  if (!i || i.type !== 'payment') return ''
  return [i.payType, i.region, i.currency, i.tail ? '····' + i.tail : '', i.platform].filter(Boolean).join(' · ')
}
export function paymentRegionStats(data) {
  const pays = data.identities.filter(i => i.type === 'payment')
  const names = [...new Set(pays.map(i => i.region || '其他'))]
  return names.map(name => ({ name, count: pays.filter(i => (i.region || '其他') === name).length })).filter(x => x.count > 0)
}
export function filterPayments(data, { query = '', region = '', payType = '' } = {}) {
  const q = String(query || '').trim().toLowerCase()
  return data.identities.filter(i => i.type === 'payment'
    && (!region || region === '全部' || (i.region || '其他') === region)
    && (!payType || payType === '全部' || i.payType === payType)
    && (!q || searchTextOf(i).includes(q)))
}
// 支付链：出钱银行卡 -> 支付工具 -> 付款的 App 列表
export function paymentChain(data, paymentId) {
  const pay = data.identities.find(i => i.id === paymentId && i.type === 'payment') || null
  if (!pay) return null
  const bank = pay.bankId ? data.identities.find(i => i.id === pay.bankId && i.type === 'bank') || null : null
  const apps = data.bindings.filter(b => b.identityId === paymentId && (b.kinds || []).includes('payment'))
    .map(b => data.accounts.find(a => a.id === b.accountId)).filter(Boolean)
  return { bank, payment: pay, apps,
    text: [bank ? bank.label : '余额/未绑卡', pay.label, apps.length ? apps.map(a => a.name).join('、') : '未绑App'].join(' → ') }
}
export function paymentsOfBank(data, bankId) {
  return data.identities.filter(i => i.type === 'payment' && i.bankId === bankId)
}

// ---- 模块隔离（2026-12-27）：一个模块失败只降级该模块，不阻塞首页骨架 ----
// 启动时 status/data 等通道并行独立加载；任一失败记录到 errors，其余照常返回。
export async function loadModules(loaders) {
  const entries = Object.entries(loaders || {})
  const settled = await Promise.allSettled(entries.map(([, fn]) => Promise.resolve().then(fn)))
  const values = {}, errors = {}
  settled.forEach((r, i) => {
    const name = entries[i][0]
    if (r.status === 'fulfilled') { values[name] = r.value; errors[name] = '' }
    else { values[name] = null; errors[name] = String(r.reason?.message || r.reason || '加载失败') }
  })
  return { values, errors }
}
export const emptyAppData = () => ({ accounts: [], identities: [], bindings: [], documents: [],
  settings: { lockMinutes: DEFAULT_LOCK_MINUTES, photoDir: '' }, hasPassword: {} })
// 界面收到整库时按模块归一：某一模块形状坏了只清空该模块并报错，其他模块照常显示，
// 绝不因 documents/accounts 等单个模块异常让整个首页打不开。
export function normalizeAppData(raw) {
  const errors = {}, data = emptyAppData()
  if (!raw || typeof raw !== 'object') return { data, errors: { data: '数据格式不正确' } }
  for (const k of ['accounts', 'identities', 'bindings', 'documents']) {
    if (Array.isArray(raw[k])) data[k] = raw[k]
    else if (raw[k] !== undefined) errors[k] = k + ' 数据格式不正确，已单独隔离'
  }
  data.documents = data.documents.map(d => { try { return normalizeDocument(d) }
    catch { errors.documents = '个别证件数据不正确，已单独隔离'; return null } }).filter(Boolean)
  if (raw.settings && typeof raw.settings === 'object') data.settings = { ...data.settings, ...raw.settings }
  else if (raw.settings !== undefined) errors.settings = '设置数据格式不正确，已单独隔离'
  if (raw.hasPassword && typeof raw.hasPassword === 'object') data.hasPassword = raw.hasPassword
  return { data, errors }
}

// ---- 证件照片（2026-12-27，最重要）：按类型定张数，照片数组按上传顺序保存 ----
// 只有身份证分正面/反面；护照1张、驾照2张、学历2张，其余按第1张/第2张…编号。
// 照片 data(base64) 只在主进程内存与加密库里；列表/总览只传元数据，点开才取图。
export const DOCUMENT_TYPE_DEFAULTS = [
  { name: '身份证', photoCount: 2 }, { name: '护照', photoCount: 1 },
  { name: '驾照', photoCount: 2 }, { name: '学生证', photoCount: 2 },
  { name: '学历证', photoCount: 2 }, { name: '毕业证', photoCount: 2 },
  { name: '学位证', photoCount: 2 }, { name: '户口本', photoCount: 2 },
  { name: '银行卡照片', photoCount: 2 }, { name: '其他', photoCount: 1 },
]
export const DOCUMENT_TYPES = DOCUMENT_TYPE_DEFAULTS.map(t => t.name)
export const clampPhotoCount = n => Math.min(10, Math.max(1, Math.round(Number(n) || 1)))
export function defaultPhotoCountForType(docType) {
  const t = String(docType || '').trim()
  if (t === '学历') return 2 // 旧分类名兼容
  return DOCUMENT_TYPE_DEFAULTS.find(x => x.name === t)?.photoCount || 1
}
export function photoLabel(docType, index) {
  if (String(docType || '').trim() === '身份证') return index === 0 ? '正面' : index === 1 ? '反面' : '第' + (index + 1) + '张'
  return '第' + (index + 1) + '张'
}
export const photoLabels = doc => Array.from({ length: clampPhotoCount(doc?.photoCount || defaultPhotoCountForType(doc?.docType)) },
  (_, i) => photoLabel(doc?.docType, i))
export const DOCUMENT_DEFAULTS = { docType: '身份证', photoCount: 2, holderName: '惠平平', holderPinyin: 'HuiPingping',
  docNumber: '', expiryDate: '', issuer: '', note: '', photos: [null, null] }
export const PHOTO_MAX_BYTES = 12 * 1024 * 1024
export function normalizeDocument(doc) {
  const d = { ...DOCUMENT_DEFAULTS, ...(doc || {}) }
  d.docType = String(d.docType || '其他').trim() || '其他'
  // 旧数据 photos={front,back} 迁移为数组[正面,反面]，位置不丢；新数据直接用数组顺序
  let photos
  if (Array.isArray(doc?.photos)) photos = doc.photos.slice(0, 10)
  else if (doc?.photos && typeof doc.photos === 'object') photos = [doc.photos.front || null, doc.photos.back || null]
  else photos = []
  const lastPhoto = photos.reduce((n, p, i) => p ? i + 1 : n, 0)
  d.photoCount = clampPhotoCount(Math.max(Number(doc?.photoCount) || defaultPhotoCountForType(d.docType), lastPhoto))
  d.photos = Array.from({ length: d.photoCount }, (_, i) => photos[i] || null)
  d.customFields = normalizeCustomFields(doc?.customFields)
  return d
}
export const documentLabel = d => [d?.docType, d?.holderName].filter(Boolean).join(' · ') || '证件'
export function filterDocuments(data, query = '') {
  const o = typeof query === 'object' && query ? query : { query }
  const q = String(o.query || '').trim().toLowerCase()
  return (data.documents || []).map(normalizeDocument)
    .filter(d => (!o.docType || d.docType === o.docType) && (!q || searchTextOf(d).includes(q)))
}
// 界面用元数据：去掉照片 base64，只留有没有/文件名/大小，顺序不变
export function stripDocumentPhotos(documents) {
  return (documents || []).map(doc => { const d = normalizeDocument(doc)
    return { ...d, photos: d.photos.map(p =>
      p ? { name: p.name || '', mime: p.mime || '', size: p.size || 0, has: true } : null) } })
}

// ---- 数据页只留身份（原型125，2026-12-27）：删公司/根账号/证件/钱包卡，
// 顶部 button 按身份类型切换，身份全部信息展开显示。其他页面功能不动。 ----
export const IDENTITY_FILTERS = [
  { type: 'all', label: '全部' },
  ...Object.entries(IDENTITY_META).map(([type, m]) => ({ type, label: m.label })),
]
export function filterIdentities(data, type = 'all') {
  const list = data?.identities || []
  return type === 'all' ? [...list] : list.filter(i => i.type === type)
}
// 数据页极简（2026-12-27）：下拉只列已添加的身份类型，没添加不显示；
// 搜索按类型+关键词（显示名/详情字段/自定义字段名和值），点搜索才生效由界面草稿/生效分离。
// 极简信息单：类型自己加（手机号/微信/邮箱或任意自创类型），已知类型映射代码，自创类型原样存
export const BASIC_TYPE_ALIASES = { '手机号': 'phone', '微信': 'wechat', '邮箱': 'email', '银行卡': 'bank', '钱包': 'payment', '支付工具': 'payment' }
export const identityMeta = type => IDENTITY_META[type] || { label: String(type || ''), icon: '📌', chip: '' }
export const typeCodeOfInput = text => { const t = String(text || '').trim(); return BASIC_TYPE_ALIASES[t] || t }
export function identityTypeOptions(data) {
  const list = data?.identities || []
  const known = Object.keys(IDENTITY_META).filter(t => list.some(i => i.type === t))
  const custom = [...new Set(list.map(i => i.type).filter(t => t && !IDENTITY_META[t]))]
  return [...known, ...custom].map(type => ({ type, label: identityMeta(type).label,
    count: list.filter(i => i.type === type).length }))
}
// 字段动态学习：某类型在修改时添加的字段名持久化到 settings.fieldTemplates，
// 下次新增同类型自动带出；也合并已有同类型条目的自定义字段名（旧数据同样学到）。
export function learnedFields(data, type) {
  const saved = data?.settings?.fieldTemplates?.[type] || []
  const fromItems = (data?.identities || []).filter(i => i.type === type)
    .flatMap(i => normalizeCustomFields(i.customFields).map(f => f.name))
  return [...new Set([...saved, ...fromItems].map(v => String(v || '').trim()).filter(Boolean))].slice(0, 50)
}
export function withLearnedFields(data, type, fieldNames) {
  const d = JSON.parse(JSON.stringify(data || {}))
  d.settings = { ...(d.settings || {}), fieldTemplates: { ...(d.settings?.fieldTemplates || {}) } }
  d.settings.fieldTemplates[type] = [...new Set([...(d.settings.fieldTemplates[type] || []),
    ...(fieldNames || [])].map(v => String(v || '').trim()).filter(Boolean))].slice(0, 50)
  return d
}
export function searchIdentities(data, { type = '', query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase()
  return filterIdentities(data, type || 'all').filter(i => {
    if (!q) return true
    const hay = [i.label, identityMeta(i.type).label,
      ...identityDetailLines(data, i).flat(),
      ...(i.customFields || []).flatMap(f => [f.name, f.value]),
    ].join(' ').toLowerCase()
    return hay.includes(q)
  })
}
// 身份全部信息行：[字段名, 值]，空值不显示；银行卡含完整卡号（用户要求不脱敏，整库加密）
export function identityDetailLines(data, i) {
  if (!i) return []
  const lines = []
  const add = (k, v) => { if (v !== '' && v != null && String(v).trim() !== '') lines.push([k, String(v)]) }
  if (i.type === 'phone') {
    const p = normalizePhone(i)
    if (p.country !== '中国' || p.dialCode !== '+86') add('国家/区号', [p.country, p.dialCode].filter(Boolean).join(' '))
    add('运营商', p.carrier)
    add('归属地', [p.province, p.city].filter(Boolean).join(' '))
    add('套餐', p.planName)
    add('月费', p.monthlyFee != null ? p.monthlyFee + ' 元/月' : '')
    add('流量', p.dataGB != null ? p.dataGB + ' GB' : '')
    add('通话', p.voiceMinutes != null ? p.voiceMinutes + ' 分钟' : '')
    add('续费日', p.renewDate)
    add('状态', p.status)
    const doc = p.docId ? (data?.documents || []).find(x => x.id === p.docId) : null
    add('实名证件', p.docId ? (doc ? docRefLabel(doc) : '证件已删除') : docRefLabel(null))
  } else if (i.type === 'wechat') {
    if (!isLegacyIdentity(i)) {
      const w = normalizeWechat(i)
      add('昵称', w.nickname); add('状态', w.status)
      add('注册手机号', refLabel(data, w.phoneId, 'phone'))
    }
  } else if (i.type === 'email') {
    const e = normalizeEmail(i)
    add('服务商', e.provider)
    const sourceLabel = e.sourceType === '手机号' || e.sourceType === '微信'
      ? e.sourceType + ' · ' + (refLabel(data, e.sourceId, e.sourceType === '手机号' ? 'phone' : 'wechat') || '未选择') : '独立注册'
    add('注册来源', sourceLabel)
  } else if (i.type === 'bank') {
    const b = normalizeBank(i)
    add('银行', b.bank); add('开户行支行', b.branch); add('卡种', b.cardType)
    add('卡号', b.cardNumber ? formatCardNumber(b.cardNumber) : '')
    add('币种', b.currency); add('到期时间', b.expiryDate)
    add('预留手机号', refLabel(data, b.reservedPhoneId, 'phone'))
    const doc = b.docId ? (data?.documents || []).find(x => x.id === b.docId) : null
    add('开卡证件', b.docId ? (doc ? docRefLabel(doc) : '证件已删除') : '')
    add('地址', b.address); add('电话', b.phone)
  } else if (i.type === 'payment') {
    add('渠道', paymentChannelOf(i))
    const banks = paymentBankIds(i).map(id => {
      const b = (data?.identities || []).find(x => x.id === id && x.type === 'bank')
      return b ? bankLabel(b) : '银行卡已删除' })
    add('绑定银行卡', banks.length ? banks.length + ' 张：' + banks.join('、') : '未绑定银行卡')
  }
  add('备注', i.note)
  for (const f of normalizeCustomFields(i.customFields)) add(f.name, f.value)
  // 绑定/关联已下线：身份卡只显示自身信息
  return lines
}

// 清空示例数据（原型127）：只删带示例标记的种子假数据，用户真实录入保留；不删加密库文件。
const SEED_RE = /示例|\*\*\*|138\*\*\*\*0000|139\*\*\*\*1111|4111111111111111|6222000000005678|000000000000000000/
const seedText = o => [o?.name,o?.label,o?.username,o?.note,o?.bank,o?.branch,o?.address,o?.phone,o?.interbankNo,o?.planName,o?.platform,o?.issuer,o?.docNumber,o?.cardNumber,
  ...(o?.customFields||[]).flatMap(f=>[f.name,f.value])].filter(Boolean).join(' ')
export const isSeedItem = o => !!o && (String(o.id||'').includes('seed') || o.label === 'muse邮箱' || SEED_RE.test(seedText(o)))
export function clearSeedData(data) {
  const d = JSON.parse(JSON.stringify(data || {}))
  const before = { accounts:(d.accounts||[]).length, identities:(d.identities||[]).length, documents:(d.documents||[]).length }
  d.accounts = (d.accounts||[]).filter(a=>!isSeedItem(a))
  d.identities = (d.identities||[]).filter(i=>!isSeedItem(i))
  d.documents = (d.documents||[]).filter(x=>!isSeedItem(x))
  const accIds = new Set(d.accounts.map(a=>a.id)), idIds = new Set(d.identities.map(i=>i.id))
  d.bindings = (d.bindings||[]).filter(b=>accIds.has(b.accountId)&&idIds.has(b.identityId))
  for (const a of d.accounts) if (a.dependsOnId && !accIds.has(a.dependsOnId)) a.dependsOnId = null
  for (const i of d.identities) if (i.bankId && !idIds.has(i.bankId)) i.bankId = null
  if (d.passwords) for (const k of Object.keys(d.passwords)) if (!accIds.has(k)) delete d.passwords[k]
  if (d.hasPassword) for (const k of Object.keys(d.hasPassword)) if (!accIds.has(k)) delete d.hasPassword[k]
  return { data:d, removed:{ accounts:before.accounts-d.accounts.length,
    identities:before.identities-d.identities.length, documents:before.documents-d.documents.length } }
}

// 载入国内 App 演示假数据（2027-01-02）：15 个常用国内 App + 3 手机号 / 2 微信 / 2 邮箱 / 3 银行卡 / 3 支付方式。
// 全部 id 带 seed-，只用于界面演示；用户真实数据保留不动；重复载入先替换旧假数据不叠加；可用 clearSeedData 一键清空。
export function loadDemoData(data) {
  const d = JSON.parse(JSON.stringify(data || {}))
  for (const k of ['accounts', 'identities', 'bindings', 'documents']) if (!Array.isArray(d[k])) d[k] = []
  d.settings = { lockMinutes: 240, photoDir: '', ...(d.settings || {}) }
  const oldIds = new Set([...d.accounts, ...d.identities].filter(isSeedItem).map(x => x.id))
  d.accounts = d.accounts.filter(a => !isSeedItem(a))
  d.identities = d.identities.filter(i => !isSeedItem(i))
  d.bindings = d.bindings.filter(b => !oldIds.has(b.accountId) && !oldIds.has(b.identityId))
  d.documents = d.documents.filter(x => !isSeedItem(x))
  if (d.passwords) for (const k of Object.keys(d.passwords)) if (oldIds.has(k)) delete d.passwords[k]
  const accIds = new Set(d.accounts.map(a => a.id)), idIds = new Set(d.identities.map(i => i.id)), docIds = new Set(d.documents.map(x => x.id))
  d.bindings = d.bindings.filter(b => accIds.has(b.accountId) && idIds.has(b.identityId))
  for (const a of d.accounts) {
    if (a.dependsOnId && !accIds.has(a.dependsOnId)) a.dependsOnId = null
    for (const k of ['signupPhoneId', 'wechatId', 'emailId']) if (a[k] && !idIds.has(a[k])) a[k] = null
    if (Array.isArray(a.paymentIds)) a.paymentIds = a.paymentIds.filter(id => idIds.has(id))
  }
  for (const i of d.identities) {
    for (const k of ['bankId', 'phoneId', 'sourceId', 'reservedPhoneId']) if (i[k] && !idIds.has(i[k])) i[k] = null
    if (Array.isArray(i.bankIds)) i.bankIds = i.bankIds.filter(id => idIds.has(id))
    if (i.docId && !docIds.has(i.docId)) i.docId = null
  }
  const stamp = new Date().toISOString()
  const demoNote = '假数据，可在「设置 / 安全 → 清空示例数据」一键删除'
  const base = { customFields: [], note: demoNote }
  const phone = (n, label, extra) => ({ id: 'seed-phone-' + n, type: 'phone', label, ...PHONE_DEFAULTS, ...base, ...extra })
  const wechat = (n, label, extra) => ({ id: 'seed-wx-' + n, type: 'wechat', label, ...WECHAT_DEFAULTS, ...base, ...extra })
  const email = (n, label, extra) => ({ id: 'seed-email-' + n, type: 'email', label, ...EMAIL_DEFAULTS, ...base, ...extra })
  const bank = (n, extra) => normalizeBank({ id: 'seed-bank-' + n, type: 'bank', label: '', ...base, ...extra })
  const pay = (n, label, channel, bankIds, platform) => ({ id: 'seed-pay-' + n, type: 'payment', label, ...base,
    payType: '支付平台', region: '中国大陆', currency: 'CNY', tail: '', channel, bankIds, bankId: bankIds[0] || null, platform })
  const phones = [
    phone(1, '13800138000（主号）', { carrier: '移动', province: '广东', city: '深圳', planName: '5G 畅享套餐', monthlyFee: 79, dataGB: 30, voiceMinutes: 500, renewDate: '2027-03-01', status: '在用', docId: 'seed-doc-1' }),
    phone(2, '13900139000（副号）', { carrier: '联通', province: '浙江', city: '杭州', planName: '冰激凌套餐', monthlyFee: 59, dataGB: 20, voiceMinutes: 300, renewDate: '2027-06-15', status: '在用' }),
    phone(3, '13700137000（备用号）', { carrier: '电信', province: '北京', city: '北京', planName: '保号套餐', monthlyFee: 19, dataGB: 5, voiceMinutes: 100, renewDate: '2027-09-01', status: '在用' })
  ]
  const wechats = [
    wechat(1, 'wx_guoyuan_main', { nickname: '元宝', status: '在用', phoneId: 'seed-phone-1' }),
    wechat(2, 'wx_guoyuan_work', { nickname: '工作号', status: '在用', phoneId: 'seed-phone-2' })
  ]
  const emails = [
    email(1, 'guoyuan@qq.com', { provider: 'QQ邮箱', sourceType: '手机号', sourceId: 'seed-phone-1' }),
    email(2, 'guoyuan@163.com', { provider: '163邮箱', sourceType: '独立注册', sourceId: null })
  ]
  const banks = [
    bank(1, { bank: '招商银行', branch: '深圳科技园支行', cardType: '储蓄卡', cardNumber: '6225880130001234', interbankNo: '308584000013', address: '深圳市南山区科技园', phone: '0755-88886666', expiryDate: '2030-12', currency: 'CNY', reservedPhoneId: 'seed-phone-1', docId: 'seed-doc-1' }),
    bank(2, { bank: '工商银行', branch: '北京海淀支行', cardType: '储蓄卡', cardNumber: '6222020200005678', interbankNo: '102100000024', address: '北京市海淀区中关村', phone: '010-66668888', expiryDate: '2029-08', currency: 'CNY', reservedPhoneId: 'seed-phone-1', docId: 'seed-doc-1' }),
    bank(3, { bank: '建设银行', branch: '杭州西湖支行', cardType: '信用卡', cardNumber: '4367420000009012', interbankNo: '105331000018', address: '杭州市西湖区文三路', phone: '0571-88889999', expiryDate: '2028-11', currency: 'CNY', reservedPhoneId: 'seed-phone-2', docId: 'seed-doc-1' })
  ]
  const docPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const docPhoto = name => ({ name, mime: 'image/png', size: 70, data: docPng })
  const documents = [
    { id: 'seed-doc-1', docType: '身份证', holderName: '惠平平', holderPinyin: 'HuiPingping', docNumber: '000000199001010000', expiryDate: '2035-01-01', issuer: '示例市公安局', note: demoNote, customFields: [{ name: '存放位置', value: '家中抽屉' }], photoCount: 2, photos: [docPhoto('身份证正面.png'), docPhoto('身份证反面.png')] },
    { id: 'seed-doc-2', docType: '护照', holderName: '惠平平', holderPinyin: 'HuiPingping', docNumber: 'E12345678', expiryDate: '2032-06-30', issuer: '国家移民管理局', note: demoNote, customFields: [], photoCount: 1, photos: [docPhoto('护照资料页.png')] },
    { id: 'seed-doc-3', docType: '驾照', holderName: '惠平平', holderPinyin: 'HuiPingping', docNumber: '110101199001010000', expiryDate: '2030-12-31', issuer: '北京市公安局公安交通管理局', note: demoNote, customFields: [{ name: '准驾车型', value: 'C1' }], photoCount: 2, photos: [docPhoto('驾照正页.png'), docPhoto('驾照副页.png')] },
    { id: 'seed-doc-4', docType: '学生证', holderName: '惠平平', holderPinyin: 'HuiPingping', docNumber: '20200101001', expiryDate: '2028-06-30', issuer: '示例大学', note: demoNote, customFields: [{ name: '院系', value: '计算机学院' }], photoCount: 2, photos: [docPhoto('学生证第1张.png'), docPhoto('学生证第2张.png')] },
    { id: 'seed-doc-5', docType: '学历证', holderName: '惠平平', holderPinyin: 'HuiPingping', docNumber: '100012020001234', expiryDate: '', issuer: '示例大学', note: demoNote, customFields: [{ name: '专业', value: '软件工程' }, { name: '学历', value: '本科' }], photoCount: 2, photos: [docPhoto('学历证第1张.png'), docPhoto('学历证第2张.png')] }
  ]
  const payments = [
    pay('wx', '微信支付', '微信支付', ['seed-bank-1', 'seed-bank-2'], '微信'),
    pay('ali', '支付宝', '支付宝', ['seed-bank-1', 'seed-bank-3'], '支付宝'),
    pay('bank', '银行卡快捷支付', '银行卡', ['seed-bank-2'], '银联')
  ]
  const app = (n, name, family, o = {}) => ({
    id: 'seed-app-' + n, name, category: o.category || '互联网', username: o.username || '', ...base,
    dependsOnId: null, loginMethod: '账号密码', family, region: '中国大陆', createdAt: stamp,
    signupPhoneId: o.phone || null, wechatId: o.wechat || null, emailId: o.email || null, paymentIds: o.payments || []
  })
  const P1 = 'seed-phone-1', P2 = 'seed-phone-2', P3 = 'seed-phone-3'
  const WX1 = 'seed-wx-1', WX2 = 'seed-wx-2', E1 = 'seed-email-1', E2 = 'seed-email-2'
  const WXPAY = 'seed-pay-wx', ALIPAY = 'seed-pay-ali', BANKPAY = 'seed-pay-bank'
  const apps = [
    app(1, '微信', '腾讯', { username: 'wx_guoyuan_main', phone: P1, wechat: WX1, payments: [WXPAY] }),
    app(2, '支付宝', '阿里', { username: 'guoyuan@qq.com', phone: P1, email: E1, payments: [ALIPAY] }),
    app(3, '淘宝', '阿里', { username: 'gy_taobao', phone: P1, wechat: WX1, payments: [ALIPAY, BANKPAY] }),
    app(4, '京东', '京东', { username: 'jd_guoyuan', phone: P1, email: E2, payments: [WXPAY, BANKPAY] }),
    app(5, '美团', '美团', { username: 'gy_meituan', phone: P1, wechat: WX1, payments: [WXPAY, ALIPAY] }),
    app(6, '拼多多', '拼多多', { username: 'gy_pdd', phone: P1, wechat: WX1, payments: [WXPAY, ALIPAY] }),
    app(7, '抖音', '字节', { username: 'dy_guoyuan', phone: P2, payments: [WXPAY, ALIPAY, BANKPAY] }),
    app(8, '小红书', '小红书', { username: 'xhs_guoyuan', phone: P1, wechat: WX1, payments: [WXPAY, ALIPAY] }),
    app(9, '携程旅行', '携程', { username: 'ctrip_gy', phone: P1, email: E2, payments: [WXPAY, ALIPAY, BANKPAY] }),
    app(10, '哔哩哔哩', '哔哩哔哩', { username: 'bili_guoyuan', phone: P2, email: E2, payments: [WXPAY, ALIPAY] }),
    app(11, '滴滴出行', '滴滴', { username: 'gy_didi', phone: P1, wechat: WX1, payments: [WXPAY, ALIPAY] }),
    app(12, '网易云音乐', '网易', { username: 'music_gy', phone: P2, wechat: WX2, email: E2, payments: [WXPAY, ALIPAY] }),
    app(13, '中国移动', '其他', { category: '其他', username: '13800138000', phone: P1, payments: [WXPAY, ALIPAY, BANKPAY] }),
    app(14, '12306', '其他', { category: '其他', username: 'gy_12306', phone: P1, payments: [WXPAY, ALIPAY, BANKPAY] }),
    app(15, '微博', '微博', { username: 'weibo_gy', phone: P3, wechat: WX2, payments: [WXPAY, ALIPAY] })
  ]
  d.identities.push(...phones, ...wechats, ...emails, ...banks, ...payments)
  d.accounts.push(...apps)
  d.documents.push(...documents)
  return { data: d, added: { accounts: apps.length, identities: phones.length + wechats.length + emails.length + banks.length + payments.length, documents: documents.length } }
}


// ---- 标签/分类从数据来（2026-12-27）：界面不写死互联网/AI/公司/地区/类型标签。
// 用户在设置里维护的 taxonomies 优先；未维护时从现有数据派生。新增值写回设置，可删。
export const TAXONOMY_KINDS = ['categories', 'companies', 'regions', 'cardTypes', 'currencies', 'paymentTypes', 'paymentRegions']
export function normalizeTaxonomies(raw) {
  const out = {}
  for (const k of TAXONOMY_KINDS) out[k] = Array.isArray(raw?.[k])
    ? [...new Set(raw[k].map(v => String(v || '').trim()).filter(Boolean))].slice(0, 200) : null
  out.documentTypes = Array.isArray(raw?.documentTypes)
    ? raw.documentTypes.map(t => ({ name: String(t?.name || '').trim(), photoCount: clampPhotoCount(t?.photoCount) }))
        .filter(t => t.name).slice(0, 200) : null
  return out
}
const uniqVals = vals => [...new Set((vals || []).map(v => String(v || '').trim()).filter(Boolean))]
export function taxonomyOptions(data, kind) {
  const saved = normalizeTaxonomies(data?.settings?.taxonomies)[kind]
  if (Array.isArray(saved)) return saved
  const ids = data?.identities || [], accs = data?.accounts || []
  const derived = {
    categories: accs.map(a => a.category), companies: accs.map(a => companyOf(a)),
    regions: [...accs.map(a => a.region), ...ids.filter(i => i.type === 'payment').map(i => i.region)],
    cardTypes: ids.filter(i => i.type === 'bank').map(i => i.cardType),
    currencies: ids.map(i => i.currency),
    paymentTypes: ids.filter(i => i.type === 'payment').map(i => i.payType),
    paymentRegions: ids.filter(i => i.type === 'payment').map(i => i.region),
  }[kind] || []
  return uniqVals(derived)
}
// 证件分类：默认分类始终兜底（身份证/护照/驾照/学生证/学历证/毕业证/学位证/户口本/银行卡照片/其他），
// 空库或清空示例后也有分类可选；再用用户保存的自定义分类和已有证件里出现的分类补充，照片张数优先用保存值。
export function documentTypeOptions(data) {
  const saved = normalizeTaxonomies(data?.settings?.taxonomies).documentTypes
  const savedList = Array.isArray(saved) ? saved : []
  const out = []
  const push = (name, photoCount) => {
    const n = String(name || '').trim()
    if (!n || out.some(t => t.name === n)) return
    out.push({ name: n, photoCount: clampPhotoCount(photoCount) })
  }
  for (const t of DOCUMENT_TYPE_DEFAULTS) {
    const s = savedList.find(x => x.name === t.name)
    push(t.name, s ? s.photoCount : t.photoCount)
  }
  for (const t of savedList) push(t.name, t.photoCount)
  for (const d of data?.documents || []) {
    const doc = normalizeDocument(d)
    const s = savedList.find(x => x.name === doc.docType)
    push(doc.docType, s ? s.photoCount : doc.photoCount)
  }
  return out
}
export function setTaxonomy(data, kind, values) {
  const d = JSON.parse(JSON.stringify(data || {}))
  d.settings = { ...(d.settings || {}), taxonomies: { ...(d.settings?.taxonomies || {}) } }
  d.settings.taxonomies[kind] = kind === 'documentTypes'
    ? (values || []).map(t => ({ name: String(t?.name || '').trim(), photoCount: clampPhotoCount(t?.photoCount) })).filter(t => t.name)
    : uniqVals(values)
  return d
}

// ---- 极简三页：基础信息动态字段（2026-12-27）----
// 数据页只做列表+搜索+一个新增；一条基础信息就是 identities 里一条记录，
// 内容全部由用户自填的动态字段组成，字段名持久化到 settings.fieldTemplates.basic，
// 下次新增自动带出。旧身份（手机号/银行卡等）同样在列表展示、搜索、编辑、删除，数据不丢。
export const BASIC_INFO_TYPE = 'wechat' // 复用旧主进程已接受的身份类型，纯热更新可保存，不用打包；界面不显示类型
export function learnedBasicFields(data) {
  const saved = data?.settings?.fieldTemplates?.[BASIC_INFO_TYPE] || []
  const fromItems = (data?.identities || []).filter(i => i.type === BASIC_INFO_TYPE)
    .flatMap(i => normalizeCustomFields(i.customFields).map(f => f.name))
  return [...new Set([...saved, ...fromItems].map(v => String(v || '').trim()).filter(Boolean))].slice(0, 50)
}
export function cleanBasicFields(fields) {
  const byName = new Map()
  for (const f of normalizeCustomFields(fields)) {
    const name = f.name.trim(), value = f.value.trim()
    if (name && value) byName.set(name, value)
  }
  return [...byName.entries()].map(([name, value]) => ({ name, value })).slice(0, 50)
}
export function searchBasicInfo(data, query = '') {
  return searchIdentities(data, { type: '', query })
}

// ---- 解锁页：锁定即模糊遮罩，已开启 Touch ID 直接弹指纹，可随时改用主密码；
// 取消不计失败，只有指纹不匹配计数，不匹配满3次显示主密码；未开启/不可用直接主密码 ----
export const TOUCH_MAX_FAILURES = 3
export function unlockMode({ hasVault = true, touchEnabled = false, touchOk = false, touchFailures = 0, usePassword = false } = {}) {
  if (!hasVault) return 'setup'
  if (!usePassword && touchEnabled && touchOk && touchFailures < TOUCH_MAX_FAILURES) return 'fingerprint'
  return 'password'
}
// 只有 mismatch（指纹不匹配）计数；cancelled/lockout/unknown/条目问题都不计数
export const nextTouchFailures = (n, code) =>
  code === 'mismatch' ? Math.min(TOUCH_MAX_FAILURES, Math.max(0, Number(n) || 0) + 1) : Math.max(0, Number(n) || 0)


// ---- 国内常用 App 资料整理（2027-01-02）----
// 以「我」为根：手机号/微信/邮箱/银行卡/支付方式是持有物，App 是平台账号。
// 每条 App 记录：用哪个手机号注册、绑了哪个微信/邮箱、钱包支持哪些支付方式
// （微信支付/支付宝/银行卡/Apple Pay）；银行卡可挂在多个支付方式（钱包）下。国外先不做。
export const WECHAT_STATUSES = ['在用', '停用', '已注销']
export const WECHAT_DEFAULTS = { nickname: '', status: '在用', phoneId: null }
export function normalizeWechat(i) {
  const w = { ...WECHAT_DEFAULTS, ...(i || {}) }
  return { ...w, nickname: String(w.nickname || ''), status: WECHAT_STATUSES.includes(w.status) ? w.status : WECHAT_STATUSES[0],
    phoneId: w.phoneId || null }
}
// 旧「基础信息」复用 wechat 类型存放（有自定义字段、没有微信专用字段），与真微信区分开，数据不丢
export function isLegacyIdentity(i) {
  return !!i && i.type === 'wechat' && !('nickname' in i) && !('phoneId' in i) && normalizeCustomFields(i.customFields).length > 0
}
export const EMAIL_PROVIDERS = ['QQ邮箱', '163邮箱', '126邮箱', 'Gmail', 'Outlook', 'iCloud', '新浪邮箱', '其他']
export const EMAIL_SOURCE_TYPES = ['独立注册', '手机号', '微信']
export const EMAIL_DEFAULTS = { provider: '', sourceType: '独立注册', sourceId: null }
export function normalizeEmail(i) {
  const e = { ...EMAIL_DEFAULTS, ...(i || {}) }
  return { ...e, provider: String(e.provider || ''), label: e.label || '',
    sourceType: EMAIL_SOURCE_TYPES.includes(e.sourceType) ? e.sourceType : '独立注册', sourceId: e.sourceId || null }
}
export const PAYMENT_CHANNELS = ['微信支付', '支付宝', '银行卡', 'Apple Pay', '其他']
export function paymentChannelOf(i) {
  if (!i) return ''
  if (PAYMENT_CHANNELS.includes(i.channel)) return i.channel
  const text = [i.channel, i.label, i.platform, i.payType].filter(Boolean).join(' ')
  if (/微信/.test(text)) return '微信支付'
  if (/支付宝/.test(text)) return '支付宝'
  if (/apple\s*pay/i.test(text)) return 'Apple Pay'
  if (/银行|储蓄卡|信用卡|银联|云闪付/.test(text)) return '银行卡'
  return '其他'
}
export function paymentBankIds(i) {
  if (!i) return []
  if (Array.isArray(i.bankIds)) return [...new Set(i.bankIds.filter(Boolean))]
  return i.bankId ? [i.bankId] : []
}
export function paymentChannelCounts(data) {
  const pays = (data?.identities || []).filter(i => i.type === 'payment')
  return PAYMENT_CHANNELS.map(name => ({ name, count: pays.filter(p => paymentChannelOf(p) === name).length })).filter(x => x.count > 0)
}
// 引用显示：空→''；存在→显示名；被删→「××已删除」
const REF_MISSING = { phone: '手机号已删除', wechat: '微信已删除', email: '邮箱已删除', bank: '银行卡已删除', payment: '支付方式已删除' }
export function refLabel(data, id, type) {
  if (!id) return ''
  const it = (data?.identities || []).find(i => i.id === id)
  if (!it || (type && it.type !== type)) return REF_MISSING[type] || '已删除'
  return it.label || ''
}
export const APP_REGIONS = ['中国大陆', '中国香港', '中国澳门', '中国台湾', '其他']
export const APP_COMPANIES = ['腾讯', '阿里', '字节', '百度', '网易', '京东', '美团', '拼多多', '小红书', '滴滴', '携程', '哔哩哔哩', '微博', '快手', '华为', '小米', '其他']
const APP_COMPANY_GUESS = [
  [/微信|wechat|qq(?!邮箱)|腾讯视频|qq音乐|王者|元宝/i, '腾讯'],
  [/淘宝|天猫|支付宝|闲鱼|钉钉|飞猪|优酷|高德|盒马|菜鸟/i, '阿里'],
  [/抖音|头条|西瓜|飞书|懂车帝|番茄/i, '字节'],
  [/百度|网盘|贴吧/i, '百度'], [/网易|云音乐|有道/i, '网易'], [/京东|白条/i, '京东'],
  [/美团|大众点评/i, '美团'], [/拼多多/i, '拼多多'], [/小红书/i, '小红书'], [/滴滴/i, '滴滴'],
  [/携程|去哪儿|同程/i, '携程'], [/哔哩哔哩|bilibili|b站/i, '哔哩哔哩'], [/微博/i, '微博'], [/快手/i, '快手'],
]
export function guessAppCompany(name) {
  for (const [re, c] of APP_COMPANY_GUESS) if (re.test(String(name || ''))) return c
  return '其他'
}
// App 的关联解析：新数据读 account 上的显式字段；旧数据（种子）回退读 bindings，不丢旧关系
export function appLinksOf(data, a) {
  const findId = id => (data?.identities || []).find(i => i.id === id) || null
  const bindingItems = type => (data?.bindings || []).filter(b => b.accountId === a?.id)
    .map(b => findId(b.identityId)).filter(i => i && i.type === type)
  const pick = (field, type) => {
    if (a && field in a) {
      const it = a[field] ? findId(a[field]) : null
      return { id: it ? it.id : null, item: it, missing: !!a[field] && !it, text: it ? (it.label || '') : '' }
    }
    const it = bindingItems(type)[0] || null
    return { id: it ? it.id : null, item: it, missing: false, text: it ? (it.label || '') : '' }
  }
  const phone = pick('signupPhoneId', 'phone'), wechat = pick('wechatId', 'wechat'), email = pick('emailId', 'email')
  let payIds
  if (a && Array.isArray(a.paymentIds)) payIds = a.paymentIds.filter(Boolean)
  else payIds = (data?.bindings || []).filter(b => b.accountId === a?.id).map(b => findId(b.identityId))
    .filter(i => i && (i.type === 'payment' || i.type === 'bank')).map(i => i.id)
  const payItems = payIds.map(id => { const it = findId(id)
    return { id, item: it, label: it ? (it.label || '') : '支付方式已删除' } })
  const payText = payItems.map(p => p.item ? (p.item.type === 'bank' ? '银行卡 · ' + p.label : p.label) : '支付方式已删除')
  return { phone, wechat, email, payments: payItems,
    labels: { phone: phone.text || (phone.missing ? '手机号已删除' : '—'),
      wechat: wechat.text || '—', email: email.text || '—',
      wechatEmail: [wechat.text, email.text].filter(Boolean).join(' / ') || '—',
      payments: payItems.length ? payText.join('、') : '—' } }
}
export function filterApps(data, query = '') {
  const q = String(query || '').trim().toLowerCase()
  const list = data?.accounts || []
  if (!q) return list
  return list.filter(a => {
    const l = appLinksOf(data, a)
    return [a.name, a.username, a.note, companyOf(a), a.region, a.loginMethod, customFieldText(a),
      l.phone.text, l.wechat.text, l.email.text, ...l.payments.map(p => p.label)]
      .filter(Boolean).join(' ').toLowerCase().includes(q)
  })
}
export function appChannelStats(data) {
  return PAYMENT_CHANNELS.map(name => ({ name, count: (data?.accounts || []).filter(a => {
    const l = appLinksOf(data, a)
    return l.payments.some(p => p.item && (p.item.type === 'bank' ? name === '银行卡' : paymentChannelOf(p.item) === name))
  }).length })).filter(x => x.count > 0)
}
export function appChannelSummary(data) {
  return appChannelStats(data).map(x => x.name + ' ' + x.count + ' 个').join(' · ')
}
// 数据页标签：手机号/微信/邮箱/银行卡/支付方式/其他（旧基础信息）
export const DATA_TAB_DEFS = [
  { key: 'phone', label: '手机号' }, { key: 'wechat', label: '微信' }, { key: 'email', label: '邮箱' },
  { key: 'bank', label: '银行卡' }, { key: 'payment', label: '支付方式' }, { key: 'other', label: '其他' },
]
export function dataTabsOf(data) {
  const ids = data?.identities || []
  const inOther = i => !['phone', 'wechat', 'email', 'bank', 'payment'].includes(i.type) || isLegacyIdentity(i)
  return DATA_TAB_DEFS.map(t => ({ ...t, count: t.key === 'other'
    ? ids.filter(inOther).length
    : ids.filter(i => i.type === t.key && !(t.key === 'wechat' && isLegacyIdentity(i))).length }))
}
export function filterDataTab(data, key, query = '') {
  const q = String(query || '').trim().toLowerCase()
  const inTab = i => key === 'other'
    ? (!['phone', 'wechat', 'email', 'bank', 'payment'].includes(i.type) || isLegacyIdentity(i))
    : i.type === key && !(key === 'wechat' && isLegacyIdentity(i))
  return (data?.identities || []).filter(i => inTab(i) && (!q ||
    [i.label, ...identityDetailLines(data, i).flat(), ...(i.customFields || []).flatMap(f => [f.name, f.value])]
      .filter(Boolean).join(' ').toLowerCase().includes(q)))
}


// ---- 批量导入 App（CSV，2027-01-02）----
// 上百个 App 不手动一个个建：下载模板（CSV，可直接用 Excel / Numbers / WPS 打开编辑另存）
// 或把名单交给 AI 生成 CSV → App 里选文件 → 预览（新增几条、跳过几行、自动补哪些手机号/微信/邮箱/支付方式）→ 确认一次写入。
export const APP_IMPORT_HEADERS = ['App名称', '类别', '公司', '地区', '用户名', '注册手机号', '绑定微信', '绑定邮箱', '支付方式', '备注']
const APP_IMPORT_ALIASES = {
  name: ['app名称', 'app', 'app名', '名称', '应用', '应用名称'],
  category: ['类别', '分类', '类型'],
  company: ['公司', '平台/公司', '平台', '公司/平台'],
  region: ['地区', '区域'],
  username: ['用户名', '账号', '帐号'],
  phone: ['注册手机号', '手机号', '手机', '注册号码'],
  wechat: ['绑定微信', '微信', '微信号'],
  email: ['绑定邮箱', '邮箱', '邮箱地址'],
  payments: ['支付方式', '支付', '钱包'],
  note: ['备注', '说明'],
}
const normHeader = h => String(h || '').replace(/^\uFEFF/, '').trim().toLowerCase().replace(/\s+/g, '')
const csvCell = v => /[",\r\n]/.test(String(v ?? '')) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v ?? '')
// 解析 CSV：支持 BOM、CRLF、引号包裹/转义、单元格内换行；自动识别逗号或 Tab 分隔
export function parseCsv(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '')
  if (!src.trim()) return []
  const firstLine = src.split(/\r?\n/)[0] || ''
  const delim = firstLine.split('\t').length > firstLine.split(',').length ? '\t' : ','
  const rows = []; let row = [], cell = '', inQ = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQ) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++ } else inQ = false }
      else cell += ch
    } else if (ch === '"') inQ = true
    else if (ch === delim) { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell); cell = ''; rows.push(row); row = []
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.map(r => r.map(c => String(c).trim())).filter(r => r.some(c => c !== ''))
}
export function buildAppImportTemplate() {
  const lines = [APP_IMPORT_HEADERS.join(',')]
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
const splitMulti = v => String(v || '').split(/[|;；、]/).map(s => s.trim()).filter(Boolean)
const PAY_TOKEN_MAP = { '微信': '微信支付', '微信钱包': '微信支付', '微信支付': '微信支付', '支付宝': '支付宝', '银行卡': '银行卡', 'applepay': 'Apple Pay', 'apple pay': 'Apple Pay' }
const payTokenLabel = t => PAY_TOKEN_MAP[String(t || '').trim().toLowerCase()] || String(t || '').trim()
// 预览和导入共用同一套计算：返回将要写入的新数据 + 预览摘要（不修改入参）
export function planAppImport(data, csvText) {
  const src = JSON.parse(JSON.stringify(data || {}))
  for (const k of ['accounts', 'identities', 'bindings', 'documents']) if (!Array.isArray(src[k])) src[k] = []
  const created = { phone: [], wechat: [], email: [], payment: [] }
  const skipped = []
  const rows = parseCsv(csvText)
  const empty = { rowCount: 0, willAdd: 0, skipped: [], created, added: [] }
  if (!rows.length) return { data: src, summary: { ...empty, error: '文件是空的' }, error: '文件是空的' }
  const head = rows[0].map(normHeader)
  const col = {}
  for (const [field, names] of Object.entries(APP_IMPORT_ALIASES)) {
    const idx = head.findIndex(h => names.includes(h))
    if (idx >= 0) col[field] = idx
  }
  if (col.name == null) {
    const error = '第一行需要是表头且包含「App名称」列（可先点「下载模板」）'
    return { data: src, summary: { ...empty, error }, error }
  }
  const existingIds = new Set([...src.accounts, ...src.identities].map(x => x.id))
  let seq = 0
  const nextId = p => { let id; do { seq++; id = `imp-${p}-${Date.now().toString(36)}-${seq}` } while (existingIds.has(id)); existingIds.add(id); return id }
  const seen = new Set(src.accounts.map(a => String(a.name || '').trim().toLowerCase()))
  const createdSet = { phone: new Set(), wechat: new Set(), email: new Set(), payment: new Set() }
  const rowCount = rows.length - 1
  const added = []
  for (let ri = 1; ri < rows.length; ri++) {
    const row = rows[ri], rNo = ri + 1
    const cell = f => col[f] != null ? String(row[col[f]] || '').trim() : ''
    const name = cell('name')
    if (!name) { skipped.push({ row: rNo, name: '', reason: 'App 名称为空' }); continue }
    if (name.length > 60) { skipped.push({ row: rNo, name, reason: 'App 名称超过 60 字' }); continue }
    const company = cell('company') || guessAppCompany(name)
    if (company.length > 30) { skipped.push({ row: rNo, name, reason: '公司超过 30 字' }); continue }
    const region = cell('region') || '中国大陆'
    if (region.length > 30) { skipped.push({ row: rNo, name, reason: '地区超过 30 字' }); continue }
    const key = name.toLowerCase()
    if (seen.has(key)) { skipped.push({ row: rNo, name, reason: '已存在同名 App（或上一行重复）' }); continue }
    // 手机号：按完整号码数字匹配已录手机号（含「13800138000（主号）」这种标签）；没有就自动新建一条
    let signupPhoneId = null
    const pRaw = cell('phone')
    if (pRaw) {
      const pd = digitsOnly(pRaw)
      let it = src.identities.find(i => i.type === 'phone' && (String(i.label || '').trim() === pRaw
        || (pd.length >= 7 && (digitsOnly(i.label) === pd || String(i.label || '').includes(pRaw)))))
      if (!it) {
        it = { id: nextId('phone'), type: 'phone', label: pRaw, ...PHONE_DEFAULTS, customFields: [], note: 'CSV 批量导入自动创建', status: '在用' }
        src.identities.push(it); created.phone.push(pRaw); createdSet.phone.add(pRaw)
      }
      signupPhoneId = it.id
    }
    let wechatId = null
    const wRaw = splitMulti(cell('wechat'))[0] || ''
    if (wRaw) {
      let it = src.identities.find(i => i.type === 'wechat' && !isLegacyIdentity(i) && String(i.label || '').trim().toLowerCase() === wRaw.toLowerCase())
      if (!it) {
        it = { id: nextId('wechat'), type: 'wechat', label: wRaw, ...WECHAT_DEFAULTS, customFields: [], note: 'CSV 批量导入自动创建' }
        src.identities.push(it); created.wechat.push(wRaw); createdSet.wechat.add(wRaw)
      }
      wechatId = it.id
    }
    let emailId = null
    const eRaw = splitMulti(cell('email'))[0] || ''
    if (eRaw) {
      let it = src.identities.find(i => i.type === 'email' && String(i.label || '').trim().toLowerCase() === eRaw.toLowerCase())
      if (!it) {
        it = { id: nextId('email'), type: 'email', label: eRaw, ...EMAIL_DEFAULTS, customFields: [], note: 'CSV 批量导入自动创建' }
        src.identities.push(it); created.email.push(eRaw); createdSet.email.add(eRaw)
      }
      emailId = it.id
    }
    const paymentIds = []
    for (const tok of splitMulti(cell('payments'))) {
      const label = payTokenLabel(tok)
      let it = src.identities.find(i => i.type === 'payment' && String(i.label || '').trim() === label)
        || src.identities.find(i => i.type === 'payment' && paymentChannelOf(i) === label)
      if (!it) {
        it = { id: nextId('pay'), type: 'payment', label, payType: '支付平台', region: '中国大陆', currency: 'CNY', tail: '',
          channel: paymentChannelOf({ label }), bankIds: [], bankId: null, platform: '', note: 'CSV 批量导入自动创建', customFields: [] }
        src.identities.push(it); created.payment.push(label); createdSet.payment.add(label)
      }
      if (!paymentIds.includes(it.id)) paymentIds.push(it.id)
    }
    const username = cell('username').slice(0, 100)
    const note = cell('note').slice(0, 500)
    // 分类必须落在主进程校验允许的 5 类里（互联网/AI/邮箱/系统/其他），表里写了别的就归「其他」
    const rawCat = cell('category'), cat = /^ai$/i.test(rawCat) ? 'AI' : (['互联网', 'AI', '邮箱', '系统', '其他'].includes(rawCat) ? rawCat : '其他')
    src.accounts.push({ id: nextId('acc'), name, category: cat, username, note, loginMethod: '',
      dependsOnId: null, family: company, region, customFields: [], createdAt: new Date().toISOString(),
      signupPhoneId, wechatId, emailId, paymentIds })
    seen.add(key); added.push(name)
  }
  // 同一批里若不同行都写了同一个新手机号，只算新建一次（提前按写入顺序收集，上面 createdSet 只用于去重计数）
  created.phone = [...createdSet.phone]; created.wechat = [...createdSet.wechat]
  created.email = [...createdSet.email]; created.payment = [...createdSet.payment]
  return { data: src, summary: { rowCount, willAdd: added.length, skipped, created, added } }
}

// 外观主题（2027-01-02）：四套整套配色，数值定义在 src/tokens.css 的 html[data-theme="…"]，
// 这里只登记文案与预览色块；界面读 settings.theme，缺省/非法值回落 indigo。
export const THEMES = [
  { id: 'indigo', no: '①', name: '靛蓝', source: 'Radix Indigo', desc: '白底 · 冷灰侧栏 · 靛蓝主色',
    swatch: { bg: '#FFFFFF', side: '#F9F9FB', border: '#E8E8EC', ink: '#1C2024', primary: '#3E63DD', onBg: '#FFFFFF', onBorder: '#E1E9FF' } },
  { id: 'cal', no: '②', name: '墨白', source: 'cal.com', desc: '纯白底 · 墨色侧栏胶囊 · 黑白墨色',
    swatch: { bg: '#FFFFFF', side: '#F4F5F7', border: '#E4E7EB', ink: '#070D0E', primary: '#111C27', onBg: '#111C27', onBorder: '#111C27' } },
  { id: 'violet', no: '③', name: '紫砂', source: 'Radix Violet', desc: '暖砂纸底 · 暖沙侧栏 · 紫罗兰主色',
    swatch: { bg: '#FCFBF9', side: '#F4F1EC', border: '#E9E4DD', ink: '#21201C', primary: '#6E56CF', onBg: '#FFFFFF', onBorder: '#E4DBFF' } },
  { id: 'teal', no: '④', name: '青瓷', source: 'Radix Teal', desc: '浅青瓷底 · 青绿侧栏 · 深青主色',
    swatch: { bg: '#F7FBFA', side: '#E3F3EF', border: '#D5EAE4', ink: '#0D3D38', primary: '#0E8572', onBg: '#FFFFFF', onBorder: '#BFE8DF' } },
]
export const DEFAULT_THEME = 'indigo'
export function themeOf(data) {
  const id = data?.settings?.theme
  return THEMES.some(t => t.id === id) ? id : DEFAULT_THEME
}
