// 直接把国内 App 假数据「写进真实库」：在数据目录放 demo.pending 标记，下次解锁 App 时自动并入演示数据。
// 用法：node scripts/seed-demo.cjs   （App 正在运行的话请先 Cmd+Q 退出再重新打开）
// 假数据带 seed- 标记，真实数据保留；App 内「设置 / 安全 → 清空示例数据」一键删除。
const fs = require('fs'), os = require('os'), path = require('path')
const DATA_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'PersonalInfo')
fs.mkdirSync(DATA_DIR, { recursive: true })
const f = path.join(DATA_DIR, 'demo.pending')
fs.writeFileSync(f, JSON.stringify({ at: new Date().toISOString() }))
console.log('[seed-demo] 已写入标记：', f, '—— 重新打开 MyInfo 解锁后会自动写入 15 个国内 App + 持有物 + 5 份证件')
