// Touch ID 解锁（macOS）：主密码永远是根，Touch ID 只是快捷开锁。
// 原理：开启时先验主密码，再用 Electron safeStorage（macOS 钥匙串加密）把主密码加密存本地文件；
// 解锁时 systemPreferences.promptTouchID() 指纹验证通过后才解密取出主密码去解保险库。
// 说明：safeStorage 本身不是生物识别绑定的 ACL，指纹门禁在应用层 promptTouchID 把关；
// 取消/系统取消/改用密码不计失败，只有指纹不匹配才计数；主密码解锁与改主密码时
// 条目同步更新、指纹保持开启，只有条目无法解密才关闭并说明原因。
// 文档：Electron systemPreferences.canPromptTouchID()/promptTouchID(reason)（macOS 10.12.2+）
// https://www.electronjs.org/docs/latest/api/system-preferences
// Apple SecAccessControl（生物识别访问控制概念）：https://developer.apple.com/documentation/security/secaccesscontrol
const fs = require('fs'), path = require('path')

function createTouchIdManager({ systemPreferences, safeStorage, file, platform = process.platform }) {
  const available = () => {
    if (platform !== 'darwin') return { ok: false, reason: '仅 macOS 支持 Touch ID 解锁' }
    try {
      if (!systemPreferences?.canPromptTouchID?.())
        return { ok: false, reason: '未检测到触控 ID 设备（Mac mini 需妙控键盘带触控 ID 并已录入指纹）' }
    } catch { return { ok: false, reason: '触控 ID 不可用' } }
    try {
      if (!safeStorage?.isEncryptionAvailable?.())
        return { ok: false, reason: '系统钥匙串加密不可用' }
    } catch { return { ok: false, reason: '系统钥匙串加密不可用' } }
    return { ok: true, reason: '' }
  }
  const enabled = () => { try { return fs.existsSync(file) } catch { return false } }
  const disable = () => { try { fs.unlinkSync(file) } catch {} return { ok: true, enabled: false } }
  // Electron promptTouchID 只抛 Error，靠系统本地化文案分类（中英文都认）：
  // cancelled=用户/系统取消或改用密码（不计失败）；mismatch=指纹不匹配（才计数）；
  // lockout=系统锁定指纹；其余 unknown 不计数，避免把取消误算成失败。
  const classify = (e) => {
    const m = String(e?.message || e || '')
    if (/cancel|取消|fallback|改用密码|enter password/i.test(m)) return 'cancelled'
    if (/lockout|locked out|too many|锁定|次数过多/i.test(m)) return 'lockout'
    if (/not recognized|no match|does not match|authentication failed|未识别|不匹配|验证失败|无法识别/i.test(m)) return 'mismatch'
    return 'unknown'
  }
  const prompt = async (reason) => {
    try { await systemPreferences.promptTouchID(reason); return { ok: true } }
    catch (e) { return { ok: false, code: classify(e) } }
  }
  const writeBlob = (masterPassword) => {
    const blob = safeStorage.encryptString(String(masterPassword))
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ v: 1, blob: Buffer.from(blob).toString('base64') }), { mode: 0o600 })
    try { fs.chmodSync(file, 0o600) } catch {}
  }
  // 条目与当前主密码是否一致：true 一致 / false 旧主密码（可同步更新）/ null 无法解密
  const check = (masterPassword) => {
    if (!enabled()) return null
    try {
      const o = JSON.parse(fs.readFileSync(file, 'utf8'))
      return safeStorage.decryptString(Buffer.from(o.blob, 'base64')) === String(masterPassword)
    } catch { return null }
  }
  // 主密码解锁/改主密码后同步条目，指纹保持开启；无法解密才关闭并返回原因
  const syncWithMaster = (masterPassword) => {
    if (!enabled()) return { enabled: false, notice: '' }
    const c = check(masterPassword)
    if (c === true) return { enabled: true, notice: '' }
    if (c === false) {
      try { writeBlob(masterPassword); return { enabled: true, notice: '指纹条目已用本次主密码更新，指纹保持开启' } }
      catch { disable(); return { enabled: false, notice: '指纹已关闭：条目更新失败，请在设置里重新开启' } }
    }
    disable()
    return { enabled: false, notice: '指纹已关闭：原条目无法解密（可能钥匙串变化），请在设置里重新开启' }
  }
  // 开启：调用方先验主密码（verify 返回 true 才传进来），再指纹确认一次，然后钥匙串加密落盘
  async function enable(masterPassword) {
    const a = available(); if (!a.ok) return { ok: false, error: a.reason }
    if (!masterPassword) return { ok: false, error: '先输入主密码验证' }
    const pr = await prompt('开启 Touch ID 解锁 MyInfo')
    if (!pr.ok) return { ok: false, code: pr.code, error: pr.code === 'cancelled' ? '已取消，未开启指纹' : '指纹验证未通过，未开启' }
    writeBlob(masterPassword)
    return { ok: true, enabled: true }
  }
  // 解锁：指纹通过后取出主密码交给调用方解保险库；取消不计失败、不删条目，
  // 只有不匹配由界面计数；条目无法解密也不在此静默关闭，主密码解锁时再说明原因。
  async function unlock() {
    const a = available(); if (!a.ok) return { ok: false, code: 'unavailable', error: a.reason }
    if (!enabled()) return { ok: false, code: 'disabled', error: '尚未开启 Touch ID 解锁' }
    const pr = await prompt('用 Touch ID 解锁 MyInfo')
    if (!pr.ok) return { ok: false, code: pr.code,
      error: pr.code === 'cancelled' ? '已取消指纹验证，不计失败次数'
        : pr.code === 'lockout' ? '指纹已被系统锁定，请改用主密码解锁'
        : pr.code === 'mismatch' ? '指纹不匹配，请重试' : '指纹验证未完成，请重试或改用主密码' }
    try {
      const o = JSON.parse(fs.readFileSync(file, 'utf8'))
      const password = safeStorage.decryptString(Buffer.from(o.blob, 'base64'))
      if (!password) throw new Error('empty')
      return { ok: true, password }
    } catch { return { ok: false, code: 'entry-invalid', error: '指纹条目无法解密，请改用主密码解锁，进入后会说明指纹状态' } }
  }
  // 只验证指纹、不取主密码：查看明文密码时调用（已解锁状态下二次验证）
  async function verify() {
    const a = available(); if (!a.ok) return { ok: false, error: a.reason }
    if (!enabled()) return { ok: false, code: 'disabled', error: '尚未开启 Touch ID 解锁' }
    const pr = await prompt('验证指纹查看密码')
    if (!pr.ok) return { ok: false, code: pr.code,
      error: pr.code === 'cancelled' ? '已取消指纹验证' : '指纹验证未通过' }
    return { ok: true }
  }
  return { available, enabled, enable, disable, unlock, verify, check, syncWithMaster, classify }
}
module.exports = { createTouchIdManager }
