// 加密保险库：scrypt 派生密钥 + AES-256-GCM 加密整库 JSON。
// 文件格式 vault.enc = JSON {v,salt,iv,tag,data}（base64）。无主密码无法解密；
// 明文只存在于主进程内存，绝不落盘明文、绝不进日志。银行卡完整卡号允许存（整库加密，用户2026-12-27定），CVV/CV2 不记录。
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
// 公司分类与账号地区（2026-12-27）：按公司分类并补充完善各公司主要产品清单，可自定义。
// family 字段名保留兼容旧数据，已有值不删改、界面映射显示。
const COMPANIES = ['Google', 'Meta', '字节', '苹果', '微软', '腾讯', '阿里', '马斯克', 'AI公司', '其他']
const FAMILIES = COMPANIES // 兼容旧引用
const REGIONS = ['美国', '中国大陆', '中国香港', '中国澳门', '中国台湾', '日本', '其他']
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
const guessCompany = name => { for (const [re, f] of COMPANY_GUESS) if (re.test(String(name || ''))) return f; return '其他' }
const guessFamily = guessCompany // 兼容旧引用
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
// 银行卡字段：卡号/联行号/银行/开户行支行/地址/电话/到期/卡种/币种；无 CVV 字段
const BANK_DEFAULTS = { bank: '', branch: '', cardType: '信用卡', cardNumber: '', last4: '',
  interbankNo: '', address: '', phone: '', expiryDate: '', currency: '' }
const digitsOnly = v => String(v ?? '').replace(/[\s-]/g, '')
function bankLabel(i) {
  const b = { ...BANK_DEFAULTS, ...i }
  return [b.bank, b.branch].filter(x => String(x || '').trim()).join(' · ') || b.label || '银行卡'
}
function normalizeBank(i) {
  const b = { ...BANK_DEFAULTS, ...i }
  b.cardNumber = digitsOnly(b.cardNumber)
  if (b.cardNumber) b.last4 = b.cardNumber.slice(-4)
  b.label = bankLabel(b)
  return b
}
// 自定义字段：账号与全部身份可新增字段名+值（扩展性，用户不知道字段是否说全）
function normalizeCustomFields(list) {
  if (!Array.isArray(list)) return []
  return list.filter(f => f && String(f.name || '').trim())
    .map(f => ({ name: String(f.name).trim().slice(0, 50), value: String(f.value ?? '').slice(0, 500) }))
    .slice(0, 50)
}
function validateCustomFields(e, errs, who) {
  if (e.customFields === undefined) return
  if (!Array.isArray(e.customFields) || e.customFields.length > 50) { errs.push('自定义字段不正确：' + who); return }
  for (const f of e.customFields)
    if (!f || !String(f.name || '').trim() || String(f.name).length > 50 || String(f.value ?? '').length > 500)
      errs.push('自定义字段名/值不正确：' + who)
}
// 支付工具拒绝秘密：完整卡号(13-19位)、私钥(64位hex/0x长hex)、助记词(12/24个英文词)、私钥字样（银行卡实体除外）
function looksLikeSecret(v) {
  const s = String(v ?? '').trim(); if (!s) return false
  if (/^\d{13,19}$/.test(s.replace(/[\s-]/g, ''))) return true
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(s) || /^0x[0-9a-fA-F]{40,}$/.test(s)) return true
  if (/私钥|助记词|private\s*key|mnemonic|seed\s*phrase/i.test(s)) return true
  const words = s.split(/\s+/); if ((words.length === 12 || words.length === 24) && words.every(w => /^[a-z]+$/.test(w))) return true
  return false
}
const DOCUMENT_TYPE_DEFAULTS = [
  { name: '身份证', photoCount: 2 }, { name: '护照', photoCount: 1 },
  { name: '驾照', photoCount: 2 }, { name: '学历', photoCount: 2 },
  { name: '毕业证', photoCount: 2 }, { name: '学位证', photoCount: 2 },
  { name: '户口本', photoCount: 2 }, { name: '银行卡照片', photoCount: 2 },
  { name: '其他', photoCount: 1 },
]
const DOCUMENT_TYPES = DOCUMENT_TYPE_DEFAULTS.map(t => t.name)
const clampPhotoCount = n => Math.min(10, Math.max(1, Math.round(Number(n) || 1)))
function defaultPhotoCountForType(docType) {
  return DOCUMENT_TYPE_DEFAULTS.find(t => t.name === String(docType || '').trim())?.photoCount || 1
}
function photoLabel(docType, index) {
  if (String(docType || '').trim() === '身份证') return index === 0 ? '正面' : index === 1 ? '反面' : '第' + (index + 1) + '张'
  return '第' + (index + 1) + '张'
}
const DOCUMENT_DEFAULTS = { docType: '身份证', photoCount: 2, holderName: '惠平平', holderPinyin: 'HuiPingping',
  docNumber: '', expiryDate: '', issuer: '', note: '', photos: [null, null] }
const PHOTO_MAX_BYTES = 12 * 1024 * 1024
const PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
function normalizeDocument(doc) {
  const d = { ...DOCUMENT_DEFAULTS, ...(doc || {}) }
  d.docType = String(d.docType || '其他').trim() || '其他'
  // 旧数据 photos={front,back} 迁移为数组[正面,反面]不丢；新数据按上传顺序数组保存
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
// 界面元数据：剥掉照片 base64，只留有没有/文件名/大小（照片只经 pi:get-photo 单张返回）
function stripDocumentPhotos(documents) {
  return (documents || []).map(doc => { const d = normalizeDocument(doc)
    return { ...d, photos: d.photos.map(p =>
      p ? { name: p.name || '', mime: p.mime || '', size: p.size || 0, has: true } : null) } })
}
// 保存合并：按顺序逐张合并；带 data 用新图、null 删图、只有元数据保留旧图；张数变少则多余旧图随之删除
function mergeDocumentPhotos(nextDocs, oldDocs) {
  const old = new Map((oldDocs || []).map(d => [d.id, normalizeDocument(d)]))
  return (nextDocs || []).map(doc => {
    const d = normalizeDocument(doc), o = old.get(d.id)
    const photos = d.photos.map((p, i) =>
      p?.data ? p : (p === null || p === undefined ? null : (o?.photos?.[i] || null)))
    return { ...d, photos }
  })
}
function migrateData(d) {
  if (!d || typeof d !== 'object') return d
  if (!Array.isArray(d.documents)) d.documents = []
  for (const doc of d.documents) Object.assign(doc, normalizeDocument(doc))
  d.settings = { lockMinutes: 240, photoDir: '', ...(d.settings || {}) }
  if (d.settings.lockMinutes === 5) d.settings.lockMinutes = 240 // 旧默认5分钟迁到4小时
  // 手机号字段迁移：旧号补默认国家中国+86，其余空/ null，数据不丢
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
    if (a.family === undefined || a.family === '') a.family = guessFamily(a.name)
    if (a.region === undefined) a.region = ''
    if (a.mainIdentityId === undefined) a.mainIdentityId = null
    a.customFields = normalizeCustomFields(a.customFields)
  }
  for (const b of d.bindings || []) {
    const kinds = Array.isArray(b.kinds) ? [...new Set(b.kinds.filter(k => RELATION_KINDS.includes(k)))] : []
    b.kinds = kinds.length ? kinds : defaultKinds(typeOf.get(b.identityId))
  }
  // 旧数据/脏数据主身份指向未绑定身份时清空引用（不删账号），界面提示补齐
  const pairSet = new Set((d.bindings || []).map(b => b.accountId + '|' + b.identityId))
  for (const a of d.accounts || []) if (a.mainIdentityId && !pairSet.has(a.id + '|' + a.mainIdentityId)) a.mainIdentityId = null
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
    // 分类可自定义（PRD 3）：不再限定固定枚举，只要求非空且不过长
    if (!(typeof a.category === 'string' && a.category.trim() && a.category.length <= 30)) errs.push('账号分类不正确：' + a.name)
    if (a.family != null && !(typeof a.family === 'string' && a.family.trim() && a.family.length <= 30))
      errs.push('账号公司不正确：' + a.name)
    if (a.region != null && !(typeof a.region === 'string' && a.region.length <= 30))
      errs.push('账号地区不正确：' + a.name)
    if (a.username != null && !(typeof a.username === 'string' && a.username.length <= 200)) errs.push('账号用户名过长：' + a.name)
    if (a.loginMethod != null && !(typeof a.loginMethod === 'string' && a.loginMethod.length <= 30)) errs.push('账号登录方式不正确：' + a.name)
    if (a.paymentMethod != null && !(typeof a.paymentMethod === 'string' && a.paymentMethod.length <= 50)) errs.push('账号支付方式不正确：' + a.name)
    if (a.note != null && !(typeof a.note === 'string' && a.note.length <= 1000)) errs.push('账号备注过长：' + a.name)
    validateCustomFields(a, errs, a.name || '账号')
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
    if (!i.id || !(typeof i.type === 'string' && i.type.trim() && i.type.length <= 30) || !String(i.label || '').trim()) errs.push('身份缺 id/类型/显示名')
    if (i.type === 'phone') {
      if (i.carrier && !CARRIERS.includes(i.carrier)) errs.push('手机号运营商不正确：' + i.label)
      for (const k of ['monthlyFee', 'dataGB', 'voiceMinutes'])
        if (i[k] != null && i[k] !== '' && !(Number.isFinite(Number(i[k])) && Number(i[k]) >= 0))
          errs.push('手机号套餐数值须为不小于0的数字：' + i.label)
      if (i.renewDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(i.renewDate)))
        errs.push('手机号套餐到期/续费日格式须为 YYYY-MM-DD：' + i.label)
    }
    if (i.type === 'bank') {
      // 完整卡号允许（整库加密）；只校验格式，错误消息不拼卡号，日志不写卡号。CVV 不记录。
      const num = digitsOnly(i.cardNumber)
      if (num && !/^\d{8,23}$/.test(num)) errs.push('银行卡卡号格式不正确（8-23位数字）：' + bankLabel(i))
      if (i.last4 && !/^\d{4}$/.test(String(i.last4))) errs.push('银行卡后四位必须是4位数字：' + bankLabel(i))
      if (i.interbankNo && !/^[0-9A-Za-z-]{4,20}$/.test(String(i.interbankNo).trim())) errs.push('联行号格式不正确：' + bankLabel(i))
      if (i.expiryDate && !/^\d{4}-\d{2}(-\d{2})?$/.test(String(i.expiryDate))) errs.push('银行卡到期时间格式须为 YYYY-MM：' + bankLabel(i))
      if (i.currency && String(i.currency).length > 10) errs.push('银行卡币种不正确：' + bankLabel(i))
      for (const k of ['bank','branch','address','phone']) if (i[k] && String(i[k]).length > 200) errs.push('银行卡字段过长：' + bankLabel(i))
    }
    if (i.type === 'payment') {
      if (i.payType && !(typeof i.payType === 'string' && i.payType.length <= 30)) errs.push('支付工具类型不正确：' + i.label)
      if (i.region && !(typeof i.region === 'string' && i.region.length <= 30)) errs.push('支付工具地区不正确：' + i.label)
      if (i.currency && !(typeof i.currency === 'string' && i.currency.length <= 10)) errs.push('支付工具币种不正确：' + i.label)
      if (i.tail && !/^\d{4}$/.test(String(i.tail))) errs.push('支付工具尾号只能是4位数字（只记后四位）：' + i.label)
      if (i.bankId != null && !bankIds.has(i.bankId)) errs.push('支付工具关联银行卡不存在：' + i.label)
      for (const [k, v] of Object.entries(i)) if (k !== 'customFields' && looksLikeSecret(v)) errs.push('禁止保存完整卡号/私钥/助记词，支付工具只记尾号和平台：' + i.label)
      for (const f of normalizeCustomFields(i.customFields)) if (looksLikeSecret(f.value)) errs.push('禁止保存完整卡号/私钥/助记词，支付工具只记尾号和平台：' + i.label)
    }
    validateCustomFields(i, errs, i.label || '身份')
    idIds.add(i.id)
  }
  if (d.documents !== undefined && !Array.isArray(d.documents)) errs.push('documents 不是数组')
  for (const doc of d.documents || []) {
    if (!doc.id || !String(doc.docType || '').trim()) errs.push('证件缺 id/类型')
    if (String(doc.docType || '').length > 30) errs.push('证件类型过长')
    for (const k of ['holderName','holderPinyin','docNumber','issuer']) 
      if (doc[k] && String(doc[k]).length > 100) errs.push('证件字段过长：' + doc.docType) // 不拼证件号进错误/日志
    if (doc.expiryDate && !/^\d{4}-\d{2}(-\d{2})?$/.test(String(doc.expiryDate)))
      errs.push('证件有效期格式须为 YYYY-MM-DD：' + doc.docType)
    if (doc.photoCount !== undefined && !(Number.isInteger(doc.photoCount) && doc.photoCount >= 1 && doc.photoCount <= 10))
      errs.push('证件照片张数须为1-10张：' + doc.docType)
    if (doc.photos !== undefined && !Array.isArray(doc.photos)) errs.push('证件照片须按顺序数组保存：' + doc.docType)
    if (Array.isArray(doc.photos) && doc.photos.length > 10) errs.push('证件照片最多10张：' + doc.docType)
    for (const p of Array.isArray(doc.photos) ? doc.photos : []) {
      if (!p) continue
      if (!PHOTO_MIMES.includes(p.mime)) errs.push('证件照片格式不支持（jpg/png/webp）：' + doc.docType)
      if (!p.data || typeof p.data !== 'string' || p.data.length > PHOTO_MAX_BYTES * 1.4)
        errs.push('证件照片过大（单张不超过12MB）：' + doc.docType)
    }
    validateCustomFields(doc, errs, doc.docType || '证件')
  }
  if (d.settings?.photoDir && String(d.settings.photoDir).length > 500) errs.push('照片默认目录过长')
  const pairSeen = new Set()
  for (const b of d.bindings) {
    if (!accIds.has(b.accountId) || !idIds.has(b.identityId)) errs.push('绑定引用了不存在的账号/身份')
    const pair = b.accountId + '|' + b.identityId
    if (pairSeen.has(pair)) errs.push('同一账号与身份重复绑定')
    pairSeen.add(pair)
    if (!Array.isArray(b.kinds) || !b.kinds.length || b.kinds.some(k => !RELATION_KINDS.includes(k)))
      errs.push('绑定关联类型不正确（须为登录/找回/付款/通知，至少一种）')
  }
  // 主身份（PRD 4.2）：mainIdentityId 必须是该账号已绑定的身份；未归属账号允许为空，由界面提示补齐
  const boundPairs = new Set(d.bindings.map(b => b.accountId + '|' + b.identityId))
  const boundIdentityIds = new Set(d.bindings.map(b => b.identityId))
  for (const a of d.accounts) {
    if (a.mainIdentityId == null || a.mainIdentityId === '') continue
    if (typeof a.mainIdentityId !== 'string' || !boundIdentityIds.has(a.mainIdentityId) || !idIds.has(a.mainIdentityId))
      errs.push('主身份不存在：' + a.name)
    else if (!boundPairs.has(a.id + '|' + a.mainIdentityId))
      errs.push('主身份必须是该账号已绑定的身份：' + a.name)
  }
  return errs
}
function emptyData() {
  return { accounts: [], identities: [], bindings: [], passwords: {}, documents: [],
    settings: { lockMinutes: 240, photoDir: '' } }
}
// 种子假数据（首次设置主密码时写入，全部可删；不是用户真实信息）
function seedData() {
  const d = emptyData()
  const id = (type, label, extra = {}) => { const o = { id: 'id-' + Math.random().toString(36).slice(2, 9), type, label, customFields: [], ...extra }; d.identities.push(o); return o.id }
  const phone1 = id('phone', '138****0000（主号）', { ...PHONE_DEFAULTS, carrier: '移动',
    planName: '示例套餐', monthlyFee: 39, dataGB: 400, voiceMinutes: 300 })
  const phone2 = id('phone', '139****1111', { ...PHONE_DEFAULTS })
  const wx = id('wechat', 'wx_***')
  const gmail = id('email', 'user***@gmail.com'), qq = id('email', 'user***@qq.com'), muse = id('email', 'muse邮箱')
  const hsbc = id('bank', '汇丰银行 · 示例支行', { bank: '汇丰银行', branch: '示例支行', cardType: '信用卡', cardNumber: '4111111111111111', last4: '1111', interbankNo: '000000000000', address: '示例地址', phone: '00000000', expiryDate: '2030-12', currency: 'HKD', customFields: [{ name: '账单日', value: '每月1日（示例）' }] })
  const za = id('bank', '众安银行 · 示例支行', { bank: '众安银行', branch: '示例支行', cardType: '储蓄卡', cardNumber: '6222000000005678', last4: '5678', interbankNo: '', address: '', phone: '', expiryDate: '', currency: 'HKD', customFields: [] })
  // 支付工具种子（假数据）：银行卡->钱包->App 付款链
  const applePay = id('payment', 'Apple Pay', { payType: '手机钱包', region: '中国香港', currency: 'HKD', tail: '1234', bankId: hsbc, platform: 'Apple 钱包', note: '示例：绑汇丰信用卡付钱' })
  const googlePay = id('payment', 'Google Pay', { payType: '手机钱包', region: '美国', currency: 'USD', tail: '1234', bankId: hsbc, platform: 'Google 钱包', note: '示例' })
  const paypal = id('payment', 'PayPal', { payType: '支付平台', region: '美国', currency: 'USD', tail: '', bankId: hsbc, platform: 'PayPal', note: '示例：绑卡充值/提现' })
  const wise = id('payment', 'Wise', { payType: '支付平台', region: '欧洲', currency: 'EUR', tail: '', bankId: null, platform: 'Wise', note: '示例：多币种账户' })
  const usdt = id('payment', 'USDT 泰达币', { payType: '加密货币', region: '其他', currency: 'USDT', tail: '', bankId: null, platform: '示例交易所', note: '示例：只记平台和币种' })
  const octopus = id('payment', '八达通 Octopus', { payType: '交通卡', region: '中国香港', currency: 'HKD', tail: '', bankId: null, platform: '八达通', note: '示例：香港交通卡' })
  // binds: [identityId, kinds]，kinds 可多选（69登录/70找回/71付款/72通知）；账号主身份默认取第一个绑定身份
  const acc = (name, category, username, binds, note = '示例数据，可删除', extra = {}) => {
    // 主身份优先取非银行卡/支付工具的第一个绑定身份（身份体系决定主身份，不把付款卡当主身份）
    let mainId = binds?.[0]?.[0] || null
    for (const [iid] of binds || []) {
      const idn = d.identities.find(x => x.id === iid)
      if (idn && !['bank', 'payment'].includes(idn.type)) { mainId = iid; break }
    }
    const a = { id: 'acc-' + Math.random().toString(36).slice(2, 9), name, category, username, note,
      dependsOnId: null, loginMethod: '', family: guessFamily(name), region: '', mainIdentityId: mainId,
      customFields: [], createdAt: new Date().toISOString(), ...extra }
    d.accounts.push(a)
    for (const [identityId, kinds] of binds) d.bindings.push({ accountId: a.id, identityId, kinds })
    return a
  }
  const google = acc('Google / Chrome', '互联网', 'user***@gmail.com',
    [[phone1, ['login', 'recovery']], [gmail, ['recovery', 'notify']]], '示例数据，可删除（根账号示例）',
    { loginMethod: '账号密码', family: 'Google' })
  const fb = acc('Facebook', '互联网', 'fb.user***',
    [[phone1, ['login', 'recovery']], [gmail, ['notify']]], '示例数据，可删除（根账号示例）', { loginMethod: '账号密码' })
  acc('Instagram', '互联网', 'ins.user***', [[gmail, ['notify']]], '示例：依赖 Facebook（Meta 账号中心）',
    { dependsOnId: fb.id, loginMethod: 'Facebook 登录', family: 'Meta' })
  acc('WhatsApp', '互联网', '138****0000', [[phone1, ['login', 'recovery']]], '示例：Meta 公司，手机号登录',
    { loginMethod: '手机号验证码', family: 'Meta' })
  acc('Threads', '互联网', 'ins.user***', [[gmail, ['notify']]], '示例：Meta 公司产品',
    { dependsOnId: fb.id, loginMethod: 'Facebook 登录', family: 'Meta' })
  acc('YouTube', '互联网', 'yt.user***', [[gmail, ['notify']]], '示例：依赖 Google 账号',
    { dependsOnId: google.id, loginMethod: 'Google 登录' })
  const appleCN = acc('Apple ID（中国大陆）', '系统', 'user***@icloud.com', [[phone1, ['login', 'recovery']]],
    '示例：苹果公司根账号（中国大陆区）', { loginMethod: '账号密码', family: '苹果', region: '中国大陆' })
  acc('iCloud（中国大陆）', '系统', 'user***@icloud.com', [[phone1, ['notify']]], '示例：依赖 Apple ID（中国大陆）',
    { dependsOnId: appleCN.id, loginMethod: 'Apple 登录', family: '苹果', region: '中国大陆' })
  const appleUS = acc('Apple ID（美国）', '系统', 'user***@icloud.com', [[gmail, ['recovery', 'notify']]],
    '示例：苹果公司根账号（美国区）', { loginMethod: '账号密码', family: '苹果', region: '美国' })
  acc('TikTok', '互联网', 'tt.user***', [[gmail, ['login', 'notify']]], '示例：字节公司（海外）',
    { loginMethod: '邮箱验证码', family: '字节', region: '美国' })
  const appStoreUS = acc('App Store（美国）', '系统', 'user***@icloud.com', [[hsbc, ['payment']]], '示例：苹果公司产品，依赖 Apple ID（美国）',
    { dependsOnId: appleUS.id, loginMethod: 'Apple 登录', family: '苹果', region: '美国' })
  acc('抖音', '互联网', '138****0000', [[phone1, ['login', 'recovery']], [wx, ['notify']]], '示例：字节公司产品',
    { loginMethod: '手机号验证码', family: '字节', region: '中国大陆' })
  acc('飞书', '互联网', '138****0000', [[phone1, ['login']]], '示例：字节公司产品',
    { loginMethod: '手机号验证码', family: '字节', region: '中国大陆' })
  acc('Chrome', '互联网', 'user***@gmail.com', [[gmail, ['notify']]], '示例：依赖 Google 账号',
    { dependsOnId: google.id, loginMethod: 'Google 登录', family: 'Google' })
  acc('Google Photos', '互联网', 'user***@gmail.com', [[gmail, ['notify']]], '示例：依赖 Google 账号',
    { dependsOnId: google.id, loginMethod: 'Google 登录', family: 'Google' })
  acc('微软 Microsoft', '系统', 'user***@outlook.com', [[gmail, ['recovery', 'notify']]], '示例数据，可删除', { loginMethod: '账号密码', family: '微软' })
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
  acc('X', '互联网', 'x.user***', [[gmail, ['notify']]], '示例：马斯克旗下产品', { loginMethod: '账号密码', family: '马斯克' })
  acc('特斯拉 Tesla', '其他', 'user***@gmail.com', [[phone1, ['login']]], '示例：马斯克旗下产品', { loginMethod: '账号密码', family: '马斯克' })
  acc('星链 Starlink', '其他', 'user***@gmail.com', [[gmail, ['notify']]], '示例：马斯克旗下产品', { loginMethod: '账号密码', family: '马斯克' })
  // 支付链示例：汇丰信用卡 -> Apple Pay -> App Store（美国）；汇丰 -> PayPal -> ChatGPT；Google Pay -> Google
  d.bindings.push({ accountId: appStoreUS.id, identityId: applePay, kinds: ['payment'] })
  d.bindings.push({ accountId: chatgptAcc.id, identityId: paypal, kinds: ['payment'] })
  d.bindings.push({ accountId: google.id, identityId: googlePay, kinds: ['payment'] })
  // 证件种子（假数据）：假证件图+假号码，熟悉后删除；姓名默认惠平平/HuiPingping
  d.documents.push({ id: 'doc-seed-1', docType: '身份证', holderName: '惠平平', holderPinyin: 'HuiPingping',
    docNumber: '000000000000000000', expiryDate: '2035-01-01', issuer: '示例发证机关', note: '示例证件，可删除',
    customFields: [{ name: '存放位置', value: '示例' }], photoCount: 2,
    photos: [{ name: '示例证件正面.png', mime: 'image/png', size: 2744, data: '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' }, null] })
  return d
}
module.exports = { encryptData, decryptData, writeVaultFile, readVaultFile, validateData, migrateData,
  emptyData, seedData, DOCUMENT_TYPES, DOCUMENT_TYPE_DEFAULTS, DOCUMENT_DEFAULTS, PHOTO_MAX_BYTES, PHOTO_MIMES,
  defaultPhotoCountForType, photoLabel, normalizeDocument, clampPhotoCount,
  normalizeDocument, stripDocumentPhotos, mergeDocumentPhotos, CATEGORIES, COMPANIES, FAMILIES, REGIONS, guessCompany, guessFamily, IDENTITY_TYPES, RELATION_KINDS, CARRIERS, PHONE_DEFAULTS, PAYMENT_TYPES, PAYMENT_REGIONS, PAYMENT_DEFAULTS, BANK_DEFAULTS, normalizeBank, bankLabel, normalizeCustomFields, looksLikeSecret, ENCRYPTION_INFO }
