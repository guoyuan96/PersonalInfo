import test from 'node:test'
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { stats, filterAccounts, maskUsername, accountsOfIdentity, bindingsOf, compareVersion, PASSWORD_MASK, maskPassword } from '../src/logic.js'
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
test('银行卡拒绝完整卡号与非4位后四位', () => {
  const d = vault.seedData()
  d.identities.push({ id: 'bad1', type: 'bank', label: 'x', bank: 'x', cardType: '信用卡', last4: '12345' })
  assert.ok(vault.validateData(d).some(e => e.includes('后四位')))
  const d2 = vault.seedData()
  d2.identities.push({ id: 'bad2', type: 'bank', label: '4111111111111111', bank: 'x', cardType: '信用卡', last4: '1111' })
  assert.ok(vault.validateData(d2).some(e => e.includes('完整卡号')))
})
test('绑定引用不存在的账号被拒绝', () => {
  const d = vault.seedData()
  d.bindings.push({ accountId: 'nope', identityId: d.identities[0].id })
  assert.ok(vault.validateData(d).length > 0)
})
test('搜索/分类/待补筛选与脱敏', () => {
  const d = vault.seedData()
  assert.equal(filterAccounts(d, { query: 'chatgpt' }).length, 1)
  assert.ok(filterAccounts(d, { category: 'AI' }).every(a => a.category === 'AI'))
  assert.equal(maskUsername('user123@gmail.com'), 'us***@gmail.com')
  assert.equal(maskUsername('13800000000'), '138****0000')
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

test('密码密文固定10位圆点，不泄露真实长度；无密码显示未设置', () => {
  assert.equal(PASSWORD_MASK.length, 10)
  assert.equal(maskPassword(true), '••••••••••')
  assert.equal(maskPassword(false), '未设置')
  assert.equal(maskPassword(undefined), '未设置')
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

import { phoneMonthlyTotal, phoneSummary, normalizePhone } from '../src/logic.js'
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

import { FAMILIES, REGIONS, guessFamily, familyStats } from '../src/logic.js'
test('产品系列：种子归类、系列统计对账、按系列/地区筛选', () => {
  const d = vault.seedData()
  const fam = n => d.accounts.find(a => a.name === n).family
  assert.equal(fam('YouTube'), '谷歌系列'); assert.equal(fam('Gemini'), '谷歌系列')
  assert.equal(fam('Instagram'), 'Meta系列'); assert.equal(fam('WhatsApp'), 'Meta系列')
  assert.equal(fam('抖音'), '字节系列'); assert.equal(fam('TikTok'), '字节系列'); assert.equal(fam('飞书'), '字节系列')
  assert.equal(fam('ChatGPT'), 'AI系列'); assert.equal(fam('微软 Microsoft'), '微软系列')
  assert.equal(guessFamily('Google Photos'), '谷歌系列'); assert.equal(guessFamily('未知产品'), '其他')
  const fs = familyStats(d)
  assert.equal(fs.reduce((n, f) => n + f.count, 0), d.accounts.length)
  assert.equal(stats(d).byFamily.reduce((n, f) => n + f.count, 0), stats(d).total)
  assert.ok(fs.every(f => f.pct >= 0 && f.pct <= 100))
  assert.ok(filterAccounts(d, { family: '谷歌系列' }).every(a => a.family === '谷歌系列'))
  assert.ok(filterAccounts(d, { family: '谷歌系列' }).length >= 5)
  assert.ok(filterAccounts(d, { region: '美国' }).every(a => a.region === '美国'))
  assert.ok(filterAccounts(d, { family: '苹果系列', region: '中国香港' }).length === 0)
  assert.deepEqual(vault.validateData(d), [])
})
test('账号地区：苹果分地区、旧数据迁移补系列/地区不丢数据', () => {
  const d = vault.seedData()
  const apple = d.accounts.filter(a => a.family === '苹果系列')
  assert.ok(apple.some(a => a.region === '美国') && apple.some(a => a.region === '中国大陆'))
  assert.ok(REGIONS.includes('中国香港') && REGIONS.includes('中国澳门'))
  const old = JSON.parse(JSON.stringify(d))
  for (const a of old.accounts) { delete a.family; delete a.region }
  const n = old.accounts.length
  const m = vault.migrateData(old)
  assert.equal(m.accounts.length, n)
  assert.equal(m.accounts.find(a => a.name === 'YouTube').family, '谷歌系列')
  assert.equal(m.accounts.find(a => a.name === '抖音').family, '字节系列')
  assert.ok(m.accounts.every(a => a.family && a.region === ''))
  assert.deepEqual(vault.validateData(m), [])
  assert.deepEqual(migrateData(JSON.parse(JSON.stringify(old))).accounts.map(a => a.family),
    m.accounts.map(a => a.family))
  const custom = JSON.parse(JSON.stringify(d))
  custom.accounts[0].family = '自定义系列'; custom.accounts[0].region = '中国香港'
  assert.deepEqual(vault.validateData(custom), []) // 系列可自定义扩展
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
  assert.ok(PAYMENT_REGIONS.includes('韩国') && PAYMENT_REGIONS.includes('越南') && PAYMENT_REGIONS.includes('欧洲'))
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
      promptTouchID: async () => { if (!fingerOk) throw new Error('cancel') } },
    safeStorage: { isEncryptionAvailable: () => true,
      encryptString: s => Buffer.from('enc:' + Buffer.from(s).toString('base64')),
      decryptString: b => Buffer.from(b.toString().slice(4), 'base64').toString() } })
  assert.equal(mgr.available().ok, true); assert.equal(mgr.enabled(), false)
  assert.equal((await mgr.unlock()).ok, false) // 未开启
  assert.equal((await mgr.enable('master-123')).ok, true); assert.equal(mgr.enabled(), true)
  assert.ok(!fs.readFileSync(file, 'utf8').includes('master-123')) // 落盘不是明文
  const u = await mgr.unlock(); assert.equal(u.ok, true); assert.equal(u.password, 'master-123')
  fingerOk = false
  assert.equal((await mgr.unlock()).ok, false) // 取消/失败回退主密码
  assert.equal(mgr.enabled(), true) // 指纹失败不删条目
  mgr.disable(); assert.equal(mgr.enabled(), false)
  const noDev = createTouchIdManager({ platform: 'darwin', file,
    systemPreferences: { canPromptTouchID: () => false, promptTouchID: async () => {} },
    safeStorage: { isEncryptionAvailable: () => true, encryptString: () => Buffer.alloc(0), decryptString: () => '' } })
  assert.equal(noDev.available().ok, false); assert.ok(noDev.available().reason.includes('触控 ID'))
  const win = createTouchIdManager({ platform: 'win32', file,
    systemPreferences: { canPromptTouchID: () => true }, safeStorage: { isEncryptionAvailable: () => true } })
  assert.equal(win.available().ok, false)
})
