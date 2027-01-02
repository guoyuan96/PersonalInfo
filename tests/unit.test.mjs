import test from 'node:test'
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { stats, filterAccounts, accountsOfIdentity, bindingsOf, compareVersion, maskPassword, monthlyCipher, cipherPool, revealValid, grantReveal, REVEAL_VALID_MS, DEFAULT_LOCK_MINUTES, normalizeCustomFields, filterBanks, bankLabel, formatCardNumber, IDENTITY_FILTERS, filterIdentities, identityDetailLines, clearSeedData, emptyAppData } from '../src/logic.js'
const vault = createRequire(import.meta.url)('../vault.cjs')

test('加密往返：正确主密码可解，错误主密码抛错，密文不含明文', () => {
  const d = vault.seedData(); d.passwords = { x: 'secret-pw-123' }
  const enc = vault.encryptData(d, 'master-123')
  assert.ok(!enc.includes('secret-pw-123') && !enc.includes('ChatGPT'))
  assert.deepEqual(vault.decryptData(enc, 'master-123').accounts.length, d.accounts.length)
  assert.throws(() => vault.decryptData(enc, 'wrong-password'))
})
test('种子数据校验通过且统计对账', () => {
  const d = vault.seedData()
  assert.deepEqual(vault.validateData(d), [])
  const s = stats(d)
  assert.equal(s.byCategory.reduce((n, c) => n + c.count, 0), s.total)
  assert.ok(s.bound + 0 <= s.total && s.unbound <= s.total)
  assert.equal(s.identityCounts.reduce((n, c) => n + c.count, 0), d.identities.length)
})
test('2对1：ChatGPT 同时绑手机号+微信；手机1对多', () => {
  const d = vault.seedData()
  const chatgpt = d.accounts.find(a => a.name === 'ChatGPT')
  const types = bindingsOf(d, chatgpt.id).map(i => i.type)
  assert.ok(types.includes('phone') && types.includes('wechat') && types.includes('email') && types.includes('bank'))
  const phone = d.identities.find(i => i.type === 'phone')
  assert.ok(accountsOfIdentity(d, phone.id).length >= 3)
})
test('银行卡完整卡号可存（整库加密），字段齐全，格式错误拒绝，CVV无字段', () => {
  const d = vault.seedData()
  const hsbc = d.identities.find(i => i.type === 'bank' && i.bank === '汇丰银行')
  assert.equal(hsbc.cardNumber, '4111111111111111')
  for (const k of ['branch','interbankNo','address','phone','expiryDate','currency','cardType'])
    assert.ok(k in hsbc, k)
  assert.ok(!('cvv' in hsbc) && !('cv2' in hsbc))
  assert.equal(bankLabel(hsbc), '汇丰银行 · 示例支行') // 列表主显银行+支行，不含卡号
  assert.ok(!bankLabel(hsbc).includes('4111'))
  assert.equal(formatCardNumber(hsbc.cardNumber), '4111 1111 1111 1111')
  assert.deepEqual(vault.validateData(d), [])
  const enc = vault.encryptData(d, 'master-123')
  assert.ok(!enc.includes('4111111111111111')) // 落盘密文不含卡号
  const bad = JSON.parse(JSON.stringify(d))
  bad.identities.find(i => i.id === hsbc.id).cardNumber = '123'
  assert.ok(vault.validateData(bad).some(e => e.includes('卡号格式')))
  assert.ok(!vault.validateData(bad).join().includes('4111')) // 错误消息不拼卡号，日志不写卡号
  const bad2 = JSON.parse(JSON.stringify(d))
  bad2.identities.find(i => i.id === hsbc.id).expiryDate = '2030/12'
  assert.ok(vault.validateData(bad2).some(e => e.includes('到期时间')))
  // 搜索银行卡：银行/支行/卡号/自定义字段都能查
  assert.equal(filterBanks(d, '示例支行').length, 2)
  assert.equal(filterBanks(d, '411111').length, 1)
  assert.equal(filterBanks(d, '账单日').length, 1)
})
test('绑定引用不存在的账号被拒绝', () => {
  const d = vault.seedData()
  d.bindings.push({ accountId: 'nope', identityId: d.identities[0].id })
  assert.ok(vault.validateData(d).length > 0)
})
test('搜索/分类/待补筛选，用户名完整不脱敏', () => {
  const d = vault.seedData()
  assert.equal(filterAccounts(d, { query: 'chatgpt' }).length, 1)
  assert.ok(filterAccounts(d, { category: 'AI' }).every(a => a.category === 'AI'))
  const g = d.accounts.find(a => a.name === 'Google / Chrome')
  assert.equal(g.username, 'user***@gmail.com') // 种子本身是示例值，界面原样完整显示不二次脱敏
  assert.equal(filterAccounts(d, { query: g.username }).length >= 1, true)
})
test('版本比较', () => {
  assert.ok(compareVersion('v1.1.0', '1.0.0') > 0)
  assert.equal(compareVersion('1.0.0', 'v1.0.0'), 0)
})
test('空数据统计为0不报错', () => {
  const s = stats(vault.emptyData())
  assert.equal(s.total, 0); assert.equal(s.coverage, 0)
})

import { migrateData, kindsOf, relationsByKind, rootAccounts, dependencyChain, wouldCycle } from '../src/logic.js'
test('69-72 关联类型：同一身份可多类型，详情分组', () => {
  const d = vault.seedData()
  const chatgpt = d.accounts.find(a => a.name === 'ChatGPT')
  const phone = d.identities.find(i => i.type === 'phone')
  assert.deepEqual(kindsOf(d, chatgpt.id, phone.id), ['login', 'recovery'])
  const groups = relationsByKind(d, chatgpt.id)
  assert.ok(groups.find(g => g.kind === 'payment').identities.some(i => i.type === 'bank'))
  assert.ok(groups.find(g => g.kind === 'notify').identities.length >= 2)
  assert.deepEqual(vault.validateData(d), [])
})
test('旧数据迁移：无 kinds 默认银行卡/支付工具=付款、其余=登录，数据不丢', () => {
  const old = vault.seedData()
  for (const b of old.bindings) delete b.kinds
  for (const a of old.accounts) { delete a.dependsOnId; delete a.loginMethod }
  const nAcc = old.accounts.length, nBind = old.bindings.length
  const d = vault.migrateData(JSON.parse(JSON.stringify(old)))
  assert.equal(d.accounts.length, nAcc); assert.equal(d.bindings.length, nBind)
  const typeOf = new Map(d.identities.map(i => [i.id, i.type]))
  for (const b of d.bindings)
    assert.deepEqual(b.kinds, ['bank','payment'].includes(typeOf.get(b.identityId)) ? ['payment'] : ['login'])
  assert.deepEqual(vault.validateData(d), [])
  assert.deepEqual(migrateData(JSON.parse(JSON.stringify(old))).bindings.map(b => b.kinds),
    d.bindings.map(b => b.kinds))
})
test('73 根账号：依赖链、根账号统计、循环依赖拒绝', () => {
  const d = vault.seedData()
  const yt = d.accounts.find(a => a.name === 'YouTube')
  const google = d.accounts.find(a => a.name === 'Google / Chrome')
  assert.deepEqual(dependencyChain(d, yt.id).map(a => a.name), ['YouTube', 'Google / Chrome'])
  const roots = rootAccounts(d)
  assert.ok(roots.some(r => r.account.id === google.id && r.dependents.length >= 2))
  assert.equal(stats(d).rootCount, roots.length)
  assert.ok(wouldCycle(d, google.id, yt.id))
  assert.ok(wouldCycle(d, google.id, google.id))
  const bad = JSON.parse(JSON.stringify(d))
  bad.accounts.find(a => a.id === google.id).dependsOnId = yt.id
  assert.ok(vault.validateData(bad).some(e => e.includes('成环')))
  const bad2 = JSON.parse(JSON.stringify(d))
  bad2.bindings[0].kinds = ['bogus']
  assert.ok(vault.validateData(bad2).some(e => e.includes('关联类型')))
})

test('密码密文每月更新6位：同月稳定、跨月变化、取自个人信息池；无密码未设置', () => {
  const d = vault.seedData()
  const jan = monthlyCipher(d, 'acc-1', new Date(2027, 0, 15))
  assert.equal(jan.length, 6); assert.match(jan, /^[A-Za-z0-9]{6}$/)
  assert.equal(monthlyCipher(d, 'acc-1', new Date(2027, 0, 28)), jan) // 同月稳定
  assert.notEqual(monthlyCipher(d, 'acc-1', new Date(2027, 1, 1)), jan) // 跨月更新
  const pool = cipherPool(d)
  for (const ch of jan) assert.ok(pool.includes(ch)) // 每位都从个人信息池随机读
  assert.ok(pool.includes('HuiPingping'))
  const bare = { documents: [] } // 无证件时名字拼音+随机兜底
  assert.equal(monthlyCipher(bare, 'x', new Date(2027, 0, 1)).length, 6)
  assert.equal(maskPassword(true, jan), jan)
  assert.equal(maskPassword(false, jan), '未设置')
})
test('查看明文免验1小时与默认4小时自动锁定', () => {
  const now = 1_700_000_000_000, until = grantReveal(now)
  assert.equal(until - now, REVEAL_VALID_MS); assert.equal(REVEAL_VALID_MS, 3600000)
  assert.equal(revealValid(until, now + 59 * 60000), true)
  assert.equal(revealValid(until, now + 61 * 60000), false) // 过期重新验证
  assert.equal(DEFAULT_LOCK_MINUTES, 240)
  const d = vault.seedData(); assert.equal(d.settings.lockMinutes, 240)
  const old = vault.seedData(); old.settings.lockMinutes = 5
  assert.equal(vault.migrateData(old).settings.lockMinutes, 240) // 旧默认迁4小时
  const chosen = vault.seedData(); chosen.settings.lockMinutes = 60
  assert.equal(vault.migrateData(chosen).settings.lockMinutes, 60) // 用户自选保留
})
test('加密v2参数：scrypt N=65536随机盐IV，篡改密文解密失败，v1旧库兼容', () => {
  const crypto = createRequire(import.meta.url)('crypto')
  const d = vault.seedData(); d.passwords = { x: 'pw-abcdef' }
  const enc = vault.encryptData(d, 'master-123')
  const o = JSON.parse(enc)
  assert.equal(o.v, 2); assert.equal(o.kdf, 'scrypt'); assert.equal(o.N, 65536)
  assert.equal(Buffer.from(o.salt, 'base64').length, 32)
  assert.equal(Buffer.from(o.iv, 'base64').length, 12)
  assert.equal(Buffer.from(o.tag, 'base64').length, 16)
  assert.notEqual(JSON.parse(vault.encryptData(d, 'master-123')).salt, o.salt) // 每次随机盐
  const tampered = { ...o, data: Buffer.from('tampered-ciphertext').toString('base64') }
  assert.throws(() => vault.decryptData(JSON.stringify(tampered), 'master-123'))
  // 手工构造 v1 旧格式（N=16384、16字节盐）仍可解
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12)
  const key = crypto.scryptSync('master-123', salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([c.update(JSON.stringify(d), 'utf8'), c.final()])
  const v1 = JSON.stringify({ v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'),
    tag: c.getAuthTag().toString('base64'), data: body.toString('base64') })
  assert.equal(vault.decryptData(v1, 'master-123').passwords.x, 'pw-abcdef')
  assert.ok(vault.ENCRYPTION_INFO.includes('AES-256-GCM'))
})

import { phoneMonthlyTotal, phoneSummary, normalizePhone, PHONE_STATUSES, docRefLabel } from '../src/logic.js'
test('手机号字段：旧数据迁移默认中国+86、其余空，数据不丢', () => {
  const old = vault.seedData()
  for (const i of old.identities) if (i.type === 'phone')
    for (const k of ['country','dialCode','province','city','carrier','planName','monthlyFee','dataGB','voiceMinutes','renewDate']) delete i[k]
  const n = old.identities.length
  const d = vault.migrateData(JSON.parse(JSON.stringify(old)))
  assert.equal(d.identities.length, n)
  for (const i of d.identities.filter(x => x.type === 'phone')) {
    assert.equal(i.country, '中国'); assert.equal(i.dialCode, '+86')
    assert.equal(i.province, ''); assert.equal(i.monthlyFee, null); assert.equal(i.renewDate, '')
  }
  assert.deepEqual(vault.validateData(d), [])
  assert.deepEqual(migrateData(JSON.parse(JSON.stringify(old))).identities.filter(x => x.type === 'phone')
    .map(x => x.country), ['中国', '中国'])
})
test('第1步 手机号：号码/运营商/归属地/套餐/月费/续费日/状态/实名证件指向证件页', async () => {
  const { searchBasicInfo } = await import('../src/logic.js')
  const d = vault.seedData()
  const p = d.identities.find(i => i.type === 'phone')
  assert.equal(normalizePhone(p).status, '在用') // 旧手机号缺状态默认在用
  assert.deepEqual(PHONE_STATUSES, ['在用', '停机', '欠费', '销号'])
  d.identities.push({ id: 'p9', type: 'phone', label: '13800138000', carrier: '移动', province: '广东', city: '深圳',
    planName: '5G套餐', monthlyFee: 59, renewDate: '2027-02-01', status: '停机', docId: 'doc-seed-1', customFields: [] })
  const p9 = d.identities.at(-1)
  const lines = Object.fromEntries(identityDetailLines(d, p9))
  assert.equal(lines['运营商'], '移动'); assert.equal(lines['归属地'], '广东 深圳')
  assert.equal(lines['套餐'], '5G套餐'); assert.equal(lines['月费'], '59 元/月')
  assert.equal(lines['续费日'], '2027-02-01'); assert.equal(lines['状态'], '停机')
  assert.ok(lines['实名证件'].includes('身份证') && lines['实名证件'].includes('尾号 0000'))
  assert.equal(docRefLabel(null), '未关联')
  assert.equal(Object.fromEntries(identityDetailLines(d, p))['实名证件'], '未关联')
  assert.equal(Object.fromEntries(identityDetailLines(d, { ...p9, docId: 'doc-gone' }))['实名证件'], '证件已删除')
  assert.ok(searchBasicInfo(d, '13800138000').some(x => x.id === 'p9')) // 号码可搜
  assert.ok(searchBasicInfo(d, '停机').some(x => x.id === 'p9')) // 状态可搜
  assert.ok(searchBasicInfo(d, '惠平平').some(x => x.id === 'p9')) // 实名证件人可搜
  assert.deepEqual(vault.validateData(d), [])
  const old = JSON.parse(JSON.stringify(d)); const oldP = old.identities.find(i => i.id === 'p9')
  delete oldP.status; delete oldP.docId
  const op = normalizePhone(oldP); assert.equal(op.status, '在用'); assert.equal(op.docId, null) // 旧数据不丢、缺省补齐
  const fs = await import('node:fs')
  const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  for (const m of ['phone-form', 'openPhoneForm', 'savePhoneForm', 'addBtnLabel', 'data-tabs', '保存手机号', '实名证件', '归属地', '续费日', 'PHONE_STATUSES', 'docRefLabel'])
    assert.ok(app.includes(m), m)
})

test('手机号套餐：月费合计只算填了的，摘要含39元/400GB/300分钟', () => {
  const d = vault.seedData()
  assert.equal(phoneMonthlyTotal(d), 39)
  assert.equal(stats(d).phoneMonthlyFee, 39); assert.equal(stats(d).phoneCount, 2)
  const p1 = d.identities.find(i => i.type === 'phone' && i.monthlyFee === 39)
  const s = phoneSummary(p1)
  assert.ok(s.includes('中国 +86') && s.includes('39元/月') && s.includes('400GB流量') && s.includes('300分钟通话'))
  d.identities.push({ id: 'p3', type: 'phone', label: 'x', ...normalizePhone({ monthlyFee: 59, province: '广东', city: '深圳', carrier: '电信', renewDate: '2027-01-01' }) })
  assert.equal(phoneMonthlyTotal(d), 98)
  assert.ok(phoneSummary(d.identities.at(-1)).includes('广东深圳'))
  assert.deepEqual(vault.validateData(d), [])
  const bad = JSON.parse(JSON.stringify(d))
  bad.identities.find(i => i.id === 'p3').monthlyFee = -1
  assert.ok(vault.validateData(bad).some(e => e.includes('套餐数值')))
  const bad2 = JSON.parse(JSON.stringify(d))
  bad2.identities.find(i => i.id === 'p3').carrier = '未知运营商'
  assert.ok(vault.validateData(bad2).some(e => e.includes('运营商')))
})

import { COMPANIES, COMPANY_PRODUCTS, REGIONS, guessCompany, companyOf, familyStats } from '../src/logic.js'
test('公司分类：种子按公司归类、公司统计对账、按公司/地区筛选', () => {
  const d = vault.seedData()
  const fam = n => d.accounts.find(a => a.name === n).family
  assert.equal(fam('YouTube'), 'Google'); assert.equal(fam('Gemini'), 'Google')
  assert.equal(fam('Facebook'), 'Meta'); assert.equal(fam('Instagram'), 'Meta'); assert.equal(fam('WhatsApp'), 'Meta')
  assert.equal(fam('TikTok'), '字节')
  assert.equal(fam('Threads'), 'Meta'); assert.equal(fam('抖音'), '字节'); assert.equal(fam('飞书'), '字节')
  assert.equal(fam('App Store（美国）'), '苹果')
  assert.equal(fam('X'), '马斯克'); assert.equal(fam('特斯拉 Tesla'), '马斯克'); assert.equal(fam('星链 Starlink'), '马斯克')
  assert.equal(fam('ChatGPT'), 'AI公司'); assert.equal(fam('微软 Microsoft'), '微软')
  assert.equal(guessCompany('Google Photos'), 'Google'); assert.equal(guessCompany('未知产品'), '其他')
  assert.equal(guessCompany('Threads'), 'Meta'); assert.equal(guessCompany('飞书'), '字节')
  assert.equal(guessCompany('X'), '马斯克'); assert.equal(guessCompany('特斯拉'), '马斯克'); assert.equal(guessCompany('星链'), '马斯克')
  assert.deepEqual(COMPANIES, []) // 公司标签不写死，从数据/设置派生
  assert.deepEqual(COMPANY_PRODUCTS.Google, ['YouTube', 'Gmail', 'Photos', 'Chrome', 'Gemini'])
  assert.deepEqual(COMPANY_PRODUCTS.Meta, ['Facebook', 'Instagram', 'WhatsApp', 'Threads'])
  assert.deepEqual(COMPANY_PRODUCTS['字节'], ['TikTok', '抖音', '飞书'])
  assert.deepEqual(COMPANY_PRODUCTS['马斯克'], ['X', '特斯拉', '星链'])
  assert.equal(companyOf('谷歌系列'), 'Google'); assert.equal(companyOf({ family: 'Meta系列' }), 'Meta')
  const fs = familyStats(d)
  assert.equal(fs.reduce((n, f) => n + f.count, 0), d.accounts.length)
  assert.equal(stats(d).byFamily.reduce((n, f) => n + f.count, 0), stats(d).total)
  assert.ok(fs.every(f => f.pct >= 0 && f.pct <= 100))
  assert.ok(filterAccounts(d, { family: 'Google' }).every(a => companyOf(a) === 'Google'))
  assert.ok(filterAccounts(d, { family: '谷歌系列' }).every(a => companyOf(a) === 'Google')) // 旧值筛选兼容
  assert.ok(filterAccounts(d, { family: 'Google' }).length >= 5)
  assert.ok(filterAccounts(d, { region: '美国' }).every(a => a.region === '美国'))
  assert.ok(filterAccounts(d, { family: '苹果', region: '中国香港' }).length === 0)
  assert.deepEqual(vault.validateData(d), [])
})
test('账号地区：苹果分地区、旧数据迁移补公司/地区不丢数据、旧公司值不删改', () => {
  const d = vault.seedData()
  const apple = d.accounts.filter(a => a.family === '苹果')
  assert.ok(apple.some(a => a.region === '美国') && apple.some(a => a.region === '中国大陆'))
  assert.deepEqual(REGIONS, []) // 地区标签不写死，从数据/设置派生
  const old = JSON.parse(JSON.stringify(d))
  for (const a of old.accounts) { delete a.family; delete a.region }
  const n = old.accounts.length
  const m = vault.migrateData(old)
  assert.equal(m.accounts.length, n)
  assert.equal(m.accounts.find(a => a.name === 'YouTube').family, 'Google')
  assert.equal(m.accounts.find(a => a.name === 'TikTok').family, '字节')
  assert.ok(m.accounts.every(a => a.family && a.region === ''))
  assert.deepEqual(vault.validateData(m), [])
  assert.deepEqual(migrateData(JSON.parse(JSON.stringify(old))).accounts.map(a => a.family),
    m.accounts.map(a => a.family))
  const custom = JSON.parse(JSON.stringify(d))
  custom.accounts[0].family = '自定义公司'; custom.accounts[0].region = '中国香港'
  assert.deepEqual(vault.validateData(custom), []) // 公司可自定义扩展
  const legacy = JSON.parse(JSON.stringify(d)); legacy.accounts[0].family = '谷歌系列'
  assert.equal(vault.migrateData(legacy).accounts[0].family, '谷歌系列') // 已有数据不删改，界面映射 Google
  assert.equal(companyOf(legacy.accounts[0]), 'Google')
})

import { filterPayments, paymentChain, paymentSummary, paymentsOfBank, PAYMENT_REGIONS } from '../src/logic.js'
test('钱包/支付层：种子支付链 银行卡->钱包->App，地区筛选对账', () => {
  const d = vault.seedData()
  assert.deepEqual(vault.validateData(d), [])
  const pays = d.identities.filter(i => i.type === 'payment')
  assert.ok(pays.length >= 6)
  for (const n of ['Apple Pay', 'Google Pay', 'PayPal', 'Wise', 'USDT 泰达币', '八达通 Octopus'])
    assert.ok(pays.some(p => p.label === n), n)
  const applePay = pays.find(p => p.label === 'Apple Pay')
  const chain = paymentChain(d, applePay.id)
  assert.ok(chain.bank.label.includes('汇丰') && chain.apps.some(a => a.name.includes('App Store')))
  assert.ok(chain.text.includes('→'))
  const hsbc = d.identities.find(i => i.type === 'bank' && i.bank === '汇丰银行')
  assert.ok(paymentsOfBank(d, hsbc.id).length >= 3)
  assert.ok(filterPayments(d, { region: '中国香港' }).every(p => p.region === '中国香港'))
  assert.ok(filterPayments(d, { region: '中国香港' }).length >= 2)
  assert.ok(filterPayments(d, { payType: '加密货币' }).every(p => p.payType === '加密货币'))
  assert.equal(stats(d).paymentCount, pays.length)
  assert.equal(stats(d).byPaymentRegion.reduce((n, r) => n + r.count, 0), pays.length)
  assert.deepEqual(PAYMENT_REGIONS, []) // 支付地区不写死
  assert.ok(paymentSummary(applePay).includes('手机钱包'))
})
test('支付工具拒绝完整卡号/私钥/助记词，尾号只4位，关联卡须存在', () => {
  const base = vault.seedData()
  const bad = (extra) => { const d = JSON.parse(JSON.stringify(base))
    d.identities.push({ id: 'badpay', type: 'payment', label: 'x', payType: '支付平台', region: '美国', currency: 'USD', tail: '', bankId: null, platform: '', note: '', ...extra })
    return vault.validateData(d) }
  assert.ok(bad({ tail: '12345' }).some(e => e.includes('尾号')))
  assert.ok(bad({ note: '4111111111111111' }).some(e => e.includes('禁止保存')))
  assert.ok(bad({ platform: 'a'.repeat(64) }).some(e => e.includes('禁止保存')))
  assert.ok(bad({ note: 'abandon ability able about above absent absorb abstract absurd abuse access accident' }).some(e => e.includes('禁止保存')))
  assert.ok(bad({ bankId: 'nope' }).some(e => e.includes('关联银行卡不存在')))
  assert.deepEqual(bad({ tail: '1234' }), [])
})
test('旧数据迁移：无支付工具不丢数据，支付字段补默认', () => {
  const old = vault.seedData()
  old.identities = old.identities.filter(i => i.type !== 'payment')
  old.bindings = old.bindings.filter(b => old.identities.some(i => i.id === b.identityId))
  const n = old.accounts.length
  const m = vault.migrateData(JSON.parse(JSON.stringify(old)))
  assert.equal(m.accounts.length, n); assert.deepEqual(vault.validateData(m), [])
  const d = vault.seedData()
  for (const p of d.identities.filter(i => i.type === 'payment')) { delete p.payType; delete p.bankId }
  const m2 = migrateData(JSON.parse(JSON.stringify(d)))
  assert.ok(m2.identities.filter(i => i.type === 'payment').every(p => p.payType && p.bankId === null))
})

import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
const { createTouchIdManager } = createRequire(import.meta.url)('../touchid.cjs')
test('Touch ID：mock 开启/解锁/关闭/失败回退/无设备禁用', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-touch-'))
  const file = path.join(dir, 'touchid.json')
  let fingerOk = true
  const mgr = createTouchIdManager({ platform: 'darwin', file,
    systemPreferences: { canPromptTouchID: () => true,
      promptTouchID: async () => { if (fingerOk === 'cancel') throw new Error('User canceled.'); if (fingerOk === 'mismatch') throw new Error('Authentication failed.'); if (!fingerOk) throw new Error('cancel') } },
    safeStorage: { isEncryptionAvailable: () => true,
      encryptString: s => Buffer.from('enc:' + Buffer.from(s).toString('base64')),
      decryptString: b => Buffer.from(b.toString().slice(4), 'base64').toString() } })
  assert.equal(mgr.available().ok, true); assert.equal(mgr.enabled(), false)
  assert.equal((await mgr.unlock()).ok, false) // 未开启
  assert.equal((await mgr.enable('master-123')).ok, true); assert.equal(mgr.enabled(), true)
  assert.ok(!fs.readFileSync(file, 'utf8').includes('master-123')) // 落盘不是明文
  const u = await mgr.unlock(); assert.equal(u.ok, true); assert.equal(u.password, 'master-123')
  assert.equal((await mgr.verify()).ok, true) // 只验指纹不取主密码
  fingerOk = 'cancel'
  assert.equal((await mgr.verify()).code, 'cancelled') // 取消单独分类，不计失败
  assert.equal((await mgr.unlock()).code, 'cancelled')
  assert.equal(mgr.enabled(), true) // 取消不删条目、指纹保持开启
  fingerOk = 'mismatch'
  assert.equal((await mgr.unlock()).code, 'mismatch') // 只有不匹配才计数
  assert.equal(mgr.enabled(), true)
  // 主密码解锁/改主密码同步条目保持开启；条目无法解密才关闭并说明原因
  assert.equal(mgr.syncWithMaster('master-123').enabled, true)
  const sync = mgr.syncWithMaster('master-456')
  assert.equal(sync.enabled, true); assert.ok(sync.notice.includes('保持开启'))
  fingerOk = true
  assert.equal((await mgr.unlock()).password, 'master-456') // 条目已同步新主密码
  fs.writeFileSync(file, 'not-json') // 条目损坏无法解密
  const bad = mgr.syncWithMaster('master-456')
  assert.equal(bad.enabled, false); assert.ok(bad.notice.includes('指纹已关闭')) // 关闭必须说明原因
  mgr.disable(); assert.equal(mgr.enabled(), false)
  const noDev = createTouchIdManager({ platform: 'darwin', file,
    systemPreferences: { canPromptTouchID: () => false, promptTouchID: async () => {} },
    safeStorage: { isEncryptionAvailable: () => true, encryptString: () => Buffer.alloc(0), decryptString: () => '' } })
  assert.equal(noDev.available().ok, false); assert.ok(noDev.available().reason.includes('触控 ID'))
  const win = createTouchIdManager({ platform: 'win32', file,
    systemPreferences: { canPromptTouchID: () => true }, safeStorage: { isEncryptionAvailable: () => true } })
  assert.equal(win.available().ok, false)
})

test('自定义字段：账号与全部身份增删改、搜索字段名和值、迁移默认空不丢数据', () => {
  const d = vault.seedData()
  const acc = d.accounts.find(a => a.name === 'ChatGPT')
  acc.customFields = [{ name: '订阅到期', value: '2027-06-01' }, { name: '  ', value: '空名丢弃' }]
  assert.deepEqual(normalizeCustomFields(acc.customFields), [{ name: '订阅到期', value: '2027-06-01' }])
  acc.customFields = normalizeCustomFields(acc.customFields)
  assert.equal(filterAccounts(d, { query: '订阅到期' }).length, 1) // 搜字段名
  assert.equal(filterAccounts(d, { query: '2027-06-01' }).length, 1) // 搜值
  acc.customFields[0].value = '2028-01-01' // 改
  assert.equal(filterAccounts(d, { query: '2028-01-01' }).length, 1)
  acc.customFields.splice(0, 1) // 删
  assert.equal(filterAccounts(d, { query: '订阅到期' }).length, 0)
  for (const t of ['phone','wechat','email','bank','payment']) {
    const i = d.identities.find(x => x.type === t)
    i.customFields = [...(i.customFields || []), { name: '自定义' + t, value: '值' + t }]
  }
  assert.deepEqual(vault.validateData(d), [])
  const bad = JSON.parse(JSON.stringify(d))
  bad.accounts[0].customFields = [{ name: '', value: 'x' }]
  assert.ok(vault.validateData(bad).some(e => e.includes('自定义字段')))
  // 旧数据无 customFields/银行卡新字段：迁移默认空，条数不变，旧后四位保留
  const old = vault.seedData()
  for (const a of old.accounts) delete a.customFields
  for (const i of old.identities) { delete i.customFields
    if (i.type === 'bank') for (const k of ['branch','cardNumber','interbankNo','address','phone','expiryDate','currency']) delete i[k] }
  const nA = old.accounts.length, nI = old.identities.length
  const m = vault.migrateData(JSON.parse(JSON.stringify(old)))
  assert.equal(m.accounts.length, nA); assert.equal(m.identities.length, nI)
  assert.ok(m.accounts.every(a => Array.isArray(a.customFields)))
  assert.ok(m.identities.every(i => Array.isArray(i.customFields)))
  const bank = m.identities.find(i => i.type === 'bank')
  assert.equal(bank.cardNumber, ''); assert.equal(bank.branch, ''); assert.ok(bank.last4)
  assert.deepEqual(vault.validateData(m), [])
  // 支付工具自定义字段仍拒绝私钥/完整卡号
  const badPay = JSON.parse(JSON.stringify(d))
  badPay.identities.find(i => i.type === 'payment').customFields = [{ name: 'x', value: '4111111111111111' }]
  assert.ok(vault.validateData(badPay).some(e => e.includes('禁止保存')))
})

test('证件照片：增删/加密存储/元数据剥离/合并保留旧图/迁移/搜索', async () => {
  const { filterDocuments, stats: st2 } = await import('../src/logic.js')
  const d = vault.seedData()
  assert.equal(d.documents.length, 1)
  assert.equal(d.documents[0].holderName, '惠平平')
  assert.equal(d.documents[0].holderPinyin, 'HuiPingping')
  assert.deepEqual(vault.validateData(d), [])
  assert.equal(st2(d).documentCount, 1)
  // 照片随整库加密：密文不含照片 base64 与证件号，解密可取回
  const enc = vault.encryptData(d, 'master-123')
  assert.ok(!enc.includes(d.documents[0].photos[0].data.slice(0, 60)))
  assert.ok(!enc.includes('000000000000000000'))
  assert.equal(vault.decryptData(enc, 'master-123').documents[0].photos[0].data,
    d.documents[0].photos[0].data)
  // 元数据剥离：界面拿不到 base64，只知有图
  const stripped = vault.stripDocumentPhotos(d.documents)
  assert.equal(stripped[0].photos[0].has, true)
  assert.equal(stripped[0].photos[0].data, undefined)
  // 保存合并：只有元数据保留旧图，null 删图，新 data 换图
  const kept = vault.mergeDocumentPhotos(stripped, d.documents)
  assert.equal(kept[0].photos[0].data, d.documents[0].photos[0].data)
  const removed = vault.mergeDocumentPhotos(
    [{ ...stripped[0], photoCount: 1, photos: [null] }], d.documents)
  assert.equal(removed[0].photos[0], null)
  // 新增/删除证件与搜索（类型/姓名/证件号/自定义字段）
  d.documents.push({ id: 'doc-2', docType: '护照', holderName: '惠平平', holderPinyin: 'HuiPingping',
    docNumber: 'E00000000', expiryDate: '2030-01-01', issuer: '示例', note: '',
    customFields: [{ name: '签证页', value: '示例值' }], photoCount: 1, photos: [null] })
  assert.equal(filterDocuments(d, '护照').length, 1)
  assert.equal(filterDocuments(d, '惠平平').length, 2)
  assert.equal(filterDocuments(d, 'E00000000').length, 1)
  assert.equal(filterDocuments(d, '签证页').length, 1)
  d.documents = d.documents.filter(x => x.id !== 'doc-2')
  assert.equal(filterDocuments(d, '护照').length, 0)
  // 校验：照片格式/过大/有效期错误拒绝，错误不拼证件号
  const bad = JSON.parse(JSON.stringify(d))
  bad.documents[0].photos[0] = { name: 'x.txt', mime: 'text/plain', size: 3, data: 'abc' }
  assert.ok(vault.validateData(bad).some(e => e.includes('证件照片格式')))
  const bad2 = JSON.parse(JSON.stringify(d)); bad2.documents[0].expiryDate = '2035/01/01'
  assert.ok(vault.validateData(bad2).every(e => !e.includes('000000000000000000')))
  // 旧数据无 documents/settings.photoDir：迁移补空，条数不变
  const old = vault.seedData(); delete old.documents; delete old.settings.photoDir
  const n = old.accounts.length, m = vault.migrateData(JSON.parse(JSON.stringify(old)))
  assert.deepEqual(m.documents, []); assert.equal(m.settings.photoDir, '')
  assert.equal(m.accounts.length, n); assert.deepEqual(vault.validateData(m), [])
})


test('模块隔离：status 通道失败不拖垮 data，坏模块单独隔离', async () => {
  const { loadModules, normalizeAppData, emptyAppData } = await import('../src/logic.js')
  const seed = vault.seedData()
  const r = await loadModules({
    status: async () => { throw new Error('status 通道无响应') },
    data: async () => seed,
    documents: async () => { throw new Error('证件模块失败') },
  })
  assert.equal(r.values.status, null)
  assert.match(r.errors.status, /status/)
  assert.equal(r.values.data.accounts.length, seed.accounts.length) // 首页数据照常
  assert.equal(r.errors.data, '')
  assert.match(r.errors.documents, /证件/)
  const bad = normalizeAppData({ accounts: seed.accounts, identities: seed.identities,
    bindings: seed.bindings, documents: '坏了', settings: seed.settings })
  assert.equal(bad.data.accounts.length, seed.accounts.length)
  assert.deepEqual(bad.data.documents, [])
  assert.match(bad.errors.documents, /隔离/)
  assert.equal(emptyAppData().accounts.length, 0)
})

test('证件类型张数：默认张数/自定义张数/只有身份证正反面/顺序编号查询', async () => {
  const { DOCUMENT_TYPES, defaultPhotoCountForType, photoLabel, normalizeDocument, filterDocuments } =
    await import('../src/logic.js')
  for (const t of ['身份证', '护照', '驾照', '学生证', '学历证', '毕业证', '学位证', '户口本', '银行卡照片', '其他'])
    assert.ok(DOCUMENT_TYPES.includes(t), t)
  assert.equal(defaultPhotoCountForType('身份证'), 2)
  assert.equal(defaultPhotoCountForType('护照'), 1)
  assert.equal(defaultPhotoCountForType('驾照'), 2)
  assert.equal(defaultPhotoCountForType('学生证'), 2)
  assert.equal(defaultPhotoCountForType('学历证'), 2)
  assert.equal(defaultPhotoCountForType('学历'), 2) // 旧分类名兼容
  assert.equal(photoLabel('身份证', 0), '正面'); assert.equal(photoLabel('身份证', 1), '反面')
  assert.equal(photoLabel('护照', 0), '第1张'); assert.equal(photoLabel('驾照', 1), '第2张')
  assert.equal(photoLabel('学历', 1), '第2张'); assert.equal(photoLabel('自定义证件', 3), '第4张')
  const custom = normalizeDocument({ id: 'c1', docType: '居住证', photoCount: 3,
    photos: [{ name: 'a.png' }, null, { name: 'c.png' }] })
  assert.equal(custom.photoCount, 3); assert.equal(custom.photos.length, 3)
  assert.equal(custom.photos[0].name, 'a.png'); assert.equal(custom.photos[2].name, 'c.png')
  const d = vault.seedData()
  d.documents.push({ id: 'doc-edu', docType: '学历', holderName: '惠平平', photoCount: 2,
    photos: [{ name: '毕业证.jpg', mime: 'image/jpeg', size: 10, data: 'AA' },
             { name: '学位证.jpg', mime: 'image/jpeg', size: 10, data: 'BB' }], customFields: [] })
  assert.equal(filterDocuments(d, '学历').length, 1)
  assert.equal(filterDocuments(d, '第2张').length, 1) // 按上传顺序编号查询（身份证不叫第2张）
  assert.equal(filterDocuments(d, '学位证.jpg').length, 1)
  assert.deepEqual(vault.validateData(d), [])
  const badCount = JSON.parse(JSON.stringify(d)); badCount.documents[0].photoCount = 11
  assert.ok(vault.validateData(badCount).some(e => e.includes('1-10张')))
})

test('证件旧正反面迁移到照片数组不丢，合并按顺序保留/删除', () => {
  const old = vault.seedData()
  old.documents = [{ id: 'old-id', docType: '身份证', holderName: '惠平平',
    photos: { front: { name: '正.png', mime: 'image/png', size: 3, data: 'AAA' },
              back: { name: '反.png', mime: 'image/png', size: 3, data: 'BBB' } } },
    { id: 'old-pass', docType: '护照', holderName: '惠平平',
      photos: { front: { name: '护照.png', mime: 'image/png', size: 3, data: 'CCC' }, back: null } }]
  const m = vault.migrateData(JSON.parse(JSON.stringify(old)))
  assert.equal(m.documents[0].photoCount, 2)
  assert.deepEqual(m.documents[0].photos.map(p => p?.data), ['AAA', 'BBB'])
  assert.equal(m.documents[1].photoCount, 1)
  assert.deepEqual(m.documents[1].photos.map(p => p?.data), ['CCC'])
  const stripped = vault.stripDocumentPhotos(m.documents)
  assert.equal(stripped[0].photos[1].has, true); assert.equal(stripped[0].photos[1].data, undefined)
  const kept = vault.mergeDocumentPhotos(stripped, m.documents)
  assert.deepEqual(kept[0].photos.map(p => p?.data), ['AAA', 'BBB'])
  const removed = vault.mergeDocumentPhotos(
    [{ ...stripped[0], photos: [stripped[0].photos[0], null] }], m.documents)
  assert.equal(removed[0].photos[0].data, 'AAA'); assert.equal(removed[0].photos[1], null)
  assert.deepEqual(vault.validateData(m), [])
})

test('数据页只留身份：类型切换筛选、身份全部信息展开', () => {
  const d = vault.seedData()
  assert.deepEqual(IDENTITY_FILTERS.map(f => f.type), ['all', 'phone', 'wechat', 'email', 'bank', 'payment'])
  assert.equal(filterIdentities(d, 'all').length, d.identities.length)
  for (const t of ['phone', 'wechat', 'email', 'bank', 'payment'])
    assert.ok(filterIdentities(d, t).every(i => i.type === t))
  assert.equal(IDENTITY_FILTERS.slice(1).reduce((n, f) => n + filterIdentities(d, f.type).length, 0), d.identities.length)
  const phone = d.identities.find(i => i.type === 'phone')
  const pl = Object.fromEntries(identityDetailLines(d, phone))
  assert.ok(pl['运营商'] && pl['月费'].includes('39'))
  assert.ok(!('已绑定' in pl)) // 绑定已下线，身份卡不显示绑定
  assert.ok(!Object.values(pl).some(v => /Google|Facebook/.test(v)))
  const bank = d.identities.find(i => i.type === 'bank' && i.bank === '汇丰银行')
  const bl = Object.fromEntries(identityDetailLines(d, bank))
  assert.equal(bl['卡号'], '4111 1111 1111 1111'); assert.ok(bl['开户行支行'] && !bl['联行号'] && bl['地址'] === '示例地址')
  const pay = d.identities.find(i => i.type === 'payment')
  assert.ok(identityDetailLines(d, pay).length >= 3)
})

test('空库启动与清空示例（原型126/127）：新装无种子，只删示例保留真实', () => {
  const e = vault.emptyData()
  assert.deepEqual([e.accounts.length, e.identities.length, e.documents.length, e.bindings.length], [0,0,0,0])
  assert.equal(emptyAppData().accounts.length, 0)
  const d = vault.seedData()
  d.accounts.push({ id:'real-1', name:'我的真实账号', category:'其他', username:'real-user', note:'', customFields:[] })
  d.identities.push({ id:'real-phone', type:'phone', label:'13800138000', customFields:[] })
  d.bindings.push({ accountId:'real-1', identityId:'real-phone', kinds:['login'] })
  const { data, removed } = clearSeedData(d)
  assert.equal(data.accounts.length, 1); assert.equal(data.accounts[0].id, 'real-1')
  assert.equal(data.identities.length, 1); assert.equal(data.documents.length, 0)
  assert.equal(data.bindings.length, 1); assert.ok(removed.accounts > 20 && removed.documents === 1)
  assert.equal(filterIdentities(data, 'phone').length, 1)
})


test('统一列表与标签数据化：搜索条件、分类增删、证件类型、示例银行卡清空', async () => {
  const { taxonomyOptions, documentTypeOptions, setTaxonomy, filterBanks: fb, filterPayments: fp, filterDocuments: fd } = await import('../src/logic.js')
  const d = vault.seedData()
  assert.ok(taxonomyOptions(d, 'categories').includes('互联网'))
  assert.ok(taxonomyOptions(d, 'companies').includes('Google'))
  let next = setTaxonomy(d, 'categories', [...taxonomyOptions(d, 'categories'), '证券'])
  assert.ok(taxonomyOptions(next, 'categories').includes('证券'))
  next = setTaxonomy(next, 'categories', taxonomyOptions(next, 'categories').filter(x => x !== '证券'))
  assert.ok(!taxonomyOptions(next, 'categories').includes('证券'))
  // 证件分类：默认分类始终兜底（空库/清空示例后也能选），再并上保存的自定义分类与已有证件里的分类
  assert.deepEqual(documentTypeOptions(vault.emptyData()).slice(0, 5).map(t => t.name), ['身份证', '护照', '驾照', '学生证', '学历证'])
  next = setTaxonomy(next, 'documentTypes', [{ name: '护照', photoCount: 3 }, { name: '居住证', photoCount: 1 }])
  const dts = documentTypeOptions(next)
  assert.ok(dts.some(t => t.name === '学生证' && t.photoCount === 2) && dts.some(t => t.name === '学历证' && t.photoCount === 2))
  assert.ok(dts.some(t => t.name === '护照' && t.photoCount === 3) && dts.some(t => t.name === '居住证' && t.photoCount === 1))
  assert.ok(dts.some(t => t.name === '身份证')) // 已有种子证件分类也在
  assert.equal(fb(d, { query: '汇丰', cardType: '信用卡', currency: 'HKD' }).length, 1)
  assert.equal(fp(d, { query: '八达通', region: '中国香港' }).length, 1)
  assert.equal(fd(d, { query: '惠平平', docType: '身份证' }).length, 1)
  const cleared = clearSeedData(d)
  assert.equal(cleared.data.identities.filter(i => i.type === 'bank').length, 0) // 两张假银行卡一并清
})

test('简化筛选/证件同一弹框张数/唯一性警告', async () => {
  const { clampPhotoCount, normalizeDocument, findDuplicateAccounts } = await import('../src/logic.js')
  assert.equal(clampPhotoCount(10), 10); assert.equal(clampPhotoCount(99), 10); assert.equal(clampPhotoCount(0), 1)
  const doc = normalizeDocument({ id:'d10', docType:'居住证', photoCount:10, photos:Array(10).fill(null) })
  assert.equal(doc.photoCount, 10); assert.equal(doc.photos.length, 10)
  const d = vault.seedData()
  const g = d.accounts.find(a => a.name === 'Google / Chrome')
  assert.ok(filterAccounts(d, { query: g.username }).some(a => a.id === g.id)) // 用户名/邮箱搜
  const phone = d.identities.find(i => i.type === 'phone')
  assert.ok(filterAccounts(d, { query: phone.label }).length >= 1) // 绑定手机号搜
  assert.ok(filterAccounts(d, { family: 'Google' }).every(a => companyOf(a) === 'Google')) // 只靠公司筛
  const dup = findDuplicateAccounts(d, { name: g.name, username: g.username })
  assert.equal(dup.length, 1); assert.ok(dup[0].values.includes(g.username.toLowerCase()))
  assert.equal(findDuplicateAccounts(d, { id: g.id, name: g.name, username: g.username }).length, 0) // 编辑自己不误报
  assert.equal(findDuplicateAccounts(d, { name: g.name, username: 'other@example.com' }).length, 0)
  const dupPhone = findDuplicateAccounts(d, { name: g.name, username: '', identityLabels: [phone.label] })
  assert.ok(dupPhone.length >= 1)
})

test('解锁持久：数据目录固定，热更新/打包不覆盖 vault 与 Touch ID', async () => {
  const fs = await import('node:fs')
  const main = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.match(main, /const DATA_DIR_NAME = 'PersonalInfo'/) // 目录名固定，不随产品名/主题变
  assert.match(main, /path\.join\(dataDir\(\), 'vault\.enc'\)/)
  assert.match(main, /path\.join\(dataDir\(\), 'touchid\.json'\)/)
  assert.match(main, /renderer-dist.*index\.html/) // 热更新只换界面目录
  assert.ok(!/unlinkSync\(vaultFile|rmSync\(dataDir|rmSync\(vaultFile/.test(main)) // 永不删库
  assert.equal(pkg.build.appId, 'com.guoyuan.personal-info') // appId 固定，钥匙串/Touch ID 条目不失效
  assert.equal(pkg.version, '1.0.0')
})
test('界面已下线绑定/关联/依赖：侧栏无绑定页，表单无绑定选择', async () => {
  const fs = await import('node:fs')
  const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  for (const gone of ['绑定关系</div>', '关联身份（可多选', '依赖账号', '已绑身份', "go('relations')", 'add-binding'])
    assert.ok(!app.includes(gone), gone)
  assert.ok(!app.includes('账号列表</div>') && !app.includes('银行卡</div>') && !app.includes('钱包 / 支付</div>')) // 极简三页
})

test('支付方式与自定义字段可搜索持久化字段', () => {
  const d = vault.seedData()
  d.accounts.push({ id:'jd', name:'京东', category:'购物', username:'jd-user', paymentMethod:'微信支付', customFields:[{name:'会员等级',value:'PLUS'}] })
  d.accounts.push({ id:'amz', name:'亚马逊', category:'购物', username:'amz-user', paymentMethod:'Apple Pay', customFields:[] })
  assert.ok(filterAccounts(d, { query: '微信支付' }).some(a => a.id === 'jd'))
  assert.ok(filterAccounts(d, { query: 'apple pay' }).some(a => a.id === 'amz'))
  assert.ok(filterAccounts(d, { query: 'PLUS' }).some(a => a.id === 'jd')) // 自定义字段值可搜
  assert.ok(filterAccounts(d, { query: '会员等级' }).some(a => a.id === 'jd')) // 自定义字段名可搜
})

test('页面结构：数据（手机号/微信/邮箱/银行卡/支付方式/其他标签）+ App + 证件 + 设置', async () => {
  const { searchBasicInfo } = await import('../src/logic.js')
  const fs = await import('node:fs')
  const d = vault.emptyData()
  d.identities.push(
    { id:'b1', type:'basic', label:'13800138000', customFields:[{name:'手机号',value:'13800138000'},{name:'运营商',value:'中国移动'}] },
    { id:'p1', type:'phone', label:'13900139000', customFields:[] })
  assert.equal(searchBasicInfo(d, '').length, 2) // 旧身份也在列表，不丢
  assert.equal(searchBasicInfo(d, '运营商').length, 1) // 字段名可搜
  assert.equal(searchBasicInfo(d, '中国移动').length, 1) // 字段值可搜
  assert.equal(searchBasicInfo(d, '139').length, 1)
  const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  const navs = [...app.matchAll(/<div class="nav"[\s\S]*?<span>([^<]+)<\/span><\/div>/g)].map(m => m[1].trim())
  assert.deepEqual(navs, ['数据', 'App', '证件', '设置 / 安全'])
  for (const m of ['data-tabs', 'openDataAdd', 'openWechatForm', 'openEmailForm', 'openBankForm', 'openPaymentForm',
    'openAppForm', 'saveAppForm', 'app-table', 'deleteIdentityItem', 'deleteAppItem',
    'wechat-form', 'email-form', 'bank-form', 'payment-form', 'app-form', 'basic-info', 'openBasicInfo'])
    assert.ok(app.includes(m), m)
  for (const gone of ['账号列表</div>', '钱包 / 支付</div>', 'identity-type-select', '＋ 新增账号', '<b class="t">分类</b>'])
    assert.ok(!app.includes(gone), gone)
})

test('基础信息动态字段：自己填字段名和值，持久化后下次自动带出', async () => {
  const { learnedBasicFields, cleanBasicFields, withLearnedFields, BASIC_INFO_TYPE } = await import('../src/logic.js')
  assert.deepEqual(cleanBasicFields([{name:' 手机号 ',value:' 138 '},{name:'手机号',value:'139'},{name:'',value:'x'},{name:'微信',value:''}]),
    [{name:'手机号',value:'139'}]) // 空字段丢弃、同名后值覆盖
  let d = vault.emptyData()
  d.identities.push({ id:'b1', type:BASIC_INFO_TYPE, label:'13800138000',
    customFields:[{name:'手机号',value:'13800138000'},{name:'微信',value:'wx-id'}] })
  assert.deepEqual(learnedBasicFields(d), ['手机号', '微信']) // 已有条目字段学到
  d = withLearnedFields(d, BASIC_INFO_TYPE, ['手机号', '微信', '邮箱'])
  assert.deepEqual(learnedBasicFields(d), ['手机号', '微信', '邮箱'])
  assert.deepEqual(d.settings.fieldTemplates.wechat, ['手机号', '微信', '邮箱']) // 持久化
  assert.deepEqual(vault.validateData(d), [])
  const fs = await import('node:fs')
  const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  for (const m of ['basic-info', 'openBasicInfo', 'confirmBasicInfo', 'basicAddField', 'deleteBasicInfo', '字段名，如 手机号'])
    assert.ok(app.includes(m), m)
})

test('解锁页：锁定模糊遮罩、自动指纹、取消不计数、不匹配3次出主密码、可改用主密码', async () => {
  const { unlockMode, nextTouchFailures, TOUCH_MAX_FAILURES } = await import('../src/logic.js')
  assert.equal(TOUCH_MAX_FAILURES, 3)
  assert.equal(unlockMode({ hasVault: false, touchEnabled: true, touchOk: true }), 'setup')
  assert.equal(unlockMode({ touchEnabled: true, touchOk: true, touchFailures: 0 }), 'fingerprint') // 打开直接指纹
  assert.equal(unlockMode({ touchEnabled: true, touchOk: true, touchFailures: 1 }), 'fingerprint') // 失败1次可重试
  assert.equal(unlockMode({ touchEnabled: true, touchOk: true, touchFailures: 2 }), 'fingerprint') // 失败2次可重试
  assert.equal(unlockMode({ touchEnabled: true, touchOk: true, touchFailures: 3 }), 'password') // 失败3次才主密码
  assert.equal(unlockMode({ touchEnabled: false, touchOk: true }), 'password') // 未开启直接主密码
  assert.equal(unlockMode({ touchEnabled: true, touchOk: false }), 'password') // 设备不可用直接主密码
  assert.equal(nextTouchFailures(0, 'mismatch'), 1); assert.equal(nextTouchFailures(2, 'mismatch'), 3)
  assert.equal(nextTouchFailures(0, 'cancelled'), 0); assert.equal(nextTouchFailures(2, 'cancelled'), 2) // 取消不计数
  assert.equal(nextTouchFailures(1, 'lockout'), 1); assert.equal(nextTouchFailures(1, 'unknown'), 1)
  assert.equal(unlockMode({ touchEnabled: true, touchOk: true, touchFailures: 0, usePassword: true }), 'password') // 随时改用主密码
  const fs = await import('node:fs')
  const app = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  for (const m of ['lock-overlay', 'locked-blur', 'backdrop-filter: blur(20px)', 'filter: blur(14px)',
    "unlockView === 'fingerprint'", '按指纹解锁', '按指纹重试', '改用主密码', '改用指纹解锁', '已取消指纹验证，不计失败次数', '指纹不匹配3次，请输入主密码', '主密码解锁后指纹保持开启',
    'autoTouchDoneEpisode', 'touchFailures.value = nextTouchFailures(touchFailures.value, r.code)', 'useMasterPassword'])
    assert.ok(app.includes(m), m)
  assert.ok(!app.includes('用 Touch ID 解锁</button>')) // 不再让用户先选指纹/密码
  // 锁定页不展示「郭元信息」：解锁卡无品牌文字，侧栏品牌锁定隐藏，只留解锁卡
  const lockSection = app.slice(app.indexOf('class="lock-overlay"'))
  assert.ok(!lockSection.includes('郭元信息'), '锁定页仍有郭元信息')
  assert.ok(!app.includes('brand-big'), '锁定页品牌样式未删')
  assert.ok(app.includes('<div v-if="!locked" class="brand"><img class="brand-icon" :src="appIcon" alt="">MyInfo</div>'), '侧栏品牌锁定未隐藏')
  assert.ok(app.includes("import appIcon from './assets/icon.png'"), '应用内图标未与桌面同图')
})

test('国内 App 整理：微信/邮箱/银行卡/支付方式字段与引用，支付方式绑多张银行卡', async () => {
  const L = await import('../src/logic.js')
  const d = vault.emptyData()
  d.documents.push({ id: 'doc-seed-1', docType: '身份证', holderName: '郭元', docNumber: '110101199001011234', photoCount: 2, photos: [null, null], customFields: [] })
  d.identities.push({ id: 'p1', type: 'phone', label: '13800138000', customFields: [], status: '在用' })
  d.identities.push({ id: 'wx1', type: 'wechat', label: 'wx_guoyuan', nickname: '元宝', status: '在用', phoneId: 'p1', customFields: [] })
  d.identities.push({ id: 'e1', type: 'email', label: 'me@qq.com', provider: 'QQ邮箱', sourceType: '手机号', sourceId: 'p1', customFields: [] })
  d.identities.push({ id: 'b1', type: 'bank', label: '招商银行 · 深圳科技园支行', bank: '招商银行', branch: '深圳科技园支行', cardType: '储蓄卡', cardNumber: '6214830012345678', last4: '5678', currency: 'CNY', expiryDate: '2030-12', reservedPhoneId: 'p1', docId: 'doc-seed-1', customFields: [] })
  d.identities.push({ id: 'b2', type: 'bank', label: '工商银行', bank: '工商银行', branch: '', cardType: '信用卡', cardNumber: '6222020012345678', last4: '5678', customFields: [] })
  d.identities.push({ id: 'pay1', type: 'payment', label: '微信支付', channel: '微信支付', bankIds: ['b1', 'b2'], bankId: 'b1', note: '', customFields: [] })
  d.identities.push({ id: 'pay2', type: 'payment', label: '支付宝', channel: '支付宝', bankIds: ['b1'], bankId: 'b1', note: '', customFields: [] })
  const wl = Object.fromEntries(L.identityDetailLines(d, d.identities[1]))
  assert.equal(wl['昵称'], '元宝'); assert.equal(wl['状态'], '在用'); assert.equal(wl['注册手机号'], '13800138000')
  const el = Object.fromEntries(L.identityDetailLines(d, d.identities[2]))
  assert.equal(el['服务商'], 'QQ邮箱'); assert.equal(el['注册来源'], '手机号 · 13800138000')
  const bl = Object.fromEntries(L.identityDetailLines(d, d.identities[3]))
  assert.equal(bl['预留手机号'], '13800138000'); assert.ok(bl['开卡证件'].includes('身份证')); assert.equal(bl['卡号'], '6214 8300 1234 5678')
  const pl = Object.fromEntries(L.identityDetailLines(d, d.identities[5]))
  assert.equal(pl['渠道'], '微信支付'); assert.ok(pl['绑定银行卡'].startsWith('2 张：')); assert.ok(pl['绑定银行卡'].includes('招商银行'))
  assert.deepEqual(L.paymentChannelCounts(d).map(x => [x.name, x.count]), [['微信支付', 1], ['支付宝', 1]])
  // 旧版基础信息（wechat 类型 + 自定义字段）归到「其他」，不混进微信
  d.identities.push({ id: 'old1', type: 'wechat', label: '旧基础信息', customFields: [{ name: '社保号', value: 'SB-1' }] })
  const tabs = Object.fromEntries(L.dataTabsOf(d).map(t => [t.key, t.count]))
  assert.equal(tabs.wechat, 1); assert.equal(tabs.other, 1)
  assert.equal(L.filterDataTab(d, 'wechat', '').length, 1)
  assert.equal(L.filterDataTab(d, 'other', '社保号').length, 1)
  assert.ok(L.filterDataTab(d, 'payment', '招商银行')[0].id === 'pay1') // 按绑定银行卡名搜支付方式
  assert.deepEqual(vault.validateData(d), []) // 主进程现有校验接受全部新字段，不用重新打包
})

test('国内 App 整理：App 记录注册手机号/微信/邮箱/支付方式，提问能查、旧种子兼容、删引用清空', async () => {
  const L = await import('../src/logic.js')
  const d = vault.emptyData()
  d.identities.push(
    { id: 'p1', type: 'phone', label: '13800138000', customFields: [] },
    { id: 'wx1', type: 'wechat', label: 'wx_guoyuan', nickname: '元宝', status: '在用', phoneId: 'p1', customFields: [] },
    { id: 'e1', type: 'email', label: 'me@qq.com', provider: 'QQ邮箱', sourceType: '独立注册', sourceId: null, customFields: [] },
    { id: 'b1', type: 'bank', label: '招商银行', bank: '招商银行', cardNumber: '6214830012345678', last4: '5678', customFields: [] },
    { id: 'b2', type: 'bank', label: '工商银行', bank: '工商银行', cardNumber: '6222020012345678', last4: '5678', customFields: [] },
    { id: 'pay1', type: 'payment', label: '微信支付', channel: '微信支付', bankIds: ['b1', 'b2'], customFields: [] },
    { id: 'pay2', type: 'payment', label: '支付宝', channel: '支付宝', bankIds: ['b1'], customFields: [] })
  d.accounts.push(
    { id: 'a1', name: '美团', category: '其他', family: '美团', region: '中国大陆', username: 'gy', signupPhoneId: 'p1', wechatId: 'wx1', emailId: null, paymentIds: ['pay1', 'pay2'], customFields: [] },
    { id: 'a2', name: '淘宝', category: '其他', family: '阿里', region: '中国大陆', username: '', signupPhoneId: 'p1', wechatId: null, emailId: 'e1', paymentIds: ['pay2'], customFields: [] },
    { id: 'a3', name: '京东', category: '其他', family: '京东', region: '中国大陆', username: '', signupPhoneId: null, wechatId: null, emailId: 'e1', paymentIds: ['pay1'], customFields: [] })
  const l1 = L.appLinksOf(d, d.accounts[0])
  assert.equal(l1.labels.phone, '13800138000'); assert.equal(l1.labels.wechatEmail, 'wx_guoyuan'); assert.equal(l1.labels.payments, '微信支付、支付宝')
  assert.deepEqual(L.appChannelStats(d).map(x => [x.name, x.count]), [['微信支付', 2], ['支付宝', 2]])
  assert.equal(L.appChannelSummary(d), '微信支付 2 个 · 支付宝 2 个')
  assert.equal(L.filterApps(d, '美团').length, 1)
  assert.equal(L.filterApps(d, '13800138000').length, 2) // 按手机号查哪些 App 用它注册
  assert.equal(L.filterApps(d, 'me@qq.com').length, 2)
  assert.equal(L.filterApps(d, '支付宝').length, 2)
  assert.deepEqual(vault.validateData(d), [])
  // 引用被删后显示「已删除」/ 清空后显示 —
  const gone = JSON.parse(JSON.stringify(d)); gone.identities = gone.identities.filter(i => i.id !== 'p1')
  assert.equal(L.appLinksOf(gone, gone.accounts[0]).labels.phone, '手机号已删除')
  // 旧种子（bindings）兼容：种子 App 仍能解析出手机号与支付方式
  const seed = vault.seedData()
  const chat = seed.accounts.find(a => a.name === 'ChatGPT')
  const links = L.appLinksOf(seed, chat)
  assert.ok(links.labels.phone.length > 2 && links.labels.payments.length > 2)
  assert.ok(L.filterApps(seed, 'ChatGPT').some(a => a.id === chat.id))
  // 显式字段优先于旧 bindings；空值就是空，不回退旧绑定
  chat.signupPhoneId = null; chat.paymentIds = []
  assert.equal(L.appLinksOf(seed, chat).labels.phone, '—'); assert.equal(L.appLinksOf(seed, chat).labels.payments, '—')
})

test('国内 App 整理：App 字段落盘校验与旧数据迁移不破坏', async () => {
  const L = await import('../src/logic.js')
  const d = vault.seedData()
  const m = vault.migrateData(JSON.parse(JSON.stringify(d)))
  assert.deepEqual(vault.validateData(m), [])
  // 新建的 App 走显式字段，主进程 validateData 接受；账号分类保持合法
  const next = JSON.parse(JSON.stringify(vault.emptyData()))
  next.identities.push({ id: 'p1', type: 'phone', label: '13800138000', customFields: [] })
  next.accounts.push({ id: 'acc-1', name: '美团', category: '其他', family: '美团', region: '中国大陆', username: '', note: '',
    loginMethod: '', dependsOnId: null, customFields: [], signupPhoneId: 'p1', wechatId: null, emailId: null, paymentIds: [] })
  assert.deepEqual(vault.validateData(next), [])
  assert.equal(L.guessAppCompany('美团外卖'), '美团'); assert.equal(L.guessAppCompany('哔哩哔哩'), '哔哩哔哩'); assert.equal(L.guessAppCompany('某某新App'), '其他')
})

test('模板不直接调用 window.api：统一走方法，避免运行时 TypeError（设置页打开数据目录回归）', async () => {
  const fs = await import('node:fs')
  const src = fs.readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  const tpl = src.slice(src.indexOf('<template>'), src.indexOf('<style>'))
  // Vue 模板表达式取不到 window（不在全局白名单），手写 window.api.xxx() 点击即抛 TypeError
  assert.equal(/window\.api/.test(tpl), false, '模板里仍有 window.api 直接调用')
  assert.ok(/@click="openDataDir"/.test(tpl), '打开数据目录按钮未绑定 openDataDir 方法')
  assert.ok(/async function openDataDir\s*\(\)/.test(src), '缺少 openDataDir 方法')
  assert.ok(/window\.api\.openDataDir\(\)/.test(src), 'openDataDir 方法未调用主进程通道')
})

test('载入国内 App 假数据：15 个 App + 持有物、可校验、不覆盖真实数据、可一键清空', async () => {
  const L = await import('../src/logic.js')
  const base = vault.emptyData()
  base.identities.push({ id: 'my-phone', type: 'phone', label: '13612345678', customFields: [] })
  base.accounts.push({ id: 'my-app', name: '我自己记的App', category: '其他', family: '其他', region: '中国大陆', username: '',
    note: '真实数据', loginMethod: '', dependsOnId: null, customFields: [], signupPhoneId: 'my-phone', wechatId: null, emailId: null, paymentIds: [] })
  const r1 = L.loadDemoData(base)
  assert.deepEqual(r1.added, { accounts: 15, identities: 13, documents: 5 })
  const d = r1.data
  assert.deepEqual(vault.validateData(vault.migrateData(JSON.parse(JSON.stringify(d)))), [])
  // 5 份演示证件：身份证 / 护照 / 驾照 / 学生证 / 学历证，张数对、有假照片、手机号与银行卡指向身份证
  const demoDocs = d.documents.filter(x => x.id.startsWith('seed-'))
  assert.deepEqual(demoDocs.map(x => x.docType), ['身份证', '护照', '驾照', '学生证', '学历证'])
  assert.deepEqual(demoDocs.map(x => x.photoCount), [2, 1, 2, 2, 2])
  assert.ok(demoDocs.every(x => x.photos.length === x.photoCount && x.photos.every(p => p && p.mime === 'image/png' && p.data)))
  assert.ok(d.identities.find(i => i.id === 'seed-phone-1').docId === 'seed-doc-1')
  assert.ok(d.identities.filter(i => i.type === 'bank' && i.id.startsWith('seed-')).every(i => i.docId === 'seed-doc-1'))
  // 真实数据保留且引用未被破坏
  assert.ok(d.accounts.some(a => a.id === 'my-app' && a.signupPhoneId === 'my-phone'))
  assert.ok(d.identities.some(i => i.id === 'my-phone'))
  // 全部演示项带 seed- 标记；App 关联都能解析到真实存在的持有物
  const demoAcc = d.accounts.filter(a => a.id.startsWith('seed-'))
  const demoId = d.identities.filter(i => i.id.startsWith('seed-'))
  assert.equal(demoAcc.length, 15); assert.equal(demoId.length, 13)
  for (const a of demoAcc) {
    const l = L.appLinksOf(d, a)
    assert.ok(l.phone.item && l.phone.text, a.name + ' 缺注册手机号')
    assert.ok(l.payments.length > 0 && l.payments.every(p => p.item), a.name + ' 缺支付方式')
    assert.ok(!l.labels.wechatEmail.includes('已删除') && l.labels.phone !== '已删除')
  }
  assert.equal(L.appChannelSummary(d), '微信支付 13 个 · 支付宝 13 个 · 银行卡 6 个')
  assert.equal(L.filterApps(d, '虚假不存在').length, 0)
  assert.ok(L.filterApps(d, '13800138000').length >= 10) // 按手机号能查出一串 App
  assert.ok(L.filterApps(d, 'wx_guoyuan_main').length >= 6) // 按微信号查
  assert.ok(L.filterApps(d, '支付宝').length >= 12) // 按支付方式查
  // 重复载入不叠加
  const r2 = L.loadDemoData(d)
  assert.equal(r2.data.accounts.length, d.accounts.length)
  assert.equal(r2.data.identities.length, d.identities.length)
  // 清空示例：只删假数据，真实数据保留
  const c = L.clearSeedData(r2.data)
  assert.equal(c.removed.accounts, 15); assert.equal(c.removed.identities, 13); assert.equal(c.removed.documents, 5)
  assert.deepEqual(c.data.accounts.map(a => a.id), ['my-app'])
  assert.deepEqual(c.data.identities.map(i => i.id), ['my-phone'])
  assert.deepEqual(c.data.documents, [])
  assert.deepEqual(vault.validateData(c.data), [])
  // 清空后证件分类仍保留默认列表（身份证/护照/驾照/学生证/学历证）
  assert.deepEqual(L.documentTypeOptions(c.data).slice(0, 5).map(t => t.name), ['身份证', '护照', '驾照', '学生证', '学历证'])
})


test('假数据直接写入：main/preload 的 demo 标记通道 + 界面解锁后自动并入演示数据', async () => {
  const fs = await import('node:fs')
  const read = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8')
  const main = read('../main.js'), preload = read('../preload.js'), app = read('../src/App.vue'), seed = read('../scripts/seed-demo.cjs')
  assert.ok(main.includes("'pi:demo-consume'") && main.includes('demo.pending') && main.includes('unlinkSync'), '主进程缺 demo.pending 消费通道')
  assert.ok(preload.includes('demoConsume') && preload.includes("'pi:demo-consume'"), 'preload 未暴露 demoConsume')
  for (const m of ['autoApplyPendingDemo', 'demoConsume', 'demoAutoChecked', 'loadDemoData(cloneData())', 'queueMicrotask(autoApplyPendingDemo)'])
    assert.ok(app.includes(m), m)
  assert.ok(seed.includes('demo.pending'), 'seed-demo 脚本未写标记')
  // 新视觉主题：开源参考重做（Radix Colors Indigo #3E63DD + Slate #1C2024/#F9F9FB + Teal #12A594；v5 晨白的旧色已移除）
  const tokens = read('../src/tokens.css')
  for (const m of ['#FFFFFF', '#F9F9FB', '#3E63DD', '#12A594', '#1C2024', 'PingFang SC', '-apple-system', '--font-display', 'color-scheme: light'])
    assert.ok(tokens.includes(m), m)
  for (const old of ['#176B63', '#2F6BED', '#F2F2F7', '#007AFF', '#0B0D12', '#6E8FFF', '#35D0BA', '#4F5BE8', '#F4F6FF', '#141826'])
    assert.ok(!tokens.includes(old) && !app.includes(old), '旧配色仍在：' + old)
  assert.ok(!tokens.includes('color-scheme: dark'), '仍是深色主题')
  // 新结构：侧栏底部状态条、App 字母头像、柔光底色
  for (const m of ['side-foot', 'side-dot', 'app-avatar', 'appAvatar(a.name)', 'appInitial(a.name)', '本地加密 · 不上云', 'radial-gradient(920px 500px'])
    assert.ok(app.includes(m), m)
})

test('批量导入 App（CSV）：解析/模板/自动补建手机号微信邮箱支付方式/跳过重复/不破坏原数据', async () => {
  const L = await import('../src/logic.js')
  // 解析：BOM、引号、转义、单元格内换行、Tab 分隔
  assert.deepEqual(L.parseCsv('\uFEFFa,"b,c"\r\n1,"x""y"\n'), [['a', 'b,c'], ['1', 'x"y']])
  assert.deepEqual(L.parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']])
  assert.deepEqual(L.parseCsv('  '), [])
  // 模板：表头齐全，可直接被自己解析
  const tpl = L.buildAppImportTemplate()
  assert.ok(tpl.startsWith('\uFEFF'))
  const head = L.parseCsv(tpl)[0]
  for (const h of ['App名称', '类别', '公司', '地区', '用户名', '注册手机号', '绑定微信', '绑定邮箱', '支付方式', '备注'])
    assert.ok(head.includes(h), h)
  // 导入：用真实库里的手机号/微信匹配，没录过的自动新建，支付方式按渠道复用已有
  const base = L.loadDemoData(L.emptyAppData()).data
  const csv = [
    'App名称,类别,公司,注册手机号,绑定微信,绑定邮箱,支付方式,备注,用户名',
    '快手,短视频,快手,13800138000,wx_guoyuan_main,,,新账号,gy_ks',
    'B站二创,视频,第字节,13911112222,new_wx,new@qq.com,微信支付|支付宝|Apple Pay,多通道,bili_new',
    '微信,互联网,腾讯,,,,,同名跳过,',
    ',,,,,,,,缺名称',
    'B站二创,视频,,13800138000,,,,重复行,',
  ].join('\n')
  const before = JSON.stringify(base)
  const plan = L.planAppImport(base, csv)
  assert.equal(JSON.stringify(base), before, '预览不应修改原数据')
  assert.equal(plan.error, undefined)
  assert.equal(plan.summary.rowCount, 5)
  assert.equal(plan.summary.willAdd, 2)
  assert.equal(plan.summary.skipped.length, 3)
  assert.deepEqual(plan.summary.skipped.map(s => s.row), [4, 5, 6])
  assert.ok(plan.summary.skipped[0].reason.includes('已存在同名'))
  assert.ok(plan.summary.skipped[1].reason.includes('名称为空'))
  assert.deepEqual(plan.summary.created.phone, ['13911112222'])
  assert.deepEqual(plan.summary.created.wechat, ['new_wx'])
  assert.deepEqual(plan.summary.created.email, ['new@qq.com'])
  assert.deepEqual(plan.summary.created.payment, ['Apple Pay'])
  // 写入后的数据校验通过且引用正确
  const d = plan.data
  assert.deepEqual(vault.validateData(d), [])
  const xhs = d.accounts.find(a => a.name === '快手')
  const wxMain = d.identities.find(i => i.type === 'wechat' && i.label === 'wx_guoyuan_main')
  const phoneMain = d.identities.find(i => i.type === 'phone' && i.label.includes('13800138000'))
  assert.equal(xhs.signupPhoneId, phoneMain.id)
  assert.equal(xhs.wechatId, wxMain.id)
  assert.equal(xhs.username, 'gy_ks')
  assert.equal(xhs.note, '新账号')
  assert.equal(xhs.category, '其他') // 表里的自定义分类不在允许范围 → 归其他
  assert.deepEqual(xhs.paymentIds, []) // 支付方式没写就不关联
  const bili = d.accounts.find(a => a.name === 'B站二创')
  assert.equal(bili.family, '第字节') // 表里填了什么就写什么
  // 支付方式：微信支付/支付宝复用已有，Apple Pay 新建
  const payIds = bili.paymentIds.map(id => d.identities.find(i => i.id === id))
  assert.deepEqual(payIds.map(p => L.paymentChannelOf(p)).sort(), ['Apple Pay', '微信支付', '支付宝'].sort())
  // 只填名称的极简表也能导入，手机号自动新建、其余为空
  const mini = L.planAppImport(L.emptyAppData(), 'App名称,类别\n得到,ai\n得到,其他\n')
  assert.equal(mini.summary.willAdd, 1)
  assert.equal(mini.summary.skipped.length, 1)
  const got = mini.data.accounts[0]
  assert.equal(got.name, '得到'); assert.equal(got.region, '中国大陆'); assert.equal(got.category, 'AI')
  assert.equal(got.signupPhoneId, null); assert.deepEqual(got.paymentIds, [])
  // 没有 App名称 列时报错，不写入任何东西
  const bad = L.planAppImport(L.emptyAppData(), '名字,电话\n淘宝,13800138000\n')
  assert.ok(bad.error.includes('App名称'))
  assert.equal(bad.data.accounts.length, 0)
})

test('批量导入 App：界面入口/预览弹框/主进程通道齐全', async () => {
  const fs = await import('node:fs')
  const read = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8')
  const app = read('../src/App.vue'), main = read('../main.js'), preload = read('../preload.js')
  for (const m of ['批量导入', 'openImportApps', 'downloadImportTemplate', 'pickImportCsv', 'confirmImportApps', "kind: 'import-apps'", 'planAppImport', 'buildAppImportTemplate'])
    assert.ok(app.includes(m), m)
  assert.ok(main.includes("'pi:pick-import-csv'") && main.includes("'pi:save-import-template'"), '主进程缺批量导入通道')
  assert.ok(preload.includes('pickImportCsv') && preload.includes('saveImportTemplate'), 'preload 未暴露批量导入通道')
})

test('外观主题：四套整页配色都可切换，settings.theme 存取/回落正确，tokens 含四套选择器', async () => {
  const fs = await import('node:fs')
  const L = await import('../src/logic.js')
  const read = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8')
  // 四套主题：id / 文案 / 预览色块齐全，①=默认
  assert.deepEqual(L.THEMES.map(t => t.id), ['indigo', 'cal', 'violet', 'teal'])
  assert.deepEqual(L.THEMES.map(t => t.no), ['①', '②', '③', '④'])
  assert.equal(L.DEFAULT_THEME, 'indigo')
  for (const t of L.THEMES) {
    for (const k of ['name', 'source', 'desc']) assert.ok(t[k] && typeof t[k] === 'string', t.id + ' 缺 ' + k)
    for (const k of ['bg', 'side', 'border', 'ink', 'primary', 'onBg', 'onBorder']) assert.ok(/^#[0-9A-Fa-f]{6}$/.test(t.swatch[k]), t.id + ' swatch.' + k)
  }
  // 四套主题的页面底色/侧栏/主色互不相同（不是只换按钮颜色）
  assert.equal(new Set(L.THEMES.map(t => t.swatch.bg + t.swatch.side + t.swatch.primary + t.swatch.ink)).size, 4)
  // 读取：有效值照用，缺省/非法值回落 indigo；settings 经归一化后不丢 theme
  assert.equal(L.themeOf({ settings: { theme: 'cal' } }), 'cal')
  assert.equal(L.themeOf({ settings: { theme: 'violet' } }), 'violet')
  assert.equal(L.themeOf({ settings: { theme: 'teal' } }), 'teal')
  assert.equal(L.themeOf({ settings: {} }), 'indigo')
  assert.equal(L.themeOf({ settings: { theme: 'nope' } }), 'indigo')
  assert.equal(L.themeOf(null), 'indigo')
  const norm = L.normalizeAppData({ accounts: [], identities: [], bindings: [], documents: [], settings: { theme: 'teal', lockMinutes: 120 } })
  assert.equal(norm.data.settings.theme, 'teal')
  assert.equal(L.themeOf(norm.data), 'teal')
  // tokens.css：默认 :root（靛蓝）+ 三套 html[data-theme] 覆盖，每套都改整页多项变量（底色/侧栏/卡片底/描边/文字/主色/选中态/阴影）
  const tokens = read('../src/tokens.css'), app = read('../src/App.vue')
  for (const sel of ['html[data-theme="cal"]', 'html[data-theme="violet"]', 'html[data-theme="teal"]'])
    assert.ok(tokens.includes(sel), '缺主题选择器 ' + sel)
  const blockOf = id => tokens.slice(tokens.indexOf('html[data-theme="' + id + '"]')).split('\n}')[0]
  for (const t of L.THEMES.slice(1)) {
    const blk = blockOf(t.id)
    for (const v of ['--bg:', '--surface:', '--sidebar:', '--border:', '--text:', '--primary:', '--nav-on-bg:', '--nav-on-text:', '--nav-on-ico:', '--glow-1:', '--shadow-card:', '--lock-overlay:', '--dialog-bg:'])
      assert.ok(blk.includes(v), t.id + ' 主题缺变量 ' + v)
    assert.ok(tokens.includes('--sidebar: ' + t.swatch.side), t.id + ' 侧栏色与预览色块不一致')
    assert.ok(tokens.includes('--primary: ' + t.swatch.primary), t.id + ' 主色与预览色块不一致')
  }
  // 墨白主题：选中态是墨色实心胶囊（白字白图标），其余主题是白底主色字
  assert.ok(blockOf('cal').includes('--nav-on-bg: #111C27') && blockOf('cal').includes('--nav-on-text: #FFFFFF') && blockOf('cal').includes('--nav-on-ico: #FFFFFF'))
  // 界面：设置页主题卡片、切换函数、保存 settings.theme、解锁前缓存、导航图标跟随主题
  for (const m of ['外观主题', 'theme-opt', 'themePreviewStyle', 'setTheme(t.id)', 'themeId === t.id', 'theme: id', 'applyTheme(themeOf(next))', 'pi-theme', 'var(--nav-on-ico'])
    assert.ok(app.includes(m), 'App.vue 缺主题相关：' + m)
})
