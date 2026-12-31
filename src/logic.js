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
// ---- 主身份与绑定关系（PRD 4.2 / 5.1）----
// 主身份由账号 mainIdentityId 指定，必须是该账号已绑定的身份之一；
// 没有主身份的账号视为未归属，在账号列表顶部单独提示补齐。
export function mainIdentityOf(data, account) {
  if (!data || !account || !account.mainIdentityId) return null
  const bound = (data.bindings || []).some(b => b.accountId === account.id && b.identityId === account.mainIdentityId)
  if (!bound) return null
  return (data.identities || []).find(i => i.id === account.mainIdentityId) || null
}
export function accountsMissingMain(data) {
  return (data?.accounts || []).filter(a => !mainIdentityOf(data, a))
}
export function accountBindings(data, accountId) {
  return (data?.bindings || []).filter(b => b.accountId === accountId)
    .map(b => ({ ...b, identity: (data.identities || []).find(i => i.id === b.identityId) || null }))
    .filter(b => b.identity)
}
export function identityAccounts(data, identityId) {
  return (data?.bindings || []).filter(b => b.identityId === identityId)
    .map(b => ({ ...b, account: (data.accounts || []).find(a => a.id === b.accountId) || null }))
    .filter(b => b.account)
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
    missingMain: accountsMissingMain(data).length,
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
export function filterAccounts(data, { query = '', category = '全部', mode = 'all', family = '全部', region = '全部', main = 'all' } = {}) {
  const q = query.trim().toLowerCase()
  return data.accounts.filter(a => {
    if (category !== '全部' && a.category !== category) return false
    if (family !== '全部' && companyOf(a) !== companyOf(family)) return false
    if (region !== '全部' && (a.region || '') !== region) return false
    if (q && !(searchTextOf(a) + ' ' + bindingsOf(data, a.id).map(i => i.label || '').join(' ').toLowerCase()).includes(q)) return false
    if (main === 'set' && !mainIdentityOf(data, a)) return false
    if (main === 'missing' && mainIdentityOf(data, a)) return false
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

// ---- 手机号字段（2026-12-27）：国家/省/市/运营商/套餐，UI 布局不变只加字段 ----
export const CARRIERS = ['移动', '联通', '电信', '广电', '其他']
export const PHONE_DEFAULTS = { country: '中国', dialCode: '+86', province: '', city: '',
  carrier: '', planName: '', monthlyFee: null, dataGB: null, voiceMinutes: null, renewDate: '' }
const numOrNull = v => (v === '' || v == null || Number.isNaN(Number(v))) ? null : Number(v)
export function normalizePhone(i) {
  return { ...PHONE_DEFAULTS, ...i,
    monthlyFee: numOrNull(i.monthlyFee), dataGB: numOrNull(i.dataGB), voiceMinutes: numOrNull(i.voiceMinutes) }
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
  { name: '驾照', photoCount: 2 }, { name: '学历', photoCount: 2 },
  { name: '毕业证', photoCount: 2 }, { name: '学位证', photoCount: 2 },
  { name: '户口本', photoCount: 2 }, { name: '银行卡照片', photoCount: 2 },
  { name: '其他', photoCount: 1 },
]
export const DOCUMENT_TYPES = DOCUMENT_TYPE_DEFAULTS.map(t => t.name)
export const clampPhotoCount = n => Math.min(10, Math.max(1, Math.round(Number(n) || 1)))
export function defaultPhotoCountForType(docType) {
  return DOCUMENT_TYPE_DEFAULTS.find(t => t.name === String(docType || '').trim())?.photoCount || 1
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
    add('国家/区号', [p.country, p.dialCode].filter(Boolean).join(' '))
    add('省市', [p.province, p.city].filter(Boolean).join(' '))
    add('运营商', p.carrier); add('套餐', p.planName)
    add('月费', p.monthlyFee != null ? p.monthlyFee + ' 元/月' : '')
    add('流量', p.dataGB != null ? p.dataGB + ' GB' : '')
    add('通话', p.voiceMinutes != null ? p.voiceMinutes + ' 分钟' : '')
    add('到期/续费', p.renewDate)
  } else if (i.type === 'bank') {
    const b = normalizeBank(i)
    add('银行', b.bank); add('开户行支行', b.branch); add('卡种', b.cardType)
    add('卡号', b.cardNumber ? formatCardNumber(b.cardNumber) : '')
    add('币种', b.currency); add('到期时间', b.expiryDate)
  } else if (i.type === 'wechat') {
    add('绑定手机号', i.boundPhone)
  } else if (i.type === 'email') {
    add('所属服务', i.service)
  } else if (i.type === 'payment') {
    add('类型', i.payType); add('国家/地区', i.region); add('币种', i.currency)
    add('尾号', i.tail ? '····' + i.tail : ''); add('平台', i.platform)
    const chain = data ? paymentChain(data, i.id) : null
    if (chain?.bank) add('出钱银行卡', bankLabel(chain.bank))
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
export function documentTypeOptions(data) {
  const saved = normalizeTaxonomies(data?.settings?.taxonomies).documentTypes
  if (Array.isArray(saved)) return saved
  const byName = new Map()
  for (const d of data?.documents || []) {
    const doc = normalizeDocument(d)
    if (!byName.has(doc.docType)) byName.set(doc.docType, { name: doc.docType, photoCount: doc.photoCount })
  }
  return [...byName.values()]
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
