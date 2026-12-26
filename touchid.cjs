// Touch ID 解锁（macOS）：主密码永远是根，Touch ID 只是快捷开锁。
// 原理：开启时先验主密码，再用 Electron safeStorage（macOS 钥匙串加密）把主密码加密存本地文件；
// 解锁时 systemPreferences.promptTouchID() 指纹验证通过后才解密取出主密码去解保险库。
// 说明：safeStorage 本身不是生物识别绑定的 ACL，指纹门禁在应用层 promptTouchID 把关；
// 改主密码/关闭开关立即删除条目，旧条目失效。无触控ID设备（如 Mac mini 未配妙控键盘触控ID）不可用。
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
  // 开启：调用方先验主密码（verify 返回 true 才传进来），再指纹确认一次，然后钥匙串加密落盘
  async function enable(masterPassword) {
    const a = available(); if (!a.ok) return { ok: false, error: a.reason }
    if (!masterPassword) return { ok: false, error: '先输入主密码验证' }
    try { await systemPreferences.promptTouchID('开启 Touch ID 解锁个人信息管理') }
    catch { return { ok: false, error: '指纹验证未通过，未开启' } }
    const blob = safeStorage.encryptString(String(masterPassword))
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ v: 1, blob: Buffer.from(blob).toString('base64') }), { mode: 0o600 })
    try { fs.chmodSync(file, 0o600) } catch {}
    return { ok: true, enabled: true }
  }
  // 解锁：指纹通过后取出主密码交给调用方解保险库；失败/取消返回错误，界面回退主密码
  async function unlock() {
    const a = available(); if (!a.ok) return { ok: false, error: a.reason }
    if (!enabled()) return { ok: false, error: '尚未开启 Touch ID 解锁' }
    try { await systemPreferences.promptTouchID('用 Touch ID 解锁个人信息管理') }
    catch { return { ok: false, error: '指纹验证未通过或已取消，请用主密码解锁' } }
    try {
      const o = JSON.parse(fs.readFileSync(file, 'utf8'))
      const password = safeStorage.decryptString(Buffer.from(o.blob, 'base64'))
      if (!password) throw new Error('empty')
      return { ok: true, password }
    } catch { disable(); return { ok: false, error: 'Touch ID 条目已失效，请用主密码解锁后重新开启' } }
  }
  return { available, enabled, enable, disable, unlock }
}
module.exports = { createTouchIdManager }
