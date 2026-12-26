// 加密保险库：scrypt 派生密钥 + AES-256-GCM 加密整库 JSON。
// 文件格式 vault.enc = JSON {v,salt,iv,tag,data}（base64）。无主密码无法解密；
// 明文只存在于主进程内存，绝不落盘、绝不进日志。银行卡完整卡号在校验层拒绝。
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

// 算法选择（2026-12-27）：scrypt 派生 + AES-256-GCM。不用 MD5——MD5 是哈希不是加密、
// 不可逆且早已被破解，存了也取不回明文。scrypt 抗 GPU/ASIC 暴力破解（吃内存），
// AES-256-GCM 自带认证标签，密文被改一位就解密失败。
// v2 参数：N=65536 r=8 p=1（约64MB内存/次派生），随机32字节盐，随机12字节IV，16字节认证标签。
// v1 旧库（N=16384、16字节盐）仍可解，解锁后下次保存自动升级为 v2。
const SCRYPT_V2 = { N: 65536, r: 8, p: 1 }
const SCRYPT_V1 = { N: 16384, r: 8, p: 1 }
const derive = (password, salt, params) => crypto.scryptSync(String(password), salt, 32,
  { ...params, maxmem: 256 * 1024 * 1024 })
const ENCRYPTION_INFO = 'scrypt(N=65536,r=8,p=1,随机32字节盐) 派生密钥 + AES-256-GCM(随机12字节IV,128位认证标签)'

function encryptData(data, password) {
  const salt = crypto.randomBytes(32), iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', derive(password, salt, SCRYPT_V2), iv)
  const enc = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()])
  return JSON.stringify({ v: 2, kdf: 'scrypt', ...SCRYPT_V2, salt: salt.toString('base64'),
    iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: enc.toString('base64') })
}
function decryptData(text, password) {
  const o = JSON.parse(text)
  if ((o.v !== 1 && o.v !== 2) || !o.salt || !o.iv || !o.tag || !o.data) throw new Error('备份/数据文件格式不正确')
  // 参数只认文件里记录的 N/r/p（限幅防恶意文件撑爆内存），v1 无记录用旧参数
  const params = o.v === 2
    ? { N: Math.min(Math.max(o.N | 0, 1024), 1048576), r: Math.min(Math.max(o.r | 0, 1), 32), p: Math.min(Math.max(o.p | 0, 1), 16) }
    : SCRYPT_V1
  const decipher = crypto.createDecipheriv('aes-256-gcm',
    derive(password, Buffer.from(o.salt, 'base64'), params), Buffer.from(o.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(o.tag, 'base64'))
  const dec = Buffer.concat([decipher.update(Buffer.from(o.data, 'base64')), decipher.final()])
  return JSON.parse(dec.toString('utf8'))
}
// 原子写：临时文件 + rename，权限 0600；写失败旧文件不动
function writeVaultFile(file, data, password) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, encryptData(data, password), { mode: 0o600 })
  fs.renameSync(tmp, file)
  try { fs.chmodSync(file, 0o600) } catch {}
}
function readVaultFile(file, password) { return decryptData(fs.readFileSync(file, 'utf8'), password) }

// ---- 数据校验（保存/导入前必过）----
const CATEGORIES = ['互联网', 'AI', '邮箱', '系统', '其他']
// 产品系列与账号地区（2026-12-27）：系列可自定义扩展，地区重点给苹果/iCloud 用、通用账号都可填
const FAMILIES = ['谷歌系列', 'Meta系列', '苹果系列', '字节系列', '微软系列', '腾讯系列', '阿里系列', 'AI系列', '其他']
const REGIONS = ['美国', '中国大陆', '中国香港', '中国澳门', '中国台湾', '日本', '其他']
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
const guessFamily = name => { for (const [re, f] of FAMILY_GUESS) if (re.test(String(name || ''))) return f; return '其他' }
const IDENTITY_TYPES = ['phone', 'wechat', 'email', 'bank', 'payment']
// 69-72 关联类型：登录方式/找回验证/付款方式/联系通知，同一身份对同一账号可多选
const RELATION_KINDS = ['login', 'recovery', 'payment', 'notify']
const defaultKinds = type => (type === 'bank' || type === 'payment') ? ['payment'] : ['login']
// 旧数据迁移（1-68 简单绑定 -> 69-74）：无 kinds 的旧绑定默认银行卡=付款方式、
// 手机/微信/邮箱=登录方式，用户可在编辑页改；账号补 dependsOnId/loginMethod。数据不丢。
const CARRIERS = ['移动', '联通', '电信', '广电', '其他']
const PHONE_DEFAULTS = { country: '中国', dialCode: '+86', province: '', city: '',
  carrier: '', planName: '', monthlyFee: null, dataGB: null, voiceMinutes: null, renewDate: '' }
// 钱包/支付层：支付工具 identity 类型 payment，bankId 记出钱银行卡；地区各国不同须分开记
const PAYMENT_TYPES = ['手机钱包', '支付平台', '加密货币', '交通卡', '银行转账', '其他']
const PAYMENT_REGIONS = ['中国大陆', '中国香港', '中国澳门', '中国台湾', '美国', '韩国', '日本', '新加坡', '越南', '欧洲', '其他']
const PAYMENT_DEFAULTS = { payType: '支付平台', region: '', currency: '', tail: '', bankId: null, platform: '', note: '' }
// 拒绝秘密：完整卡号(13-19位)、私钥(64位hex/0x长hex)、助记词(12/24个英文词)、私钥字样
function looksLikeSecret(v) {
  const s = String(v ?? '').trim(); if (!s) return false
  if (/^\d{13,19}$/.test(s.replace(/[\s-]/g, ''))) return true
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(s) || /^0x[0-9a-fA-F]{40,}$/.test(s)) return true
  if (/私钥|助记词|private\s*key|mnemonic|seed\s*phrase/i.test(s)) return true
  const words = s.split(/\s+/); if ((words.length === 12 || words.length === 24) && words.every(w => /^[a-z]+$/.test(w))) return true
  return false
}
function migrateData(d) {
  if (!d || typeof d !== 'object') return d
  // 手机号字段迁移：旧号补默认国家中国+86，其余空/ null，数据不丢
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
function validateData(d) {
  const errs = []
  if (!d || typeof d !== 'object') return ['数据不是对象']
  for (const k of ['accounts', 'identities', 'bindings']) if (!Array.isArray(d[k])) errs.push(k + ' 不是数组')
  if (errs.length) return errs
  const accIds = new Set(), idIds = new Set()
  for (const a of d.accounts) {
    if (!a.id || !String(a.name || '').trim()) errs.push('账号缺 id/名称')
    if (!CATEGORIES.includes(a.category)) errs.push('账号分类不正确：' + a.name)
    if (a.family != null && !(typeof a.family === 'string' && a.family.trim() && a.family.length <= 30))
      errs.push('账号系列不正确：' + a.name)
    if (a.region != null && !(typeof a.region === 'string' && a.region.length <= 30))
      errs.push('账号地区不正确：' + a.name)
    accIds.add(a.id)
  }
  // 73 根账号依赖：依赖目标须存在、不能依赖自己、不能循环依赖
  const byId = new Map(d.accounts.map(a => [a.id, a]))
  for (const a of d.accounts) {
    if (a.dependsOnId == null) continue
    if (a.dependsOnId === a.id) errs.push('账号不能依赖自己：' + a.name)
    else if (!byId.has(a.dependsOnId)) errs.push('依赖账号不存在：' + a.name)
    else {
      const seen = new Set([a.id]); let cur = byId.get(a.dependsOnId)
      while (cur) {
        if (seen.has(cur.id)) { errs.push('依赖关系成环：' + a.name); break }
        seen.add(cur.id); cur = cur.dependsOnId ? byId.get(cur.dependsOnId) : null
      }
    }
  }
  const bankIds = new Set(d.identities.filter(i => i.type === 'bank').map(i => i.id))
  for (const i of d.identities) {
    if (!i.id || !IDENTITY_TYPES.includes(i.type) || !String(i.label || '').trim()) errs.push('身份缺 id/类型/显示名')
    if (i.type === 'phone') {
      if (i.carrier && !CARRIERS.includes(i.carrier)) errs.push('手机号运营商不正确：' + i.label)
      for (const k of ['monthlyFee', 'dataGB', 'voiceMinutes'])
        if (i[k] != null && i[k] !== '' && !(Number.isFinite(Number(i[k])) && Number(i[k]) >= 0))
          errs.push('手机号套餐数值须为不小于0的数字：' + i.label)
      if (i.renewDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(i.renewDate)))
        errs.push('手机号套餐到期/续费日格式须为 YYYY-MM-DD：' + i.label)
    }
    if (i.type === 'bank') {
      if (!/^\d{4}$/.test(String(i.last4 || ''))) errs.push('银行卡后四位必须是4位数字')
      // 拒绝完整卡号：任何字段出现 13-19 位连续数字即拒绝
      for (const v of Object.values(i)) if (/^\d{13,19}$/.test(String(v).replace(/[\s-]/g, ''))) errs.push('禁止保存完整卡号，只存后四位')
    }
    if (i.type === 'payment') {
      if (i.payType && !(typeof i.payType === 'string' && i.payType.length <= 30)) errs.push('支付工具类型不正确：' + i.label)
      if (i.region && !(typeof i.region === 'string' && i.region.length <= 30)) errs.push('支付工具地区不正确：' + i.label)
      if (i.currency && !(typeof i.currency === 'string' && i.currency.length <= 10)) errs.push('支付工具币种不正确：' + i.label)
      if (i.tail && !/^\d{4}$/.test(String(i.tail))) errs.push('支付工具尾号只能是4位数字（只记后四位）：' + i.label)
      if (i.bankId != null && !bankIds.has(i.bankId)) errs.push('支付工具关联银行卡不存在：' + i.label)
      for (const v of Object.values(i)) if (looksLikeSecret(v)) errs.push('禁止保存完整卡号/私钥/助记词，支付工具只记尾号和平台：' + i.label)
    }
    idIds.add(i.id)
  }
  const pairSeen = new Set()
  for (const b of d.bindings) {
    if (!accIds.has(b.accountId) || !idIds.has(b.identityId)) errs.push('绑定引用了不存在的账号/身份')
    const pair = b.accountId + '|' + b.identityId
    if (pairSeen.has(pair)) errs.push('同一账号与身份重复绑定')
    pairSeen.add(pair)
    if (!Array.isArray(b.kinds) || !b.kinds.length || b.kinds.some(k => !RELATION_KINDS.includes(k)))
      errs.push('绑定关联类型不正确（须为登录/找回/付款/通知，至少一种）')
  }
  return errs
}
function emptyData() {
  return { accounts: [], identities: [], bindings: [], passwords: {}, settings: { lockMinutes: 5 } }
}
// 种子假数据（首次设置主密码时写入，全部可删；不是用户真实信息）
function seedData() {
  const d = emptyData()
  const id = (type, label, extra = {}) => { const o = { id: 'id-' + Math.random().toString(36).slice(2, 9), type, label, ...extra }; d.identities.push(o); return o.id }
  const phone1 = id('phone', '138****0000（主号）', { ...PHONE_DEFAULTS, carrier: '移动',
    planName: '示例套餐', monthlyFee: 39, dataGB: 400, voiceMinutes: 300 })
  const phone2 = id('phone', '139****1111', { ...PHONE_DEFAULTS })
  const wx = id('wechat', 'wx_***')
  const gmail = id('email', 'user***@gmail.com'), qq = id('email', 'user***@qq.com'), muse = id('email', 'muse邮箱')
  const hsbc = id('bank', '汇丰信用卡 ····1234', { bank: '汇丰银行', cardType: '信用卡', last4: '1234' })
  const za = id('bank', '众安储蓄卡 ····5678', { bank: '众安银行', cardType: '储蓄卡', last4: '5678' })
  // 支付工具种子（假数据）：银行卡->钱包->App 付款链
  const applePay = id('payment', 'Apple Pay', { payType: '手机钱包', region: '中国香港', currency: 'HKD', tail: '1234', bankId: hsbc, platform: 'Apple 钱包', note: '示例：绑汇丰信用卡付钱' })
  const googlePay = id('payment', 'Google Pay', { payType: '手机钱包', region: '美国', currency: 'USD', tail: '1234', bankId: hsbc, platform: 'Google 钱包', note: '示例' })
  const paypal = id('payment', 'PayPal', { payType: '支付平台', region: '美国', currency: 'USD', tail: '', bankId: hsbc, platform: 'PayPal', note: '示例：绑卡充值/提现' })
  const wise = id('payment', 'Wise', { payType: '支付平台', region: '欧洲', currency: 'EUR', tail: '', bankId: null, platform: 'Wise', note: '示例：多币种账户' })
  const usdt = id('payment', 'USDT 泰达币', { payType: '加密货币', region: '其他', currency: 'USDT', tail: '', bankId: null, platform: '示例交易所', note: '示例：只记平台和币种' })
  const octopus = id('payment', '八达通 Octopus', { payType: '交通卡', region: '中国香港', currency: 'HKD', tail: '', bankId: null, platform: '八达通', note: '示例：香港交通卡' })
  // binds: [identityId, kinds]，kinds 可多选（69登录/70找回/71付款/72通知）
  const acc = (name, category, username, binds, note = '示例数据，可删除', extra = {}) => {
    const a = { id: 'acc-' + Math.random().toString(36).slice(2, 9), name, category, username, note,
      dependsOnId: null, loginMethod: '', family: guessFamily(name), region: '', createdAt: new Date().toISOString(), ...extra }
    d.accounts.push(a)
    for (const [identityId, kinds] of binds) d.bindings.push({ accountId: a.id, identityId, kinds })
    return a
  }
  const google = acc('Google / Chrome', '互联网', 'user***@gmail.com',
    [[phone1, ['login', 'recovery']], [gmail, ['recovery', 'notify']]], '示例数据，可删除（根账号示例）',
    { loginMethod: '账号密码', family: '谷歌系列' })
  const fb = acc('Facebook', '互联网', 'fb.user***',
    [[phone1, ['login', 'recovery']], [gmail, ['notify']]], '示例数据，可删除（根账号示例）', { loginMethod: '账号密码' })
  acc('Instagram', '互联网', 'ins.user***', [[gmail, ['notify']]], '示例：依赖 Facebook（Meta 账号中心）',
    { dependsOnId: fb.id, loginMethod: 'Facebook 登录', family: 'Meta系列' })
  acc('WhatsApp', '互联网', '138****0000', [[phone1, ['login', 'recovery']]], '示例：Meta系列，手机号登录',
    { loginMethod: '手机号验证码', family: 'Meta系列' })
  acc('Threads', '互联网', 'ins.user***', [[gmail, ['notify']]], '示例：依赖 Instagram',
    { loginMethod: 'Facebook 登录', family: 'Meta系列' })
  acc('YouTube', '互联网', 'yt.user***', [[gmail, ['notify']]], '示例：依赖 Google 账号',
    { dependsOnId: google.id, loginMethod: 'Google 登录' })
  const appleCN = acc('Apple ID（中国大陆）', '系统', 'user***@icloud.com', [[phone1, ['login', 'recovery']]],
    '示例：苹果系列根账号（中国大陆区）', { loginMethod: '账号密码', family: '苹果系列', region: '中国大陆' })
  acc('iCloud（中国大陆）', '系统', 'user***@icloud.com', [[phone1, ['notify']]], '示例：依赖 Apple ID（中国大陆）',
    { dependsOnId: appleCN.id, loginMethod: 'Apple 登录', family: '苹果系列', region: '中国大陆' })
  const appleUS = acc('Apple ID（美国）', '系统', 'user***@icloud.com', [[gmail, ['recovery', 'notify']]],
    '示例：苹果系列根账号（美国区）', { loginMethod: '账号密码', family: '苹果系列', region: '美国' })
  const appStoreUS = acc('App Store（美国）', '系统', 'user***@icloud.com', [[hsbc, ['payment']]], '示例：依赖 Apple ID（美国）',
    { dependsOnId: appleUS.id, loginMethod: 'Apple 登录', family: '苹果系列', region: '美国' })
  acc('抖音', '互联网', '138****0000', [[phone1, ['login', 'recovery']], [wx, ['notify']]], '示例：字节系列',
    { loginMethod: '手机号验证码', family: '字节系列', region: '中国大陆' })
  acc('TikTok', '互联网', 'tt.user***', [[gmail, ['login', 'notify']]], '示例：字节系列（海外）',
    { loginMethod: '邮箱验证码', family: '字节系列', region: '美国' })
  acc('飞书', '互联网', '138****0000', [[phone1, ['login']]], '示例：字节系列',
    { loginMethod: '手机号验证码', family: '字节系列', region: '中国大陆' })
  acc('Chrome', '互联网', 'user***@gmail.com', [[gmail, ['notify']]], '示例：依赖 Google 账号',
    { dependsOnId: google.id, loginMethod: 'Google 登录', family: '谷歌系列' })
  acc('Google Photos', '互联网', 'user***@gmail.com', [[gmail, ['notify']]], '示例：依赖 Google 账号',
    { dependsOnId: google.id, loginMethod: 'Google 登录', family: '谷歌系列' })
  acc('微软 Microsoft', '系统', 'user***@outlook.com', [[gmail, ['recovery', 'notify']]], '示例数据，可删除', { loginMethod: '账号密码', family: '微软系列' })
  const chatgptAcc = acc('ChatGPT', 'AI', 'user***@gmail.com',
    [[phone1, ['login', 'recovery']], [wx, ['notify']], [gmail, ['login', 'notify']], [hsbc, ['payment']]],
    'Plus 订阅，月付（示例）', { loginMethod: '账号密码' })
  acc('Claude', 'AI', 'user***@gmail.com', [[gmail, ['login', 'notify']]], '示例数据，可删除', { loginMethod: '邮箱验证码' })
  acc('Gemini', 'AI', 'user***@gmail.com', [[gmail, ['notify']]], '示例：依赖 Google 账号',
    { dependsOnId: google.id, loginMethod: 'Google 登录' })
  acc('WorkBuddy', 'AI', 'wb.user***', [[wx, ['login']]], '示例数据，可删除', { loginMethod: '微信扫码' })
  acc('Gmail 邮箱1', '邮箱', 'user***@gmail.com', [[phone1, ['recovery']]], '示例数据，可删除', { loginMethod: '账号密码' })
  acc('QQ邮箱', '邮箱', 'user***@qq.com', [[qq, ['login']]], '示例数据，可删除', { loginMethod: '账号密码' })
  acc('Muse邮箱', '邮箱', 'muse邮箱', [[muse, ['login']]], '示例数据，可删除', { loginMethod: '账号密码' })
  acc('支付宝', '其他', '138****0000', [[phone1, ['login', 'recovery']], [za, ['payment']]], '示例数据，可删除', { loginMethod: '手机号验证码' })
  // 支付链示例：汇丰信用卡 -> Apple Pay -> App Store；汇丰 -> PayPal -> ChatGPT；Google Pay -> Google
  d.bindings.push({ accountId: appStoreUS.id, identityId: applePay, kinds: ['payment'] })
  d.bindings.push({ accountId: chatgptAcc.id, identityId: paypal, kinds: ['payment'] })
  d.bindings.push({ accountId: google.id, identityId: googlePay, kinds: ['payment'] })
  return d
}
module.exports = { encryptData, decryptData, writeVaultFile, readVaultFile, validateData, migrateData,
  emptyData, seedData, CATEGORIES, FAMILIES, REGIONS, guessFamily, IDENTITY_TYPES, RELATION_KINDS, CARRIERS, PHONE_DEFAULTS, PAYMENT_TYPES, PAYMENT_REGIONS, PAYMENT_DEFAULTS, looksLikeSecret, ENCRYPTION_INFO }
