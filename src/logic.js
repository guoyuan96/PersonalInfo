// 纯逻辑：统计对账、脱敏、筛选。Vue 界面与单元测试共用同一份，避免两处算法不一致。
export const CATEGORIES = ['互联网', 'AI', '邮箱', '系统', '其他']
// 产品系列（2026-12-27）：一个账号通用看三层——系列看全家桶、根账号看谁依赖谁、绑定看手机/微信/邮箱/卡
export const FAMILIES = ['谷歌系列', 'Meta系列', '苹果系列', '字节系列', '微软系列', '腾讯系列', '阿里系列', 'AI系列', '其他']
export const REGIONS = ['美国', '中国大陆', '中国香港', '中国澳门', '中国台湾', '日本', '其他']
const FAMILY_GUESS = [
  [/google|youtube|gmail|chrome|gemini|photos|谷歌|油管/i, '谷歌系列'],
  [/facebook|instagram|whatsapp|threads|meta|脸书/i, 'Meta系列'],
  [/apple|icloud|app store|苹果/i, '苹果系列'],
  [/抖音|tiktok|飞书|feishu|lark|字节/i, '字节系列'],
  [/microsoft|微软|outlook|onedrive|office/i, '微软系列'],
  [/微信|qq|腾讯|wechat/i, '腾讯系列'],
  [/支付宝|淘宝|阿里|alipay|taobao/i, '阿里系列'],
  [/chatgpt|claude|workbuddy|openai|anthropic/i, 'AI系列'],
]
export function guessFamily(name) {
  for (const [re, f] of FAMILY_GUESS) if (re.test(String(name || ''))) return f
  return '其他'
}
export function familyStats(data) {
  const total = data.accounts.length
  const names = [...FAMILIES, ...new Set(data.accounts.map(a => a.family).filter(f => f && !FAMILIES.includes(f)))]
  return names.map(name => { const count = data.accounts.filter(a => (a.family || '其他') === name).length
    return { name, count, pct: total ? Math.round(count / total * 100) : 0 } }).filter(s => s.count > 0)
}
export const IDENTITY_META = {
  phone: { label: '手机号', icon: '📱', chip: 'b' },
  wechat: { label: '微信', icon: '💬', chip: '' },
  email: { label: '邮箱', icon: '✉', chip: 'y' },
  bank: { label: '银行卡', icon: '💳', chip: 'r' },
  payment: { label: '支付工具', icon: '👛', chip: 'y' },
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
  const byCategory = CATEGORIES.map(c => ({ name: c, count: data.accounts.filter(a => a.category === c).length }))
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
    byPaymentRegion: paymentRegionStats(data) }
}
// 密码密文显示：固定10个圆点，不随真实长度变化、不泄露长度（用户2026-12-27定）
export const PASSWORD_MASK = '••••••••••'
export const maskPassword = has => has ? PASSWORD_MASK : '未设置'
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
    if (family !== '全部' && (a.family || '其他') !== family) return false
    if (region !== '全部' && (a.region || '') !== region) return false
    if (q && !(a.name.toLowerCase().includes(q) || String(a.username || '').toLowerCase().includes(q))) return false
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
  for (const i of d.identities || []) { if (i.type === 'phone') Object.assign(i, { ...PHONE_DEFAULTS, ...i }); if (i.type === 'payment') Object.assign(i, { ...PAYMENT_DEFAULTS, ...i }) }
  const typeOf = new Map((d.identities || []).map(i => [i.id, i.type]))
  for (const a of d.accounts || []) {
    if (a.dependsOnId === undefined) a.dependsOnId = null
    if (a.loginMethod === undefined) a.loginMethod = ''
    if (!a.family) a.family = guessFamily(a.name)
    if (a.region === undefined) a.region = ''
  }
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

// ---- 钱包/支付/银行卡关系层（2026-12-27）----
// 关系链：银行卡(出钱) -> 钱包/支付平台(Apple Pay/Google Pay/PayPal/Wise/八达通/USDT) -> 商家/App付款。
// 支付工具是 identity 新类型 payment，与手机/微信/邮箱/银行卡同表；bankId 记哪张卡出钱，
// 账号绑定 kinds 含 payment 记给哪个 App 付款。只记尾号/脱敏标识，绝不存完整卡号/私钥/助记词。
export const PAYMENT_TYPES = ['手机钱包', '支付平台', '加密货币', '交通卡', '银行转账', '其他']
export const PAYMENT_REGIONS = ['中国大陆', '中国香港', '中国澳门', '中国台湾', '美国', '韩国', '日本', '新加坡', '越南', '欧洲', '其他']
export const CURRENCIES = ['CNY', 'HKD', 'USD', 'KRW', 'JPY', 'SGD', 'VND', 'EUR', 'USDT', 'BTC', 'ETH', '其他']
export const PAYMENT_DEFAULTS = { payType: '支付平台', region: '', currency: '', tail: '', bankId: null, platform: '', note: '' }
export function paymentSummary(i) {
  if (!i || i.type !== 'payment') return ''
  return [i.payType, i.region, i.currency, i.tail ? '····' + i.tail : '', i.platform].filter(Boolean).join(' · ')
}
export function paymentRegionStats(data) {
  const pays = data.identities.filter(i => i.type === 'payment')
  const names = [...PAYMENT_REGIONS, ...new Set(pays.map(i => i.region).filter(r => r && !PAYMENT_REGIONS.includes(r)))]
  return names.map(name => ({ name, count: pays.filter(i => (i.region || '其他') === name).length })).filter(x => x.count > 0)
}
export function filterPayments(data, { region = '全部', payType = '全部' } = {}) {
  return data.identities.filter(i => i.type === 'payment'
    && (region === '全部' || (i.region || '其他') === region)
    && (payType === '全部' || i.payType === payType))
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
