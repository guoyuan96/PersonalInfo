# 个人信息管理（PersonalInfo）

当前版本：**1.6.0**

管理互联网账号、iCloud/微软账号、AI 账号、手机号、微信、邮箱、银行卡及绑定关联关系。
按编号标注原型图 1–88 实现（`~/workspace/your_files/标注原型图-个人信息管理.pdf`，12 页）；69–74 关联类型层、75–80 产品系列与账号地区、81–88 钱包/支付层与 Touch ID 解锁。系列关系流程图：`~/workspace/your_files/个人信息App-系列关系流程图.png`。

## 安全设计
- 本地加密算法：scrypt(N=65536,r=8,p=1,随机32字节盐) 派生密钥 + AES-256-GCM(随机12字节IV,128位认证标签) 加密整库，存 `~/Library/Application Support/PersonalInfo/vault.enc`（权限 0600，原子写）。不用 MD5：MD5 是哈希不是加密、不可逆且已破解。v1 旧库（N=16384）仍可解，解锁后下次保存自动升级 v2 参数。
- 无主密码不解锁；主密码忘了数据无法恢复。
- 密码可选存入加密保险库；列表/详情默认固定 10 位圆点密文显示（••••••••••，不随真实长度变化、不泄露长度），无密码显示「未设置」；点查看输入主密码验证后显示明文、15 秒自动隐藏、离开详情立即隐藏、输错红字；复制由主进程写剪贴板不显示，渲染层不拿明文。
- 银行卡只存银行/卡种/后四位，校验层拒绝完整卡号；日志 `logs/error.log` 追加写，永不写密码/卡号；不上云。
- 首次设置主密码后写入一批示例假数据，可逐个删除。

## 数据模型
accounts（含 family 产品系列、region 地区、loginMethod 登录方式、dependsOnId 依赖账号）/ identities（手机/微信/邮箱/银行卡/支付工具 payment：payType 类型/region 地区/currency 币种/tail 尾号/bankId 出钱银行卡/platform 平台）/
bindings 多对多（kinds 可多选：login 登录方式 / recovery 找回验证 / payment 付款方式 / notify 联系通知）/ passwords。
手机号身份字段：country 国家（默认中国）/ dialCode 区号（默认 +86）/ province 省 / city 市 /
carrier 运营商（移动/联通/电信/广电/其他）/ planName 套餐名称 / monthlyFee 月费（元）/
dataGB 流量（GB）/ voiceMinutes 通话分钟 / renewDate 套餐到期或续费日（YYYY-MM-DD）。
总览身份一览显示每个号的套餐摘要与月费合计（只算填了月费的）；绑定关系页中心节点显示摘要，
「编辑手机号资料」改字段；新增账号时点「＋新手机号」弹同一表单。旧数据迁移补默认中国/+86、其余空，数据不丢。
2 对 1 = 一个 App 账号同时绑手机号+微信；手机、微信、邮箱、银行卡各自 1 对多。
旧数据迁移：无 kinds 的旧绑定默认银行卡=付款方式、手机/微信/邮箱=登录方式，编辑页可改，数据不丢。
根账号 = 被其他账号依赖的账号（dependsOnId 指向它），总览单独标出；依赖防循环，校验层与界面双重拦截。

## 开发
```bash
npm install
npm test          # 单元测试
npm run build     # vite build -> renderer-dist
npm run test:render  # 无头 Electron 渲染+点击穿透+截图
```
界面热更新：新构建的 renderer-dist 同步到数据目录 `~/Library/Application Support/PersonalInfo/renderer-dist`（assets 先、index.html 最后），App 自动刷新；主进程改动需重新打包。热更新绝不读桌面。

## 打包（只打 .app，不打 DMG）
先 Cmd+Q 退出旧 App，再执行：
```bash
cd ~/Desktop/PersonalInfo && npm install && npx vite build && npx electron-builder --dir --arm64 && cp -R release/mac*/*.app ~/Desktop/ && touch ~/Desktop/个人信息管理.app && open ~/Desktop/个人信息管理.app
```

## 改动记录
- 2026-12-27 v1.4.0 产品系列与账号地区：accounts 加 family（谷歌/Meta/苹果/字节/微软/腾讯/阿里/AI/其他，可自定义，留空按名称自动归类）与 region（美国/中国大陆/中国香港/中国澳门/中国台湾/日本/其他）；总览系列分组统计（名称+数量+百分比，点跳列表筛选），列表系列/地区双筛选+系列/地区列，详情显示系列/地区，关系页按系列分组；种子补 WhatsApp/Threads/抖音/TikTok/飞书/Chrome/Google Photos 与苹果分地区示例（Apple ID 美国/中国大陆 + iCloud/App Store 依赖链）；旧数据迁移自动补系列、地区留空。主进程 vault.cjs 迁移/校验/种子改动，需重新打包一次；界面可热更新。三层关系：系列看全家桶、根账号看依赖、绑定看身份。
- 2026-12-27 v1.3.0 手机号加字段：国家/区号/省/市/运营商/套餐名称/月费/流量GB/通话分钟/到期续费日，UI 布局不变；总览月费合计+每号摘要，关系页中心摘要+编辑手机号资料，新增内联表单同字段；旧数据迁移默认中国+86。主进程 vault.cjs 校验/迁移改动，需重新打包一次；界面可热更新。邮箱、银行卡字段暂不扩。
- 2026-12-27 v1.2.0 密码密文固定10位圆点（列表新增密码列、详情统一10位、无密码显示未设置）；加密参数加强 scrypt N=16384→65536、盐16→32字节，文件格式 v2 记录参数，v1 旧库兼容自动升级；设置页写明算法。主进程改动需重新打包，界面可热更新。
- 2026-12-27 v1.1.0 补 69–74：关联类型四分（登录/找回/付款/通知，同一身份可多选）、登录方式、根账号依赖链+防环、旧数据迁移默认类型、四处界面（详情分组/编辑选类型/关系图类型标签/总览根账号卡）。主进程数据模型改动，需重新打包一次；界面可热更新。
- 2026-12-26 v1.0.0 首版：按原型 1–68 实现总览/列表/详情/关系图/新增编辑/银行卡/设置，加密保险库、自动锁定、加密备份导出导入、检查更新（手动）。

## 钱包/支付/银行卡关系（v1.5.0）
关系链：**银行卡（出钱）→ 钱包/支付平台 → 商家/App 付款**。如汇丰信用卡绑 Apple Pay/Google Pay 付钱；
PayPal/Wise 绑银行卡充值提现；USDT 只记平台和币种；八达通/Suica/T-money 是交通卡。
支付工具是 identities 新类型 `payment`，字段：名称、类型（手机钱包/支付平台/加密货币/交通卡/银行转账/其他）、
国家/地区（中国大陆/中国香港/中国澳门/中国台湾/美国/韩国/日本/新加坡/越南/欧洲/其他，各国支付不一样分开记）、
币种、尾号（只后四位）、出钱银行卡 bankId、平台、备注。账号绑定 kinds 含 payment 记给哪个 App 付款。
校验层拒绝完整卡号、私钥（64位hex/0x长hex）、助记词（12/24词），尾号非4位拒绝，bankId 须指向存在的银行卡。
侧栏「钱包 / 支付」页按地区/类型筛选，总览按地区统计，卡片与关系页显示支付链，银行卡页显示出钱给哪些钱包。

## Touch ID 解锁（v1.6.0，仅 macOS）
设置页「Touch ID 解锁」开关：仅 `systemPreferences.canPromptTouchID()` 为真时可用
（Mac mini 需妙控键盘带触控 ID 并录入指纹，无设备开关禁用并说明）。
开启先验主密码、再指纹确认，主密码用 Electron `safeStorage`（macOS 钥匙串加密）存 `touchid.json`（0600）；
解锁页「用 Touch ID 解锁」经 `promptTouchID()` 验证后取主密码解保险库，失败/取消回退主密码。
主密码永远是根：关闭开关删条目，改主密码自动删条目需重新开启。
注：safeStorage 本身不是生物识别绑定的 ACL，指纹门禁由应用层 promptTouchID 把关。
文档：Electron systemPreferences canPromptTouchID/promptTouchID（macOS 10.12.2+）
https://www.electronjs.org/docs/latest/api/system-preferences ；
Apple SecAccessControl https://developer.apple.com/documentation/security/secaccesscontrol
真机 Touch ID 行为未验证（VM 无触控ID设备，单测为 mock）。

## 改动记录（续）
- 2026-12-27 v1.6.0 Touch ID 解锁：touchid.cjs（mock 单测）+ 设置开关/解锁按钮/失败回退/改密失效。主进程改动，需重新打包一次；界面可热更新。
- 2026-12-27 v1.5.0 钱包/支付层：payment 身份类型、支付页、地区/类型筛选、支付链、拒绝私钥助记词、种子 Apple Pay/Google Pay/PayPal/Wise/USDT/八达通。主进程 vault.cjs 改动，需重新打包一次；界面可热更新。
