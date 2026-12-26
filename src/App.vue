<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { CATEGORIES, FAMILIES, REGIONS, guessFamily, IDENTITY_META, RELATION_META, RELATION_KINDS, LOGIN_METHODS, bindingsOf, accountsOfIdentity,
  stats, maskUsername, filterAccounts, compareVersion, kindsOf, kindLabels, relationsByKind,
  dependentsOf, rootAccounts, dependencyChain, wouldCycle, defaultKinds, PASSWORD_MASK, maskPassword,
  CARRIERS, PHONE_DEFAULTS, normalizePhone, phoneSummary,
  PAYMENT_TYPES, PAYMENT_REGIONS, CURRENCIES, paymentSummary, filterPayments, paymentChain, paymentsOfBank } from './logic.js'

const page = ref('overview') // overview/list/detail/relations/cards/settings/form
const status = ref(null), data = ref(null), unlockErr = ref(''), masterInput = ref(''), setupInput = ref(''), setupInput2 = ref('')
const listQuery = ref(''), listCategory = ref('全部'), listMode = ref('all'), listPage = ref(1)
const listFamily = ref('全部'), listRegion = ref('全部')
const detailId = ref(null), copied = ref(''), revealed = ref(''), errLine = ref('')
const relType = ref('phone'), relId = ref(null)
const form = ref(null), formErr = ref(''), formDirty = ref(false)
const cardForm = ref(null), cardErr = ref('')
const payForm = ref(null), payErr = ref(''), payRegion = ref('全部'), payType = ref('全部')
const dialog = ref(null) // {kind, ...}
const logText = ref(''), updateMsg = ref(''), settingsMsg = ref('')
let revealTimer = null, lockTimer = null

const st = computed(() => data.value ? stats(data.value) : null)
const detail = computed(() => data.value?.accounts.find(a => a.id === detailId.value) || null)
const filtered = computed(() => data.value ? filterAccounts(data.value, { query: listQuery.value, category: listCategory.value, mode: listMode.value, family: listFamily.value, region: listRegion.value }) : [])
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / 10)))
const pageRows = computed(() => filtered.value.slice((listPage.value - 1) * 10, listPage.value * 10))
const relIdentities = computed(() => data.value ? data.value.identities.filter(i => i.type === relType.value) : [])
const relIdentity = computed(() => relIdentities.value.find(i => i.id === relId.value) || relIdentities.value[0] || null)
const relAccounts = computed(() => (data.value && relIdentity.value) ? accountsOfIdentity(data.value, relIdentity.value.id) : [])
const relGroups = computed(() => [...new Set(relAccounts.value.map(a => a.family || '其他'))].map(f => ({ name: f, items: relAccounts.value.filter(a => (a.family || '其他') === f) })))
const bankCards = computed(() => data.value ? data.value.identities.filter(i => i.type === 'bank') : [])
const payments = computed(() => data.value ? filterPayments(data.value, { region: payRegion.value, payType: payType.value }) : [])
const allPayments = computed(() => data.value ? data.value.identities.filter(i => i.type === 'payment') : [])
const PIE_COLORS = ['#0e7d9b', '#3f9e63', '#e0b73c', '#7a6fd0', '#c94f5e']
const pieSegments = computed(() => {
  if (!st.value || !st.value.total) return []
  let offset = 25
  return st.value.byCategory.map((c, i) => {
    const pct = c.count / st.value.total * 100
    const seg = { ...c, pct: Math.round(pct), color: PIE_COLORS[i], dash: `${pct} ${100 - pct}`, offset }
    offset -= pct; return seg
  }).filter(s => s.count > 0)
})
const uid = p => p + '-' + Math.random().toString(36).slice(2, 9)
const boundTypes = a => [...new Set(bindingsOf(data.value, a.id).map(i => IDENTITY_META[i.type].label))]
const roots = computed(() => data.value ? rootAccounts(data.value) : [])
const detailChain = computed(() => (data.value && detail.value) ? dependencyChain(data.value, detail.value.id) : [])
const detailDependents = computed(() => (data.value && detail.value) ? dependentsOf(data.value, detail.value.id) : [])
const accountName = id => data.value?.accounts.find(a => a.id === id)?.name || ''
function go(p) { page.value = p; errLine.value = ''; revealed.value = ''; clearTimeout(revealTimer) } // 离开详情明文立即隐藏
function openList(mode = 'all', category = '全部', family = '全部', region = '全部') { listMode.value = mode; listCategory.value = category; listFamily.value = family; listRegion.value = region; listPage.value = 1; go('list') }
function openDetail(id) { detailId.value = id; revealed.value = ''; go('detail') }
function openRelations(type, id) { relType.value = type; relId.value = id || null; go('relations') }

async function refreshStatus() { status.value = await window.api.status() }
onMounted(async () => {
  await refreshStatus()
  if (status.value.unlocked) { const r = await window.api.getData(); if (r.ok) data.value = r.data }
  window.addEventListener('pointerdown', armAutoLock); window.addEventListener('keydown', armAutoLock)
})
onUnmounted(() => { clearTimeout(revealTimer); clearTimeout(lockTimer)
  window.removeEventListener('pointerdown', armAutoLock); window.removeEventListener('keydown', armAutoLock) })
function armAutoLock() {
  clearTimeout(lockTimer)
  const mins = data.value?.settings?.lockMinutes ?? 5
  if (!data.value || !mins) return
  lockTimer = setTimeout(() => lockNow(), mins * 60000)
}
watch(data, () => armAutoLock())

async function doSetup() {
  unlockErr.value = ''
  if (setupInput.value.length < 6) return unlockErr.value = '主密码至少 6 位'
  if (setupInput.value !== setupInput2.value) return unlockErr.value = '两次输入的主密码不一致'
  const r = await window.api.setup(setupInput.value)
  if (!r.ok) return unlockErr.value = r.error
  data.value = r.data; setupInput.value = setupInput2.value = ''; await refreshStatus(); go('overview')
}
async function doUnlock() {
  unlockErr.value = ''
  const r = await window.api.unlock(masterInput.value)
  if (!r.ok) return unlockErr.value = '主密码不正确' // 原型⑬红字一行，不弹窗
  data.value = r.data; masterInput.value = ''; await refreshStatus(); go('overview')
}
async function lockNow() { await window.api.lock(); data.value = null; revealed.value = ''; await refreshStatus() }
async function touchIdUnlock() {
  unlockErr.value = ''
  const r = await window.api.touchIdUnlock()
  if (!r.ok) return unlockErr.value = r.error // 失败/取消回退主密码
  data.value = r.data; await refreshStatus(); go('overview')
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

async function save(next) {
  const r = await window.api.saveData(JSON.parse(JSON.stringify(next)))
  if (!r.ok) { errLine.value = r.error; return false }
  data.value = r.data; return true
}
const cloneData = () => JSON.parse(JSON.stringify({ accounts: data.value.accounts, identities: data.value.identities,
  bindings: data.value.bindings, settings: data.value.settings }))

// ---- 表单 41-50 ----
function openForm(account) {
  formErr.value = ''; formDirty.value = false
  const relKinds = {}
  if (account) for (const i of bindingsOf(data.value, account.id))
    relKinds[i.id] = [...kindsOf(data.value, account.id, i.id)]
  form.value = account ? { id: account.id, name: account.name, category: account.category,
      username: account.username || '', password: '', note: account.note || '',
      loginMethod: account.loginMethod || '', dependsOnId: account.dependsOnId || '', family: account.family || guessFamily(account.name), region: account.region || '',
      identityIds: bindingsOf(data.value, account.id).map(i => i.id), relKinds }
    : { id: null, name: '', category: '互联网', username: '', password: '', note: '',
      loginMethod: '', dependsOnId: '', family: '其他', region: '', identityIds: [], relKinds: {} }
  for (const i of data.value.identities) if (!form.value.relKinds[i.id]) form.value.relKinds[i.id] = []
  go('form')
}
async function saveForm(force = false) {
  formErr.value = ''
  if (!form.value.name.trim()) return formErr.value = '账号名称不能为空' // 原型㊿
  if (form.value.dependsOnId && wouldCycle(data.value, form.value.id || '__new__', form.value.dependsOnId))
    return formErr.value = '依赖关系不能成环（不能依赖自己或依赖你的账号）'
  const noKind = form.value.identityIds.find(id => !(form.value.relKinds[id] || []).length)
  if (noKind) return formErr.value = '每个关联身份至少选一种关联类型（登录/找回/付款/通知）'
  const dup = data.value.accounts.some(a => a.name === form.value.name.trim() && a.id !== form.value.id)
  if (dup && !force) { dialog.value = { kind: 'dup-name' }; return }
  const next = cloneData()
  let accId = form.value.id
  if (accId) {
    const a = next.accounts.find(x => x.id === accId)
    Object.assign(a, { name: form.value.name.trim(), category: form.value.category,
      username: form.value.username.trim(), note: form.value.note.trim(),
      loginMethod: form.value.loginMethod || '', dependsOnId: form.value.dependsOnId || null,
      family: form.value.family.trim() || guessFamily(form.value.name), region: form.value.region.trim() })
  } else {
    accId = uid('acc')
    next.accounts.push({ id: accId, name: form.value.name.trim(), category: form.value.category,
      username: form.value.username.trim(), note: form.value.note.trim(),
      loginMethod: form.value.loginMethod || '', dependsOnId: form.value.dependsOnId || null,
      family: form.value.family.trim() || guessFamily(form.value.name), region: form.value.region.trim(),
      createdAt: new Date().toISOString() })
  }
  next.bindings = next.bindings.filter(b => b.accountId !== accId)
    .concat(form.value.identityIds.map(id => ({ accountId: accId, identityId: id,
      kinds: [...(form.value.relKinds[id] || [])] })))
  if (!await save(next)) return formErr.value = errLine.value
  if (form.value.password) {
    const r = await window.api.setPassword(accId, form.value.password)
    if (!r.ok) return formErr.value = r.error
    data.value = r.data
  }
  dialog.value = null; openDetail(accId)
}
function cancelForm() {
  if (formDirty.value) dialog.value = { kind: 'discard' }
  else go(form.value.id ? 'detail' : 'list')
}
function onIdentityToggle(identity) {
  formDirty.value = true
  if (form.value.identityIds.includes(identity.id) && !(form.value.relKinds[identity.id] || []).length)
    form.value.relKinds[identity.id] = defaultKinds(identity.type)
}
async function addIdentityInline(type) {
  if (type === 'payment') return go('payments')
  if (type === 'phone') return openPhoneForm(null, true)
  dialog.value = { kind: 'new-identity', type, label: '' }
}
// 手机号资料表单（国家/省/市/运营商/套餐）：新建内联与编辑共用，布局不变
function openPhoneForm(identity, inline = false) {
  const base = identity ? normalizePhone(identity) : { ...PHONE_DEFAULTS, label: '' }
  dialog.value = { kind: 'phone-form', inline, error: '', form: { id: identity?.id || null,
    label: base.label || '', country: base.country, dialCode: base.dialCode, province: base.province,
    city: base.city, carrier: base.carrier, planName: base.planName,
    monthlyFee: base.monthlyFee ?? '', dataGB: base.dataGB ?? '', voiceMinutes: base.voiceMinutes ?? '',
    renewDate: base.renewDate || '' } }
}
async function savePhoneForm() {
  const f = dialog.value.form
  const num = v => v === '' ? null : Number(v)
  if (!f.label.trim()) return dialog.value.error = '手机号显示名不能为空'
  for (const [k, name] of [['monthlyFee','月费'],['dataGB','流量'],['voiceMinutes','通话分钟']])
    if (f[k] !== '' && !(Number.isFinite(Number(f[k])) && Number(f[k]) >= 0))
      return dialog.value.error = name + '须为不小于0的数字'
  if (f.renewDate && !/^\d{4}-\d{2}-\d{2}$/.test(f.renewDate))
    return dialog.value.error = '套餐到期/续费日格式须为 YYYY-MM-DD'
  const fields = { label: f.label.trim(), country: f.country.trim() || '中国', dialCode: f.dialCode.trim() || '+86',
    province: f.province.trim(), city: f.city.trim(), carrier: f.carrier, planName: f.planName.trim(),
    monthlyFee: num(f.monthlyFee), dataGB: num(f.dataGB), voiceMinutes: num(f.voiceMinutes), renewDate: f.renewDate }
  const next = cloneData(); let id = f.id
  if (id) Object.assign(next.identities.find(i => i.id === id), fields)
  else { id = uid('id'); next.identities.push({ id, type: 'phone', ...fields }) }
  if (!await save(next)) return dialog.value.error = errLine.value
  const inline = dialog.value.inline; dialog.value = null
  if (inline && form.value) {
    if (!form.value.identityIds.includes(id)) form.value.identityIds.push(id)
    form.value.relKinds[id] = defaultKinds('phone'); formDirty.value = true
  } else if (page.value === 'relations') relId.value = id
}
async function confirmNewIdentity() {
  const label = dialog.value.label.trim()
  if (!label) return
  const next = cloneData(); const id = uid('id')
  next.identities.push({ id, type: dialog.value.type, label })
  if (!await save(next)) return
  form.value.identityIds.push(id)
  form.value.relKinds[id] = defaultKinds(dialog.value.type)
  formDirty.value = true; dialog.value = null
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
async function confirmReveal(master) {
  const r = await window.api.revealPassword(detail.value.id, master)
  if (!r.ok) { dialog.value = { kind: 'reveal', error: r.error }; return }
  dialog.value = null; revealed.value = r.password
  clearTimeout(revealTimer); revealTimer = setTimeout(() => revealed.value = '', 15000) // 原型㉛15秒隐藏
}
async function deleteAccount() {
  const next = cloneData()
  next.accounts = next.accounts.filter(a => a.id !== detail.value.id)
  next.bindings = next.bindings.filter(b => b.accountId !== detail.value.id)
  for (const a of next.accounts) if (a.dependsOnId === detail.value.id) a.dependsOnId = null
  if (!await save(next)) return
  await window.api.setPassword(detail.value.id, '')
  const r = await window.api.getData(); if (r.ok) data.value = r.data
  dialog.value = null; go('list')
}
function rowContextMenu(e, a) {
  e.preventDefault()
  dialog.value = { kind: 'row-menu', account: a, x: e.clientX, y: e.clientY }
}
// ---- 关系页 33-40 ----
async function confirmAddBinding(accountId) {
  const kinds = dialog.value.kinds?.length ? [...dialog.value.kinds] : defaultKinds(relType.value)
  const next = cloneData()
  const exist = next.bindings.find(b => b.accountId === accountId && b.identityId === relIdentity.value.id)
  if (exist) exist.kinds = [...new Set([...(exist.kinds || []), ...kinds])]
  else next.bindings.push({ accountId, identityId: relIdentity.value.id, kinds })
  if (await save(next)) dialog.value = null
}
function openAddBinding() { dialog.value = { kind: 'add-binding', kinds: defaultKinds(relType.value) } }
// ---- 银行卡 51-58 ----
async function saveCard() {
  cardErr.value = ''
  if (!cardForm.value.bank.trim()) return cardErr.value = '银行不能为空'
  if (!/^\d{4}$/.test(cardForm.value.last4.trim())) return cardErr.value = '后四位必须是4位数字' // 原型㊶
  const next = cloneData()
  const label = `${cardForm.value.bank.trim()}${cardForm.value.cardType} ····${cardForm.value.last4.trim()}`
  if (cardForm.value.id) {
    const c = next.identities.find(i => i.id === cardForm.value.id)
    Object.assign(c, { bank: cardForm.value.bank.trim(), cardType: cardForm.value.cardType,
      last4: cardForm.value.last4.trim(), label })
  } else next.identities.push({ id: uid('id'), type: 'bank', bank: cardForm.value.bank.trim(),
    cardType: cardForm.value.cardType, last4: cardForm.value.last4.trim(), label })
  if (await save(next)) cardForm.value = null
}
async function deleteCard(card) {
  const next = cloneData()
  next.identities = next.identities.filter(i => i.id !== card.id)
  next.bindings = next.bindings.filter(b => b.identityId !== card.id)
  for (const i of next.identities) if (i.type === 'payment' && i.bankId === card.id) i.bankId = null
  if (await save(next)) dialog.value = null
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
      currency: pay.currency || '', tail: pay.tail || '', bankId: pay.bankId || '', platform: pay.platform || '', note: pay.note || '' }
    : { id: null, label: '', payType: '手机钱包', region: '中国大陆', currency: 'CNY', tail: '', bankId: '', platform: '', note: '' }
}
async function savePayment() {
  payErr.value = ''
  const f = payForm.value
  if (!f.label.trim()) return payErr.value = '支付工具名称不能为空'
  if (f.tail && !/^\d{4}$/.test(f.tail.trim())) return payErr.value = '尾号只能是4位数字（只记后四位）'
  for (const v of [f.label, f.platform, f.note, f.tail]) if (looksSecret(v))
    return payErr.value = '禁止保存完整卡号/私钥/助记词，只记尾号和平台'
  const fields = { label: f.label.trim(), payType: f.payType, region: f.region, currency: f.currency.trim(),
    tail: f.tail.trim(), bankId: f.bankId || null, platform: f.platform.trim(), note: f.note.trim() }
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
  data.value = r.data; dialog.value = null; settingsMsg.value = '备份已恢复'
}
async function viewLog() { const r = await window.api.readLog(); logText.value = r.text || '（暂无日志）'; dialog.value = { kind: 'log' } }
async function checkUpdate() {
  updateMsg.value = '正在检查…'
  const r = await window.api.checkUpdate()
  if (!r.ok) return updateMsg.value = r.error
  if (r.status === 'no-release') return updateMsg.value = '暂无发布版本，无法确认是否最新'
  updateMsg.value = compareVersion(r.latest, status.value.version) > 0
    ? `有新版本 ${r.latest}，请到 GitHub 下载` : `已是最新版本（${status.value.version}）`
}
</script>
<template>
  <div v-if="!status" class="center">加载中…</div>
  <!-- 解锁/首次设置 ①⑬ -->
  <div v-else-if="!data" class="unlock-wrap">
    <div class="unlock card">
      <div class="brand-big">◉ 个人信息</div>
      <template v-if="!status.hasVault">
        <p>首次使用：设置主密码。数据本地加密存储，不上云。<br>主密码忘了数据无法恢复，请记牢。</p>
        <input v-model="setupInput" type="password" placeholder="设置主密码（至少6位）" @keyup.enter="doSetup">
        <input v-model="setupInput2" type="password" placeholder="再输入一次" @keyup.enter="doSetup">
        <div v-if="unlockErr" class="err">{{ unlockErr }}</div>
        <button class="btn pri" @click="doSetup">设置并进入</button>
        <p class="small">进入后有一批示例假数据，熟悉后可逐个删除。</p>
      </template>
      <template v-else>
        <p>输入主密码解锁</p>
        <input v-model="masterInput" type="password" placeholder="主密码" @keyup.enter="doUnlock">
        <div v-if="unlockErr" class="err">{{ unlockErr }}</div>
        <button class="btn pri" @click="doUnlock">解锁</button>
        <button v-if="status.touchId?.ok && status.touchId?.enabled" class="btn" @click="touchIdUnlock">👆 用 Touch ID 解锁</button>
        <p v-if="status.touchId?.enabled && !status.touchId?.ok" class="small">{{ status.touchId.reason }}，请用主密码解锁</p>
      </template>
    </div>
  </div>
  <div v-else class="app">
    <aside class="side">
      <div class="brand">◉ 个人信息</div>
      <div class="nav" :class="{ on: page === 'overview' }" @click="go('overview')">总览</div>
      <div class="nav" :class="{ on: ['list','detail','form'].includes(page) }" @click="openList()">账号列表</div>
      <div class="nav" :class="{ on: page === 'relations' }" @click="go('relations')">绑定关系</div>
      <div class="nav" :class="{ on: page === 'cards' }" @click="go('cards')">银行卡</div>
      <div class="nav" :class="{ on: page === 'payments' }" @click="go('payments')">钱包 / 支付</div>
      <div class="nav" :class="{ on: page === 'settings' }" @click="go('settings')">设置 / 安全</div>
      <div class="side-foot">本地加密<br>不上云</div>
    </aside>
    <main class="main">
      <div v-if="errLine" class="err">{{ errLine }}</div>

      <!-- 第1页 总览 7-14 -->
      <section v-if="page === 'overview'">
        <div v-if="!st.total" class="empty">还没有账号，点新增账号开始<br><button class="btn pri" @click="openForm(null)">＋ 新增账号</button></div>
        <template v-else>
          <div class="row">
            <div class="card click" @click="openList()"><b class="t">账号总数</b><div class="big">{{ st.total }}</div>
              <small>{{ st.byCategory.filter(c => c.count).map(c => c.name + c.count).join(' · ') }}</small></div>
            <div class="card click" @click="openList('bound')"><b class="t">绑定完整度</b><div class="big">{{ st.coverage }}%</div>
              <div class="bar"><i :style="{ width: st.coverage + '%' }"></i></div>
              <small>{{ st.bound }}/{{ st.total }} 个账号已绑手机或微信</small></div>
            <div class="card click" @click="openList('unbound')"><b class="t">待补绑定</b><div class="big red">{{ st.unbound }}</div>
              <small>没绑手机/微信/邮箱的账号</small></div>
          </div>
          <div class="row" style="margin-top:10px">
            <div class="card" style="flex:1.2"><b class="t">分类占比</b>
              <div style="text-align:center;margin:8px 0">
                <svg width="170" height="170" viewBox="0 0 42 42">
                  <circle v-for="s in pieSegments" :key="s.name" cx="21" cy="21" r="15.9" fill="none"
                    :stroke="s.color" stroke-width="7" :stroke-dasharray="s.dash" :stroke-dashoffset="s.offset"
                    class="pie-seg" @click="openList('all', s.name)"><title>{{ s.name }} {{ s.count }} · {{ s.pct }}%</title></circle>
                </svg></div>
              <div class="legend"><span v-for="s in pieSegments" :key="s.name" class="click" @click="openList('all', s.name)">
                <i class="dot" :style="{ background: s.color }"></i>{{ s.name }} {{ s.count }} · {{ s.pct }}%</span></div>
            </div>
            <div class="card"><b class="t">身份一览</b><br>
              <span v-for="ic in st.identityCounts" :key="ic.type" class="chip click"
                :class="IDENTITY_META[ic.type].chip" @click="openRelations(ic.type)">
                {{ IDENTITY_META[ic.type].label }} {{ ic.count }} {{ ic.type === 'bank' ? '张' : '个' }}</span><br>
              <small>点任意一个 → 跳绑定关系页，看它绑了哪些 App</small><br>
              <small>手机号月费合计：<b>{{ st.phoneMonthlyFee }} 元/月</b>（{{ st.phoneCount }} 个号，只算填了月费的）</small>
              <div v-for="i in data.identities.filter(x => x.type === 'phone')" :key="i.id" class="small">
                📱 {{ i.label }}：{{ phoneSummary(i) }}</div>
              <div style="margin-top:10px">
                <button class="btn pri" @click="openForm(null)">＋ 新增账号</button>
                <button class="btn" @click="openList('unbound')">查看待补绑定</button>
              </div></div>
          </div>
          <div class="card" style="margin-top:10px"><b class="t">根账号（73：被其他账号依赖，出问题会连带影响）</b><br>
            <template v-if="roots.length">
              <span v-for="r in roots" :key="r.account.id" class="chip click" @click="openDetail(r.account.id)">
                {{ r.account.name }} · 被 {{ r.dependents.length }} 个账号依赖</span><br>
              <small>点根账号 → 详情看依赖它的全部账号</small>
            </template>
            <small v-else>暂无根账号：在编辑账号时选“依赖账号”即可标记</small>
          </div>
          <div class="card" style="margin-top:10px"><b class="t">产品系列（全家桶：一个账号通用，如 Google→YouTube/Gmail/Photos）</b><br>
            <span v-for="f in st.byFamily" :key="f.name" class="chip click" @click="openList('all', '全部', f.name)">
              {{ f.name }} {{ f.count }} · {{ f.pct }}%</span><br>
            <small>点系列 → 列表只看该系列；系列看全家桶，根账号看谁依赖谁，绑定看手机/微信/邮箱/卡</small>
          </div>
          <div class="card" style="margin-top:10px"><b class="t">钱包 / 支付（银行卡 → 钱包/平台 → App 付款）</b><br>
            <span class="chip click" @click="go('payments')">支付工具 {{ st.paymentCount }} 个</span>
            <span v-for="r in st.byPaymentRegion" :key="r.name" class="chip y click"
              @click="payRegion = r.name; go('payments')">{{ r.name }} {{ r.count }}</span><br>
            <small>各国支付不一样：点地区 → 支付页只看该地区；如汇丰信用卡 → Apple Pay → App Store</small>
          </div>
        </template>
      </section>

      <!-- 第2页 账号列表 15-23 -->
      <section v-if="page === 'list'">
        <div class="toolbar">
          <input v-model="listQuery" class="search" placeholder="搜索账号名 / 用户名…" @input="listPage = 1">
          <button v-for="c in ['全部', ...CATEGORIES]" :key="c" class="btn" :class="{ pri: listCategory === c }"
            @click="listCategory = c; listPage = 1">{{ c }}</button>
          <select v-model="listFamily" @change="listPage = 1" style="min-width:110px">
            <option>全部</option><option v-for="f in [...new Set([...FAMILIES, ...data.accounts.map(a => a.family).filter(Boolean)])]" :key="f">{{ f }}</option></select>
          <select v-model="listRegion" @change="listPage = 1" style="min-width:110px">
            <option>全部</option><option v-for="r in REGIONS" :key="r">{{ r }}</option></select>
          <button class="btn pri" @click="openForm(null)">＋ 新增</button>
        </div>
        <div v-if="listMode !== 'all'" class="small" style="margin:6px 0">
          当前筛选：{{ listMode === 'bound' ? '已绑手机或微信' : '待补绑定' }}
          <button class="btn sm" @click="listMode = 'all'">清除筛选</button></div>
        <table>
          <tr><th>账号</th><th>系列</th><th>地区</th><th>分类</th><th>用户名（脱敏）</th><th>密码（密文）</th><th>已绑身份</th><th></th></tr>
          <tr v-for="a in pageRows" :key="a.id" class="click" @click="openDetail(a.id)" @contextmenu="rowContextMenu($event, a)">
            <td>{{ a.name }}</td><td>{{ a.family || '其他' }}</td><td>{{ a.region || '' }}</td><td>{{ a.category }}</td><td>{{ maskUsername(a.username) }}</td><td>{{ maskPassword(data.hasPassword?.[a.id]) }}</td>
            <td><span v-if="boundTypes(a).length">{{ boundTypes(a).join('·') }}</span><span v-else class="red">未绑定</span></td>
            <td><button class="btn sm">详情</button></td></tr>
          <tr v-if="!pageRows.length"><td colspan="8" class="empty-cell">没有找到匹配的账号</td></tr>
        </table>
        <div style="margin-top:8px">
          <button class="btn" :disabled="listPage <= 1" @click="listPage--">上一页</button>
          第 {{ listPage }} / {{ pageCount }} 页（每页10条，共{{ filtered.length }}条）
          <button class="btn" :disabled="listPage >= pageCount" @click="listPage++">下一页</button>
        </div>
      </section>

      <!-- 第3页 账号详情 24-32 -->
      <section v-if="page === 'detail' && detail">
        <div class="detail-title">{{ detail.name }} <span class="chip">{{ detail.category }}</span> <span class="chip b">{{ detail.family || '其他' }}</span><span v-if="detail.region" class="chip y">{{ detail.region }}</span></div>
        <div class="formrow"><span class="lb">用户名</span> {{ detail.username || '' }}
          <button class="btn sm" @click="copyText(detail.username, 'username')">{{ copied === 'username' ? '已复制' : '复制' }}</button></div>
        <div class="formrow"><span class="lb">密码</span>
          <span v-if="revealed">{{ revealed }}</span><span v-else>{{ maskPassword(data.hasPassword?.[detail.id]) }}</span>
          <button class="btn sm" @click="dialog = { kind: 'reveal' }">查看</button>
          <button class="btn sm" @click="copyPassword">{{ copied === 'password' ? '已复制' : '复制密码' }}</button>
          <small v-if="!data.hasPassword?.[detail.id]">点编辑可存入加密保险库</small><small v-else-if="!revealed">固定10位密文，不显示真实长度；点查看输主密码显示明文</small>
          <small v-else-if="revealed">15秒后自动隐藏</small></div>
        <div class="formrow"><span class="lb">系列 / 地区</span> {{ detail.family || '其他' }}<span v-if="detail.region"> · {{ detail.region }}</span></div>
        <div class="formrow"><span class="lb">登录方式</span> {{ detail.loginMethod || '未填写（点编辑补充）' }}</div>
        <div class="formrow"><span class="lb">依赖账号</span>
          <template v-if="detail.dependsOnId">
            <span class="link" @click="openDetail(detail.dependsOnId)">{{ accountName(detail.dependsOnId) }}</span>
            <small> 依赖链：{{ detailChain.map(a => a.name).join(' → ') }}</small>
          </template>
          <span v-else>无（独立账号）</span></div>
        <div v-if="detailDependents.length" class="formrow"><span class="lb">被依赖</span>
          <span v-for="(a, idx) in detailDependents" :key="a.id"><span class="link" @click="openDetail(a.id)">{{ a.name }}</span>{{ idx < detailDependents.length - 1 ? ' · ' : '' }}</span>
          <small>（根账号，这个账号出问题会连带它们）</small></div>
        <div class="formrow"><span class="lb">备注</span> {{ detail.note || '' }}</div>
        <div class="card" style="margin-top:10px"><b class="t">关联身份（按类型分组，点任意一个跳转）</b>
          <div v-for="g in relationsByKind(data, detail.id)" :key="g.kind" style="margin:6px 0">
            <b>{{ g.label }}：</b>
            <span v-for="i in g.identities" :key="i.id" class="chip click" :class="IDENTITY_META[i.type].chip"
              @click="i.type === 'bank' ? go('cards') : i.type === 'payment' ? go('payments') : openRelations(i.type, i.id)">
              {{ IDENTITY_META[i.type].icon }} {{ IDENTITY_META[i.type].label }} {{ i.label }} →</span>
          </div>
          <span v-if="!bindingsOf(data, detail.id).length" class="red">未绑定任何身份，点编辑补充</span>
          <small>同一身份可同时是登录+找回+通知；点手机号看这个号绑的全部 App，点银行卡去银行卡页</small></div>
        <div style="margin-top:12px">
          <button class="btn pri" @click="openForm(detail)">编辑</button>
          <button class="btn danger" @click="dialog = { kind: 'delete-account' }">删除账号</button>
          <button class="btn" @click="go('list')">← 返回列表</button>
        </div>
      </section>

      <!-- 第4页 绑定关系图 33-40 -->
      <section v-if="page === 'relations'">
        <div class="toolbar">
          <button v-for="(m, t) in IDENTITY_META" :key="t" class="btn" :class="{ pri: relType === t }"
            @click="relType = t; relId = null">{{ m.icon }} {{ m.label }}</button>
          <select v-if="relIdentities.length" :value="relIdentity?.id" @change="relId = $event.target.value">
            <option v-for="i in relIdentities" :key="i.id" :value="i.id">{{ i.label }}</option>
          </select>
        </div>
        <div v-if="!relIdentity" class="empty">还没有{{ IDENTITY_META[relType].label }}，在新增账号时可当场新建
          <template v-if="relType === 'phone'"><br><button class="btn pri" @click="openPhoneForm(null)">＋ 新增手机号</button></template></div>
        <template v-else>
          <div class="center-node">{{ IDENTITY_META[relType].icon }} {{ relIdentity.label }}<br>
            <small v-if="relType === 'phone'">{{ phoneSummary(relIdentity) }}<br></small>
            <small v-if="relType === 'payment'">{{ paymentSummary(relIdentity) }}<br>支付链：{{ paymentChain(data, relIdentity.id)?.text }}<br></small>
            <small>绑了 {{ relAccounts.length }} 个 App</small></div>
          <div v-if="!relAccounts.length" class="empty">还没有绑定任何 App，点下方按钮添加</div>
          <div v-else class="row">
            <div v-for="g in relGroups" :key="g.name" class="card"><b class="t">{{ g.name }}（{{ g.items.length }}）</b><br>
              <span v-for="(a, idx) in g.items" :key="a.id"><span class="link" @click="openDetail(a.id)">{{ a.name }}</span><small>（{{ kindLabels(kindsOf(data, a.id, relIdentity.id)).join('/') }}）</small>{{ idx < g.items.length - 1 ? ' · ' : '' }}</span>
            </div>
          </div>
          <div style="margin-top:10px"><small>点任意 App 名 → 跳它的详情页；</small>
            <button class="btn" @click="openAddBinding">＋ 给这个{{ IDENTITY_META[relType].label }}加绑定</button>
            <button class="btn" v-if="relType === 'phone'" @click="openPhoneForm(relIdentity)">编辑手机号资料</button>
            <button class="btn" v-if="relIdentities.length > 1"
              @click="relId = relIdentities[(relIdentities.findIndex(i => i.id === relIdentity.id) + 1) % relIdentities.length].id">
              换个{{ IDENTITY_META[relType].label }}看</button>
          </div>
        </template>
      </section>

      <!-- 第5页 新增/编辑 41-50 -->
      <section v-if="page === 'form' && form" @input="formDirty = true">
        <div class="detail-title">{{ form.id ? '编辑账号' : '新增账号' }}</div>
        <div class="formrow"><span class="lb">账号名称*</span>
          <input v-model="form.name" :class="{ invalid: formErr && !form.name.trim() }" placeholder="如：ChatGPT">
          <span class="lb" style="width:56px">分类*</span>
          <select v-model="form.category"><option v-for="c in CATEGORIES" :key="c">{{ c }}</option></select></div>
        <div class="formrow"><span class="lb">产品系列</span>
          <input v-model="form.family" list="family-list" placeholder="如 谷歌系列，可自定义" style="min-width:140px">
          <datalist id="family-list"><option v-for="f in FAMILIES" :key="f" :value="f"></option></datalist>
          <span class="lb" style="width:56px">地区</span>
          <input v-model="form.region" list="region-list" placeholder="如 美国/中国大陆" style="min-width:140px">
          <datalist id="region-list"><option v-for="r in REGIONS" :key="r" :value="r"></option></datalist>
          <small>苹果/iCloud 必填地区；留空系列按名称自动归类</small></div>
        <div class="formrow"><span class="lb">用户名</span><input v-model="form.username" placeholder="邮箱 / 手机号 / ID"></div>
        <div class="formrow"><span class="lb">密码（可选）</span><input v-model="form.password" type="password" placeholder="••••••••••">
          <small>存入加密保险库，不填也可以{{ form.id && data.hasPassword?.[form.id] ? '；留空保持原密码' : '' }}</small></div>
        <div class="formrow"><span class="lb">登录方式</span>
          <select v-model="form.loginMethod"><option value="">未填写</option>
            <option v-for="m in LOGIN_METHODS" :key="m">{{ m }}</option></select>
          <span class="lb" style="width:76px">依赖账号</span>
          <select v-model="form.dependsOnId"><option value="">无（独立账号）</option>
            <option v-for="a in data.accounts.filter(x => x.id !== form.id && !wouldCycle(data, form.id || '__new__', x.id))"
              :key="a.id" :value="a.id">{{ a.name }}</option></select>
          <small>如 YouTube 依赖 Google；不能成环</small></div>
        <div class="card"><b class="t">关联身份（可多选；每个身份再选类型：登录/找回/付款/通知）</b>
          <div v-for="(m, t) in IDENTITY_META" :key="t" style="margin:6px 0">
            {{ m.icon }} {{ m.label }}：
            <span v-for="i in data.identities.filter(x => x.type === t)" :key="i.id" style="display:inline-block;margin:2px 6px 2px 0">
              <label class="chip click" :class="m.chip">
                <input type="checkbox" :value="i.id" v-model="form.identityIds" @change="onIdentityToggle(i)"
                  :title="i.type === 'phone' ? phoneSummary(i) : ''"> {{ i.label }}<small v-if="i.type === 'phone' && i.monthlyFee != null">（{{ i.monthlyFee }}元/月）</small></label>
              <label v-for="k in RELATION_KINDS" :key="k" v-show="form.identityIds.includes(i.id)" class="small click">
                <input type="checkbox" :value="k" v-model="form.relKinds[i.id]"> {{ RELATION_META[k].short }}</label>
            </span>
            <span v-if="!data.identities.some(x => x.type === t)" class="small">暂无</span>
            <button v-if="t === 'payment'" class="btn sm" @click="go('payments')">＋新支付工具</button>
            <button v-else-if="t !== 'bank'" class="btn sm" @click="addIdentityInline(t)">＋新{{ m.label }}</button>
            <button v-else class="btn sm" @click="go('cards')">＋新银行卡</button>
          </div>
          <small>旧绑定迁移默认：银行卡=付款，其余=登录，在这里改</small>
        </div>
        <div class="formrow"><span class="lb">备注</span><input v-model="form.note" style="min-width:320px" placeholder="订阅到期日、用途等"></div>
        <div v-if="formErr" class="err">{{ formErr }}</div>
        <div><button class="btn pri" @click="saveForm()">保存</button>
          <button class="btn" @click="cancelForm">取消</button></div>
      </section>

      <!-- 第6页 银行卡 51-58 -->
      <section v-if="page === 'cards'">
        <div v-if="!bankCards.length && !cardForm" class="empty">还没有银行卡<br>
          <button class="btn pri" @click="cardForm = { bank: '', cardType: '信用卡', last4: '' }">＋ 新增银行卡</button></div>
        <div class="row" style="flex-wrap:wrap">
          <div v-for="c in bankCards" :key="c.id" class="card" style="min-width:240px">
            <b class="t">{{ c.bank }} · {{ c.cardType }}</b>
            <div class="big" style="font-size:20px">···· {{ c.last4 }}</div>
            <small>绑了 {{ accountsOfIdentity(data, c.id).length }} 个 App<template v-if="accountsOfIdentity(data, c.id).length">：{{ accountsOfIdentity(data, c.id).slice(0, 3).map(a => a.name).join('、') }}{{ accountsOfIdentity(data, c.id).length > 3 ? '…' : '' }}</template></small><br>
            <small v-if="paymentsOfBank(data, c.id).length">出钱给：{{ paymentsOfBank(data, c.id).map(p => p.label).join('、') }}<br></small>
            <button class="btn sm" @click="openRelations('bank', c.id)">看绑定的App</button>
            <button class="btn sm" @click="cardForm = { id: c.id, bank: c.bank, cardType: c.cardType, last4: c.last4 }">编辑</button>
            <button class="btn sm danger" @click="dialog = { kind: 'delete-card', card: c }">删除</button>
          </div>
        </div>
        <div style="margin-top:12px" v-if="bankCards.length">
          <button class="btn pri" @click="cardForm = { bank: '', cardType: '信用卡', last4: '' }">＋ 新增银行卡</button></div>
        <div v-if="cardForm" class="card" style="margin-top:12px"><b class="t">{{ cardForm.id ? '编辑银行卡' : '新增银行卡表单' }}</b><br>
          <span class="lb">银行</span><input v-model="cardForm.bank" placeholder="如：汇丰银行">
          <span class="lb" style="width:56px">卡种</span>
          <select v-model="cardForm.cardType"><option>信用卡</option><option>储蓄卡</option></select><br>
          <span class="lb" style="margin-top:8px">后四位</span><input v-model="cardForm.last4" maxlength="4" style="min-width:110px" placeholder="1234">
          <small>只填后四位，没有完整卡号/CVV 输入框，这是故意的</small>
          <div v-if="cardErr" class="err">{{ cardErr }}</div>
          <div style="margin-top:8px"><button class="btn pri" @click="saveCard">保存</button>
            <button class="btn" @click="cardForm = null">取消</button></div>
        </div>
      </section>

      <!-- 钱包/支付页：银行卡->钱包/平台->App -->
      <section v-if="page === 'payments'">
        <div class="toolbar">
          <select v-model="payRegion" style="min-width:120px"><option>全部</option>
            <option v-for="r in [...new Set([...PAYMENT_REGIONS, ...allPayments.map(p => p.region).filter(Boolean)])]" :key="r">{{ r }}</option></select>
          <select v-model="payType" style="min-width:120px"><option>全部</option>
            <option v-for="t in PAYMENT_TYPES" :key="t">{{ t }}</option></select>
          <button class="btn pri" @click="openPayForm(null)">＋ 新增支付工具</button>
          <small>共 {{ allPayments.length }} 个，当前筛选 {{ payments.length }} 个；只记尾号/平台，绝不存完整卡号/私钥/助记词</small>
        </div>
        <div v-if="!allPayments.length && !payForm" class="empty">还没有支付工具<br>
          <button class="btn pri" @click="openPayForm(null)">＋ 新增支付工具</button></div>
        <div v-else-if="!payments.length" class="empty">该地区/类型下没有支付工具</div>
        <div class="row" style="flex-wrap:wrap;margin-top:10px">
          <div v-for="pay in payments" :key="pay.id" class="card" style="min-width:260px">
            <b class="t">👛 {{ pay.label }}</b> <span class="chip y">{{ pay.payType }}</span>
            <span v-if="pay.region" class="chip b">{{ pay.region }}</span><br>
            <small>{{ paymentSummary(pay) }}</small><br>
            <small>支付链：{{ paymentChain(data, pay.id)?.text }}</small><br>
            <small v-if="pay.note">{{ pay.note }}<br></small>
            <button class="btn sm" @click="openRelations('payment', pay.id)">看付款的App</button>
            <button class="btn sm" @click="openPayForm(pay)">编辑</button>
            <button class="btn sm danger" @click="dialog = { kind: 'delete-payment', pay }">删除</button>
          </div>
        </div>
        <div v-if="payForm" class="card" style="margin-top:12px"><b class="t">{{ payForm.id ? '编辑支付工具' : '新增支付工具' }}</b><br>
          <span class="lb">名称*</span><input v-model="payForm.label" placeholder="如 Apple Pay / PayPal / 八达通">
          <span class="lb" style="width:56px">类型</span>
          <select v-model="payForm.payType"><option v-for="t in PAYMENT_TYPES" :key="t">{{ t }}</option></select><br>
          <span class="lb">国家/地区</span>
          <select v-model="payForm.region"><option value="">未填写</option><option v-for="r in PAYMENT_REGIONS" :key="r">{{ r }}</option></select>
          <span class="lb" style="width:56px">币种</span>
          <input v-model="payForm.currency" list="currency-list" style="min-width:110px" placeholder="CNY/USD/HKD">
          <datalist id="currency-list"><option v-for="c in CURRENCIES" :key="c" :value="c"></option></datalist><br>
          <span class="lb">尾号</span><input v-model="payForm.tail" maxlength="4" style="min-width:110px" placeholder="后四位">
          <span class="lb" style="width:76px">出钱银行卡</span>
          <select v-model="payForm.bankId"><option value="">无（余额/未绑卡）</option>
            <option v-for="c in bankCards" :key="c.id" :value="c.id">{{ c.label }}</option></select><br>
          <span class="lb">平台</span><input v-model="payForm.platform" placeholder="如 Apple 钱包 / 示例交易所">
          <span class="lb" style="width:56px">备注</span><input v-model="payForm.note" style="min-width:220px" placeholder="用途等">
          <br><small>加密货币只记平台和币种；表单拒绝完整卡号、私钥、助记词</small>
          <div v-if="payErr" class="err">{{ payErr }}</div>
          <div style="margin-top:8px"><button class="btn pri" @click="savePayment">保存</button>
            <button class="btn" @click="payForm = null">取消</button></div>
        </div>
      </section>

      <!-- 第7页 设置/安全 59-68 -->
      <section v-if="page === 'settings'">
        <div v-if="settingsMsg" class="ok-line">{{ settingsMsg }}</div>
        <div class="card"><b class="t">安全</b><br>
          <button class="btn" @click="dialog = { kind: 'change-pw' }">修改主密码</button>
          <label>自动锁定：<select :value="data.settings?.lockMinutes ?? 5" @change="setLockMinutes($event.target.value)">
            <option :value="1">1分钟</option><option :value="5">5分钟</option><option :value="15">15分钟</option>
            <option :value="30">30分钟</option><option :value="0">不自动</option></select></label>
          <button class="btn" @click="lockNow">立即锁定</button><br>
          <label>Touch ID 解锁：
            <input type="checkbox" :checked="status.touchId?.enabled" :disabled="!status.touchId?.ok"
              @change="$event.target.checked ? dialog = { kind: 'touchid-enable' } : touchIdDisable()">
            {{ status.touchId?.enabled ? '已开启' : '未开启' }}</label>
          <small v-if="!status.touchId?.ok"> {{ status.touchId?.reason || '不可用' }}，开关禁用</small>
          <small v-else> 开启先验主密码+指纹，主密码经钥匙串加密存本地；改主密码后失效需重新开启；主密码永远是根</small><br>
          <small>锁定后回到解锁页；主密码忘了数据无法恢复（加密的代价）</small><br>
          <small>加密算法：scrypt(N=65536,r=8,p=1,随机32字节盐) 派生密钥 + AES-256-GCM(随机12字节IV,128位认证标签)；不用 MD5（哈希不可逆且已破解）。密码默认固定10位圆点密文显示，输主密码才显示明文15秒。</small></div>
        <div class="card" style="margin-top:10px"><b class="t">备份与导出</b><br>
          <button class="btn" @click="exportBackup">导出加密备份</button>
          <button class="btn" @click="dialog = { kind: 'import' }">导入备份恢复</button><br>
          <small>备份文件同样加密；导出不含明文密码</small></div>
        <div class="card" style="margin-top:10px"><b class="t">数据与日志目录</b><br>
          数据：{{ status.dataDir }}/vault.enc<br>
          日志：{{ status.logFile }}<br>
          <button class="btn" @click="window.api.openDataDir()">打开数据目录</button>
          <button class="btn" @click="viewLog">查看日志</button></div>
        <div class="card" style="margin-top:10px"><b class="t">关于</b> 版本 {{ status.version }}
          <button class="btn" @click="checkUpdate">检查更新</button>
          <span v-if="updateMsg" class="small">{{ updateMsg }}</span></div>
      </section>
    </main>

    <!-- 隐藏弹框：删除/密码/改密/导入/右键/加绑定/新身份/日志 -->
    <div v-if="dialog" class="overlay" @click.self="dialog = null">
      <div v-if="dialog.kind === 'row-menu'" class="context-menu" :style="{ left: dialog.x + 'px', top: dialog.y + 'px' }">
        <div @click="dialog = null; openForm(dialog.account)">编辑</div>
        <div @click="copyText(dialog.account.username, 'username'); dialog = null">复制用户名</div>
        <div @click="detailId = dialog.account.id; dialog = { kind: 'delete-account' }">删除</div>
      </div>
      <div v-else class="dialog card">
        <template v-if="dialog.kind === 'delete-account'">
          <p>删除 {{ detail?.name }}？绑定关系一并删除，此操作不可恢复</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deleteAccount">确认删除</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-card'">
          <p>删除后，{{ accountsOfIdentity(data, dialog.card.id).length }} 个 App 的支付绑定记录一并解除</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deleteCard(dialog.card)">确认删除</button>
        </template>
        <template v-else-if="dialog.kind === 'delete-payment'">
          <p>删除支付工具 {{ dialog.pay.label }}？{{ accountsOfIdentity(data, dialog.pay.id).length }} 个 App 的付款绑定一并解除，银行卡本身不删</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn danger" @click="deletePayment(dialog.pay)">确认删除</button>
        </template>
        <template v-else-if="dialog.kind === 'reveal'">
          <p>输入主密码确认查看</p>
          <input ref="revealInput" type="password" placeholder="主密码"
            @keyup.enter="confirmReveal($event.target.value)">
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="confirmReveal($refs.revealInput.value)">确认查看</button>
        </template>
        <template v-else-if="dialog.kind === 'dup-name'">
          <p>已有同名账号，是否仍要保存</p>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="saveForm(true)">仍要保存</button>
        </template>
        <template v-else-if="dialog.kind === 'discard'">
          <p>放弃修改？</p>
          <button class="btn" @click="dialog = null">继续编辑</button>
          <button class="btn danger" @click="dialog = null; go(form.id ? 'detail' : 'list')">放弃</button>
        </template>
        <template v-else-if="dialog.kind === 'new-identity'">
          <p>新建{{ IDENTITY_META[dialog.type].label }}</p>
          <input v-model="dialog.label" :placeholder="dialog.type === 'email' ? '邮箱地址' : '显示名，如 138****0000'"
            @keyup.enter="confirmNewIdentity">
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="confirmNewIdentity">新建并勾选</button>
        </template>
        <template v-else-if="dialog.kind === 'phone-form'">
          <p><b>{{ dialog.form.id ? '编辑手机号资料' : '新建手机号' }}</b></p>
          <label class="small">手机号/显示名*</label><input v-model="dialog.form.label" placeholder="如 138****0000（主号）">
          <div class="row">
            <span style="flex:1"><label class="small">国家</label><input v-model="dialog.form.country" placeholder="中国"></span>
            <span style="flex:1"><label class="small">区号</label><input v-model="dialog.form.dialCode" placeholder="+86"></span>
          </div>
          <div class="row">
            <span style="flex:1"><label class="small">省</label><input v-model="dialog.form.province" placeholder="如 广东"></span>
            <span style="flex:1"><label class="small">市</label><input v-model="dialog.form.city" placeholder="如 深圳"></span>
          </div>
          <label class="small">运营商</label>
          <select v-model="dialog.form.carrier" style="display:block;width:100%">
            <option value="">未填写</option><option v-for="c in CARRIERS" :key="c">{{ c }}</option></select>
          <label class="small">套餐名称</label><input v-model="dialog.form.planName" placeholder="如 示例套餐">
          <div class="row">
            <span style="flex:1"><label class="small">月费（元）</label><input v-model="dialog.form.monthlyFee" type="number" min="0" placeholder="39"></span>
            <span style="flex:1"><label class="small">流量（GB）</label><input v-model="dialog.form.dataGB" type="number" min="0" placeholder="400"></span>
            <span style="flex:1"><label class="small">通话（分钟）</label><input v-model="dialog.form.voiceMinutes" type="number" min="0" placeholder="300"></span>
          </div>
          <label class="small">套餐到期/续费日</label><input v-model="dialog.form.renewDate" type="date">
          <div v-if="dialog.error" class="err">{{ dialog.error }}</div>
          <button class="btn" @click="dialog = null">取消</button>
          <button class="btn pri" @click="savePhoneForm">保存手机号</button>
        </template>
        <template v-else-if="dialog.kind === 'add-binding'">
          <p>给 {{ relIdentity.label }} 加绑定，先选关联类型，再点账号</p>
          <div><label v-for="k in RELATION_KINDS" :key="k" class="chip click">
            <input type="checkbox" :value="k" v-model="dialog.kinds"> {{ RELATION_META[k].label }}</label></div>
          <div class="pick-list">
            <div v-for="a in data.accounts" :key="a.id" class="pick" @click="confirmAddBinding(a.id)">
              {{ a.name }}<small>（{{ a.family || '其他' }}{{ a.region ? ' · ' + a.region : '' }}）{{ relAccounts.some(x => x.id === a.id) ? ' 已绑定' : '' }}</small></div>
          </div>
          <button class="btn" @click="dialog = null">关闭</button>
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
</template>

<style>
* { box-sizing: border-box; font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; }
body { margin: 0; color: #173a4a; background: #eef6f8; font-size: 13px; }
.app { display: flex; min-height: 100vh; }
.side { width: 148px; flex: none; background: #e3f1f6; padding: 10px 8px; }
.brand { font-weight: 800; color: #0b556e; font-size: 16px; margin: 2px 4px 12px; }
.brand-big { font-weight: 800; color: #0b556e; font-size: 22px; margin-bottom: 10px; }
.nav { padding: 7px 10px; border-radius: 9px; margin: 3px 0; color: #24586c; cursor: pointer; }
.nav.on { background: #0e7d9b; color: #fff; font-weight: 700; }
.side-foot { margin-top: 14px; color: #5b7d8c; font-size: 12px; }
.main { flex: 1; padding: 12px 14px; min-width: 0; }
.row { display: flex; gap: 10px; }
.card { border: 1.5px solid #a8d2de; border-radius: 12px; padding: 10px 12px; background: #f7fcfe; flex: 1; }
.card b.t { color: #0b556e; }
.big { font-size: 26px; font-weight: 800; color: #0e7d9b; }
.red { color: #c94f5e; }
.btn { display: inline-block; border: 1.5px solid #0e7d9b; color: #0b556e; border-radius: 999px;
  padding: 4px 14px; margin: 2px 3px; background: #eaf6fa; font-size: 12.5px; cursor: pointer; }
.btn:hover { background: #d9edf3; }
.btn.pri { background: #0e7d9b; color: #fff; font-weight: 700; }
.btn.pri:hover { background: #0b6a84; }
.btn.danger { border-color: #c94f5e; color: #a52f3f; background: #fdeef0; }
.btn.sm { padding: 2px 10px; font-size: 12px; }
.btn:disabled { opacity: .45; cursor: default; }
.chip { display: inline-block; border-radius: 999px; padding: 2px 10px; margin: 2px; font-size: 12px;
  background: #dff2e4; color: #1d6b3c; border: 1px solid #9fd3ae; }
.chip.b { background: #e0ecfb; color: #2456a0; border-color: #a9c4ec; }
.chip.y { background: #fdf3d7; color: #8a6a10; border-color: #ecd28a; }
.chip.r { background: #fde3e6; color: #a52f3f; border-color: #f0a9b2; }
.click { cursor: pointer; }
table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
td, th { border-bottom: 1px solid #cfe6ee; padding: 6px; text-align: left; }
th { color: #0b556e; }
tr.click:hover { background: #eaf6fa; }
input, select { border: 1.5px solid #a8d2de; border-radius: 9px; padding: 6px 10px; background: #fff;
  color: #173a4a; min-width: 180px; margin: 2px 3px; font-size: 13px; }
input.invalid { border-color: #c94f5e; }
input.search { min-width: 220px; }
.lb { display: inline-block; width: 96px; color: #0b556e; font-weight: 700; }
.formrow { margin: 8px 0; }
.bar { height: 14px; border-radius: 7px; background: #dceef4; overflow: hidden; }
.bar i { display: block; height: 100%; background: #0e7d9b; }
.legend span { margin-right: 12px; }
.dot { display: inline-block; width: 11px; height: 11px; border-radius: 3px; margin-right: 4px; }
.pie-seg { cursor: pointer; }
.center-node { text-align: center; border: 2.5px solid #0e7d9b; border-radius: 16px; padding: 12px;
  background: #eaf6fa; font-size: 17px; font-weight: 800; color: #0b556e; margin: 14px 120px; }
small, .small { color: #5b7d8c; font-size: 12px; }
.err { color: #c94f5e; margin: 6px 0; font-weight: 600; }
.ok-line { color: #1d6b3c; margin: 6px 0; font-weight: 600; }
.empty { text-align: center; padding: 48px 0; color: #3d6b7d; line-height: 2; }
.empty-cell { text-align: center; color: #3d6b7d; padding: 24px 0; }
.detail-title { font-size: 19px; font-weight: 800; color: #0b556e; margin-bottom: 8px; }
.toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }
.link { color: #0b556e; cursor: pointer; text-decoration: underline; }
.center { text-align: center; padding: 80px 0; color: #3d6b7d; }
.unlock-wrap { display: flex; align-items: center; justify-content: center; min-height: 100vh; }
.unlock { flex: none; width: 360px; padding: 24px; text-align: left; }
.unlock input { display: block; width: 100%; margin: 8px 0; }
.overlay { position: fixed; inset: 0; z-index: 999; background: rgba(23,58,74,.35);
  display: flex; align-items: center; justify-content: center; }
.dialog { flex: none; width: 420px; max-height: 84vh; overflow: auto; background: #fdfefe; }
.dialog input { display: block; width: 100%; margin: 8px 0; }
.dialog .row input { min-width: 0; }
.context-menu { position: fixed; background: #fdfefe; border: 1.5px solid #a8d2de; border-radius: 10px;
  padding: 6px 0; min-width: 140px; box-shadow: 0 8px 24px rgba(11,85,110,.2); }
.context-menu div { padding: 6px 14px; cursor: pointer; }
.context-menu div:hover { background: #eaf6fa; }
.pick-list { max-height: 300px; overflow: auto; margin: 8px 0; }
.pick { padding: 7px 10px; cursor: pointer; border-bottom: 1px solid #cfe6ee; }
.pick:hover { background: #eaf6fa; }
.log-view { white-space: pre-wrap; word-break: break-all; font-size: 12px; max-height: 50vh; overflow: auto;
  background: #f7fcfe; border: 1px solid #cfe6ee; border-radius: 8px; padding: 8px; }
</style>
