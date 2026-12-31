# 悬浮 AI 排程助手 · 设计交接文档

> 交接日期：2026-12-29（22:10）
> 最近更新：2026-12-30（13:25 · ✅ 8.15 系统稳定性与资源占用加固已收尾，无半成品，可直接接续）
> 用途：换电脑 / 新会话后，据此快速接上进度继续设计或开发。
> 当前状态：**设计稿 8 个画板已完成**；**Windows 桌面 MVP 已落地并通过验证**（Electron 45，代码在 `src/`；`npm test` **131 项通过**、`npm run smoke` **24 组（a–x）通过**、`llm-smoke.js` **28 项检查通过**、`llm-live.js`（可选联网）通过、`voice-e2e.js` / `voice-mock-smoke.js` / `voice-file-smoke.js` / `voice-autostop-smoke.js` / `voice-review-smoke.js` 均通过）。本轮（8.15）完成「**系统稳定性与资源占用加固**」：渲染进程崩溃自动重载、数据原子写入 + `.bak` 回退 + 损坏隔离、显示器拔插 / 分辨率变化窗口自动回位、设置页「退出应用」与退出同步落盘、语音模型按需加载 + 空闲释放、专注 1 秒定时器按需启停、错误日志限容（~512KB）；应用不写开机自启、不改系统设置、卸载保留用户数据。详见 **8.15**；上一轮（8.14）完成「**打包为 Windows 安装包 .exe 与创建桌面快捷方式**」：`npm run dist` 生成 `dist/FloatScheduler-Setup-0.1.0.exe`（向导式安装、无需管理员、自动创建桌面与开始菜单「悬浮 AI 排程助手」快捷方式、内置 Vosk 模型、应用图标 `build/icon.ico`、密钥不打进包），应用内设置页也新增「创建桌面快捷方式」按钮；打包版语音原生库加载已修复，详见 **8.14**；更早进度见 8.13（生成排程时长控制与完成时间引导）、8.12（时间轴拖拽改期）、8.11（DeepSeek 大模型接入）、8.10（截止可视化 / 排程风险检查 / 手动延后）、8.9（语音核对态打磨）、8.8（到点提醒 / 专注计时 / 静音端点自动结束）、8.7（语音核对/重录/音频导入）、8.6（对话语音按钮 / 默认重要度 / 任务编辑弹窗与固定时段）。**当前已全部暂停**，下一项建议见 **第六节**。

---

## 一、项目定位与用户原始想法

**产品定位**：把杂乱的多形态输入，一键转成贴合个人作息的可执行时间表，并以极轻的桌面悬浮窗常驻，不打断工作流。它不是传统「待办清单」，而是「从任意输入 → 一份可执行时间表」的转换与执行陪伴工具。

**用户最初的想法**：电脑上做一个 app，点开生成小窗口，鼠标可拖动、拖到边缘吸附隐藏；可把图片拖进去 / 复制内容进去 / 打字进去；AI 生成推荐什么时间做完，并与多个待办排版，生成合理时间分配。

**本轮追加的需求（已完成设计）**：
1. 设置 **AI 聊天框**：可说明情况让 AI 合理更改，例如「哪些时间空出来不做事」「临时有事更改排序（要合理）」。
2. 当前添加的内容可以 **选择重要程度**（高 / 中 / 低）。
3. **整体根据重要程度来 AI 合理排程**。

**用户已确认的设计方向**：完整界面稿 / 轻盈通透（浅色毛玻璃悬浮卡片、圆角、柔和阴影）/ 悬浮小卡片默认形态。

---

## 二、设计文件信息（继续编辑的入口）

| 项目 | 值 |
|---|---|
| 设计文件（Ardot） | `https://ardot.tencent.com/file/763252799690375` |
| fileId | `763252799690375` |
| 页面根 ID | `0:1` |
| 文件名 | 悬浮 AI 排程助手 · 界面设计 |

继续工作时：用 Ardot 打开上面的 URL，配合 `ardot-design-core` + `ardot-ui-design` 技能，所有画布操作走 ardot MCP。改前先用 `batch_read / GetChildren` 核对节点 ID（下方速查表可能随后续编辑变化）。

---

## 三、已完成的界面稿（8 个画板，三行）

画板 01–04 为第一行（y=160，高 780），画板 05–07 为第二行（y=1008，高 720），画板 08 为第三行（y=1800，高 560），背景为浅蓝紫渐变，用来衬托毛玻璃悬浮面板。

### 01 展开态主界面（画板 A，`3:6`，x=40, y=160, 440×780）
核心界面，把「录入 → 解析 → 排程」串成一条线：
- 顶部拖拽栏 + 置顶 / 吸附 / 收起图标
- **快速录入区 `3:24`**：输入框 + 「重要程度」选择器（高/中/低，默认高选中）+ 输入方式（打字/粘贴/拖图截图）+ 「生成排程」主按钮
- **AI 解析确认卡 `3:36`**：解析出 3 条待办，示例任务标出「截止 周三 18:00 · 预计 2h · 重要度 高」，确认后才入库
- **今日时间轴 `3:50`**：5 个时间块，每块带一句排程理由（精力高峰 / 日历已避开 / 依赖排序 / 截止插队 / 碎片时段）+ **重要程度角标**（高/中/低，红色/琥珀/灰底胶囊，与录入端呼应）
- 超载提示条（今日超出 1.5h，给出顺延选项）+ 底部快捷键与完成统计

### 02 悬浮小卡片 · 边缘吸附与召回（画板 B，`3:7`，x=540, y=160, 380×780）
- 默认悬浮小卡片 `3:86`：拖拽把手、进行中标签、剩余时间、当前任务、进度条、下一项预览
- 吸附示意区 `3:101`：屏幕边缘收缩成细条 + 滑出箭头，标注 `Ctrl+Alt+T` 召回
- 窗口四态列表 `3:110`：收起吸附 / 悬浮卡片 / 展开面板 / 锁定停靠

### 03 排程依据 · AI 为什么这样排（画板 C，`3:8`，x=980, y=160, 400×780）
- 作息与可用时段卡 `3:116`（工作 09:00–18:00、午休不可排、专注高峰 09:00–11:00）
- 已有日程来源卡 `3:129`（系统日历已连接，自动避开会议）
- 排程规则卡 `3:134`（5 条，**第 5 条「重要程度驱动：高优占黄金时段，低优可顺延让位」为本轮新增**、靛蓝高亮）
- 隐私与校准卡 `3:140`（仅本地解析 / AI 上传需授权、实际耗时回填校准）

### 04 AI 对话调整 · 自然语言改排程（画板 D，`3:144`，x=1440, y=160, 480×780）——本轮新增
- 对话悬浮面板 `3:146`，标题栏「AI 排程对话」+「已接入今日 5 项排程」上下文标签
- 对话消息区 `3:153`，两组示例：
  - 用户「周三下午 2–4 点空出来，别排任务」→ AI 预留时段 + 顺延冲突任务 + 摘要「改动 1 项 · 截止未受影响」
  - 用户「临时周四要见客户，帮我把任务重排，重要的先做」→ AI 避开客户会、按重要程度重排 + 摘要「依据：重要程度 + 截止时间 + 任务依赖」
- 快捷指令 chip `3:154`：空出时段 / 临时有事 / 按重要度重排 / 留出专注
- 底部对话输入栏 `3:159` + 发送按钮

### 05 AI 如何保证「合理重排」· 决策逻辑（画板 E，`3:210`，x=40, y=1008, 620×720）——第二轮新增
回答用户「要合理」的核心关切，用四步决策 + 自检 + 边界说明 AI 改排程的机制：
- 四步流程：① 解析意图（时段屏蔽 / 优先级变更）→ ② 锁定硬约束（截止、会议、锁定块不可侵犯）→ ③ 按重要程度重排（高优占黄金时段、低优顺延让位、不破坏依赖）→ ④ 预览差异与撤销（列出每处改动与理由，一键确认/撤销）
- 重排前的合理性自检卡 + 边界情况卡（模糊表述先反问、改动牵连过广先确认）

### 06 设置页 · 偏好与授权（画板 F，`3:211`，x=720, y=1008, 420×720）——第二轮新增
- 重要程度与排程（高优时段 09:00–11:00、超载顺延优先）
- 提醒与专注（到点提醒、截止提前 30 分钟）
- 隐私与授权（仅本地解析、AI 上传每次询问）
- 窗口行为（Ctrl+Alt+T、失焦自动收起）

### 07 对话与主界面联动 · 从一句话到排程更新（画板 G，`3:282`，x=1200, y=1008, 720×720）——第三轮新增
用五步串联对话与主界面的响应关系：① 对话区输入 → ② 解析意图（时段屏蔽 + 重要度优先）→ ③ 主界面高亮受影响任务块 → ④ 差异预览卡（移出/提前/顺延及理由）→ ⑤ 确认或撤销、悬浮卡同步刷新。底部强调「同屏可见、先预览再生效、不打断工作流」。

### 08 关键状态页（画板 H，`3:318`，x=40, y=1800, 1880×560）——第三轮新增
四个并列状态卡：解析中（识别动画 + 骨架屏 + "完成前不入库"）、空状态（图标 + "录入第一条"）、任务编辑弹窗（改时段/重要程度/锁定，手动优先于 AI）、重要程度图例（高/中/低徽章与排程规则）。

---

## 四、设计系统规范（保持一致用）

| 类别 | 值 |
|---|---|
| 主色 | 靛蓝 `#4F46E5` / `#6366F1`；浅底 `#EEF0FF` |
| 文字 | 主 `#1F2430`，次 `#6B7280` / `#5B6478`，弱 `#8A92A6` / `#9AA1B2` |
| 成功 / 依据 | `#10B981`，绿底 `#E8F7F0`，深绿字 `#065F46` / `#92400E`(超载) |
| 时间块配色 | 深度工作 `#EEF0FF`+条`#6366F1`；会议 `#F3F4F6`+条`#9CA3AF`；常规 `#E8F7F0`+条`#10B981`；紧急 `#FEF0EC`+条`#F9735B`；碎片 `#FEF7E7`+条`#F59E0B` |
| 重要度角标 | 高 `#FEE2E2`+字`#DC2626`；中 `#FEF3C7`+字`#B45309`；低 `#E5E7EB`+字`#6B7280` |
| 超载提示 | 底 `#FFF6E8`，边框 `#F7D194`，字 `#92400E` |
| 字体 | `Noto Sans SC`（Regular / Medium / SemiBold / Bold）；数字英文可用 `Inter` |
| 圆角 | 面板 20，卡片 14–16，chip 7–9，按钮 9–12 |

**毛玻璃配方**（悬浮面板统一）：
```
fill: SOLID 白色 opacity 0.78~0.8
stroke: 白色 1px opacity 0.7
effects:
  BACKGROUND_BLUR radius 16~18
  DROP_SHADOW color(0.15,0.18,0.35,0.12~0.16) offset(0,8~12) radius 24~32, showShadowBehindNode:false
  INNER_SHADOW 白色高光 offset(0,1) radius 1
```

---

## 五、关键节点 ID 速查

- 页面根：`0:1`
- 标题 / 副标题：`3:1` / `3:2`
- 画板 A/B/C/D：`3:6` / `3:7` / `3:8` / `3:144`
- 主面板 A：`3:9`｜录入区：`3:24`｜解析卡：`3:36`｜时间轴列表：`3:50`
- 悬浮小卡片 B：`3:86`｜吸附示意：`3:101`｜四态列表：`3:110`
- 排程规则卡 C：`3:134`（规则 5 为 `3:187`）｜隐私卡：`3:140`
- 对话面板 D：`3:146`｜消息区：`3:153`｜快捷指令行：`3:154`｜输入栏：`3:159`
- 画板 E `3:210`（决策逻辑面板 `3:212`）｜画板 F `3:211`（设置面板 `3:243`）
- 画板 G `3:282`（联动流程面板 `3:283`）｜画板 H `3:318`（状态页容器 `3:319`，四状态卡 `3:320`/`3:322`/`3:324`/`3:326`）

> 注：后续新插入的子节点 ID 未逐一登记，编辑前用 `GetChildren` 实时查询即可。

---

## 六、待办 / 下一步建议（2026-12-30 · 8.21 更新）

设计稿（8 画板）与桌面 MVP 均已完成，以下为**尚未做**的部分，按建议优先级排列：

1. ~~**语音静音端点自动结束**~~ ✅ 已做完（2026-12-30 10:55，见 8.8）：说完停顿约 3 秒自动结束并进入核对态，设置页可关；单测覆盖静音判定，`voice-autostop-smoke.js` 验证全链路。
   - ~~**截止日期 + 风险提醒 + 手动延后**~~ ✅ 已做完（2026-12-30 11:15，见 8.10）：截止标签、统一风险/提醒面板、`health.js`、AI 方案风险提醒、手动延后弹窗与编辑弹窗即时提醒。
   - ~~**大模型替换规则式意图解析**~~ ✅ 已做完（2026-12-30 11:35，见 8.11）：没有替换 `chat.js` / `parser.js`，而是新增主进程 `llm-client.cjs`（DeepSeek，密钥只在主进程）+ 纯函数适配层 `ai.js`；大模型负责「理解」输成 JSON / 标准指令，本地引擎仍负责排程、差异预览、风险检查与确认；任一步失败自动回退本地规则。
   - ~~**生成排程时的时长控制与按重要程度提示完成时间**~~ ✅ 已做完（2026-12-30 12:50，见 8.13）：确认卡顶部「今天最多做多久」（不限 / 1–4 小时，仅今天生效）、每项「做多久」快捷时长（15 分–2 小时，自定义值保留）、高优任务给出快捷完成时间 + 「建议完成时间」一键采用 + 截止排不下预警，中/低优明确「系统智能安排」；实时排程预演，确认时写入今日上限。高优不设完成时间不阻断（仅 toast 提醒已按重要度智能安排）。
   - ~~**生成可创建桌面快捷方式的 .exe**~~ ✅ 已做完（2026-12-30 13:05，见 8.14）：`npm run dist` 生成 NSIS 安装包 `dist/FloatScheduler-Setup-0.1.0.exe`（向导安装、无需管理员、自动创建桌面与开始菜单快捷方式、应用图标、内置语音模型、密钥不进包）；应用内设置页「窗口与召回 → 创建桌面快捷方式」可随时创建/更新；打包版语音原生库加载已修复。
   - ~~**系统稳定性与资源占用加固（不影响原有系统）**~~ ✅ 已做完（2026-12-30 13:25，见 8.15）：不写开机自启 / 不改注册表系统项 / 不装服务驱动、单实例运行、渲染进程崩溃自动重载（5 分钟 >3 次退出）、数据原子写入 + `.bak` 回退 + 损坏文件隔离、显示器拔插窗口自动拉回、设置页「退出应用」与退出同步落盘、语音模型按需加载 + 空闲释放、专注 1 秒定时器按需启停、错误日志限容 ~512KB；新增 12 项单测与 `x` 冒烟组，安装包已重新构建。
   - ~~**截图拖入识别 + 对话带图排程**~~ ✅ 已做完（2026-12-30 · 8.16）：内置离线 OCR（`tesseract.js` 中文模型，本地不联网）+ 本地规则 / 可选大模型理解（每周课程表 / 一次性日程 / 无关）→ 复核确认卡（改条目 / 改时间 / 每周↔仅一次 / 勾选 / 手改 OCR 重识别 / 影响预演）→ 确认才加入每周或一次性固定日程并重排避开；对话页可带截图附件 + 说明生成待确认方案（列出固定日程明细，可应用 / 撤销）；排程、健康检查、提醒、取消、查询、时间轴、大模型上下文全部支持每周重复日程。
   - ~~**未完成续排（没做完怎么办）**~~ ✅ 已做完（2026-12-30 · 8.17）：计划时段结束仍未完成 → 弹「完成了吗」卡片（已完成 / 没做完，继续安排 / 先忽略）；续排弹窗记录已完成进度（`doneMin`，剩余按 `remainingOf` 排程）→ 智能安排或自己选时间；**截止前按当前空档排不下 / 没有连续空档时先告知原因**，并询问是否让那一天多出时间（午休也排 / 提前开始 / 延后下班，用户点选并确认后才生效），也可单独确认「放宽截止」；自选时间晚于截止会被硬性拦截（可先放宽截止）；增加的可用时段在时间轴显示「延长可用」行、可 × 一键恢复原作息；设置页可关提醒。
   - ~~**录入明确起止时间自动算时长并固定时段 + 自定义时长/完成时间**~~ ✅ 已做完（2026-12-30 · 8.23）：一句话写明了起止时间（如「明天下午14点-17点参加志愿者活动」）时自动算出「做多久 = 3 小时」「完成时间 = 17:00」并固定在该时段，不再让用户另选做多久 / 完成时间；确认卡的「做多久」「完成时间」都支持自定义输入任意分钟 / 任意时刻（不再只有选项按钮）。见 8.23。
   - ~~**开始前提前提醒 + 提醒附带「下一项」距离提示**~~ ✅ 已做完（2026-12-30 · 8.24）：设置页「提醒与专注」新增「开始前提醒」下拉（默认提前 5 分钟，可关 / 5 / 10 / 15 / 30 分钟）；任务与固定日程进入「开始前 N 分钟」区间触发一次「即将开始」提醒，正文顺带「下一项 X 点开始，还有约 N」；到点提醒正文也追加下一项距离；手动在中间新增待办同样触发并自动更新相邻任务的「下一项」提示。见 8.24。
   - ~~**对话栏多截图 + 手动说明 + 智能综合排程**~~ ✅ 已做完（2026-12-30 · 8.22）：对话栏一次可加最多 6 张截图、每张图写一句图注，输入框补充「节次时间表 / 校正时间 / 新增日程」整体说明；多张截图 + 图注 + 说明一起综合识别（本地规则多来源合并去重 + 可选大模型多图理解），提取关键信息生成待确认方案，每条日程标注来源（图1/图2/说明/图1+说明），确认才写入、可撤销。见 8.22。
   - ~~**添加整体行程排表 / 总览**~~ ✅ 已做完（2026-12-30 · 8.21）：底部新增「总览」标签页，按周分组列出从今天起每天的行程（任务 / 固定日程 / 空出 / 延长可用 / 每周重复日程），每天一条迷你时间条（工作时段、午休与各安排位置一览），点开当天看明细；顶部汇总待办 / 还需 / 已排入 / 未排入与风险数；排不下的待办单独列出可「调整」；点任务直接编辑，点「在「排程」时间轴中查看」跳回对应天并高亮；全部展开 / 全部收起；有更远安排自动延伸到最远那天（最多 21 天，更晚给提示）。
2. **V2 剩余项**：
   - **系统日历接入**（自动读取会议并避开）。
   - （可选）**大模型增强项**：把系统日历结果也交给大模型做抽取；对话中真正多轮自由聊天（目前只把回复文本展示，不持久对话上下文到下一轮）；本地规则词表未覆盖的说法仍会兜底（已由大模型接住大部分）。
3. **V3**：剪贴板自动监听、实际耗时回填自学习、多端同步。
4. **可选**：把 8 个画板串成可点击 HTML 演示原型（仅评审用）。

已完成的续做项：时间轴重要程度角标、AI 合理重排决策逻辑（画板 E）、设置页（画板 F）、对话与主界面联动流程（画板 G）、关键状态页（画板 H）、三条新增需求对应的 MVP 实现与缺口补齐、周末不排程开关 + 录音（语音录入）、对话语音按钮 / 默认重要度 / 任务编辑弹窗与固定时段、语音核对修改 / 重新录音 / 音频导入与拖入识别 / 纠错幂等修复、**到点提醒 / 截止提醒 / 专注计时 / 语音静音端点自动结束**、**语音/音频核对态健壮性与快捷键打磨（Enter 不误触、重录失败保留内容、音频失败留在核对态、追问型话术交对话页）**、**截止日期可视化 / 排程风险检查与提醒 / 手动延后弹窗（含编辑弹窗即时提醒）**、**DeepSeek 大模型接入（解析 / 对话 / 语音整理 / 设置页配置 / 自动回退）**、**时间轴拖拽改期（拖拽把手 / 悬浮预览 / 风险确认弹窗）**、**生成排程的时长控制与完成时间引导（今日投入上限 / 做多久 / 建议完成时间 / 排程预演）**、**Windows 安装包 .exe 与桌面快捷方式（8.14）**、**系统稳定性与资源占用加固（8.15）**、**截图拖入识别与对话带图排程 / 每周重复日程（8.16）**、**未完成续排（记录进度 / 某天多出时间 / 智能与自选下次继续）（8.17）**、**整体行程总览（按周分组 / 每天迷你时间条 / 未排入与风险汇总 / 跳转排程对应天）（8.21）****对话栏多截图 + 图注 + 文字补充综合识别与智能排程（多图去重 / 节次时间表换算 / 以说明为准校正 / 冲突提醒 / 来源标签 / 大模型多图理解与回退）（8.22）**（详见 8.4、8.6–8.22）。

---

## 七、环境与工作约定

- 工作语言：简体中文；画布与界面文案均使用中文。
- 视觉风格用户已锁定：**轻盈通透**（不要改成深色或重拟态，除非用户明确要求改）；样式集中 `src/renderer/styles.css`，色板/圆角与第四节一致。
- 截图验证为内部核对产物，只写系统临时目录（`…/float-scheduler-shots`），**不写入项目目录、不展示给用户**。
- 项目工作记忆：`C:\Users\Administrator\Desktop\项目三\.workbuddy\memory\YYYY-MM-DD.md`（最近：2026-12-30.md）。

**开发 / 运行命令**（在 `C:\Users\Administrator\Desktop\项目三` 下）：

```bash
npm start          # 启动悬浮窗（需先清掉 ELECTRON_RUN_AS_NODE）
npm test           # 183 项纯逻辑测试（node test/run-tests.js，含 [12]–[19] 及 [20] 未完成续排 / [21] 整体行程总览 / [22] 对话栏多截图综合识别）
npm run smoke      # 33 组界面自动点按 + 截图到系统临时目录（a–z + aa/ab/ac/ad/ae/af/ag；af=对话栏多截图综合识别，ag=明确起止时间自动算时长并固定时段）
npm run pack       # 打包未压缩目录版 dist/win-unpacked/FloatScheduler.exe（electron-builder，用本地 Electron 目录，不重复下载）
npm run dist       # 构建 NSIS 安装包 dist/FloatScheduler-Setup-0.1.0.exe（首次需联网下载 NSIS 工具；自动创建桌面/开始菜单快捷方式）
npm run icon       # 重新生成 build/icon.png 与 build/icon.ico（scripts/make-icon.js Electron 离屏渲染）
node test/llm-smoke.js            # 大模型全链路冒烟（mock 模型，不联网）：解析 / 对话多指令 / 回退 / 设置页 / 语音 AI 整理 / 截图识别 AI 与回退 / 对话栏多图综合（40 项检查，输出 LLM_SMOKE_OK）
node test/llm-live.js             # （可选，需联网）用真实 DeepSeek 密钥走一遍 config / test / chat，输出 LIVE_CFG / LIVE_TEST / LIVE_CHAT → LLM_LIVE_OK
node test/voice-e2e.js            # 语音端到端（SAPI 合成 → 重采样 → Vosk → 纠错 → 方案）
node test/voice-mock-smoke.js     # 模拟麦克风全链路：核对修改/还原 → 重新录音 → 确认生成方案（需要 TTS 生成样例 WAV，无中文 TTS 自动 SKIP）
node test/voice-file-smoke.js     # 拖入音频文件识别：实时字幕 → 核对修改/还原 → 确认生成解析卡（同样依赖样例 WAV）
node test/voice-autostop-smoke.js # 静音端点自动结束：播完语音后持续静音 → 约 3 秒自动结束并进入可修改核对态（同样依赖样例 WAV）
node test/voice-review-smoke.js   # 核对态健壮性：Enter 结束 / 重录失败保留上次内容 / Ctrl+Enter 确认 / 损坏音频留在核对态（假麦克风，无需 TTS）
```

- **环境坑 1**：本机终端注入了 `ELECTRON_RUN_AS_NODE=1`，直接 `npm start` 会让 Electron 退化成 Node 而无法起窗；bash 先 `unset ELECTRON_RUN_AS_NODE`，PowerShell 先 `Remove-Item Env:ELECTRON_RUN_AS_NODE`。
- **环境坑 2（2026-12-30 新增）**：受限/无头会话里 Electron 的 GPU 进程可能因 `GPUPersistentCache` 目录被占用而 `FATAL: GPU process isn't usable`（exit 2147483651）。`smoke.js`、`voice-mock-smoke.js`、`voice-file-smoke.js` 启动 Electron 时已附带 `--no-sandbox --disable-gpu --in-process-gpu` 规避，**不影响正式 `npm start`**；如手动跑冒烟仍异常，先确认没有残留 `electron.exe` 进程。
- **依赖**：`npm install` 装 `electron@^45.8.2`、`vosk-koffi@^1.1.1`（带原生库）与 `tesseract.js@^7`（离线 OCR，纯 JS/WASM，自带 `tesseract.js-core`）；国内网络用 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install`，若二进制没下全可执行 `node node_modules/electron/install.js` 补装。
- **离线 OCR 模型（8.16）**：`models/ocr/chi_sim.traineddata.gz`（约 2MB，`tesseract.js` 中文简体）；`src/image-ocr.cjs` 按 `FLOAT_OCR_LANG_DIR → process.resourcesPath/ocr（打包后） → __dirname/../models/ocr → cwd/models/ocr` 找模型，worker 打包后从 `resources/app.asar.unpacked/node_modules/tesseract.js/...` 加载。**`models/ocr` 必须在 `package.json` 的 `extraResources`（`models/ocr → ocr`）里，tesseract 相关包必须在 `asarUnpack` 里**，否则打包版截图识别会报错；改模型文件后要重新 `npm run dist`。
- **离线语音模型**：`models/vosk-model-small-cn-0.22`（仓库内，约 42MB，含 `am/conf/graph/ivector` 子目录）。`src/voice-recognizer.cjs` 会按候选顺序找模型（`FLOAT_VOSK_MODEL` 环境变量 → `~/.workbuddy/binaries/vosk-model-cn` → 临时目录 → `models/…` → `cwd/models/…`），并在首次启动时自动把含中文路径的模型复制到纯 ASCII 目录。**注意 `models/` 别只复制 zip，必须解压后带四个子目录**。
- **数据文件**：`app.getPath('userData')/float-scheduler-data.json`，本机唯一持久化（tasks / events / blocks / messages / pendingAsk / settings）；smoke 测试用独立临时数据（`%TEMP%/float-scheduler-smoke/`），不会动到用户数据。**8.15 起**保存改为原子写入（`.tmp` → 校验并备份 `.bak` → `rename` 覆盖主文件）；主文件损坏自动回退 `.bak` 并把坏文件改名为 `float-scheduler-data.json.corrupt-<时间>`（最多保留 2 份），主文件被删除时不复活备份；单份数据上限 8MB；异常日志写 `userData/logs/error.log`（超过 256KB 轮转为 `.old`，总量约 ≤512KB）。
- **大模型密钥与配置（8.11，勿提交仓库）**：
  - 种子配置：项目根 `llm.local.json`（已写入 `.gitignore`）：`{ enabled, provider, baseUrl, model, apiKey }`，当前为 DeepSeek：`baseUrl=https://api.deepseek.com`、`model=deepseek-flash`。
  - 用户配置：`userData/llm-config.json`（设置页保存时写入，权限 0600）**优先级最高**；其次环境变量 `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL`；最后才是种子文件。
  - **密钥只在主进程 `src/llm-client.cjs` 使用**；渲染层只能拿到掩码（`getPublicConfig()` → `hasKey / keyMasked:'sk-••••cb2b' / keySource / baseUrl / model / enabled`），不得把明文 key 传给渲染层或写进日志 / 文档 / 记忆。设置页输入框留空表示不修改已保存的 key。
  - 换密钥：应用内「设置 → AI 大模型（DeepSeek）」填新 key → 保存 → 可点「检测连接」；或直接改 `llm.local.json` / 设 `DEEPSEEK_API_KEY`。
  - 模型名以 `deepseek-flash` 为准（该模型会消耗思考 token，`max_tokens` 给小了会返回空内容 + `finish_reason:length`；客户端会识别为 `truncated` 并提示重试；`ai.js` 里各请求配额：parse 1600 / chat 1200 / polish 900 / test 256）。
- **冒烟脚本约定**：`test/smoke.js` 用 `.chip` 序号点快捷指令（0=空出时段、3=留出专注），改 chip 顺序时需同步改脚本；运行前会清空 smoke 专用数据。`test/voice-mock-smoke.js` 需要在渲染层注入假 `getUserMedia` / 假 `AudioContext`（`FakeAC`），并依赖系统 TTS 生成的 `%TEMP%/float-scheduler-voice-e2e/sample.wav`（已存在会复用）。`test/voice-file-smoke.js` 复用同一份 sample.wav（base64 内嵌到注入脚本），用 `DataTransfer + DragEvent` 模拟**拖入窗口**并验证核对态修改/还原/确认；若 `DragEvent` 构造不可用会回退调用调试钩子 `window.__voiceStartFromFile(file)`。`test/voice-review-smoke.js` 不需要 TTS：假麦克风只喂静音 PCM，另用 `window.__micFail` 模拟权限被拒、用损坏的 mp3 验证失败核对态。
- **调试钩子**：`window.__voiceCtl`（VoiceCtl 实例，查看录音状态/识别文本）、`window.__voiceStartFromFile(file)`（直接以 `File` 触发音频识别，供冒烟/调试用，不影响业务逻辑）、`window.__checkReminders(nowMs?)`（立刻跑一次提醒检查，可传任意时间戳便于测试）、`window.__getReminderContext()`（返回当前 schedule/tasks/events/settings/focus，供冒烟断言）、`window.__notifications`（已发出的提醒记录数组；`window.api.isSmoke` 为真时不弹真实系统通知）。大模型相关（8.11）：`window.__llmState()`（返回 `useLLM / config(掩码) / chatBusy / parseBusy / aiStatus / aiTesting / voicePolishBusy / parseSource / pendingAsk`）、`window.__llmMock(task, req)`（注入假模型响应，`task` 可为 `'parse'|'chat'|'polish'|'test'`）、`window.__llmMockMode` / `__mockMode`（`ok|fail|bad|empty` 控制失败/坏格式/空结果）、`window.__chatMode`（`multi|reply|ask1|ask2|rule|bad`）、`window.__llmCalls` / `__calls`（记录调用次数与最后一次请求）、`window.__llmDelay` / `__mockDelay`（模拟耗时观察「思考中」态）、`window.__llmLive = true`（冒烟里允许真实联网调用）、`window.__llmLiveTest()`（直接打真实 DeepSeek 并在控制台打印结果）。拖拽改期（8.12）：`window.__dragState()`（拖拽中返回 `{active, taskId, target, ok, warnings}`，否则 null）、`window.__dragPreview(taskId, date, startMin)`（按给定日期分钟直接算 `delayPreview` 结果，供冒烟断言）。生成排程确认卡（8.13）：`window.__parseState()`（返回 `{ budget, parsed:[{title,estMin,importance,deadline}], items:[{idx,dayKey,range,unplaced,suggestDeadline,issues}], days:[{dayKey,count,min}], bad }`，无确认卡时返回 null）。稳定性（8.15）：`window.__stability()`（返回 `{ focusTicker, savePending, hasFocus, messages }`，确认专注定时器按需启停、无待落盘修改与消息数上限）。截图识别（8.16）：`window.__imageFromBase64(b64, name, 'main'|'chat')`（把 base64 图片变成 `File` 走完整流程，main=确认卡、chat=对话附件）、`window.__imageState()`（`{ phase, busy, context, fileName, kind, source, error, ocrChars, ocrSample, itemCount, items, notes, warnings, selected, skipped, fresh, changes, newRisks, preview, chatAttach }`）、`window.__imageStartFromFile / __imageAttachChat / __imageReparse / __imageConfirm / __imageCancel`；`window.__llmMock` 的 `task` 现在也包含 `'image_parse'`（`llm-smoke.js` 用 `window.__imgMode = 'weekly'|'single'|'none'` 控制返回）。对话栏多截图（8.22）：`window.__imageAttachChatMany(files)` 一次添加多张截图、`window.__imageState().chatAttaches`（`[{fileName,caption}]` 附件列表）、`window.__imageAttachChat(file)` 单张、`window.__imageReparse/__imageConfirm/__imageCancel` 仍用于主界面复核卡；`window.__llmMock` 的 `task==='image_parse'` 走多图 mock（`__imgMode='multi'`）。未完成续排（8.17）：`window.__unfinishedOpen(taskId)`（直接打开续排弹窗）、`window.__unfinishedState()`（`{ open, ask, dayExtras, taskId, remainingMin, mode, manualStart, pendingExtras, pendingRelax, preview:{ok,status,headline,message,placement,deadlineLabel,gap}, suggestions:[{key,label,sub,range,date,placement}], relax:{iso,label}, manual:{ok,error,range,startMin,endMin,warnings,canRelax,relaxIso,relaxLabel} }`）、`window.__unfinishedSetRemaining(min) / __unfinishedMode('smart'|'manual') / __unfinishedManual('YYYY-MM-DDTHH:MM') / __unfinishedSuggestion(keyOrIdx) / __unfinishedRelax() / __unfinishedClear('relax'|'extras'|'all') / __unfinishedConfirm() / __unfinishedCancel() / __unfinishedDone(taskId) / __unfinishedIgnore(taskId)`、`window.__checkUnfinished(nowMs?)`（立刻跑一次「计划时段结束但未完成」检查，可传未来时间戳便于冒烟触发）、`window.__seedForTest({tasks, events, blocks, dayExtras, settings})`（替换数据并重排保存，供续排冒烟构造场景；会清空提醒记录 / 待确认方案 / 弹窗状态）。整体行程总览（8.21）：`window.__overviewState()`（返回 `{ view, openAll, bar, hours, stats, beyond, unplaced, days:[{key, rel, dowLabel, isToday, isEmpty, skipped, taskCount, sumMin, riskLevel, open, rows:[{type, taskId, title, startMin, endMin, importance}]}] }`，供冒烟断言总览模型与展开状态）。
- `test/smoke.js` 支持 `SMOKE_ONLY=aa,ab,ac,ad node test/smoke.js` 只跑指定组（调试用，不设置时跑全部）。
- 应用当前（2026-12-30 · 8.21）**8.21（新增整体行程总览：底部第 4 个标签页）已收尾**、无改到一半的半成品；要检查最新功能直接双击项目根目录 **`启动最新版.bat`**（运行当前源码、与安装版共用数据，检测到安装版在运行会询问是否关闭后启动），或 `npm run app`；也可双击 `dist/FloatScheduler-Setup-0.1.0.exe` 覆盖安装（安装包已用 8.21 代码重建，含 8.18 排版/「下一项」修复、8.19 数据目录支持、8.20 拖动修复与 8.21 总览）。

---

## 八、开发落地进展（2026-12-29 晚首版；2026-12-30 · 8.27 更新 · **已收尾暂停**）

**最新状态（2026-12-30 · 8.27 收尾）**：8.27 修复「明天看电影被排到今天」——区分「执行日」与「截止日」：只写了日期、无具体时刻、且没有「前/截止/之前」等截止词时（「明天看电影」「后天整理资料」），把任务**安排到那天做**（新增 `task.onDate`，只锁日期不锁时刻，具体时段仍智能排），不再当 deadline 后被排到今天；而「明晚前交周报」「周五前准备答辩」这类带截止词的，仍按截止时间处理。`npm test` **196 项全过**、`npm run smoke` **33 组 exit 0**、`llm-smoke.js` **40/40**；详见 8.27。

**上一版（2026-12-30 · 8.25 收尾）**：8.25 新增「提到时间就按时间排（单时刻固定）」：像「周三下午3点客户回访」这种写明了「日期 + 单个时刻」的句子，也会把任务**固定到那个时刻开始**（周三 15:00），不再只是当作截止时间后被系统智能挪到别的时段；确认卡预览标注「🔒 已按你写的时间固定」。实现上 `parseTaskLine` 在单时刻分支（`dayDate + timeMin`）与纯时刻分支也返回 `startMin`（复用原先只给「14点-17点」起止的字段），`tempTaskFromParsed` 与 `confirmParse` 一致地据此写 `task.lock`。`npm test` **187 项全过**、`npm run smoke` **33 组 exit 0**、`llm-smoke.js` **40/40**；详见 8.25。

**上一版（2026-12-30 · 8.24 收尾）**：8.24 新增「开始前提前提醒 + 提醒附带下一项距离提示」：`reminders.js` 新增设置 `remindStartLeadMin`（默认 5 分钟，可在设置页关 / 5 / 10 / 15 / 30 分钟），任务与固定日程进入「开始前 N 分钟」区间触发一次「即将开始」提醒，正文顺带「下一项 X 点开始，还有约 N」；到点提醒正文也追加下一项距离；手动在中间新增待办同样会触发，并自动更新相邻任务的「下一项」提示。`npm test` **185 项全过**、`npm run smoke` **33 组 exit 0**、`llm-smoke.js` **40/40**；详见 8.24。

**上一版（2026-12-30 · 8.23 收尾）**：8.23 修复录入体验两处：①一句话写明了起止时间（「明天下午14点-17点参加志愿者活动」）时，解析器自动算出「做多久 = 3 小时」并把任务**固定在该时段 14:00–17:00**（`parseTaskLine` 里区间 `endMin - startMin` 写入 `estMin`、`startMin` 一并返回，`confirmParse` 据此写 `task.lock`），不再让用户另选做多久 / 完成时间；②确认卡「做多久」「完成时间」都加了**自定义输入框**（任意分钟 / 任意时刻，不限预设选项）。`npm test` **183 项全过**、`npm run smoke` **33 组**（新增 ag）、`llm-smoke.js` **40/40**；详见 8.23。

**上一版（2026-12-30 · 8.22 收尾）**：8.22 新增「对话栏多截图 + 图注 + 文字补充综合识别与智能排程」：对话输入栏一次可加最多 6 张截图、每张写一句图注、输入框补充「节次时间表 / 校正时间 / 新增日程」整体说明；多来源事件级综合（`ImageSchedule.analyzeMany` + 可选 `AI.multiImageScheduleRequest`）→ 待确认方案，每条日程标注来源（图1 / 图2 / 说明 / 图1+说明）、节次时间表换算、说明优先校正与冲突提醒、跨图去重；`npm test` **181 项全过**、`npm run smoke` **32 组**（新增 af）、`llm-smoke.js` **40/40**；详见 8.22 与约定 22。

**上一版（2026-12-30 · 8.21 收尾）**：代码全部落盘、无半成品改动；`npm test` **167 项全过**、`npm run smoke` **31 组（a–z + aa / ab / ac / ad / ae）全过**、`test/llm-smoke.js` **LLM_SMOKE_OK（34/34）**、`voice-mock-smoke.js` `MOCK_OK`；8.21 新增「整体行程排表 / 总览」：底部新增第 4 个标签页「总览」（`overview.js` 纯逻辑 + `app.js` 渲染），按周分组列出从今天起每天的行程（任务 / 固定日程 / 空出 / 延长可用 / 每周重复日程），每天一条迷你时间条（工作时段、午休、各安排位置），点某天展开当天明细（点任务直接编辑、点「在「排程」时间轴中查看」跳回对应天并高亮）；顶部汇总「待办 / 还需 / 已排入 / 未排入」与风险数，未能排入的待办单独列出可「调整」；支持全部展开 / 全部收起；有更远安排时自动延伸到最远那天（最多 21 天，更晚给提示），新增单测 [21] 7 项与冒烟 ae 组（31 组）；安装包已用 8.21 代码重建；8.20 修复用户反馈「拖动窗口时窗口自己变宽变高」：Windows 150% 缩放下 `win:move` 只调 `setPosition` 会因物理像素/DIP 取整每移动一次把宽高各 +1px，改为 `setBounds` 显式带当前模式固定宽高（拖动中尺寸恒定 480×780），新增冒烟 `ad` 组（30 组）；安装包已用 8.20 代码重建；8.19 新增「不装安装包直接查看最新功能」：`启动最新版.bat` / `npm run app`（`scripts/launch-latest.cjs`）直接用项目里的 Electron 运行当前 `src/` 源码，经 `FLOAT_USERDATA` 与安装版共用 `%APPDATA%\float-scheduler` 数据（任务 / 设置 / LLM 配置 / 语音模型），检测到已安装版运行时询问是否关闭旧版再启动（`--yes` 跳过询问），无需重新打包安装；8.18 修复用户截图反馈的两个问题：① 录入区「重要程度 高/中/低」与「语音」按钮重叠（输入行改紧凑 + 可整组换行，默认仍单行、永不再重叠）；② 悬浮卡片「下一项」点不动（状态标签改为真按钮，点击展开面板、切到排程页并定位高亮该任务）；同时修掉 `llm-smoke.js` 语音整理段固定 700ms 等待造成的偶发失败（改等浮层聚焦后再按 Enter）。8.17（未完成续排 / 完成进度 / 某天多出时间 / 放宽截止）落地：任务新增完成进度 `doneMin`（排程只按剩余分钟 `Scheduler.remainingOf` 占用）；计划时段结束仍未完成 → 提醒 + 主界面「计划时段已结束 · 完成了吗？」卡片（已完成 / 没做完，继续安排 / 先忽略）；「未完成 · 继续安排」弹窗记录这次完成了多少 → **智能安排**（自动排到下一个合适空档，不超过截止）或**自己选时间**（固定到指定时间，晚于截止硬性拦截）→ 预览 → 确认；智能安排若截止前排不下 / 没有连续空档 → **先告知原因**并询问「要不要让那一天多出时间来完成？」，给出该天可行方案（午休也排 / 提前到 HH:MM 开始 / 延后下班到 HH:MM，仅保留截止前可完成的），**用户点选并确认后**才写入 `state.dayExtras`（某天额外可用时段，时间轴显示「延长可用」行、可 × 移除）；另可单独点「放宽截止到预计完成时间」。8.16（截图识别 / 每周日程）、8.15（系统稳定性加固）、8.14（安装包 .exe 与快捷方式）、8.13（生成排程时长控制与完成时间引导）、8.12（时间轴拖拽改期）、8.11（DeepSeek 大模型接入）、8.10（截止可视化 / 排程风险检查 / 手动延后）、8.9（语音核对态健壮性）、8.8（到点提醒 / 专注计时 / 静音端点自动结束）、8.7（语音核对/重录/音频导入）、8.6（对话语音/默认重要度/任务编辑与固定时段）、8.5（首轮暂停）保留备查。

已按设计稿完成可运行的 Windows 桌面 MVP（Electron 45，无构建步骤，`npm start` 启动）：

- **悬浮窗四态**：展开面板 / 悬浮小卡片（进行中任务、剩余时间、进度条、下一项）/ 边缘吸附细条 / 置顶锁定停靠；自绘拖动、拖到屏幕左右边缘自动吸附、`Ctrl+Alt+T` 全局召回、失焦自动收起（可开关）、隐藏保护（快捷键注册失败时禁止隐藏）。
- **录入与解析**：多行文本 + 重要程度三档选择器 + 剪贴板粘贴 + 解析确认卡（可改标题 / 切重要度 / **选做多久** / **高优定完成时间** / 实时排程预演 / 移除，确认后入库）；支持时长（2h / 1.5小时 / 45分钟 / 半小时）、日期（今天/明天/后天/周X/下周X/下下X/M月D日/YYYY-MM-DD）、时刻（18:00 / 下午3点 / 3点半）与重要度标记解析；解析确认卡标明来源「AI 大模型解析」或「本地规则解析」。
- **大模型（DeepSeek）**：录入解析 / AI 对话 / 语音核对态「AI 整理」三处接大模型；模型只负责把自然语言转成结构化 JSON 或标准指令，本地引擎（`chat.js` / `scheduler.js` / `health.js`）照旧负责排程、差异预览、风险检查与确认；任一步失败（无网络 / 额度 / 格式异常 / 关闭开关）自动回退本地规则并 toast；设置页「AI 大模型（DeepSeek）」卡可查看掩码状态、改 key / 模型 / 地址、检测连接、一键开关；默认开启（`settings.useLLM`）。
- **排程引擎**（`src/renderer/scheduler.js` 纯函数）：高优占黄金时段 → 中 → 低顺延让位；36h 内截止 / 超期插队；工作时段、午休、固定日程、空出时段为硬约束；截止为硬上限；超载分 deadline / capacity 提示；跨天顺延；进行中任务保护；**今日可投入上限 `settings.todayBudget`（超出按重要度顺延到明天，仅今天生效）**；每块附排程理由。
- **AI 对话改排程**（`src/renderer/chat.js`）：空出时段 / 临时有事 / 留出专注 / 按重要度重排 / **对话改重要度** / **取消已设时段或日程** / **查询安排（今天还有什么安排、几点有空）** 七类意图 → 差异预览（提前 / 顺延 / 新排入 / 移出 + 摘要）→ 确认应用 / 撤销；**多轮澄清**（先反问几点，下一条只补充「下午2点到3点半」即可自动接上，`pendingAsk` 持久化，回「算了」取消）；主界面待确认横幅 + 受影响任务块高亮；无冲突时摘要明确「排程无变化 · 确认后记录…」；支持撤销恢复上一轮。
- **设置与数据**：工作时段 / 午休 / 专注高峰可调并校验重排；本地 JSON 持久化；恢复示例任务 / 清空数据；首次启动带 4 条示例待办。
- **手动修正**：时间轴上的固定日程 / 空出时段 / 专注时段行尾带 `×` 可直接移除并重排；点任务重要度角标改等级时，提示会说明该任务从原时段提前/顺延到了哪里。
- **验证**（2026-12-29 首次落地）：`npm test` 42 项逻辑测试通过；`npm run smoke` 跑通 10 组界面操作（主界面、对话预览、应用、撤销、解析确认、设置重排、卡片、吸附条、待确认高亮、多轮澄清+移除日程）并截图核对（2026-12-30 起扩展到 59 项 + 13 组，见 8.4）。
- **仍未做（V2/V3）**：图片 OCR、系统日历接入、拖拽改期、剪贴板自动监听、耗时回填自学习、多端同步（到点提醒 / 专注计时已在 8.8 完成；默认重要度、任务编辑弹窗/固定时段已在 8.6 完成；语音核对修改 / 重新录音 / 音频导入已在 8.7 完成，核对态健壮性已在 8.9 打磨；截止与风险提醒已在 8.10 完成；大模型替换规则式意图解析已在 8.11 以「大模型理解 + 本地引擎执行 + 自动回退」方式完成）。

### 8.4 2026-12-30 新增：录音（语音录入）与周末不排程

**周末不排程**（设置页开关，默认关）
- `scheduler.js`：`settings.skipWeekends` 开时周六/周日不产生空档（`buildDays` 跳过），被跳过的日子在 `schedule` 理由里写「周末不排程（周末/周末两天跳过），顺延至…」；固定的周六日程仍保留为忙碌。
- `app.js`：设置页加 `skipWeekends` 复选框，切换即重排；时间轴把被跳过的周末显示为「周末休息」行，页头副标题带「周末不排程」标识；`state.settings.skipWeekends` 持久化。
- 测试：`run-tests.js` 7 项 `skipWeekends` 用例 + `smoke.js` 组 `k`。

**录音 / 语音录入**（需求来源：根目录 `1.txt` 末尾「添加录音功能」）
- 入口：录入区输入框旁麦克风按钮（`.btn-mic`）、设置页「语音录入」卡「开始语音录入」；浮层 `#voiceOverlay` 显示聆听状态、计时、波形、实时文本；`完成` / `Enter` 结束，`取消` / `Esc` 取消。
- 链路：`app.js`（浮层控制、开始/停止/取消、检测麦克风）→ `voice-ui.js`（`getUserMedia` → `AudioContext` → `ScriptProcessor(4096)` → 线性重采样 16k → PCM16 每 3200 字节 = 100ms 一块 → `api.voiceChunk(ArrayBuffer)`）→ `main.cjs`（`voice:status/start/chunk/stop/cancel` IPC）→ `voice-recognizer.cjs`（Vosk `acceptWaveform` 实时 partial、分段 final；`stop` 取 `finalResult()` 末段）→ `voice:result` 回推 → `voice.js` 纠错 → 文本落地。
- 落地规则（`app.js` `stopVoiceAndFill`）：识别文本先经 `Voice.normalize`；若 `Chat.buildPlan` 能生成 `plan`（即说的是「空出时段 / 临时有事 / 留出专注 / 改重要度 / 取消 / 查询」等改排程话术）→ **直接切到 AI 对话页生成差异预览方案**；否则追加到录入框并自动 `handleGenerate()` 生成解析确认卡。
- `voice.js`（纯函数，可 Node 直测）：`stripFillers`（口头禅/标点）→ `glueVoiceWords`（`GLUE_WORDS` 按长度降序做逐字插 `\s*` 缝合「空 出来」→「空出来」、「别 任务」→「别排任务」；不统一删中文间空格，保留「重要/低」词级标记）→ `normalizeDateWords` / `normalizeDuration`（一点半、二十分钟、半小时…）→ `normalizeClock`（下午两点→14:00）→ `cleanupSpaces`。
- `parser.js`：新增「时段范围」分支（`parseTimeRange` 命中且非粗粒度「上午/下午」时，deadline 取 `range.endMin`，并把范围词从标题清掉，如「明天下午2点到4点空出来别排任务」→ 标题「空出来别排任务」、截止 16:00）；标题清理支持去掉小数点残留（`1.5小时` → 90 分钟，不再误切成 `1 5小时`）。
- **踩过的三个坑（已修，改动时注意）**：
  1. **Vosk 模型必须在纯 ASCII 路径**：模型放在含中文的目录（如 `项目三/models/...`）时 Vosk 不报错但句柄为空、识别永远空；`voice-recognizer.cjs` 因此把模型复制到 `~/.workbuddy/binaries/vosk-model-cn`（家目录不可写时回退临时目录），并用 `FLOAT_VOSK_MODEL` 环境变量覆盖。**2026-12-30 10:30 追加修复**：候选路径循环此前未过滤非 ASCII 路径，导致 Node 直跑（`voice-e2e.js`）直接命中中文目录加载失败；现仅接受纯 ASCII 候选，且 `hasModelFiles` 改为校验 4 个关键文件（`am/final.mdl`、`conf/model.conf`、`graph/HCLr.fst`、`ivector/final.ie`）避免空目录误判。**注意不要用 `fs.cpSync`**：当前 Node 22.23 / Windows 环境里 `fs.cpSync` 递归复制模型会让进程无报错退出（exit 127），已改为手动递归 `readdirSync + copyFileSync`。
  2. **`ArrayBuffer` 必须拷贝后再给 koffi**：渲染层 `api.voiceChunk(ArrayBuffer)` 经 IPC 到主进程是 `ArrayBuffer`，`Buffer.from(ab)` 是共享内存视图，koffi 读出来异常（`accepted:false`、识别全空）；必须 `Buffer.from(Buffer.from(ab))` 显式拷贝。
  3. **`_toPcm16` 返回 `ArrayBuffer`（无 `.length`）**：`voice-ui.js` 里判断必须用 `.byteLength`；`_flushChunks` 要 `merged.slice(pos, pos+bytesPerChunk).buffer`（拷贝切片）而不是 `subarray(...).buffer`（那是整块大 buffer，且共享内存多块会互相覆盖）。
- 验证：`voice-e2e.js`（SAPI 合成 → 重采样 → `voice-recognizer` → `Voice.normalize` → `Chat.buildPlan`）输出 `NORMALIZED: 明天下午2点到4点 空出来 别排任务`、`BLOCK: 2026-12-30 840 - 960`；`voice-mock-smoke.js`（假 `getUserMedia` + `FakeAC` 驱动全链路）输出 `MOCK_OK`（浮层弹出 → 识别 → `voicePlan=true view=chat` → 差异预览方案 → 浮层关闭）；`smoke.js` 组 `l`（语音卡 + 检测按钮，离线引擎已就绪）、`m`（无麦克风 → toast「未检测到麦克风设备，请插入麦克风后重试」，不崩溃）；`run-tests.js` 新增 10 项 `voice` 用例（共 59 项）。

### 8.5 暂停交接记录（2026-12-30 09:37）

- 用户决定**全部暂停**，本轮不再继续开发；代码、文档、测试全部收尾完成，无未提交/半成品改动。
- 暂停时点验证（均为通过）：`node test/run-tests.js` 59 项；`node test/smoke.js` a–m 13 组 exit 0；`node test/voice-e2e.js` → `E2E_DONE`；`node test/voice-mock-smoke.js` → `MOCK_OK`。
- 已清理：根目录 `dbg.json`、`models/vosk-model-small-cn-0.22.zip`、`%TEMP%/main.cjs.bak`、`%TEMP%/float-scheduler-scripts/` 下调试脚本（保留 `a–m` 与 `voice-mock` 脚本）。`%TEMP%/float-scheduler-shots/` 为截图产物，可随时删。
- 下次开工顺序：① 跑 `npm test` 确认环境；② 读本文件第六节 1 选一项（首选：对话输入栏加语音按钮 / 默认重要度）；③ 改完同步 `run-tests.js` 用例数、本文件第八节、`README.md`、`.workbuddy/memory/YYYY-MM-DD.md`。
- 本轮记忆：`.workbuddy/memory/2026-12-30.md`（含三个语音坑与测试约定）。

### 8.6 2026-12-30 10:30 新增：对话语音按钮 / 默认重要度 / 任务编辑弹窗与固定时段

**1) 对话输入栏语音按钮**
- `app.js` 对话输入栏新增 `.chat-mic`（`data-action="voice-chat-start"`，`renderChatHTML`），复用同一 `VoiceCtl` 与录音浮层；`openVoiceOverlayAndStart(context)` 记录 `state.ui.voice.context`（`'main' | 'chat'`），浮层占位文案按来源切换（对话来源：「请说出你的调整需求，例如：…」）。
- `stopVoiceAndFill()` 识别完成后：`context === 'chat'` → 直接 `sendChat(text)`（停留在对话页生成差异预览方案）；否则沿用原逻辑（能命中 `Chat.buildPlan` 的改排程话术跳对话，其余回填录入框生成解析确认卡）。取消/结束后重置为 `'main'`。
- 验证：`smoke.js` 组 `p`（按钮存在、点击后进入录音浮层、`chatContext=true`、占位为对话文案）；底层识别链路由 `voice-mock-smoke.js` 验证通过。

**2) 默认重要度改「中」并记住上次选择**
- `normalizeSettings` 新增 `defaultImportance`（默认 `'medium'`，持久化在 `settings`）；`init` 载入后 `state.ui.inputImportance = state.settings.defaultImportance`。
- 录入区重要度选择器与设置页「新任务默认重要程度」共用 `data-action="set-imp"`：切换即同时更新录入区选中态与 `settings.defaultImportance` 并 `save()`，因此也等于「记住最后一次选择」。
- 验证：`smoke.js` 组 `n`（初始 `medium` → 设置页改低后录入区变低 → 录入区改高后落盘 `defaultImportance=high`）；`run-tests.js` 新增 1 项解析默认重要度用例。

**3) 任务编辑弹窗 + 手动固定时段（画板 H）**
- 数据模型：`tasks[]` 新增可选 `lock: { date:'YYYY-MM-DD', startMin, endMin }`。
- `scheduler.js`：新增 `normalizeLock(lock, nowMs)` —— 校验日期/时段，`endMs <= now` 的过期锁返回 null（按普通任务排）；`schedule` 先把带有效锁的任务固定落位（`locked:true`，理由「手动固定时段，优先于 AI 排程（重排时保持不动）」），并从对应日期的 `free` 空档中扣除该时段；固定时段允许在工作时段外、可超出 7 天排程窗口；`scheduleWithProtection` 中带有效锁的任务优先于「进行中保护」（用户手动改锁即按新锁落位）。
- UI：时间轴任务行新增 `.task-edit` 铅笔按钮（`data-action="edit-task"`）与「固定」标签（`.tag-lock`）；弹窗 `#editModal`（`index.html`）由 `openEditTask / renderEditModal / saveEditTask / deleteEditTask` 渲染，支持改标题、重要程度、预计时长（≥5 分钟）、截止时间（datetime-local，可留空）、勾选「手动固定时段」并填日期/开始/结束、删除任务（`window.confirm`）、`Esc` 关闭、`Ctrl+Enter` 保存。保存/删除会先 `invalidatePending()` 再重排，并提示固定位置或新时段。
- 验证：`run-tests.js` 新增 `[7] 手动固定时段` 7 项（低优固定在 10–11 高优避让、工作时段外可固定、过期锁失效、超出窗口远期固定、进行中保护兼容、进行中任务改锁按新锁落位、无效锁忽略）+ 1 项解析默认重要度，共 **67 项**；`smoke.js` 新增组 `o`（打开弹窗 → 改标题/时长/重要度/开启固定 → 保存后 `lockTags=1`、落盘 `imp=low, est=45, lock=次日 15:00–15:45` → 再打开删除成功）。

**测试/环境变更**
- `test/smoke.js`、`test/voice-mock-smoke.js` 启动 Electron 时附带 `--no-sandbox --disable-gpu --in-process-gpu`：受限/无头会话中 GPU 进程可能因 `GPUPersistentCache\DawnGraphiteCache` 被占用而崩溃（exit 2147483651），加参数后稳定。`main.cjs` 正式逻辑未改。
- `src/voice-recognizer.cjs` 修复模型定位与复制：候选路径必须纯 ASCII；`hasModelFiles` 校验关键文件；手动递归复制替代会让 Node 进程静默退出的 `fs.cpSync`。验证：`node test/voice-e2e.js` → `NORMALIZED: 明天下午2点到4点 空出来 别排任务`、`BLOCK: 2026-12-30 840 - 960`、`E2E_DONE`；`voice-mock-smoke.js` → `MOCK_OK`；`smoke.js` 组 l 显示「识别引擎：已就绪」。

### 8.7 2026-12-30 10:41 新增：语音实时字幕 / 识别后核对修改 / 重新录音 / 音频文件导入（本轮暂停时点）

**背景（用户改进想法）**：放入音频或录音时显示说话内容；说完后可手动更改内容；录音要能「重新录音」；并要求顺带优化不足。

**1) 浮层改为两态：`live`（正在聆听/识别）→ `review`（核对修改）**（`index.html` `#voiceOverlay`、`styles.css`、`app.js`）
- `state.ui.voice` 扩展为 `{ status, error, hint, context, phase:'idle'|'live'|'review', source:'mic'|'file', fileName, durationSec, baseline, recError, autoFix, progress }`；`updateVoiceOverlay()` 按 `phase/source` 切换视图、按钮与文案，并把状态写到 `#voiceOverlay[data-phase][data-source]` 供 CSS 控制圆点/布局。
- **实时字幕**：`#voiceText` 拆成 `#voicePlaceholder`（占位示例）、`#voiceFinal`（已确认文本，实色）、`#voicePartial`（临时文本，浅紫）；`updateVoiceOverlay()` 去掉 webkit 前缀重复，实时滚动到底部。录音时提示语：「说话内容会实时显示，点「完成」后可修改识别结果再使用。」
- **核对态**：识别完成**不再直接回填/发送**，而是 `enterVoiceReview({ source, context, fileName, durationSec, baseline, error, autoFix })` 打开核对面板：
  - `#voiceEdit` 文本框预填识别结果（已 `Voice.normalize`），自动聚焦、光标置尾；
  - `#voiceMeta` 显示来源（`麦克风录音` / `音频：文件名`）· 时长 · `已自动整理口语表达` 或 `已手动修改`；
  - 手动修改后出现 `还原识别结果`（`voice-restore`，恢复 `baseline`）；
  - 按钮：麦克风来源 → `重新录音`（`voice-rerecord`）+ `放弃` + `确认使用`；音频来源 → `重新选择音频`（`voice-import`）+ `放弃` + `确认使用`；
  - `#voiceConfirmBtn` 在有文本时才高亮；`Enter`（录音中）结束、`Esc` 取消/放弃、核对态 `Ctrl+Enter` 确认。
  - **不足补充优化**：空识别结果 / 识别失败也留在核对态（不再直接 toast 关窗），提示可「重新录音 / 重新选择音频」或直接在文本框输入；`重新录音` 保留来源上下文（录入页 / 对话页）。
- **确认后分流** `confirmVoiceReview() → applyVoiceText(text, context)`：先对最终文本再 `Voice.normalize`（已修幂等），然后 `context==='chat'` → 直接 `sendChat`；能命中 `Chat.buildPlan` → 切对话生成差异预览；其他 → 追加录入框并 `handleGenerate()` 生成解析确认卡。弹窗关闭与状态重置由 `resetVoiceSession()` 统一处理。
- 相关函数改名/新增：`stopVoiceAndFill` → `stopVoiceRecording`（只负责结束录音并进核对态）；新增 `enterVoiceReview / confirmVoiceReview / rerecordVoice / restoreVoiceBaseline / applyVoiceText / resetVoiceSession / refreshVoiceReviewState / voicePlaceholderText / voiceTimerText / voiceFmtDuration`。

**2) 音频文件导入 / 拖入识别**（`source:'file'`）
- 入口：录入区输入框旁新增**音频按钮**（`.btn-audio-import`，音符图标，`data-action="voice-import"`，tooltip 说明支持格式与可拖入）、设置页「语音录入」卡新增「导入音频文件」按钮；**把音频文件拖进窗口任意处**（`dragenter/dragover/dragleave/drop` + `#dropHint` 虚线提示层，松手识别）。隐藏 `#voiceFileInput`（`accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm"`）。
- 流程 `startVoiceFromFile(file)`：校验音频类型/大小上限（≤5 分钟，超出提示）→ `file.arrayBuffer()` → `AudioContext.decodeAudioData`（多声道 `mixToMono`，`resampleToPcm16k` 线性重采样到 16k）→ `api.voiceStart()` → 每 1 秒（10×100ms）一批 `await api.voiceFeed(batch.buffer)`（**新增 IPC**）→ 主进程按 100ms 分块 `pushChunk` 聚合成 `{ok, final, partial}` 返回 → 渲染层更新实时字幕与进度百分比（`#voiceTimer` 显示 `%`、`#voiceProgress` 进度条替换声波）→ `api.voiceStop()`（若 `result()` 已在流式中消费掉 final，则回退合并 `voiceCtl.finalText/partialText`）→ 进入同一核对态（来源 `file`，按钮变 `重新选择音频`）；取消/切走时 `job.cancelled` + `api.voiceCancel()`。
- **为什么新增 `voice:feed`**：文件识别时若用异步 `voice:chunk` 连续发送后立刻 `invoke('voice:stop')`，stop 可能抢在 chunk 处理完之前执行导致识别为空；`voice:feed` 用 `invoke` 批量同步喂入并返回该批结果，既保证顺序又天然形成进度节流。麦克风实时录音仍走原 `voice:chunk` + `voice:result`。

**3) `Voice.normalize` 修复（`voice.js`）**
- `stripFillers` 去标点时不再删除数字之间的小数点（此前 `1.5小时` 二次纠错会变成 `1 5小时`）；判定用 `\.(?!\d)|(?<!\d)\.`，并保留全角/半角标点清理。
- 效果：`normalize` 对已整理文本幂等（`明天上午9点开会1.5小时 重要`、`明天下午2点到4点 空出来 别排任务`、`后天下午3点写周报 45分钟 高` 再跑不变），核对态确认时可安全地再 `normalize` 一次，用户手写「下午三点」也能被整理成「下午3点」。
- 单测：`run-tests.js` 新增 2 项（小数保留 / 幂等），共 **69 项**。

**4) 验证（暂停时点实测全部通过）**
- `node test/run-tests.js` → **69 项全过**（新增：`voice：纠错保留小数点`、`voice：纠错幂等`）。
- `node test/smoke.js` → **a–q 17 组 exit 0**；新增组 `q`：录入区音频按钮 / 设置页 import 按钮 / `#voiceFileInput` / `#dropHint` 存在；默认 `review` 与录/选按钮隐藏；拖入 `note.txt` 不崩溃、toast「未找到音频文件（支持 wav / mp3 / m4a / ogg / flac / webm 等）」。组 `p` 占位文本恢复为「请说出你的调整需求…」。
- `node test/voice-mock-smoke.js` → `MOCK_OK`：假麦克风停止后先进入核对态（`麦克风录音 · 时长 5.5 秒 · 已自动整理口语表达`、`重新录音` 显示 / `重新选择音频` 隐藏）→ 手动加字出现「还原识别结果」→ 还原成功 → 点「重新录音」回到实时聆听且清空旧文本（`recState=recording`）→ 再停止再次进核对态 → 「确认使用」生成「空出时段」差异预览并关闭浮层。
- `node test/voice-file-smoke.js`（**新增**）→ `FILE_OK`：拖入 `sample.wav`（`DataTransfer + DragEvent`）→ `hintShown=true prevented=true` → 浮层 `phase=live source=file state=正在识别音频…` → 约 1.4s 后进核对态文本 `明天下午2点到4点 空出来 别排任务`、`meta=音频：sample.wav · 时长 5 秒 · 已自动整理口语表达`、`重新选择音频` 显示 / `重新录音` 隐藏 → 改为 `后天下午三点写周报 45分钟 高` 出现「还原识别结果」并还原成功 → 再次修改后「确认使用」→ 浮层关闭、`inputBox=后天下午3点写周报 45分钟 高`、生成解析确认卡且标题为 `写周报`、停留在排程主界面。
- `node test/voice-e2e.js` → `E2E_DONE`（模型加载、识别、纠错、对话方案仍正常）。

**5) 暂停交接（2026-12-30 10:41）**
- 用户决定**全部暂停**；本轮代码、测试、文档均已收尾，无半成品改动。临时调试脚本（`%TEMP%/dbg-file*.js`）已清理，`%TEMP%/float-scheduler-shots/` 下截图为验证产物可随时删。
- 下次开工顺序：① 跑 `node test/run-tests.js`（应 69 项全过）确认环境；② 读第六节 1 选一项（目前只剩「语音静音端点自动结束」或直接进入 V2）；③ 若改语音链路，先看 8.4 三个坑 + 8.7 的 `voice:feed` 顺序说明；改完同步 `run-tests.js` 用例数、本文件第八节、`README.md`、`.workbuddy/memory/YYYY-MM-DD.md`。
- 本轮记忆：`.workbuddy/memory/2026-12-30.md`（末尾「10:40 语音核对/重录/音频导入」一节）。

### 8.8 2026-12-30 10:55 新增：到点提醒 / 专注计时 / 语音静音端点自动结束（本轮收尾）

**1) 到点提醒（画板 F「提醒与专注」）**
- 新纯逻辑模块 `src/renderer/reminders.js`（UMD，可 Node 直测）：`collect(nowMs, ctx)`、`pruneFired(fired, nowMs)`、`focusElapsedMs / focusRemainingMs / normalizeFocus`。
- 规则：`settings.remindStart`（默认 true）任务/固定日程到点后在 **3 分钟窗口**内提醒一次（`kind: task-start / event-start`，专注时段与空出时段不提醒）；`settings.remindDeadlineMin`（默认 30，0=关闭）在进入「截止前 N 分钟」时提醒一次（`deadline-soon`，body 带「还有 X 分钟」），到截止时刻再提醒一次（`deadline-now`）；已完成任务不提醒；`fired` 以 `key`（含任务 id + 原始时间串）去重，`pruneFired` 保留 7 天。
- 渲染层：`notifyUser(title, body)` = 记录到 `window.__notifications` + 系统 `new Notification`（`window.api.isSmoke` 为真时跳过，避免冒烟弹真实通知；通知点击召回窗口）+ 应用内 toast；`runReminderCheck(nowMs?)` 调 `collect`、写 `state.reminderLog`、`pruneFired`、`save()`；`init()` 中每 10 秒跑一次。`state.reminderLog` 随数据持久化（`serialize` / 载入时校验并 prune）。
- 设置页新增「**提醒与专注**」卡（在「排程规则」与「语音录入」之间）：`remindStart` 复选、`remindDeadlineMin` 下拉（关闭 / 提前 15 / 30 / 60 分钟）+ 说明；`normalizeSettings` 补 `remindStart`（默认 true）与 `remindDeadlineMin`（默认 30）。
- `main.cjs`：`app.whenReady` 时在 Windows 上 `app.setAppUserModelId('com.float-scheduler.app')`，让系统通知显示应用身份；`preload.cjs` 暴露 `api.isSmoke`。
- 调试钩子：`window.__checkReminders(nowMs?)`、`window.__getReminderContext()`、`window.__notifications`。

**2) 专注计时**
- 数据：`state.focus = { taskId, startedAt, durationSec, pausedAt, pausedTotalMs }`，随数据持久化（`serialize().focus`），载入时用 `Reminders.normalizeFocus(saved.focus, tasks, now)` 校验（任务不存在/已完成/超时/非法字段 → null），`render()` 顶部 `pruneFocus()` 在任务被删/完成时自动清理。
- 入口：时间轴任务行（未完成）新增 `.task-focus` 时钟按钮（`data-action="start-focus"`，任务行带「专注中」标签）；悬浮卡片「进行中」任务顶部也加时钟按钮（`data-action="focus-start-current"`）。`startFocus(taskId)`：时长 = 进行中任务按「计划剩余时长」、其余按 `estMin`；写 `state.focus` → `api.setMode('card')` 收起为悬浮卡片 → 卡片显示专注视图。
- 卡片专注视图 `focusViewHTML`（`#card`）：状态胶囊「专注中 / 已暂停」（`.card-state.paused`）、任务标题、大号倒计时 `#focusTime`、`#focusPct` 已专注百分比、进度条 `#focusBar`、按钮「暂停 / 继续」（`focus-toggle`）、「完成任务」（`focus-complete`）、「结束」（`focus-exit`）；右上角仍可展开面板（计时后台继续）。
- 每秒 `updateFocusTick()` 只更新 `#focusTime / #focusBar / #focusPct` 文本，不重建 DOM；归零 `finishFocusTimeUp()` → `notifyUser('专注计时结束', …)` + 结束专注（不自动完成待办）。`completeFocusTask()` 完成任务并重排；`exitFocus()` 结束保留任务；`toggleFocusPause()` 累计 `pausedTotalMs`。

**3) 语音静音端点自动结束**
- `voice-ui.js` 改为 UMD（可 Node 直测），新增纯函数 `VoiceCtl.vadStep(st, rms, nowMs, opts)`：检测到说话（RMS ≥ 0.012）后连续静音 ≥ `silenceMs` 且总时长 ≥ 1 秒才返回 true；纯噪音（未检测到说话）、静音中途又说话（重新计时）、`silenceMs=0` 都不会结束。`VoiceCtl` 新增 `autoStopSilenceMs`（app 每次开始录音时按 `settings.voiceAutoStop ? 3000 : 0` 设置）、`_vad()` 在 `onaudioprocess` 里每帧调用，触发时 `emit('autostop')`（只触发一次）。
- `app.js`：`ensureVoiceCtl` 新增 `autostop` 回调 → toast「检测到停顿，已自动结束录音」→ `stopVoiceRecording()`（照常进入核对态）；`settings.voiceAutoStop`（默认 true，`normalizeSettings` 补字段）在设置页「语音录入」卡有开关；浮层提示语在开启时说明「说完停顿约 3 秒会自动结束」。
- 新增 `test/voice-autostop-smoke.js`：假麦克风在播完语音后继续喂静音块 → 不点「完成」，验证约 3.5s 自动进入核对态（`AUTOSTOP_OK`）。

**4) 测试与验证（本轮实测全部通过）**
- `node test/run-tests.js` → **83 项全过**：新增 `[8] 到点提醒与专注计时` 9 项（任务/日程到点、窗口与去重、关闭开关、截止前与到点、已完成/关闭不提醒、pruneFired、专注时长计算含暂停、normalizeFocus 校验）+ `[9] 静音端点 VAD` 5 项（纯噪音不结束、静音 3 秒结束、中途说话重置、不足 1 秒不结束、关闭永不结束）。
- `node test/smoke.js` → **a–s 19 组 exit 0**；新增组 `r`（设置页「提醒与专注」卡、默认值、改截止 15 分钟落盘、到点提醒触发 + toast + `__notifications` + 去重、截止前 10 分钟 `deadline-soon`、到点 `deadline-now`、`reminderLog` 落盘）、组 `s`（时钟按钮 → 卡片模式显示 `30:00` 专注中 + `focus` 落盘 → 暂停/继续（倒计时在走）→ 结束保留任务且卡片恢复 → 再开始并「完成任务」→ 任务完成、focus 清空、卡片恢复）。
- `node test/voice-e2e.js` → `E2E_DONE`；`voice-mock-smoke.js` → `MOCK_OK`；`voice-file-smoke.js` → `FILE_OK`；`voice-autostop-smoke.js` → `AUTOSTOP_OK`（约 3.5s 自动结束，核对态文本 `明天下午2点到4点 空出来 别排任务`）。

**5) 收尾交接（2026-12-30 10:55）**
- 本轮代码、测试、文档均已收尾，无半成品；下一步见第六节 V2 剩余项（图片 OCR / 系统日历 / 大模型解析 / 拖拽改期）。
- 下次开工顺序：① 跑 `node test/run-tests.js`（应 83 项全过）确认环境；② 读第六节挑下一项；③ 改完同步 `run-tests.js` 用例数、本文件第八节、`README.md`、`.workbuddy/memory/YYYY-MM-DD.md`。
- 本轮记忆：`.workbuddy/memory/2026-12-30.md`（末尾「10:55 到点提醒 / 专注计时 / 静音端点」一节）。

### 8.9 2026-12-30 11:01 优化：语音 / 音频核对态健壮性与体验打磨（本轮收尾）

用户确认 8.7 的「实时显示说话内容 → 说完可手动修改 → 录音可重新录音」方向正确，要求对不足处再优化。逐项如下：

1. **Enter 结束录音不再误触原语音按钮**：点语音按钮开始录音后焦点留在原按钮上，按 `Enter` 会再次触发按钮（只 toast「已经在录音中」）而不结束。现 `openVoiceOverlayAndStart` 成功后调用 `focusVoicePanel()` 把焦点移到 `#voicePanel`（`index.html` 加 `id` + `tabindex="-1"`，CSS `.voice-panel:focus { outline:none }`）；音频文件开始识别也移焦；`onKeydown` 只在目标是**浮层内按钮**时放行 Enter，其余位置 Enter 结束录音 / 确认核对。
2. **重新录音失败保留上次内容**：`rerecordVoice` 先快照 `{ context, source, fileName, durationSec, baseline, editValue, recError, autoFix }` 并作为 `openVoiceOverlayAndStart(context, { keepReview })` 传入；`ctl.start()` 失败（权限被拒 / 被占用 / 引擎不可用）时用 `enterVoiceReview`（新增可选 `editValue`）原样还原并 toast「无法开始新的录音，已保留上次识别结果」；成功且之前改过文字时 toast「已丢弃修改，重新开始录音」；不支持麦克风时直接提示、不动当前核对态。
3. **音频文件解码 / 识别失败也留在核对态**：`startVoiceFromFile` 的 catch 不再 `resetVoiceSession + closeVoiceOverlay`，改为 `enterVoiceReview({ source:'file', fileName, error: errMsg })` + toast 原因；用户可点「重新选择音频」或直接手输（此前这类失败会关掉浮层，需要重新拖文件）。
4. **核对态快捷键与语境文案**：提示语统一带 `Ctrl+Enter` 确认、`Esc` 放弃（含空结果 / 失败态）；焦点在文本框内 Enter 换行，焦点不在文本框且不是浮层按钮时 Enter 直接确认；`refreshVoiceReviewState` 按 `context` 设置主按钮：对话语境显示「**确认并发送**」、其他「确认使用」，title 同步；实时聆听提示补「或按 Enter」。
5. **其他**：`stopVoiceRecording` 在引擎无 final 时用 `voiceCtl.partialText` 兜底进核对框；`applyVoiceText` 把 `Chat.buildPlan` 返回 `ask` 的改排程话术（如「明天开会」）也交给对话页追问（`hadPendingAsk` 为真时不走，避免把普通待办误当补充回答）；`resetVoiceSession` 清 `v.error`；`#voiceEdit` 加 `aria-label`。

**验证（本轮实测全部通过）**
- `node test/run-tests.js` → **83 项全过**（纯逻辑未改）。
- `node test/smoke.js` → **a–s 19 组 exit 0**。
- `voice-e2e.js` → `E2E_DONE`；`voice-mock-smoke.js` → `MOCK_OK`；`voice-file-smoke.js` → `FILE_OK`；`voice-autostop-smoke.js` → `AUTOSTOP_OK`。
- 新增 `node test/voice-review-smoke.js` → `REVIEW_OK`（假麦克风持续喂静音，无需 TTS）：开始后 `active=voicePanel` → 在浮层按 Enter 进核对态（`rerecord=true` / `repickHidden=true` / `confirmText=确认使用` / `hint2` 含 `Ctrl+Enter`）→ 手输文字后被标「已手动修改」→ 模拟麦克风权限被拒再点「重新录音」→ 仍在核对态、文字保留、toast「无法开始新的录音，已保留上次识别结果」、焦点回文本框 → 文本框内 `Ctrl+Enter` 确认 → 回填录入框并生成解析确认卡（标题「写周报」）→ 损坏的 `broken.mp3` → 核对态显示「识别失败 · 可重新选择音频」+ 失败原因、`repick=true` / `rerecordHidden=true`、元信息 `音频：broken.mp3` → 放弃关闭。

**改动文件**：`src/renderer/app.js`、`src/renderer/index.html`、`src/renderer/styles.css`、`test/voice-review-smoke.js`（新增）、`README.md`、本文件。
**下一步**：第六节 V2 剩余项（图片 OCR / 系统日历接入 / 大模型解析 / 拖拽改期）；`voice-review-smoke.js` 不依赖 TTS，适合作为语音改动后的快速回归。

### 8.10 2026-12-30 11:15 新增：截止日期可视化 / 排程风险检查与提醒 / 手动延后（本轮收尾）

用户提出：添加截止日期；临时有事智能往后排时，若超过截止、任务太多来不及或排程不合理要提醒；手动延后时也要提醒；并整体优化。逐项落地如下：

1. **新模块 `src/renderer/health.js`（UMD 纯函数，依赖 `scheduler.js`）**：`analyze(schedule, tasks, settings, events, blocks, nowMs)` → `{ level:'ok'|'warn'|'danger', issues[], counts:{danger,warn,total} }`。`issue = { key, code, level, taskId?, taskIds?, dayKey?, message }`，覆盖：`unplaced-deadline`（无法在截止前排入）、`unplaced-capacity`（空档不足）、`overdue`（已超期）、`deadline-missed`（固定/排入时段晚于截止）、`conflict`（与固定日程/空出时段重叠）、`lunch`（占用午休）、`outside-hours`（非工作时段）、`overlap`（任务之间重叠）、`day-overload`（当天任务时长 ≥ 标准工时 85% 且 ≥ 4 小时）。`newIssues(before, after)` 按 key 求新增风险。
2. **截止日期可见可改**：时间轴任务行第二行新增 `.ddl-chip` 截止标签（临近 36h 琥珀色、超期/截止风险红色并带 ⚠），点击即打开任务编辑弹窗；`buildTimelineModel` 任务行透传 `deadline`；解析/录入/编辑原有截止能力不变。
3. **统一风险面板**：时间轴底部原「有 N 项暂时排不下」升级为 `Health.analyze` 驱动的风险/提醒面板（danger 红 / warn 琥珀 / 全 warn 时标题为「排程提醒」），每条可带「编辑 / 延后」快捷按钮（排不下的任务也能直接改截止或延后）。
4. **AI 对话 / 临时有事 / 空出时段 / 改重要度 / 重排**：`chat.js` 引入 `ScheduleHealth`；`makePlan(..., now, prev)` 计算方案 `risks`（全部风险清单）与 `risk`（danger 数），`summary` 改为「改动 N 项 · ⚠ N 项风险 / ⚠ N 项提醒 / 截止未受影响」；对比旧方案得到本次**新增风险**并在回复末尾追加 `⚠ 注意：…`（最多 3 条 + 处理建议），已有风险不重复刷屏；差异行标注截止时间（晚于截止/超期标红）；方案卡新增「⚠ 风险提醒」区块；待确认横幅在风险时高亮；`sendChat` 持久化 `risks`；`applyPlan` toast 提示风险数。
5. **手动延后弹窗（`#delayModal`）**：任务行新增 ⏩ `.task-delay` 按钮（`data-action="task-delay"`，风险面板「延后」同）；`openDelayModal / renderDelayModal / delayPreview / defaultDelayStart / confirmDelay / unlockDelayTask / shiftDelayStart / setDelayTomorrow`。默认开始时间 = 当前排程结束（或现在）向上取 5 分钟，经 `nextReasonableStart` 自动跳过午休/下班后；支持 `datetime-local` 与 `+30 分钟 / +1 小时 / +2 小时 / 明天 09:00`；**确认前实时预览**：给该任务加 `lock` 用 `scheduleWithProtection` 模拟，再把模拟结果与当前排程做 `Health.newIssues`，展示该任务自身问题（超截止、午休、非工作时段、与固定日程或固定任务冲突、重叠）及**连带**导致其他任务排不下/超期的问题；有提醒时按钮变「仍要延后」，无提醒显示「✓ 未发现超截止或排程冲突」；确认后写入 `task.lock` 并重排（`window.__lastDelayWarnings` 供调试），弹窗内可「恢复自动排程」；`Esc` 关闭、`Ctrl+Enter` 确认；时间早于现在或结束超过当天 24:00 时禁止确认并提示。
6. **任务编辑弹窗即时提醒**：新增 `#editWarn`，`editWarnMessages / updateEditWarn` 在输入/切换时即时提示：固定时段结束晚于截止、落在工作时段外、占用午休、与固定日程/空出时段/其他任务固定时段重叠、截止早于当前时间；保存后的 toast 若该任务有风险会追加 `⚠` 说明。
7. **其他**：录入确认后的 toast 若产生风险也追加 `⚠`；设置页排程规则补充三条说明；调试钩子 `window.__getScheduleHealth()`；`loadDemo / clearData` 重置 `state.ui.delaying / editing`。

**验证（本轮实测全部通过）**
- `node test/run-tests.js` → **96 项全过**：新增 `[10] 截止日期与排程风险检查` 7 项（截止排不下 / 超期 / 固定时段晚于截止 / 冲突+重叠+午休+非工作时段 / 当天过满 / 正常无风险 / newIssues 差集）与 `[11] 临时有事 / 手动延后时的风险提醒` 6 项（临时有事导致超截止回复带 ⚠ 与 risks / 无影响不提醒 / 已有风险不重复警告 / 手动延后超截止 / 延后挤占导致其他任务来不及 / 冲突、非工作时段与正常延后）。
- `node test/smoke.js` → **a–t 20 组 exit 0**；新增组 `t`：`.ddl-chip` 存在且点击打开编辑弹窗（带截止值）→ 录入 30 分钟后截止的 3 小时任务 → 时间轴出现风险面板（无法在截止前排入）+ 「编辑/延后」操作 + toast 带 ⚠ → 手动延后示例任务到截止后 → 弹窗出现 2 项提醒、按钮变「仍要延后」→ 改为明天 09:00 → 提醒消失、按钮回到「确认延后」→ 确认后 `lock={"date":"2026-12-31","startMin":540,"endMin":570}` 落盘、toast「已延后…到 明天 09:00–09:30」→ 对话发临时有事 → `.plan-risks` 风险卡出现。
- `voice-e2e.js` → `E2E_DONE`；`voice-mock-smoke.js` → `MOCK_OK`；`voice-file-smoke.js` → `FILE_OK`；`voice-autostop-smoke.js` → `AUTOSTOP_OK`；`voice-review-smoke.js` → `REVIEW_OK`。

**改动文件**：`src/renderer/health.js`（新增）、`src/renderer/chat.js`、`src/renderer/app.js`、`src/renderer/index.html`、`src/renderer/styles.css`、`test/run-tests.js`、`test/smoke.js`、`README.md`、本文件、`.workbuddy/memory/2026-12-30.md`。
**下一步**：第六节 V2 剩余项（图片 OCR / 系统日历接入 / 大模型解析 / 拖拽改期）；若做拖拽改期，复用 `delayPreview` 的模拟 + `Health` 提醒即可。

### 8.11 2026-12-30 11:35 新增：接入 DeepSeek 大模型（录入解析 / AI 对话 / 语音整理 / 设置页配置）（本轮暂停时点）

**需求**：用户要求「里面所有需要智能 AI 的地方加入大模型」，并提供 DeepSeek 密钥（**本文件不记录明文**；配置位置与换 key 方法见第七节「大模型密钥与配置」）。

**总体思路（重要）**：大模型只做「理解」——把自然语言转成结构化 JSON 或现有对话指令；**排程计算、差异预览、风险检查、确认 / 撤销仍全部由本地引擎完成**，模型不能直接改数据。这样既保持既有确认流程与结果确定性，任何模型失败（无网络 / 额度 / 坏格式 / 开关关闭）都能无损回退本地规则。

**1) 主进程 DeepSeek 客户端 `src/llm-client.cjs`（新增）**
- 配置优先级：`userData/llm-config.json`（设置页保存时写入，权限 0600）> 环境变量 `DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL / DEEPSEEK_MODEL` > 项目根种子文件 `llm.local.json`（已 `.gitignore`）。
- `configure({ userDataDir, projectRoot })`（`main.cjs` 的 `app.whenReady` 调用）；`getConfig()`（仅主进程，含明文）/ `getPublicConfig()`（给渲染层：`enabled, provider, baseUrl, model, hasKey, keyMasked, keySource, timeoutMs`，**永不含明文 key**）/ `setConfig(patch)`（写用户文件；`apiKey` 为空串表示保留原 key；`baseUrl` 规范化，去掉末尾 `/` 与 `/chat/completions`）/ `maskKey()` = 前 3 位 + `••••` + 后 4 位。
- `chat(payload)` / `test(payload)`：`POST {baseUrl}/chat/completions`，`Authorization: Bearer`，`stream:false`，默认 `response_format:{type:'json_object'}`；`AbortController` 超时（请求默认 25s，test 20s）；`sanitizeMessages` 限制 role ∈ system/user/assistant、最多 16 条、单条 12000 字、总计 40000 字；`max_tokens` 夹在 16..4096。
- 返回 `{ ok, content, model, usage, finishReason, ms }`；空内容且 `finishReason==='length'` → `{ok:false, code:'truncated', error:'模型输出被截断（思考过程占用了输出额度），请重试'}`。
- 错误映射 `mapHttpError`：401 →「DeepSeek 密钥无效或已失效，请在「设置 → AI 大模型」检查密钥」；402 →「DeepSeek 账户余额不足」；429 → 限流；5xx →「DeepSeek 服务暂时不可用…」；未配置 / 关闭返回 `{ok:false, code:'disabled'|'no-key'}`（这类「按设计不走大模型」的错误界面不弹提示）。
- `main.cjs`：新增 IPC `llm:config:get` → `getPublicConfig`、`llm:config:set` → `setConfig`、`llm:chat` → `chat`、`llm:test` → `test`；`preload.cjs` 暴露 `llmGetConfig() / llmSaveConfig(patch) / llmChat(payload) / llmTest(payload)`。

**2) 纯函数适配层 `src/renderer/ai.js`（新增，UMD，可 Node 直测）**
- 通用：`extractJson(content)`（去 ```json 围栏、截取首个 `{...}`）、`parseDeadlineLocal(v)`（`YYYY-MM-DD[ HH:mm[:ss]]` 按本地时间解析，纯日期 → 23:59；带时区 ISO 正常解析；非法 → null）、`looseImportance()`、`dateTable(now, 10)`（未来 10 天「YYYY-MM-DD 周X」日期表，供提示词换算相对日期）。
- 三类任务：
  - `parseRequest(text, {now, defaultImportance, defaultEstMin})` → `{task:'parse', messages, json:true, temperature:0.1, maxTokens:1600, timeoutMs:25000}`；`normalizeParseResult(content, ctx)` → `{ok, tasks:[{title, estMin(5..1440 且为 5 的倍数，默认 30), importance, deadline|null}], error}`。
  - `chatRequest(message, ctx)`（`ctx` 含 now、settings、当前任务及排期位置 / 截止、固定日程、空出与专注时段、上一轮 `pendingAsk`）→ `{task:'chat', maxTokens:1200, timeoutMs:25000}`；系统提示给出日期表 + 允许的指令语法 + 规则：**临时事务只输出「<日期> <HH:MM>-<HH:MM> <事项>」这一句，不要同时再输出「空出来」**；事项没有通用名词时加「临时」前缀；保留用户原话里的数字与时间；超过后天优先写 `M月D日`。`normalizeChatResult(content)` → `{ok, kind:'commands', commands(≤4), note}` 或 `{ok, kind:'reply', reply}`。
  - `polishRequest(text, {now})` → `{task:'polish', maxTokens:900, timeoutMs:22000}`；`normalizePolishResult(content)` → JSON `{text}` 或纯文本兜底。
- 提示词里的日期始终相对「当前时间」生成，单测用固定 `now` 断言（`run-tests.js` `[12]`）。

**3) 渲染层接入 `src/renderer/app.js`**
- 状态：`settings.useLLM`（默认 true，持久化）、`state.ui.llmConfig`（掩码配置）、`state.ui.aiStatus`、`parseBusy / chatBusy / aiTesting / voicePolishBusy`、`parseSource`。
- `callLLM(req)` 统一入口：`useLLM` 关 → `{ok:false, code:'disabled'}`；存在 `window.__llmMock` → 用假响应；`api.isSmoke && !window.__llmLive` → `{ok:false, code:'smoke-skip'}`（**所有冒烟默认走本地规则**，不受网络与真实模型波动影响）；否则 `api.llmChat(req)`。`isQuietAiError(code)` = `disabled|unavailable|smoke-skip|no-config`（回退时不 toast）。
- **录入解析 `handleGenerate`（改 async）**：`useLLM` 开 → 按钮「AI 解析中…」禁用、`parseBusy` → `AI.parseRequest` → `callLLM` → `AI.normalizeParseResult`；成功但无任务 → toast「没有识别到待办任务；如果是想调整排程，请到「AI 对话」里说」；失败（无 key / 网络 / 坏格式 / 空）→ 回退 `Parser.parseInput` 并 toast「大模型暂不可用，已用本地规则解析」/「大模型返回格式异常，已用本地规则解析」；`parseSource = 'llm' | 'rules'`，解析确认卡显示「AI 大模型解析」（`.pill-ai`）或「本地规则解析」（`.pill-indigo`）。
- **AI 对话 `sendChat`（改 async）**：`chatBusy` 防重入；先推用户消息 + 占位「正在思考…」（`.bubble.thinking` + `.thinking-dots` 三点动画），输入框 / 发送按钮禁用并显示「思考中…」；`AI.chatRequest` → `callLLM` → `normalizeChatResult`：
  - `commands` → `Chat.composeCommands(commands, ruleChatState(), new Date())`（最多 4 条指令按顺序累积状态，合并成一个差异预览方案 / 或追问 / 或纯回复；`norm.note` 追加到回复）；
  - `reply` → `{intent:'reply', reply}`（不改排程，只回复，可用于查询安排）；
  - 失败 → `Chat.buildPlan` 本地规则兜底 + toast「大模型暂不可用，已用本地规则理解」/「大模型返回格式异常，已用本地规则理解」。
  - 抽出 `ruleChatState()`（构造本地对话上下文；大模型路径传 `pendingAsk:null`，因为追问上下文已写进系统提示）与 `commitChatResult(res, source)`（写 `pendingAsk / pendingPlan`；消息带 `source:'llm'|'rules'`、`llmCommands`）；`messageHTML` 在大模型消息下渲染 `.msg-src` 来源标签（`deepseek-flash 理解并排程`），本地规则回退时显示「本地规则」。
- **语音核对态「AI 整理」**：`#voicePolishBtn`（`.voice-link.ai`，在「还原识别结果」旁；仅 `useLLM` 开且非识别失败时显示，忙碌文案「整理中…」，由 `refreshVoiceReviewState` 控制显隐 / 禁用）。`polishVoiceText()` → `AI.polishRequest` → `callLLM` → `normalizePolishResult` → 替换 `#voiceEdit` 内容并刷新状态 → toast「已用 AI 整理文本，可继续修改或点「还原识别结果」」；失败保留原文并 toast「AI 整理失败：…」；`useLLM` 关时点它只提示去设置开启。
- **设置页「AI 大模型（DeepSeek）」卡**（在「数据」卡之前）：状态行 `#llmStatus`（`llmCardStatusText()`：已配置 →「● 已配置 DeepSeek 密钥（sk-••••cb2b · 本地配置）· 模型 deepseek-flash」/ 未配置 → 警告文案）；`useLLM` 复选（切换即存并 toast「已开启大模型…」/「已关闭大模型：全部使用本地规则解析，不联网」）；`#llmKeyInput`（password，placeholder 说明已保存且留空不改）、`#llmModelInput`、`#llmBaseInput`；按钮「保存」(llm-save) / 「检测连接」(llm-test，忙碌「检测中…」，结果 `.ai-test.ok/.err`：`✓ 连接正常：<model>（<ms> ms）` 或 `✗ <错误>`，写入 `state.ui.aiStatus`)；`saveLlmSettings()` / `testLlmConnection()`；`refreshLlmConfig()` 在 `init` 时载入掩码配置。

**4) 本地引擎配套修复（`chat.js` / `parser.js`）**
- `Chat.composeCommands(commands, state, now)`（新增）：逐条 `buildPlan` 并在累积状态上顺序执行（每条清 `pendingAsk`），最多 4 条；恰 1 条方案 → 直接返回（非方案回复拼进 `reply`）；多条 → `makePlan('multi', …)` 合并差异（`changes` 以最初排程为基准，摘要「应用 N 项调整」）；无方案 → 返回追问或纯回复。导出 `{ buildPlan, composeCommands, HELP }`。
- `chat.js` 事件标题：`EVENT_WORDS` 顺序调整，「体检 / 复诊 / 手术」优先于「医院」；新增 `eventTitle(msg, dayTok, range)`，剥掉日期 / 时段 / 动词 / 数字时长后保留 2–12 字事项原话（`临时周三下午三点到五点去银行办贷款` → `银行办贷款`），提不出才用「临时事务」。
- `parser.js`：`WEEKDAY_RE` 显式匹配 `下下个|下下|下个|下|本|这 + 周/星期/礼拜 + 一二三四五六日天1-7`（修复「下周三」被当成「周三」）；`parseDayToken` 中 `下周X` = 下一自然周（周一为周首）的星期 X、`本周X` 为当前周；`DAY_RE` 新增绝对日期 `M月D日` / `YYYY-MM-DD`（不带年份且已过 → 次年）；`parseTaskLine` 的未来条件正则同步改为 `/(本周|这周|本|这|下周|下下)/`。

**5) 测试与验证（本轮实测全部通过）**
- `node test/run-tests.js` → **107 项全过**：新增 `[12] 大模型适配` 10 项（extractJson 围栏 / 说明文字、parseDeadlineLocal、录入解析请求含日期表 / 默认值 / 原文、normalizeParseResult 规整与空任务、对话请求含任务清单 / 排期 / 日程 / 追问 / 周末不排程、normalizeChatResult 三形态与拒绝非法、语音整理请求与结果校验、composeCommands 多指令合并 / 单条 / 追问 / 纯回复、事件标题兜底、Parser 绝对日期与下周X / 本周X）与 `[13] 大模型配置与密钥安全` 1 项（脱敏、种子回退、setConfig 写用户目录且不回传明文、空 key 保留原 key、enabled=false）。
- `node test/llm-smoke.js`（新增）→ **`LLM_SMOKE_OK`（28/28）**：用 `window.__llmMock` 驱动真实界面：设置卡与掩码配置、检测连接、解析忙碌态、解析请求、AI 卡片、确认入库带截止标签；`fail / bad / empty` 三种失败均回退本地规则并 toast；对话忙碌态与「正在思考…」气泡；多指令合并方案 + 来源标签 + 应用；纯回复；回退本地规则；`ask1 → pendingAsk` 再 `ask2` 合并且系统提示含「上一轮系统追问」；关闭 `useLLM` 后不再调用大模型（解析走 `pill-indigo`）；语音核对态「AI 整理」按钮可见、应用后文本替换并 toast、请求含原文、失败保留原文并 toast；取消关闭浮层。
- `node test/llm-live.js`（新增，可选、真实联网）：经 `window.api.llmTest / llmChat` 直连 DeepSeek，实测 `LIVE_CFG hasKey:true`、`LIVE_TEST ok:true（约 0.5s）`、`LIVE_CHAT ok:true {"reply":"你好"}` → `LLM_LIVE_OK`。另用真实密钥人工验证：录入「后天下午三点前把季度复盘发给老板，大概要两小时，比较急\n明天买猫粮」→ 解析出 2 条任务（标题 / 重要度 / 截止正确）；对话 → 方案卡来源标签「deepseek-flash 理解并排程」。
- 回归：`npm run smoke` **a–t 20 组 exit 0**；`voice-review-smoke.js` `REVIEW_OK`、`voice-autostop-smoke.js` `AUTOSTOP_OK`、`voice-mock-smoke.js` `MOCK_OK`、`voice-file-smoke.js` `FILE_OK`。截图核对了「AI 大模型解析」解析卡与设置页 AI 卡（状态行、三个输入框、保存 / 检测按钮、默认开启）。

**6) 踩过的坑（改动时注意）**
- `deepseek-flash` 会把思考 token 计入 `max_tokens`：额度给太小（如 24）会返回**空内容** + `finish_reason:length`，看起来像「模型没返回」。现各请求配额已上调（见上），客户端把这种情况单独报 `truncated`。
- 提示词最初让模型对「临时有事」同时输出「见客户」事件与「空出来」两条指令，会把用户原意（只加日程）放大成额外空出时段；已在提示词里明确禁止，只输出事件那一句。
- 本地规则 `EVENT_WORDS` 里「医院」排在「体检」前面导致标题变「看病」；已调整顺序并加自定义事项抽取。
- 冒烟必须默认不联网：`callLLM` 在 `api.isSmoke && !window.__llmLive` 时直接返回 `smoke-skip`；测大模型链路用 `window.__llmMock`（`llm-smoke.js`），要真联网时显式 `window.__llmLive = true`（`llm-live.js`）。`smoke.js` 原有 20 组因此无需改动且仍全过。
- 冒烟断言细节：对话消息多了会自动滚到底部、待确认横幅只在主视图渲染，`llm-smoke.js` 改为断言方案卡 + 应用按钮 + 摘要文本；语音核对态「还原识别结果」的显隐基于与 baseline 比较（无 baseline 时不显示），断言不要依赖它。

**本轮改动文件**：`src/llm-client.cjs`（新增）、`src/renderer/ai.js`（新增）、`src/main.cjs`、`src/preload.cjs`、`src/renderer/app.js`、`src/renderer/chat.js`、`src/renderer/parser.js`、`src/renderer/index.html`、`src/renderer/styles.css`、`test/run-tests.js`、`test/llm-smoke.js`（新增）、`test/llm-live.js`（新增）、`llm.local.json`（新增，已 `.gitignore`）、`.gitignore`（新增）、`README.md`、本文件、`.workbuddy/memory/2026-12-30.md`。

**暂停交接（2026-12-30 11:35）**
- 用户要求「先全部暂停，更新交接文档」；本轮已完成收尾：代码、测试、文档一致，无半成品。`llm.local.json` 含真实 key，**不要提交版本库、不要贴进聊天或文档**。
- 下次开工顺序：① `node test/run-tests.js`（应 107 项全过）确认环境；② `node test/llm-smoke.js`（不联网）确认大模型链路，可选 `node test/llm-live.js` 确认 key 仍有效；③ 读第六节挑下一项（V2 剩余：图片 OCR / 系统日历接入 / 拖拽改期）。

### 8.12 2026-12-30 12:35 新增：时间轴拖拽改期（拖拽把手 / 实时预览 / 风险确认弹窗）

**做了什么**：时间轴上的任务行支持按住拖动改期（跨日期分组），拖动过程中实时显示目标时段与风险提醒，松手即改期或进入确认，底层仍是 `task.lock`（手动固定时段），复用 `delayPreview` 的模拟 + `Health.analyze` 提醒，不新增排程规则。

**交互**
- **入口**：每个未完成任务行左侧新增 `⋮⋮` 拖拽把手（`.task-drag`，`title` 说明用法），按住时间列 `.trow-time` 也可拖（`touch-action: none`）；任务行加 `draggable-task` 类，`data-start-min` / `data-end-min` 供几何采集。时间轴底部提示更新为「拖动任务左侧 ⋮⋮ 可改期（跨天、先预览提醒）」。
- **判定**：`pointerdown` 后位移超过 6px 才进入拖拽（避免误触），拖拽中给行加 `.dragging`、`body` 加 `.is-dragging-task`；`pendingPlan` 待确认 / 延后弹窗 / 编辑弹窗 / 语音非空闲时不允许开始拖拽。拖拽用 `handle.setPointerCapture`（合成事件无活动指针时靠 `window` 监听 `pointermove / pointerup / pointercancel`）。
- **自动滚动**：指针靠近 `#viewRoot` 上下 32px 时每次 `pointermove` 滚动 12px，并按滚动差值同步修正缓存的几何坐标。
- **目标时段**：`Drag.resolveTarget`（`src/renderer/drag.js`，纯函数 UMD，`window.DragReschedule`）按指针 Y 与当前日期的时间行几何计算——命中某行：上半 → 该行起点、下半 → 该行终点；行间空白：上下行起止分钟线性插值；只有上方/下方行：按 `PX_PER_HOUR = 48` 像素/小时从端点推算；空日期（无行）：从 `workStart` 按像素换算；统一吸附 15 分钟（`STEP`），并保证结束不超过当天 24:00。
- **拖拽期间不抖动**：开始时一次性缓存各日期分组与时间行的几何（`captureDragGeometry`），预览条 `#dragSlot` 绝对定位插在当前日期分组里、不挤压行；`#dragGhost` 跟随指针显示任务标题 + 目标时段 + 摘要。只有目标 `date:startMin` 变化时才重算预览（`delayPreview`）。
- **预览文案**：`↔ 改期到 今天 09:00–09:45 · ✓ 无冲突 · 松手即改期` / `⚠ N 项提醒（含较严重问题） · 松手后确认` / 无效时段 `⚠ 原因`；颜色分级 `warn / danger / invalid`。
- **松手**：与当前排程同一位置视为无操作；**无风险** → `applyDragLock` 直接写 `task.lock`、`recomputeSchedule(prev)`、`save()`、`render()` 并 toast（提示可在编辑任务里恢复自动排程）；**有风险**（`pv.warnings.length > 0`）→ 打开与手动延后相同的 `#delayModal`（开始时间预填为拖拽目标），逐条展示提醒、按钮为「仍要延后」，确认仍走 `confirmDelay`；**无效**（早于当前时间 / 超过 24:00）→ 只 toast 不落盘。
- **取消**：`Esc`（`onKeydown` 里当 `state.ui.dragging.active` 时 `cancelDrag`，不改数据）、`pointercancel`、拖到无日期区域（预览消失，松手不生效）。

**纯函数与测试**
- `src/renderer/drag.js`：`STEP`、`PX_PER_HOUR`、`snapMin(min, step)`、`resolveTarget(opts)`（入参 `{ pointerY, dayTop, rows:[{startMin,endMin,top,bottom}], workStart, duration, step, pxPerHour }` → `{ startMin, endMin, anchor, snapped }`）。
- `test/run-tests.js` 新增 **[14] 拖拽改期（时间映射与目标计算）** 5 项（吸附与 0..1440 限制、命中行上下半、行间插值、空日期从工作开始时间换算与仅上方行顺延、24:00 钳制），共 **112 项**。
- `test/smoke.js` 新增 **u 组**（共 21 组 a–u）：用合成 `PointerEvent` 驱动——把手数量与 ghost 存在；拖到无风险时段出现预览条并显示「✓ 无冲突」；松手后 `task.lock` 落盘、预览条消失；拖带截止任务到有冲突位置出现「⚠ 提醒」并松手进入确认弹窗（含提醒区与预填时间），点「仍要延后」后 lock 落盘；`Esc` 取消后状态清空。

**踩过的坑**
- 冒烟 `u` 组原先把**无截止任务**拖到「今天」分组找风险，结果取决于运行时刻（今天剩余时段未必有冲突）；改为把带截止的「回复客户邮件」拖到已固定任务（上一步刚改到 13:00 的「整理本周会议纪要」）同区，触发「任务重叠」严重提醒，结果稳定可复现。
- 预览条 / ghost 必须是 DOM 里已有的节点或按需创建后再操作：`finishDrag` 在预览条尚未创建（拖拽未激活/目标无效）时会空引用，`updateDragPreview` 需先判空 `slot` 再创建。

**本轮改动文件**：`src/renderer/drag.js`（新增）、`src/renderer/app.js`（拖拽状态与事件、行渲染加把手与 `data-start-min/end-min`、`applyDragLock / finishDrag / updateDragPreview`、`Esc` 取消、调试钩子 `__dragState / __dragPreview`）、`src/renderer/index.html`（`#dragGhost` + 引入 `drag.js`）、`src/renderer/styles.css`（`.task-drag / .trow.dragging / .drag-slot(.warn/.danger/.invalid) / .drag-ghost`、`body.is-dragging-task`）、`test/run-tests.js`（`[14]` 5 项）、`test/smoke.js`（`u` 组）、`README.md`、本文件、`.workbuddy/memory/2026-12-30.md`。

**交接（2026-12-30 12:35）**
- 本轮已完成收尾：`npm test` 112 项全过；`npm run smoke` 21 组（a–u）exit 0；`node test/llm-smoke.js` 28/28 `LLM_SMOKE_OK`；`node test/voice-mock-smoke.js` `MOCK_OK`；无半成品。
- 下次开工顺序：① `node test/run-tests.js`（应 112 项全过）；② `npm run smoke`（应 a–u 21 组 exit 0）；③ 读第六节挑下一项（V2 剩余：图片 OCR / 系统日历接入）。改动拖拽时间映射时先看 `drag.js` 与 `run-tests.js` `[14]`、`smoke.js` `u` 组；改动拖拽落盘/确认逻辑时先看 8.10 的 `delayPreview / confirmDelay` 与约定 15。

### 8.13 2026-12-30 12:50 新增：生成排程的时长控制与完成时间引导（今天最多做多久 / 做多久 / 建议完成时间 / 排程预演）

**背景**：用户新想法「生成排程时可以选择做多久来控制时间，按不同重要程度提示——最要的最好自己设计完成时间，中等和不是很重要的可以智能安排时间」。落地为**解析确认卡**上的「今天最多做多久」+ 每项「做多久」+ 按重要度的完成时间引导 + 实时排程预演，并给排程引擎加上今日投入上限；对原想法里不明确 / 容易卡住用户的点做了补足（见「设计取舍」）。

**确认卡交互（`parseCardHTML` / `parsePreview`）**
- **顶部「今天最多做多久」**：`不限 / 1 小时 / 2 小时 / 3 小时 / 4 小时`（`data-action="parse-budget" data-min`），写入临时 `state.ui.parseBudget`（不影响设置/排程，确认时才生效）；打开确认卡时默认取当前生效的 `todayBudgetMin()`，取消 / 确认 / 关闭后归零。
- **每项「做多久」**：`.parse-durs` 快捷 chips `15分 / 30分 / 45分 / 1小时 / 1小时30分 / 2小时`（原值不在预设时自动加在最前并选中；范围 5–480 分钟），点击改写 `state.ui.parsed[i].estMin` 并立即重算预演。
- **按重要度提示**：高优 `高优：建议自己定完成时间`、中 `中等：交给系统智能安排`、低 `低优：交给系统智能安排（顺延让位）`。
- **高优「完成时间」行**：快捷 chips `今天 下班时间(18:00)`（若离现在 >15 分钟）/ `明天 12:00` / `明天 18:00`；已设截止不在快捷项时额外显示当前值（只读高亮 chip）；`建议完成时间 …` / `改用建议 …` 一键采用；`清除` 回到系统安排。中 / 低优不要求设完成时间（不发请求）；原文里写了截止的仍保留并显示为只读 chip + 清除（`parse-ddl-clear`）。
- **预演行 `.parse-prev`**：`→ 明天 09:00–10:30 · ✓ 可在 明天 15:00 前完成` / `→ … · 暂未设完成时间，先按重要度排` / `→ … · 系统智能安排` / 排不下时红字 `⚠ 截止 今天 14:00 前排不下（预计需 3 小时） · 建议完成时间 明天 12:00`；空档不足则 `⚠ 近期空档不足，暂时排不下`。
- **汇总 `.parse-summary`**：`预演：今天 1 项（30 分钟） · 明天 2 项（2 小时） · 今日最多 1 小时（超出顺延）`；有排不下时红底并追加 `⚠ N 项排不下`。汇总只统计待确认项（不含已有任务）。
- **确认 `confirmParse`**：除原有写入任务外，把 `state.ui.parseBudget` 写入 `settings.todayBudget = { date: 今天, maxMin }`；toast：`已加入 N 项，并按重要程度排程（今日可投入 X，超出顺延）；M 项高优未设完成时间，已按重要度智能安排` + 原有风险尾句。**高优不设完成时间不阻断确认**。
- **排程预演 `parsePreview`**：把待确认项复制为临时任务 `__pv_i`，追加到现有 tasks 后 `scheduleWithProtection(..., state.schedule)` 模拟 + `Health.analyze` 过滤该临时任务的问题；建议完成时间 = 仅当高优且「没设截止」或「设了但排不下」时，把该项 deadline 置空重排取 `placement.end`（采用后若变成 36h 内紧急而更早排入，以采用后的即时预演为准）。

**排程引擎（`scheduler.js`）**
- `settings.todayBudget = { date:'YYYY-MM-DD', maxMin }`：仅当 `date === 今天` 且 `maxMin > 0` 生效（隔天自动失效，`normalizeSettings` 不强制、`schedule()` 按 `now` 判定）。
- 今日已用额度 = `input.todayBudgetOffsetMin`（进行中任务今日分钟数，由 `scheduleWithProtection` 计算传入）+ 今日有效 `task.lock` 时长（固定任务不被上限拦截，但占额度）+ 已排入今天的自动任务 `estMin`。
- 自动任务按原优先级顺序（紧急 → 高 → 中 → 低 / 截止近优先）先到先得：`todayUsed + estMin > maxMin` 时 `tryPlace` 跳过今天（`opts.skipToday`）去后面日期找；若因跳过今天导致截止排不下 → `unplaced(deadline)`；正常顺延则 reason 追加 `今日可投入 X 已排满，顺延至明天 12/31`（优先于「前序时段已满」文案）。`tryPlace` 返回值新增 `budgetSkipped`。
- `health.js` 新增 **`today-budget`（warn）**：今日已排入总时长 > 今日上限时提示（只会由手动固定 / 进行中任务超额触发）`今日已排入约 X，超过今日可投入上限 Y（手动固定 / 进行中的任务不会被挪动，可调整固定时段或放宽上限）`。

**设置页 / 时间轴**
- 设置页「排程规则」卡新增「今天最多做多久」chips（`data-action="set-today-budget"`）：改后立即作废待确认方案、重排、保存、toast；说明仅今天生效、隔天恢复不限。
- 时间轴今日分组标题 meta 追加 `· 今日上限 X`（`todayBudgetMin()`）。
- `settings.todayBudget` 随数据持久化；`normalizeSettings` 校验字段；`schedulerSettings()` 透传，让排程、AI 对话方案、拖拽 / 延后预览、编辑提醒等所有重算都受同一预算约束。

**设计取舍（对原想法的补足）**
1. 「做多久」有两层含义 → 拆成「每项做多久」（时长 chips，默认 30 分钟常不准）与「今天最多做多久」（总量上限，控制今天排多少，超出顺延不丢任务、不报错）。
2. 高优「自己设计完成时间」但不能卡住用户 → 不阻断确认；给快捷选项 + 系统按当前排程算出的可行「建议完成时间」一键采用；时间太紧立即红色预警并给替代建议；不设也能确认，toast 说明已按重要度智能安排。
3. 中/低优「智能安排」= 不要求设时间、文案明确 + 展示系统排到几点；原文自带截止仍尊重，也可一键清除交给系统。
4. 预算按「今天总投入」算而不是只限新任务：避免新增后今天实际投入超预算；手动固定 / 进行中任务不被挪动（尊重明确选择），超额只由健康检查提醒。
5. 预演前置到确认前：改时长 / 预算 / 完成时间立即看到每项排到哪天几点、是否排不下，避免确认后再返工。

**测试与踩坑**
- `run-tests.js` 新增 **[15] 今日可投入上限（todayBudget）** 7 项（60 分钟预算高优先占今天 / 中低顺延且原因正确、预算小于任务时高优也顺延、固定时段计入但不被拦截、隔天自动失效、进行中任务计入额度、预算导致截止来不及进 `unplaced(deadline)`、健康检查 `today-budget` 提醒与无上限不提醒）→ 共 **119 项**。
- `smoke.js` 新增 **v 组**（共 22 组 a–v）：确认卡结构（5 个预算 chip / 3 行时长 / 高优完成时间行 / 建议 chip / 三类提示 / 预演汇总）、点选时长、选 1 小时预算后今日分钟 ≤ 60 且其余顺延、采用建议完成时间并显示「✓ 可在…前完成」、确认落盘（estMin / deadline / `settings.todayBudget` / 今日 meta「今日上限 1 小时」/ toast）、设置页行与改回不限、第二条高优不设时间直接确认成功且 toast 提示。
- `llm-smoke.js` 的 `parse_llm_card` 原断言旧 `.parse-meta` 文案（截止 / 预计），新卡片移到 `.parse-durs .pchip.on`、`.parse-ddl` 与 `.parse-imp-hint`，已同步断言（仍 28/28）。

**本轮改动文件**：`src/renderer/scheduler.js`、`src/renderer/health.js`、`src/renderer/app.js`（`parsePreview / parseCardHTML / confirmParse / handleGenerate / 设置页 budget 行 / 时间轴 meta / __parseState`）、`src/renderer/styles.css`（`.pd-label / .pchips / .pchip(.on/.ro/.suggest) / .parse-budget / .parse-durs / .parse-ddl / .pd-link / .parse-prev(.ok/.bad) / .parse-summary(.bad) / .parse-imp-hint`）、`test/run-tests.js`、`test/smoke.js`、`test/llm-smoke.js`、`README.md`、本文件、`.workbuddy/memory/2026-12-30.md`。

**交接（2026-12-30 12:50）**
- 本轮已完成收尾：`npm test` 119 项全过；`npm run smoke` 22 组（a–v）exit 0；`node test/llm-smoke.js` 28/28 `LLM_SMOKE_OK`；`node test/voice-mock-smoke.js` `MOCK_OK`；无半成品。
- 下次开工顺序：① `node test/run-tests.js`（应 119 项全过）；② `npm run smoke`（应 a–v 22 组 exit 0）；③ 读第六节挑下一项（V2 剩余：图片 OCR / 系统日历接入）。改动预算 / 排程重算先看 8.13、约定 16、`run-tests.js` `[15]` 与 `smoke.js` `v` 组。

### 8.14 2026-12-30 13:05 新增：Windows 安装包 .exe 与桌面快捷方式（electron-builder NSIS / 图标 / 打包版语音兼容）

**背景**：用户提出「生成可以创建桌面快捷方式的 .exe 文件」。主目标是把项目打包成可安装的 Windows `.exe`（安装时自动创建桌面快捷方式），并顺手补齐打包/分发上的不足：应用图标、无需管理员权限、密钥不打包、离线语音模型打包与打包后原生库加载、应用内创建快捷方式入口、卸载清理、打包版实机验证。

**产物**：`dist/FloatScheduler-Setup-0.1.0.exe`（约 183MB，Windows x64；含 8.16 的 2MB 离线 OCR 模型）。双击为向导式安装：可改安装目录（默认 `%LOCALAPPDATA%\Programs\FloatScheduler`，按用户安装**不触发 UAC**），安装完成自动创建**桌面 + 开始菜单「悬浮 AI 排程助手」快捷方式**（带应用图标），默认安装后启动；重复安装/升级会刷新快捷方式（`createDesktopShortcut: "always"`）。卸载移除程序与快捷方式、默认**保留** `%APPDATA%\float-scheduler` 数据（`deleteAppDataOnUninstall: false`）。

**打包配置（`package.json` 的 `build` 字段 + scripts）**：
- 依赖：`electron-builder` `^26.18.0`（devDependencies）；scripts：`icon`（`electron scripts/make-icon.js --no-sandbox --disable-gpu --in-process-gpu`）、`pack`（`electron-builder --win dir --x64`）、`dist`（`electron-builder --win nsis --x64`）。
- `appId: com.float-scheduler.app`、`productName: FloatScheduler`（ASCII 产品名/安装目录，避免中文路径影响原生模块；显示名走 nsis `shortcutName`）、`executableName: FloatScheduler`、`artifactName: FloatScheduler-Setup-${version}.exe`、`author: FloatScheduler`（填 CompanyName）。
- **`electronDist: node_modules/electron/dist`**：直接用已安装的 Electron 目录，不重复从 GitHub 下载 158MB zip（国内网络下 electron 下载曾 502）。
- **`files: ["src/**/*", "package.json"]`**：只打运行所需；`llm.local.json`（明文密钥）**不会进包**；`extraResources` 把 `models/vosk-model-small-cn-0.22` 放到 `resources/models/...`；`asarUnpack` 解包 `node_modules/koffi/**/*` 与 `node_modules/vosk-koffi/**/*`（dll/.node 必须为真实文件）；`npmRebuild: false`（koffi 自带预编译，不需要编译链）。
- `nsis`：`oneClick: false`、`perMachine: false`、`allowToChangeInstallationDirectory: true`、`createDesktopShortcut: "always"`、`createStartMenuShortcut: true`、`shortcutName: "悬浮 AI 排程助手"`、`runAfterFinish: true`、`deleteAppDataOnUninstall: false`、`installerLanguages: ["zh_CN"]`，`installerIcon / uninstallerIcon / installerHeaderIcon` 均用 `build/icon.ico`。
- `.gitignore` 追加 `dist/`（打包产物不入库）；`build/icon.*` 留作构建资源。

**应用图标**：`scripts/make-icon.js`（运行在 Electron 主进程）用隐藏窗口 + `offscreen` 加载内联 SVG（靛蓝渐变圆角方块 + 白色时钟 + 绿色对勾徽标），`webContents.capturePage()` 取 512px PNG，`nativeImage.resize` 出 256/128/64/48/32/16，手写 ICO 容器（PNG 条目）写 `build/icon.ico` 与 `build/icon.png`。`npm run icon` 可重新生成；改图标后要重新 `npm run dist`。

**桌面快捷方式（应用内，Windows）**：`main.cjs` 的 `createDesktopShortcut()` 用 Electron 自带 `shell.writeShortcutLink` 写 `桌面/悬浮 AI 排程助手.lnk`（已存在则 `replace` 覆盖更新）：
- 打包版：`target = process.execPath`、`cwd = exe 所在目录`、`icon = process.execPath`；开发版：`target = electron.exe`、`args = "项目根目录"`、`icon = build/icon.ico`（`fs.existsSync` 兜底）。均带 `appUserModelId: 'com.float-scheduler.app'`。
- **冒烟隔离**：`IS_SMOKE` 为真时写到 `userData/shortcut-test`（临时目录），不污染真实桌面；返回 `{ ok, path, existed, packaged }`。
- IPC：`app:createShortcut`、`app:info`（返回 `{ packaged, version, name }`）；`preload.cjs` 暴露 `createDesktopShortcut()`、`getAppInfo()`；设置页「窗口与召回」卡新增按钮 `data-action="create-shortcut"` + 说明文字；点击 toast「已创建桌面快捷方式：… / 桌面快捷方式已更新：… / 创建失败：原因」。

**打包版兼容修复（关键）**：
- `voice-recognizer.cjs` 新增 `RES_MODEL_DIR = process.resourcesPath/models/vosk-model-small-cn-0.22` 加入 `MODEL_CANDIDATES` 与 `MODEL_SRC_DIRS`。打包版若安装路径含中文（或直接使用 `项目三` 下的 win-unpacked），`ensureUserModelCopy()` 会把模型复制到 `userData/vosk-model-cn`（ASCII）再加载，实测 `voiceAvail=true`、`modelPath=...\float-scheduler-smoke\vosk-model-cn`。
- `loadVosk()`：打包后 `require('vosk-koffi')` 的 `__dirname` 落在 asar 虚拟路径里，`libvosk.dll` 加载报 `Failed to load shared library: 找不到指定的模块`。改为 `unpackedVoskDir()` 检测 `resources/app.asar.unpacked/node_modules/vosk-koffi`，存在时把其 `bin-win32-x64` 加入 `process.env.Path` 并 `require(unpackedDir)`（开发模式仍 `require('vosk-koffi')`）。
- 密钥隔离验证：打包版 `llmGetConfig()` 返回 `hasKey:false, keySource:'none'`（`llm.local.json` 不在包内）；用户安装后在设置页填 key 保存到 `userData/llm-config.json`，或设环境变量。

**测试与验证**：
- `test/smoke.js` 新增 **w 组**（共 **23 组 a–w**）：设置页「窗口与召回」卡存在 `create-shortcut` 按钮与说明 → 点击 → toast；直接 `api.createDesktopShortcut()` 返回 `ok:true`、路径 `…\float-scheduler-smoke\shortcut-test\悬浮 AI 排程助手.lnk`（`.lnk` 存在，已核对二进制内含 `electron.exe` 与项目路径）；`getAppInfo().packaged=false`。
- 单测仍 **119 项全过**（`npm test`）；`npm run smoke` **a–w 23 组 exit 0**；`llm-smoke` 28/28 `LLM_SMOKE_OK`；`voice-mock-smoke` `MOCK_OK`。
- 打包产物验证：`dist/win-unpacked/FloatScheduler.exe` 在 `FLOAT_SMOKE=1` 下跑脚本：`voiceAvail=true`（模型从 resources 复制）、`llmHasKey=false`、`shortcutOk=true`（`packaged=true`，写入测试目录，目标为打包 exe）、设置页按钮 toast 正常、退出码 0。NSIS 安装包：静默安装到默认目录 `%LOCALAPPDATA%\Programs\FloatScheduler` → 桌面与开始菜单均出现「悬浮 AI 排程助手.lnk」；运行卸载程序 → 程序目录、桌面与开始菜单快捷方式均清除。

**踩坑**：
1. 本机受限环境下 `electron-builder` 用 `electronDist` 可跳过 Electron 下载；首次 NSIS 构建仍会下载 nsis / nsis-resources / 7zip 工具（可设 `ELECTRON_BUILDER_BINARIES_MIRROR`）。
2. 重复在已有 `dist/` 上构建时，electron-builder 的 `fs-extra.emptyDir` 清空 `dist/win-unpacked` 可能被环境的 safe-delete 拦截（`SAFE_DELETE_BULK_CONFIRM_REQUIRED`），且会留下半空的 win-unpacked；**构建前换全新输出目录（`--config.directories.output=...`）或先移走旧目录**即可。
3. 不要经 Git Bash 给 NSIS 传 `/D=`（路径会被转义/参数异常，可能装到非预期目录）；验证默认路径直接 `/S` 即可。卸载程序不要带 `_?=` 从 bash 启动（会把参数传给子进程导致 `/S` 失效弹出卸载界面）。
4. `torch`/打包后 `koffi` 原生文件只解包不够，`vosk-koffi` 的 `__dirname` 仍解析进 asar → 必须像上面那样从 `app.asar.unpacked` 显式 require。
5. 安装包未签名，其他机器首次运行可能出现 SmartScreen「未知发布者」提示；安装包约 183MB（Electron 运行时 + 42MB 语音模型 + 2MB OCR 模型压缩；8.16 起）。

**本轮改动文件**：`package.json`（scripts / electron-builder 配置 / author）、`package-lock.json`、`scripts/make-icon.js`（新增）、`build/icon.png`、`build/icon.ico`（新增）、`src/main.cjs`（`createDesktopShortcut` / `app:createShortcut` / `app:info`）、`src/preload.cjs`（`createDesktopShortcut / getAppInfo`）、`src/voice-recognizer.cjs`（`RES_MODEL_DIR`、`unpackedVoskDir`、`loadVosk`）、`src/renderer/app.js`（设置页按钮 + 点击处理）、`test/smoke.js`（w 组）、`README.md`、`.gitignore`、本文件、`.workbuddy/memory/2026-12-30.md`；产物 `dist/FloatScheduler-Setup-0.1.0.exe`。

**交接（2026-12-30 13:05）**
- 本轮已完成收尾：`npm test` 119 项全过；`npm run smoke` 23 组（a–w）exit 0；`node test/llm-smoke.js` 28/28 `LLM_SMOKE_OK`；`node test/voice-mock-smoke.js` `MOCK_OK`；安装包已构建并实机验证安装/卸载与快捷方式；无半成品。
- 下次开工顺序：① `node test/run-tests.js`（应 119 项全过）；② `npm run smoke`（应 a–w 23 组 exit 0）；③ 读第六节挑下一项（V2 剩余：图片 OCR / 系统日历接入）。改动打包 / 快捷方式先看 8.14、约定 17、`package.json` `build` 与 `smoke.js` `w` 组；重新出包前先移走旧 `dist/` 或换输出目录。

### 8.15 2026-12-30 13:25 优化：系统稳定性与资源占用加固（不影响原有系统）

**背景 / 约束**：用户明确要求「整个项目运行必须在不能影响原本系统稳定性、不能让原有系统出现问题的情况下开发」。逐项审计主进程 / 渲染层 / 语音 / 打包安装后，做了以下加固（均为进程内 / 应用自身数据范围内的改动，**不写开机自启、不改注册表系统项、不装服务或驱动、不修改系统电源 / 网络 / 防火墙设置**；应用仍是单实例、单窗口，退出即完全释放）。

**加固清单**：
1. **数据不丢 / 不损坏（`src/data-store.cjs` 新增，纯 Node 可单测）**：`data:save` 由直接覆盖改为**原子写入**——写 `*.tmp` → 当前主文件可读时先备份 `*.bak` → `rename` 覆盖主文件；`data:load` 主文件解析失败自动回退 `.bak` 并把坏文件改名为 `*.corrupt-<时间>`（最多留 2 份）；主文件被删除时不复活备份；单份数据上限 8MB，超限拒绝保存且不破坏旧文件。写失败会记入错误日志。
2. **退出应用与释放资源**：设置页「窗口与召回」新增**「退出应用」**按钮（`data-action="quit-app"` → 先 `await api.saveData(serialize())` 再 `api.quit()` → 主进程 `app:quit` 触发 `app.quit()`）；`beforeunload` 时若有防抖中的修改用 `saveDataSync`（`ipcRenderer.sendSync('data:saveSync')`）同步落盘；`will-quit` 注销全部全局快捷键、释放语音模型与识别器；`before-quit` 置 `isQuitting` 防止退出过程中触发崩溃重载。此前隐藏到后台后没有任何正常退出入口，只能杀进程。
3. **渲染进程崩溃自恢复**：`webContents` 监听 `render-process-gone` → 记日志后 300ms 自动 `win.reload()`；**5 分钟内超过 3 次**则停止自动重启并退出（避免崩溃循环）；`unresponsive` 只记日志不杀进程；`did-fail-load` 记日志。主进程 `uncaughtException / unhandledRejection` 只写错误日志不直接崩掉悬浮窗（`logError`，`userData/logs/error.log`，>256KB 轮转 `.old`，总量 ≤~512KB）。
4. **多屏 / 分辨率变化窗口回位（`src/window-geom.cjs` 新增，纯函数可单测）**：监听 `screen` 的 `display-removed / display-added / display-metrics-changed`（250ms 防抖）→ `ensureWindowVisible()` 用 `ensureVisible(bounds, workAreas)` 计算：与任一屏幕工作区重叠不足（宽 <min(宽,100) 或 高 <min(高,60)）时拉回重叠最大的屏幕（完全不重叠回主屏）并夹紧到工作区内；正常窗口与贴边细条不受影响。
5. **语音模型按需加载 + 空闲释放（`voice-recognizer.cjs` / `main.cjs`）**：以前启动时渲染层 `voiceStatus()` 就会让主进程复制并加载 42MB 模型，之后常驻几十 MB 内存。现在 `voice:status` 默认走 `peekStatus()`：**只检查模型文件是否存在，不加载、不复制**（返回 `available:true, deferred:true, loaded:false`）；只有真正录音（`startSession` → `init`）或设置页「检测麦克风与识别引擎」（`checkVoice` 显式传 `{load:true}`）才加载。会话停止 / 取消后启动空闲计时（`IDLE_RELEASE_MS` 默认 120s，可用 `FLOAT_VOSK_IDLE_MS` 调小便于验证），到期自动 `model.free()` 释放内存，下次录音自动重新加载。`status()` 语义不变（`available` 表示当前已加载），`voice-e2e.js` 仍直接调用 `init()` 不受影响。
6. **渲染层定时器与数据量**：专注计时的 1 秒 `setInterval` 原来常驻运行，现在改为 `syncFocusTicker()` 按需启停（仅 `state.focus` 存在且未暂停时运行；`save()` 与初始化都会同步，`updateFocusTick` 发现结束 / 暂停也主动停表），平时只剩 10 秒提醒检查与 20 秒卡片刷新（`backgroundThrottling:false` 为隐藏后仍准时提醒而保留）。对话历史 `trimMessages()` 上限 300 条（保存与载入都裁剪），避免数据文件与 DOM 无限增长。全局 `error` / `unhandledrejection` 只 `console.error` 记录，不静默吞掉也不阻断界面。
7. **系统影响边界复核**：单实例锁（重复启动只召回已有窗口）；未使用 `setLoginItemSettings` / 计划任务 / 服务 / 驱动 / 防火墙 / 环境变量 / `powerSaveBlocker`（不阻止系统休眠）；安装包 `perMachine:false` 无需管理员，只写自身安装目录、当前用户桌面与开始菜单快捷方式、卸载注册表项；卸载保留 `%APPDATA%\float-scheduler` 用户数据；`IS_SMOKE` 时数据目录、快捷方式测试目录都在系统临时目录，不污染真实桌面与用户数据；测试脚本不写入系统目录。

**测试与验证**：
- `test/run-tests.js` 新增 **[16] 数据持久化与崩溃恢复（data-store）6 项**（保存读回且无 `.tmp` 残留 / 二次保存生成 `.bak`、主文件损坏回退备份并隔离坏文件 / 损坏且无备份返回 null / 主文件删除不复活备份 / 超限拒绝保存且不破坏旧数据 / 非对象 JSON 无效）、**[17] 多屏窗口回位 4 项**（正常不调整 / 副屏拔掉回主屏 / 负坐标与超底拉回 / 仅露一小部分拉回且贴边细条不误拉）、**[18] 语音按需加载 2 项**（`peekStatus` 不触发加载且 `status().available` 仍为 false / 未加载时 stop/cancel/release 安全）→ 共 **131 项全过**。
- `test/smoke.js` 新增 **x 组**（共 **24 组 a–x**）：设置页「退出应用」按钮与说明（含「不会写入开机自启」文案）→ `saveDataSync` 同步落盘往返 → `voiceStatus()` 返回 `deferred:true, loaded:false` → 无专注时 `focusTicker:false` → 点任务时钟开始专注后 `focusTicker:true` → 点结束专注后 `focusTicker:false`；全部符合预期。顺手修复 `n` 组选择器：8.13 新增「今天最多做多久」`.set-row` 后原 `.set-row` 取到错误行导致 `SMOKE_ERROR`，改为按文案「默认重要程度」定位（该组现已通过）。`l` 组等待时间加到 1300ms 以覆盖 `checkVoice` 首次真实加载模型。
- 额外手工验证：`FLOAT_VOSK_IDLE_MS=1000` 下 `init → startSession → stopSession` 后空闲到期 `status().available` 变 false、`peekStatus().available` 仍 true、再次 `startSession` 成功；点击「退出应用」后进程 2.7s 内正常退出（exit 0）且数据文件为最新。`llm-smoke.js` 28/28 `LLM_SMOKE_OK`、`voice-mock-smoke.js` `MOCK_OK`、`voice-review-smoke.js` `REVIEW_OK`。
- 安装包已用新代码重新构建：`dist/FloatScheduler-Setup-0.1.0.exe`（构建输出到全新临时目录再拷贝覆盖，避免旧 `dist/` 清空被拦）。

**踩坑 / 注意**：
1. `voiceStatus()` 变轻量后，`checkVoice` 必须显式 `{ load:true }`，其它调用（启动状态、开始录音、音频导入）保持无参走 `peekStatus`；判断「能否录音」看 `available`，判断「是否已加载」看 `loaded`。
2. 空闲释放只释放模型（`model.free()`），不重置 `vosk` 原生库引用；`release()` 仍需 `clearIdleTimer()` 两次（`cancelSession` 会重新排程空闲计时，所以 `release()` 在调用后再清一次）。
3. `ensureVisible` 的「足够可见」阈值是宽 `min(w,100)` 高 `min(h,60)`，细条 52×164 贴边时仍完整在工作区内，不会被误判为移出屏幕。
4. 主进程 `uncaughtException` 只记录不退出是为了悬浮窗不因单次异常崩掉；若真的出现致命错误导致窗口异常，可用设置页「退出应用」或任务管理器结束，错误详情看 `userData/logs/error.log`。
5. 本机有真实麦克风（AMD 阵列麦克风），冒烟 `m` 组点语音按钮会真的进入「正在聆听…」并把浮层留在界面上（非无麦克风环境的表现），这是环境差异不是回归；`m` 组只打印不断言。

**本轮改动文件**：`src/main.cjs`、`src/preload.cjs`、`src/voice-recognizer.cjs`、`src/renderer/app.js`、`src/data-store.cjs`（新增）、`src/window-geom.cjs`（新增）、`test/run-tests.js`、`test/smoke.js`、`README.md`、本文件、`.workbuddy/memory/2026-12-30.md`；产物 `dist/FloatScheduler-Setup-0.1.0.exe`（重新构建）。

**交接（2026-12-30 13:25）**
- 本轮已完成收尾：`npm test` 131 项全过；`npm run smoke` 24 组（a–x）exit 0；`llm-smoke` 28/28 `LLM_SMOKE_OK`；`voice-mock-smoke` `MOCK_OK`；`voice-review-smoke` `REVIEW_OK`；安装包已重新构建；无半成品。
- 下次开工顺序：① `node test/run-tests.js`（应 131 项全过）；② `npm run smoke`（应 a–x 24 组 exit 0）；③ 读第六节挑下一项（V2 剩余：图片 OCR / 系统日历接入）。**改动数据存储 / 崩溃恢复 / 窗口回位 / 语音按需加载 / 退出流程**先看 8.15、约定 18、`run-tests.js` `[16][17][18]`、`smoke.js` `x` 组与 `data-store.cjs / window-geom.cjs`。

### 8.16 2026-12-30 新增：截图拖入识别与对话带图排程（离线 OCR / 每周重复日程 / 复核确认卡 / 影响预演）

**背景**：用户新想法「除了音频拖进去，还要有截图拖进去，然后智能识别截图内容并作出判断然后让用户是否确定排程，也要有对话功能，例如：我放进去一张截图，然后说明这是每周的课程表，请绕开这些时间来排程」。落地为：本地离线 OCR → 判断截图类型（每周课程表 / 一次性日程 / 无关）→ **复核确认卡**（可改条目、时间、每周↔仅一次，勾选，影响预演）→ 确认后加入固定日程并让普通任务重排避开；对话页可「截图附件 + 说明」发送，生成待确认方案（应用 / 撤销）。

**入口与流程**
- 主界面：输入区按钮 `image-pick`（图标按钮）或把截图拖进窗口（`#dropHint` 文案含截图说明；`drop` 先判图片再判音频，非图片/音频给明确提示）；主界面走 **复核确认卡**（`state.ui.image.phase: idle → reading → ocr → parse → review`）。
- 对话页：输入栏图片按钮 `chat-image-pick` 或直接拖图 → 作为**附件**（`.chat-attach` 缩略图条，可点 × 移除）→ 输入说明 → 发送才识别；用户消息气泡带缩略图；生成普通待确认方案（`plan.addedEvents` 列出固定日程明细）→ 应用 / 撤销。
- 纯本地：OCR 用内置 `tesseract.js`（`chi_sim` 训练数据放 `models/ocr/chi_sim.traineddata.gz`，打包经 `extraResources` 到 `resources/ocr`），图片不落盘、不上传；只有开启大模型时 OCR **文字** 与说明会发给 DeepSeek（确认卡上有「本地识别 / 截图只在本机识别」提示）。

**离线 OCR（`src/image-ocr.cjs` 新增，纯 Node 可单测）**
- 导出 `{ LANG, MAX_IMAGE_BYTES, status, recognizeBuffer, recognizeBase64, release }`：惰性创建 worker、**串行队列**（同时只跑一张）、单张 45s 超时、空闲 120s 自动释放、单图上限 12MB（base64 长度 > 18MB 直接 `bad-request`）；`snapshotLines(data)` 从识别结果抽 `{ lines:[{text,confidence,bbox,words:[{text,bbox,confidence}]}] }`（最多 240 行，用于课表网格按词坐标归列）。
- 模型路径候选顺序：`FLOAT_OCR_LANG_DIR → process.resourcesPath/ocr → __dirname/../models/ocr → cwd/models/ocr`；打包后 worker 从 `resources/app.asar.unpacked/node_modules/tesseract.js/src/worker-script/node/index.js` 加载（`asarUnpack` 已解包 tesseract.js 及其 worker 依赖 bmp-js / idb-keyval / is-url / node-fetch / regenerator-runtime / wasm-feature-detect / zlibjs / whatwg-url / tr46 / webidl-conversions）。
- 主进程 IPC：`ocr:status`（可用性 / 加载状态）、`ocr:image`（入参 dataURL → `{ ok, text, lines, confidence, ms }`）；`will-quit` 调 `imageOcr.release()` 释放 worker；`preload.cjs` 暴露 `ocrStatus()` / `ocrImage(dataUrl)`。

**截图理解（`src/renderer/image-schedule.js` 新增，UMD `window.ImageSchedule`）**
- `analyze(ocr, { hint, now })` → `{ kind:'weekly'|'single'|'none', items:[{ title, weekdays, date?, startMin, endMin, repeat, periodEstimated?, source }], notes, warnings, source:'rules' }`。始终可用的**本地规则**：课表网格（按词横坐标 `cx` 归列，容差 `clamp(中位间距*0.62, 70, 260)`；表头「周 三」被 OCR 拆片由 `mergeHeaderSegs` 合并；左侧节次标签碎片如「第」「5-6」「节」跳过）、列表式（`周一 第3-4节 概率论` / `周三 20:00-21:30 例会`）、单次日程（日期 / 明天 / 星期 + 时间；只有「星期 + 节次」时不再生成单次条目，避免与每周条目重复）；`hint` 中的「只排一次 / 本周 / 单次」等把每周强制转成最近一次（`forceSingle`）；只有节次没有钟点时按 `PERIOD_STARTS=[480,535,600,655,840,895,960,1015,1140,1195,1250,1305]` 每节 45 分钟估算并标 `periodEstimated:true`（确认卡显示「节次估时」可改）；`cleanTitle` 去引号 / 合并中文间空格（修 OCR 在中文间插空格导致「概率 论」）。
- `toEvents(items, { now, uid })` → 固定日程：每周 `{ id, title, kind:'event', date:今天, startMin, endMin, repeat:'weekly', weekdays, source:'image' }`（`date` 为起始锚点）；单次 `{ ..., date, startMin, endMin, source:'image' }`（无 `repeat`）。
- `filterNewItems(existingEvents, items, { now })`：按「星期集合 + 开始/结束时间」逐天去重（部分重复只保留缺的星期）；`describeItem` / `summaryText` 生成展示文案（`每周一、三 08:00–09:40` / `12/31 周四 14:00–15:30`）。
- 大模型理解（可选，`ai.js` 新增 `buildImageScheduleMessages / imageScheduleRequest / normalizeImageScheduleResult`）：`task:'image_parse'`、JSON、temperature 0.1、maxTokens 1600、timeout 30s；返回 `{ kind:'weekly|single|none', items, note }`，归一化时 `weekdays` 7→0（周日）、`date` 支持 `YYYY-MM-DD` / `M月D日` / 今天·明天·后天、无效时间丢弃、**既无 kind 又无 items 的返回按格式异常**（如 `{"foo":1}`）交回本地规则；`app.js` 的 `analyzeImageText` 先算本地规则，再在 `useLLM && aiEnabledForUse()` 时调模型：模型给出有效条目 → `source:'llm'`；模型判 `none` 但本地有条目 → 保留本地并追加说明；失败 / 格式异常 → 回退本地并 `fallbackNote`（如「大模型暂不可用，已用本地规则识别」）。**模型与规则都不保证 100% 准，所以一律先给确认卡。**

**每周重复日程（贯穿全链路）**
- 数据结构：`events[]` 项可带 `repeat:'weekly'` + `weekdays:[0..6]`（0=周日）+ 起始 `date` + 可选 `until`；`key < date` 的日期不生效。
- `scheduler.js`：`weekdayOfKey(key)`、`unitOccursOn(u, key)`、`unitsOnDay(units, key)`（导出）；`buildDays` 每天扣占用时按 `allUnits.filter(u => unitOccursOn(u, info.key))`；排程空档、任务摆放自动避开每周固定时段。
- `health.js`：按 `p.dayKey` 用 `Scheduler.unitsOnDay` 过滤 events/blocks，`isBlock = dayBlocks.indexOf(hit) >= 0`，每周日程的冲突 / 重叠提醒只在命中的星期出现。
- 时间轴：weekly 日程在 7 天窗口内每天展开成行（`.trow.event.weekly` 紫色条 + `每周一、三` 标签），移除按钮提示「移除该每周固定日程（所有重复日期）并重排」；编辑弹窗的重叠提醒用 `unitOccursOn`。
- 对话：`chat.js` 的 `handleCancel` 支持取消每周日程的某一天（`weekdays` 多天只去掉目标星期，reply 说明「每周一 08:00–09:40仍保留」；唯一星期整条移除）；`answerQuery` 当天安排带 `（每周）` 标注；`Chat.addScheduleItems(state, items, meta, now)` 生成待确认方案（含 `plan.addedEvents`），全部重复时不给方案并提示已在固定日程里；`AI.buildChatMessages` 的日程上下文带「每周一、三重复，自 date 起」。
- 提醒：`reminders.js` 固定日程到点提醒按当天是否命中 `weekdays` / 是否早于 `date` / 是否超过 `until` 判断，key 用 `event-start:<id>:<当天或 date>:<startMin>`（每周每天各提醒一次），正文前缀「每周固定 · 」。
- `app.js` 方案卡 `planCardHTML` 先列 `addedEvents`（`日程` 行 + `describeItem` 文案，超过 6 项省略），再列任务改动 `changes`；无任务改动时显示「现有任务时段不变，普通任务已避开这些时间」。

**复核确认卡（`.card.parse-card.img-card`，`app.js` 的 `imageCardHTML`）**
- 头部：来源 pill `本地识别截图 / AI 识别截图 / 识别文字中…` + 提示「确认后才加入排程 · 可改条目与时间」+ 关闭 `image-cancel`；缩略图 + 摘要（`每周课程表 · N 门 / M 个时段（周一、三）` 等）+ 共识别 N 项 / 去重跳过 M 项；进行中态显示进度与「截图只在本机识别」；失败态 `.img-error` + 换一张 / 取消。
- 条目行 `.img-item`：勾选 `.img-check`、可改标题 `.img-title`、移除 `img-remove`、类型切换 `img-toggle-kind`（`每周一、三` ↔ `仅一次 · 1/4 周一`，按 `nextDateForWeekday` 换算最近一次日期）、可改开始/结束时间 `.img-time`（`hmToMin` 校验，结束不晚于开始标红 `.img-est.bad` 并阻止确认该项）、节次估时标「节次估时」。
- 折叠区「识别文字与补充说明」：`textarea#imageOcrEdit`（可手改 OCR 文字）、`input#imageHint`（补充说明，如「这是每周的课程表，请绕开这些时间来排程」）、按钮 `image-reparse` 重新识别（未改动的行沿用原词坐标 `linesForEditedOcr`，课表网格才能继续按列对齐；新增/改动行按纯文本解析）。
- 影响预演 `.img-prev`：`imagePreview(items)` = `filterNewItems` → `toEvents` → `Scheduler.scheduleWithProtection` 新旧对比出任务 `added / removed / moved` 行 + `Health.newIssues` 新增风险；文案如「加入 4 项固定日程（4 个每周时段） · 现有任务时段不变 · 没有新增风险」；全部重复时 `.ok` 并禁止确认（toast「截图里的日程已经全部在固定日程里了，无需重复添加」）。
- 底部：`换一张`（`image-pick`）、`取消`（`image-cancel`，也支持 `Esc`）、`确认加入并重排（N）`（`image-confirm`）：校验勾选 → `invalidatePending()` → `state.events.concat(added)` → `recomputeSchedule(prev)` → `resetImageState()` → 保存重渲染 → toast「已加入 N 项固定日程（…），普通任务已重排避开这些时间，M 项任务时段有调整；⚠…」。
- 大图处理 `prepareImageFile`：>5MB 或最长边 >2200（大图 1600）或 gif/bmp/tiff 时画到白底 canvas 缩成 PNG 再 OCR（透明/深色背景也能读），另存 360px JPEG 缩略图；`fileToDataUrl / loadImageEl / drawScaled`。
- 竞态：`imageJobSeq` 自增作废旧异步（换图 / 取消 / 确认后旧结果回来直接丢弃）；`resetImageState()` 统一复位。

**调试钩子**：`window.__imageStartFromFile / __imageAttachChat / __imageConfirm / __imageCancel / __imageReparse / __imageFromBase64(b64, name, 'main'|'chat') / __imageState()`（`phase / busy / kind / source / ocrChars / items / notes / selected / skipped / fresh / changes / newRisks / preview / chatAttach`）。

**设计取舍（对原想法的补足）**
1. 识别结果**不直接改排程**：无论本地规则还是大模型，先进复核确认卡 / 待确认方案；且「先预演再确认」——加入前就告诉用户会新增什么、哪些任务时段要变、有没有新风险。
2. 「智能判断」做成两层：本地规则永远可用（离线、免配置、可预期），开启大模型时叠加语义理解（纠错别字、按说明只排一次、混合截图里区分每周/单次）；模型失败 / 胡说时静默回退并在卡片上说明来源，不让用户卡住。
3. 每周重复 vs 一次性：默认按截图与说明判断，但每条可一键切换（`每周 ↔ 仅一次`，自动换算最近一次日期），应对「这周课表变了」「只上一次」这类情况。
4. 节次没有钟点时不硬编乱猜一个精确时间：按常见高校作息估算并明确标注「节次估时」，时间可改；结束时间不合法就红字提示且不允许确认该项。
5. 重复放同一张截图 / 同一门课：按星期逐天去重，只补缺的星期，并在卡片上告诉你跳过了几项、哪些已经在日程里；全重复就只提示不生成方案。
6. 隐私：OCR 完全本地；确认卡显式标注「截图只在本机识别」；仅当用户开启大模型时才发送 OCR 文字与说明（图片本身不发送）。
7. 对话里的截图同样走确认：发送后只生成带固定日程明细的待确认方案，可应用可撤销，不会「说一句就悄悄改排程」。
8. 对话与确认卡共用一套每周日程语义：取消、查询、提醒、健康检查、时间轴移除、编辑重叠提醒、大模型上下文全部认识 `repeat:'weekly'`。

**测试与验证**
- `test/run-tests.js` 新增 **[19] 截图识别与每周固定日程 18 项**（weekly weekdayOfKey/unitOccursOn 受起始日与 until 约束；排程空档只扣当天生效的每周时段；排程结果不重叠；列表式解析 + 节次估时；网格按词坐标归列含「周 三」拆片；节次标签碎片不误当标题；单次日程（12月31日 / 明天 / 周四）；强制单次说明；无时间 → none + 提示；toEvents 结构；filterNewItems 逐天去重；describeItem / summaryText；Chat.addScheduleItems 生成方案含 addedEvents 且确认前不改状态；重复项自动跳过；取消多天每周日程只去目标星期；查询标注（每周）；AI 请求结构与归一化含格式异常；提醒每周命中当天且去重）→ 共 **149 项全过**。
- `test/smoke.js` 新增 **y / z 组**（共 **a–z 26 组**）：y 用 canvas 画课表 → `__imageFromBase64` 走真实 OCR → 复核卡 4 项（`高等数学 [1] 480–580 节次估时` / `source=rules` / 预演「加入 4 项固定日程…」/ 缩略图 / OCR 文本框 / 来源 pill）→ 切「仅一次」显示 `仅一次 · 1/4 周一` → 切回「每周一」→ 取消勾选第 4 项 → 确认落盘 3 条 weekly 且 `source:'image'`、toast 正确 → 时间轴 3 行 `.trow.event.weekly` + `每周三 / 每周一 / 每周二` 标签 + 移除按钮 title；z 进对话页拖入「概率论 / 操作系统」截图（附件缩略图 / 图片按钮 / 发送按钮）→ 填说明发送 → 方案卡列出 `日程 概率论 每周一 10:00–11:40`、`日程 操作系统 每周三 14:00–15:40` 与顺延 / 提前任务行 → 应用落盘 2 条 weekly → 撤销后恢复 0 条。
- `test/llm-smoke.js` 新增 **第 8 段 6 项**（共 **34/34 `LLM_SMOKE_OK`**）：`__llmMock` 增 `task:'image_parse'` 分支与 `window.__imgMode`；`img_llm_review`（真实 OCR 后模型结果 2 项 `source=llm` / `AI 识别截图` pill / 请求含「截图 OCR 文字」与「当前时间」/ note 进说明）、`img_llm_hint`（改说明后重新识别，说明随请求发送，结果按说明变 single/date）、`img_llm_none_keeps_rules`（模型判无日程但本地有条目 → 保留本地并说明）、`img_fallback_fail`（请求失败 → 本地规则 + 「大模型暂不可用，已用本地规则识别」+ pill 回 `本地识别截图`）、`img_fallback_bad`（`{"foo":1}` → 「大模型没有给出完整的日程，已用本地规则识别」）、`img_cancel_closed`。
- 回归：`npm test` 149；`npm run smoke` a–z 26 组 exit 0；`llm-smoke` 34/34；`voice-mock-smoke` `MOCK_OK`。

**踩过的坑**
1. 真实 OCR 课表首测混进误标题「节」「节”程序设计」→ 左侧节次标签判定改为整段匹配 `/^[第节\d:：\-~–—至到、,]+$/` 跳过；`cleanTitle` 去各种引号。
2. 截图里「周四」整列丢失 → OCR 把表头「周 四」拆成两段 → `mergeHeaderSegs` 合并 `周`/`星期`/`礼拜` + 星期字。
3. 确认卡头部 pill 被挤成两行「本地识别截 / 图」→ 文案缩短 + `.img-card .card-head` 子项 `white-space:nowrap`、`.head-hint` 允许省略。
4. 手改 OCR 文字后重新识别只剩 1 项 → 传纯文本丢了网格坐标；改 `linesForEditedOcr` 复用原行词坐标。
5. `analyze` 里 `forceSingle` 与 `weekSignal` 分支曾丢弃混合条目的单次项 → 已修；`parseSingle` 只对「星期 + 实际时间」建单次条目，避免同一门课同时出现每周与单次。
6. OCR 在中文间插空格致标题「概率 论」「操作 系统」→ `cleanTitle` 合并中文之间空白（修后复跑 z 组 `titles=["操作系统","概率论"]`）。
7. 大模型对截图返回 `{"foo":1}` 时原本被当成 `kind:none`（提示「大模型判断没有可排程的时间」）→ `normalizeImageScheduleResult` 对「既无 kind 又无 items」返回 `ok:false`，走「格式异常」回退文案。

**本轮改动文件**：`src/image-ocr.cjs`（新增）、`src/renderer/image-schedule.js`（新增）、`models/ocr/chi_sim.traineddata.gz`（新增）、`src/main.cjs`（OCR IPC 与退出释放）、`src/preload.cjs`（`ocrStatus / ocrImage`）、`src/renderer/scheduler.js`、`src/renderer/health.js`、`src/renderer/ai.js`、`src/renderer/chat.js`、`src/renderer/reminders.js`、`src/renderer/index.html`（图片输入 / `image-schedule.js` 引入 / 拖入提示）、`src/renderer/app.js`、`src/renderer/styles.css`、`test/run-tests.js`（`[19]`）、`test/smoke.js`（y / z）、`test/llm-smoke.js`（第 8 段）、`package.json` / `package-lock.json`（`tesseract.js` 依赖、`extraResources` 加 `models/ocr → ocr`、`asarUnpack` 加 tesseract 相关包）、`README.md`、本文件、`.workbuddy/memory/2026-12-30.md`；安装包重新构建。

**交接（2026-12-30 · 截图识别收尾）**
- 本轮已完成收尾：`npm test` 149 项全过；`npm run smoke` 26 组（a–z）exit 0；`node test/llm-smoke.js` 34/34 `LLM_SMOKE_OK`；`node test/voice-mock-smoke.js` `MOCK_OK`；安装包已重新构建（`dist/FloatScheduler-Setup-0.1.0.exe`，打包版 OCR 资源已核对）；无半成品。
- 下次开工顺序：① `node test/run-tests.js`（应 149 项全过）；② `npm run smoke`（应 a–z 26 组 exit 0）；③ 读第六节挑下一项（V2 剩余：系统日历接入）。**改动截图识别 / 每周日程**先看 8.16、约定 19、`image-schedule.js`、`image-ocr.cjs`、`run-tests.js` `[19]`、`smoke.js` y / z 组与 `llm-smoke.js` 第 8 段。

### 8.17 2026-12-30 新增：未完成续排（完成进度 / 某天多出时间 / 智能与自选下次继续 / 放宽截止）

**背景**：用户新想法「添加如果在规定时间内没有完成任务的选项，然后提供选择下次什么时候继续完成未完成的任务或者智能选择，前提不能超过截至时间，如果智能排程过程中发现会超过截至时间或者没多余的时间来排程需要在选择前告知并询问是否让那一天多出时间来完成」。落地为：计划时段结束仍未完成 → 提醒 + 「完成了吗」卡片 → 续排弹窗（记录已完成进度 → 智能 / 自选下次时间 → 预览 → 确认）；排不下 / 没有空档时**先告知原因**，再给「让某天多出时间」的方案与「放宽截止」两个都要用户点选并确认的选项；自选时间晚于截止硬性拦截。

**补充的优化点（对原想法的补足）**
1. 不只是「超时后处理」：计划时段一结束（`reminderLog` 按 `unfinished:<taskId>:<placement.end>` 去重、只提醒 12 小时内结束的）就在主界面弹「计划时段已结束 · 完成了吗？」卡片：**已完成**（标记完成）/ **没做完，继续安排**（开弹窗）/ **先忽略**（只关卡片，下次该任务时段结束仍会提醒）。
2. 进度可累计：`task.doneMin` 记录已完成分钟数，剩余 = `Scheduler.remainingOf(task)`（`estMin - doneMin`，至少 5 分钟）；排程、风险检查、专注、时间轴「剩 X」角标、AI 上下文、延后预览全部按剩余时长计算；弹窗给三个快捷进度（几乎没做 / 做了一半 / 快做完了）+ 自定义剩余分钟。
3. 「智能安排发现超截止 / 没空档」**在选择前**就说明原因（截止前可用空档共多少、最长连续多少、还差多少 / 未来 7 天没有连续空档 / 截止已过 / 最早也只能排到截止后），不会悄悄排到截止后。
4. 多天多方案：在截止日及之前每天最多给 3 类可延长时段（午休也排 / 提前到 HH:MM 开始 / 延后下班到 HH:MM），只保留「加上后任务真的能在截止前排完」的方案，按预计完成时间排序取前 4；点选即预览（`pendingExtras`），可撤销。
5. 「放宽截止」是**单独的确认项**（按钮写明放宽到几点，来自去掉截止后的预计完成时间），与「增加可用时间」互不绑定，用户不点就不会改截止；自选时间晚于截止时也只提示可先放宽。
6. 增加的可用时段只对确认的那一天生效（`state.dayExtras[]`），时间轴显示「延长可用」行，行尾 `×` 可一键移除并恢复原作息重排；风险检查对完整覆盖在额外时段内的安排豁免 `outside-hours` / `lunch` 提醒。
7. 提醒可在设置页关闭（`settings.remindUnfinished`，默认开）；关闭后仍可在任务编辑弹窗点「没做完？续排」或点时间轴上的「剩 X」角标手动打开续排。

**数据模型**
- `task.doneMin`（可选，0..estMin-5 有效；`>0` 时时间轴任务行显示 `.prog-chip`「剩 X」）；编辑弹窗保存时把 `doneMin` 夹到 `estMin - 5`，`<=0` 删除。
- `state.dayExtras[]`（持久化）：`{ id, date:'YYYY-MM-DD', startMin, endMin, title?, reason?, source:'unfinished' }`；经 `Scheduler.normalizeDayExtras` 归一化（非法日期 / 时长 <5 分钟 / 越界丢弃；确认落盘时 `de_` 前缀 id 改为 `uid('x')`）。
- `settings.remindUnfinished`（默认 true）；`settings` 另有既有字段不变。

**排程引擎（`scheduler.js`）**
- 新增 `normalizeDayExtras(list)`、`mergeIntervals(list)`、`remainingOf(task)`（导出）。
- `normalizeSettings` 归一化 `dayExtras`；`buildDays` 在基础工作时段生成之后把当天 `dayExtras` 并进 `base`（今天从 `ceil5(now)` 起算），再照旧扣固定日程 / 空出时段 / 午休与高峰；`schedule` 中任务占用改为 `remainingOf(t)`（`estMin` 仍是原始总量，`doneMin` 不参与重排以外的地方）；`dayIndex===0` 的今日预算 / 高峰逻辑不变。
- 健康检查 `health.js` 新增 `coveredByExtras(extras, dayKey, s, e)`：任务时段被当天 `dayExtras` 完整覆盖时豁免 `outside-hours` / `lunch`；unplaced 文案用 `Scheduler.remainingOf(t)` 显示剩余时长。

**纯逻辑（`src/renderer/unfinished.js` 新增，UMD `window.Unfinished`，依赖 `./scheduler.js` 与 `./health.js`）**
- 导出 `progressPatch(task, remainingMin)`、`previewSmart(opts)`、`previewManual(opts)`、`parseStart(v)`、`dayLabelOf(key, now)`、`deadlineLabel(ms, now)`、`fmtPlacement(p)`、`stripTaskSchedule(sch, taskId)`。
- 入参约定：`{ task, tasks, events, blocks, settings, now, remainingMin, pendingExtras?:[{date,startMin,endMin}], relaxDeadlineIso?, oldSchedule? }`；`buildCtx` 把 `pendingExtras` 临时叠加到 `settings.dayExtras`（去重）、清掉该任务旧 `lock`、可选替换截止；模拟用 `scheduleWithProtection` 且 `oldSchedule = stripTaskSchedule(opts.oldSchedule, task.id)`（避免旧落位被「进行中保护」占住）。
- `previewSmart` → `{ ok, status:'ok'|'deadline'|'capacity'|'late'|'overdue', remainingMin, estMin, doneMin, placement, placementLabel, unplaced, deadlineMs, deadlineLabel, overdue, placedAfterDeadline, headline, message, gap:{freeMin,maxGapMin}, suggestions, relax:{iso, placementLabel, label} }`；`deadline`（截止前排不下，`freeGaps` 算出截止前可用 / 最长连续空档）与 `capacity`（未来 7 天没有连续空档）时 `buildSuggestions` 出方案；任何有截止但排不好都会算 `relax`（去掉截止后的预计完成时间）。
- `buildSuggestions(ctx)`：逐天（`<= 截止日`，跳过周末不排程）生成预设 `午休也排`（`lunchStart–lunchEnd`）、`提前到 HH:MM 开始`（`workStart-60 ~ workStart`）、`延后下班到 HH:MM`（`workEnd ~ ceil30(workEnd+剩余)`，≤24:00），当天已过该时段则不给；每个预设临时加进 `settings.dayExtras` 模拟，只有排得出且 `placement.end <= deadline` 才保留，按预计完成时间排序取 4；返回 `{ key, type:'extra', date, extra, preset, extraRange, label, suggestion sub, placement, placementLabel, dayLabel }`。
- `previewManual`：`parseStart` 接受 `'YYYY-MM-DDTHH:MM'` 或 `{date,startMin}`；结束超过 24:00 → 错；早于当前 → 错；**结束晚于截止 → `ok:false` + `canRelax:true, relaxIso, relaxLabel`**；否则模拟固定到该时段并复用 `Health.analyze` 对比原风险，输出该任务自身问题 + 新增风险（`warnings`，已按级别排序）。

**界面（`app.js` / `index.html` / `styles.css`）**
- 弹窗 `#unfinishedModal`（`.unf-panel`）：头部任务 / 原计划 / 截止 / 此前已完成；「这次完成了多少？」3 个 `.unf-chip` + 自定义剩余 `#unfinishedRemain`；「智能安排 / 自己选时间」`.unf-mode`；待确认行 `.unf-pending`（将增加的可排时间 / 将放宽的截止，均可撤销）；智能模式预览 `.unf-prev.ok/.bad`（失败时先列原因与空档统计，再「要不要让那一天多出时间来完成？」`.unf-sugs .unf-sug`，再「放宽截止到 …」`.unf-relaxrow` + 提示；`overdue` / `late` 给文字说明）；自选模式 `#unfinishedManual`（datetime-local）+ 快捷「下一个空档 / 明天 HH:MM」+ 预览与风险提醒（`.delay-warn`），晚于截止时禁用确认并显示放宽按钮；底部「标记已完成 / 取消 / 按智能安排继续（或按这个时间继续）」。
- 相关函数：`scheduleWithoutTask`、`unfinishedOpts / unfinishedPreview`、`openUnfinishedDialog(taskId,{remainingMin,source})`、`closeUnfinishedDialog`、`setUnfinishedRemaining`、`setUnfinishedMode`（切自选时用智能预览落位或 `nextReasonableStart` 预填）、`setUnfinishedManualStart`、`toggleUnfinishedSuggestion(key)`、`applyUnfinishedRelax`、`clearUnfinishedPending(kind)`、`confirmUnfinished`（写 `doneMin` / `deadline`（放宽）/ `lock`（自选）/ `state.dayExtras`；智能模式用 `scheduleWithoutTask(prev, id)` 重排；toast 汇总完成量 / 下次时段 / 新增时段 / 放宽截止）、`markTaskDone`、`ignoreUnfinishedAsk`、`checkUnfinishedSlots(nowMs)`（10 秒轮询 + 启动 1.5 秒后各跑一次；`remindUnfinished === false` 直接返回；写 `reminderLog`、`notifyUser`、`save`、`render`）；渲染 `unfinishedPresetList(R0)` / `unfinishedModalHTML()` / `renderUnfinishedModal()` / `unfinishedAskBannerHTML()`（`.card.unf-ask`，主界面 `pendingPlan` 之后）。
- 时间轴：`buildTimelineModel` 任务行带 `doneMin`，`dayExtras` 生成 `type:'extra'` 行（`title: '延长可用时段'`、`reason` 写原因、`refId` 为 extra id）；`trowHTML` 增 `.prog-chip`（点开续排）与 `.trow.extra`（`.tag-extra`「延长可用」+ `slot-del`）；`slotDelHTML / removeSlot(kind='extra')` 支持移除延长时段并恢复原作息重排；`timelineHTML` 当天 meta 追加「· 延长可用」；`startFocus / delayDurationOf / renderCard` 等时长口径改用 `Scheduler.remainingOf`。
- 其它入口：任务编辑弹窗底部「没做完？续排」（`data-action="edit-unfinished"`，仅未完成且有剩余时显示）+ 已有 `doneMin` 时显示提示并夹紧；设置页「提醒与专注」加开关 `data-setting="remindUnfinished"`；`loadDemo / clearData` 重置 `dayExtras` / 弹窗 / 卡片队列；键盘 `Esc` 关弹窗、`Ctrl+Enter` 确认、`#unfinishedRemain` 上 `Enter` 应用；`ai.js` 上下文任务行带「已完成 X 分钟，剩余 Y 分钟（原计划 Z 分钟）」。
- 过期清理：`render()` 过滤任务已删除 / 已完成的 `unfinishedAsk`。

**调试钩子**：`__unfinishedOpen / __unfinishedState / __unfinishedSetRemaining / __unfinishedMode / __unfinishedManual / __unfinishedSuggestion / __unfinishedRelax / __unfinishedClear / __unfinishedConfirm / __unfinishedCancel / __unfinishedDone / __unfinishedIgnore / __checkUnfinished / __seedForTest`（详见第七节调试钩子段）。

**测试与验证**
- `test/run-tests.js` 新增 **[20] 未完成续排 11 项**（共 **160 项全过**）：剩余时长 `remainingOf / doneMin` 扣减后只按剩余排程；`dayExtras` 延长下班后可排入 + `normalizeDayExtras` 过滤非法；额外时段内安排豁免 `outside-hours / lunch`、未覆盖仍提醒；`progressPatch` 进度换算（至少 5 分钟）；智能继续截止前排得下直接给时段；截止前排不下先告知原因并给「提前到 08:00」方案且可放宽；容量不足（细工作时段）给延后下班方案；截止已过告知并可放宽到预计完成；自选时间晚于截止硬拦截 + 放宽后可确认 + 早于当前 / 超 24:00 报错；自选时间休息 / 冲突提醒且被额外时段覆盖后不再提示非工作时段；风险文案按剩余时长（不重复计入已完成部分）。
- `test/smoke.js` 新增 **aa / ab 组**（共 **28 组：a–z + aa / ab**）：aa = `__seedForTest` 单任务 → `__checkUnfinished(未来时间)` 触发 `.unf-ask` 卡片（标题 / 三个按钮 / 通知文案）→ 点「没做完，继续安排」→ `.unf-panel`（3 个进度 chip、2 个模式、默认智能）→ 点「做了一半」剩余 30 且输入框同步 → 确认后落盘 `doneMin=30`、任务行 30 分钟、`.prog-chip`「剩 30 分钟」、toast；再种带截止任务走自选模式，选晚于截止的 `09:00–10:00`（截止次日 09:30）→ 拦截、确认禁用、显示放宽按钮 → 点放宽后确认 → 截止与 `lock` 落盘、时间轴「固定」标签；卡片「已完成」直接完成、`先忽略` 只关卡片不改任务；设置页开关关/开落盘与 toast。ab = 今天全天 + 次日 09:00–12:00 被固定日程占满、任务 60 分钟截止次日 09:30 → 智能预览 `status=deadline`、先显示原因与空档、1 个「提前到 08:00」方案 + 放宽按钮、确认禁用 → 点方案 → 预览变截止前 08:00–09:00 → 确认后 `dayExtras` 落盘（`source:'unfinished'`、带 reason）、任务行 480–540、`.trow.extra` + `.tag-extra`「延长可用」→ 点 × 移除 → `dayExtras` 清空、任务回到未排入、toast；再走「放宽截止」→ 预览 13:00–14:00 → 确认后截止更新为 14:00 且落位 780–840。
- `test/smoke.js` 新增 `SMOKE_ONLY` 过滤（调试只跑指定组）。
- 回归：`npm test` 160 项全过；`npm run smoke` 28 组 exit 0；`node test/llm-smoke.js` 34/34 `LLM_SMOKE_OK`；**安装包已用 8.17 代码重建**（`dist/FloatScheduler-Setup-0.1.0.exe`，183MB；已核对 asar 内含 `src/renderer/unfinished.js` 与 `resources/ocr/chi_sim.traineddata.gz`，并用打包版 `win-unpacked/FloatScheduler.exe` 以 `FLOAT_SMOKE=1` 跑通 aa / ab 两组脚本，输出与开发版一致）。

**踩过的坑**
1. 单测「自选时间冲突提醒」最初把固定日程写成 18:00–19:00、任务 19:00–20:00，两者只是相邻不重叠所以没有 `conflict` → 改为例会 18:00–19:30 才重叠。
2. 冒烟里触发「时段已结束」不能等真实时间：`__checkUnfinished(nowMs)` 支持传时间戳，脚本按小时扫描找到落位结束后的时间点（每次运行用的都是相对今天的日期，任何时刻跑都稳定）。
3. 打包版 exe 直接 `spawnSync` 若环境里还有 `ELECTRON_RUN_AS_NODE` 会当成 node 运行秒退（exit 0、无输出）→ 必须 `delete env.ELECTRON_RUN_AS_NODE` 再启动。
4. 冒烟里 `__unfinishedState().manual.relaxIso` 只在「拦截态」有值，放宽成功后返回的是成功对象（`relaxIso` 为空），断言应比 `pendingRelax` 而不是 `manual.relaxIso`。
5. 续排确认后用 `scheduleWithoutTask(prev, id)` 再 `recomputeSchedule`，否则刚结束的旧时段可能被「进行中保护」继续占住导致新时长排不进。

**本轮改动文件**：`src/renderer/unfinished.js`（新增）、`src/renderer/scheduler.js`、`src/renderer/health.js`、`src/renderer/app.js`、`src/renderer/index.html`、`src/renderer/ai.js`、`src/renderer/styles.css`、`test/run-tests.js`（`[20]`）、`test/smoke.js`（aa / ab 与 `SMOKE_ONLY`）、`README.md`、本文件、`.workbuddy/memory/2026-12-30.md`；安装包重新构建。

**交接（2026-12-30 · 未完成续排收尾）**
- 本轮已完成收尾：`npm test` 160 项全过；`npm run smoke` 28 组（a–z + aa / ab）exit 0；`node test/llm-smoke.js` 34/34 `LLM_SMOKE_OK`；安装包已重新构建并核对打包版续排冒烟；无半成品。
- 下次开工顺序：① `node test/run-tests.js`（应 160 项全过）；② `npm run smoke`（应 30 组 exit 0；调试可用 `SMOKE_ONLY=ad`）；③ 读第六节挑下一项（V2 剩余：系统日历接入）。**改动未完成续排 / 额外可用时段**先看 8.17、约定 20、`unfinished.js`、`run-tests.js` `[20]`、`smoke.js` aa / ab 组；**改动录入区排版 / 悬浮卡片状态按钮**先看 8.18 与 `smoke.js` ac 组；**改动窗口拖动 / 尺寸**先看 8.20、`main.cjs` `win:move` 与 `smoke.js` ad 组。

### 8.18 2026-12-30 修复：录入区排版重叠（重要程度 / 语音）与悬浮卡片「下一项」点不动

**问题（用户截图反馈）**
1. 录入区一行里「重要程度 高/中/低」与「语音」按钮重叠（「低」被「语音」压住）：8.16 新增截图按钮后，480px 面板内 `.input-row` 内容总宽超过可用宽度；`.seg-group` 被 flex 压缩，而 `.input-actions` 为 `flex: 0 0 auto` 不收缩，导致「低」溢出到「语音」按钮下方。
2. 悬浮小卡片右上「下一项」点击无反应：它只是 `<span class="card-state">` 状态文字，没有任何交互。

**修复**
- `styles.css` 录入行：`.input-row` 加 `flex-wrap: wrap`（`gap: 6px 8px`）；`.seg-group` 改 `flex: 0 0 auto`、`.seg` 加 `flex: 0 0 auto; white-space: nowrap`、`min-width: 26px; padding: 0 7px`，label 不可压缩；`.input-actions` 改 `flex: 1 1 auto; justify-content: flex-end; flex-wrap: wrap; gap: 4px; min-width: 0`；`.input-actions .btn-ghost` 左右内边距 8px、`.btn-audio-import` 6px、`.btn-primary` 12px。默认 480px 面板仍保持**单行**且不重叠；更窄或字体更大时右侧按钮组整体换行右对齐，永远不会互相覆盖。
- `app.js` 卡片状态标签改为可点按钮：`cardTopHTML` 输出 `<button class="card-state act ..." data-action="card-expand|card-open-next">`（带 `title / aria-label`）：进行中 → `card-expand`，空闲 → `card-expand`，下一项（`stateClass === ''`）→ `card-open-next`。新增 `case 'card-open-next'`：取 `getCardModel().next`（无则 current）任务 id；若当前不在「排程」页先切回；`api.setMode('expanded')` 展开后调用 `locateTaskRow(taskId)`；`locateTaskRow` 在时间轴 `#viewRoot .trow[data-task-id]` 中找该行 `scrollIntoView({block:'center'})` 并加 `.flash` 类 1.9 秒（含重试最多 8×60ms 等待展开渲染完成）。专注倒计时视图的「专注中 / 已暂停」仍为纯状态标签。
- `styles.css` 卡片状态按钮样式：`button.card-state { cursor: pointer; transition ... }`、hover 微暗 + 外圈、`:active` 下移 1px；`.card-state` 加 `flex: 0 0 auto`。新增 `.trow.flash` 与 `@keyframes rowFlash`（1.8s 靛蓝外圈高亮渐隐）。
- `test/smoke.js` 新增 **ac 组**（共 **29 组：a–z + aa / ab / ac**）：① 录入区几何检查：3 个 `.seg` + 5 个 `.input-actions` 按钮两两不重叠、都在 `.input-card` 范围内、`elementFromPoint` 命中各自控件、与按钮同在一行、无横向滚动溢出，并点「低」确认切换生效；② 种子数据把今天整天占满（任务排到明天）→ 收起为悬浮卡片（状态应为「下一项」）→ 检查标签是 `BUTTON`、`data-action="card-open-next"` → 点击后 `body[data-mode=expanded]`、`view=main`、面板显示、`#viewRoot .trow.flash` 且 `data-task-id="c1"`。输出 `LAYOUT ... overlap=false fit=true hit=true actHit=true sameLine=true`、`CARD_NEXT_CLICK mode=expanded ... flash=true flashIsTask=true`。
- `test/llm-smoke.js` 语音整理段去掉固定 `sleep(700)` 改为 `waitFor(activeElement.id === 'voicePanel', 12000)` 后再发 Enter：之前冷启动/机器忙时语音引擎启动慢于 700ms，Enter 落在旧按钮上导致 `voice_polish_btn_visible / applied / fail_keeps_text` 偶发失败（本次曾连续失败 3 次），属测试时序问题，非功能回归。

**验证**
- `npm test` 160 项全过（本次未改逻辑模块，无需新增用例）；`npm run smoke` **29 组 exit 0**；`node test/llm-smoke.js` 连续两次 `LLM_SMOKE_OK`（34/34）。
- 重新打包：`npx electron-builder --win nsis --x64 --config.directories.output=dist-818` → 覆盖 `dist/FloatScheduler-Setup-0.1.0.exe`（183.3MB）→ 打包版 `win-unpacked/FloatScheduler.exe` 以 `FLOAT_SMOKE=1` 跑 ac 组通过（`exit=0`，`LAYOUT ... overlap=false`、`CARD_NEXT_CLICK ... flash=true`）；随后删除 `dist-818` 与本次构建/冒烟临时文件。

**改动文件**：`src/renderer/styles.css`、`src/renderer/app.js`、`test/smoke.js`（ac 组）、`test/llm-smoke.js`（语音整理等待改条件等待）、`README.md`、本文件、`.workbuddy/memory/2026-12-30.md`；安装包重新构建。

**交接（2026-12-30 · 8.18 修复收尾）**
- 当前无半成品：`npm test` 160 项全过；`npm run smoke` 29 组（a–z + aa / ab / ac）exit 0；`node test/llm-smoke.js` 34/34 `LLM_SMOKE_OK`；安装包为 8.18 代码重建版。
- 下次改录入区 / 卡片先看 `styles.css` `.input-row / .seg-group / .input-actions / button.card-state / .trow.flash`、`app.js` 的 `cardTopHTML / locateTaskRow / card-open-next` 与 `smoke.js` ac 组；改语音测试等待逻辑先看 `llm-smoke.js` 第 7 段。

### 8.19 2026-12-30 不装安装包直接查看最新功能（启动最新版）

**背景**：此前每次改动都要 `npm run dist` 重新出安装包、再双击安装才能看到新功能，检查 / 验收成本高。本轮提供「直接运行当前源码」的启动方式，并说明安装版更新方式的选择。

**结论（为什么不做自动更新）**：单机没有发布服务器，`electron-updater` 联网自动升级不可行；日常「改完就看 / 检查功能」直接跑源码最省事，安装包只在分发或长期独立使用时重建一次即可（`npm run dist` → 双击 `dist/FloatScheduler-Setup-0.1.0.exe` 覆盖安装）。

**改动**
- `src/main.cjs`：顶部新增环境变量 `FLOAT_USERDATA`（不在 `FLOAT_SMOKE` 冒烟模式时生效）→ `app.setPath('userData', path.resolve(process.env.FLOAT_USERDATA))`；`启动最新版.bat` 用它把开发模式数据目录指到 `%APPDATA%\float-scheduler`，与安装版共用同一份数据（任务 / 设置 / LLM 配置 / 语音模型目录），不影响安装版。
- `scripts/launch-latest.cjs`（新增）：检查 `node_modules/electron/dist/electron.exe`；用 `tasklist` 检测已安装版 `FloatScheduler.exe`，若正在运行且数据目录为正式目录 → 询问「是否关闭正在运行的安装版并启动最新版？[Y/N]」（先 `taskkill /IM FloatScheduler.exe` 尝试正常关闭，800ms 后仍在则 `/F`）；输入 Y / `--yes` 关闭旧版后以 `ELECTRON_RUN_AS_NODE` 清除、`FLOAT_USERDATA=userData`、`spawn(electron.exe, ['.'], { cwd: root, detached: true })` 启动；输入 N / 非 TTY 取消并提示。
- `启动最新版.bat`（新增，项目根目录，纯 ASCII 避免 cmd 编码问题）：`cd /d "%~dp0"` → 检查 `node` → `node "%~dp0scripts\launch-latest.cjs" %*`；出错时 `pause`。
- `package.json`：scripts 新增 `"app": "node scripts/launch-latest.cjs"`。
- 坑：`FLOAT_USERDATA` 只在非 `FLOAT_SMOKE` 分支生效（冒烟仍用临时 `float-scheduler-smoke` 目录）；bat 内写中文会因 cmd 代码页（`chcp 65001` 下批处理仍按 GBK 解析）乱码 / 断行，故中文交互全部放 Node 脚本、bat 只做纯 ASCII 转发。

**实测**
- `启动最新版.bat` 与 `node scripts/launch-latest.cjs` 取消分支：检测到安装版运行 → 提示 → 输入 N → 取消退出 0（中文输出正常）。
- 用 `FLOAT_USERDATA=$TEMP/fs-ud-test`（复制一份真实数据）启动：electron.exe 进程正常启动、缓存与数据文件落在该临时目录，真实 `%APPDATA%\float-scheduler\float-scheduler-data.json` 修改时间未变；随后结束测试进程并删除临时目录。
- `npm test` / `npm run smoke` 未受本轮影响（`main.cjs` 仅新增环境变量分支，`FLOAT_SMOKE` 优先）。

**改动文件**：`src/main.cjs`、`scripts/launch-latest.cjs`（新增）、`启动最新版.bat`（新增）、`package.json`（`app` script）、`README.md`（快速开始、3.15、代码结构）、本文件、`.workbuddy/memory/2026-12-30.md`。安装包无需重建（8.18 包即当前安装版功能；本改动只服务开发 / 检查模式）。

**交接（2026-12-30 · 8.19 收尾）**
- 看最新功能：双击 `启动最新版.bat`（或 `npm run app`）→ 安装版在运行则按提示 Y 关闭旧版 → 最新源码窗口启动，数据与安装版一致。
- 安装版同步：退出安装版后双击 `dist/FloatScheduler-Setup-0.1.0.exe` 覆盖安装（约 20 秒）；无联网自动更新。

### 8.20 2026-12-30 修复：拖动窗口时自己变宽变高（Windows 150% 缩放）

**现象（用户反馈）**：鼠标按住窗口上沿 / 面板空白处拖动整个窗口时，窗口会越拖越大（宽度、高度持续增长）。

**原因**：用户系统缩放为 150%。`src/main.cjs` 的 `win:move` 原本只调用 `win.setPosition(x, y)`；在 Windows 高 DPI 下 Electron/系统把窗口 bounds 从物理像素换算回 DIP 并取整，每次 `setPosition` 都把窗口宽高各 +1px。拖动时 `pointermove` 会连续发几十次 `win:move`，于是窗口很快明显变大（冒烟探针：484×782 → 485、486、487、488、489、490…，每次移动 +1；`rail` 吸附后也从 52×164 变 53×165）。与 8.18 的排版/按钮改动无关。

**修复**
- `src/main.cjs` 的 `ipcMain.on('win:move')` 改为 `win.setBounds({ x: Math.round(x), y: Math.round(y), width: size[0], height: size[1] })`，其中 `size = SIZES[winMode]`（expanded 480×780 / card 332×182 / rail 52×164）：移动只改位置，每次显式传固定尺寸，尺寸不再漂移。
- 修复后探针（150% 缩放）：`484×782`（初始）→ 拖动各步恒为 `481×780`（页面 `innerWidth/Height = 480×780`）且窗口位置精确跟手（+20/+10 步进）。

**回归测试**
- `test/smoke.js` 新增 **ad 组**（共 **30 组：a–z + aa / ab / ac / ad**）：在 `#titlebar` 模拟 `pointerdown` → 4 次 `pointermove`（-20,+6/步）→ `pointerup`；每步记录 `outerWidth/outerHeight/innerWidth/innerHeight` 与 `screenX/screenY`，断言第 1 步之后各步尺寸完全一致、松手后仍一致（`stable=true`），且窗口位移与鼠标位移差 ≤3px（`moved=true`）、未误吸附（`mode=expanded`）。修复前该组会因每次移动 +1px 失败。
- 结果：`npm test` **160 项全过**；`npm run smoke` **30 组全过**；打包版 `win-unpacked/FloatScheduler.exe` 以 `FLOAT_SMOKE=1` 跑 ad 组通过（`DRAG_SIZE stable=true moved=true mode=expanded steps=481x780,481x780,481x780,481x780`）。

**打包**：`npx electron-builder --win nsis --x64 --config.directories.output=dist-820` → 覆盖 `dist/FloatScheduler-Setup-0.1.0.exe`（183.3MB，已含 8.19 `FLOAT_USERDATA` 与 8.20 拖动修复）→ 删除 `dist-820` 与本次测试临时文件。

**改动文件**：`src/main.cjs`（`win:move`）、`test/smoke.js`（ad 组）、`README.md`（3.16、计数）、本文件、`.workbuddy/memory/2026-12-30.md`；安装包重新构建。

**交接（2026-12-30 · 8.20 收尾）**
- 无半成品：`npm test` 160 项全过、`npm run smoke` 30 组 exit 0（含 ad）、打包版 ad 通过、安装包已用 8.20 代码重建。
- 拖动逻辑看 `main.cjs` 的 `win:move` / `applyMode` 与 `app.js` 的 `bindDrag`（titlebar 与 card 两处），回归看 `smoke.js` ad 组。若今后在 Windows 高 DPI 上遇到窗口尺寸被 `setPosition/setBounds` 改掉，一律显式带上目标宽高。

### 8.21 2026-12-30 新增：整体行程总览（底部「总览」标签页 / 按周分组 / 迷你时间条）

**背景（用户新想法）**：添加整体行程排表，让我能看到整体的排程，不然只能看到今天的内容；不足处补充优化。

**问题**：主界面「排程」时间轴其实包含所有天，但今天在最上面、需要往下翻，且固定日程 / 空出 / 延长可用与任务混排，较难一眼看出「这几天排得满不满、哪天有空、有没有排不下的」。本轮新增一个从今天起整体查看的入口。

**方案**
1. 底部 Tab 从 3 个变 4 个：`排程 / 总览 / AI 对话 / 设置`（`index.html` 新增 `data-tab="overview"` 按钮与图标，`<script src="overview.js">` 放在 `health.js` 之后、`unfinished.js` 之前）。
2. 新模块 `src/renderer/overview.js`（UMD 纯函数 `window.Overview`，依赖 `scheduler.js` 与 `health.js`，可 Node 直测）：`build({schedule, tasks, events, blocks, dayExtras, settings, nowMs})` → `{ days, unplaced, stats, bar, hours, beyond, todayKey, weekStartKey }`。`days[]` 每天含 `key / rel(今天·明天·后天) / dowLabel / short / heading / isToday / isWeekend / skipped / weekStartKey / weekEndKey / rows[] / taskCount / sumMin / isEmpty / risks[] / riskLevel`；`rows` 含 `task / event / focus / block / extra` 与时间；任务行含 `taskId / importance / deadline / locked / overdue / doneMin / estMin / risks`。展示范围：今天起至少 `horizonDays`（默认 7 天），有更远安排延伸到最远那天，最多 `HARD_DAYS = 21` 天，超出记入 `beyond = { count, lastKey }`；每周重复日程用 `Scheduler.unitOccursOn` 在范围内逐天展开（不无限延伸范围）。风险来自 `Health.analyze`：任务级风险（overdue / deadline-missed / conflict / outside-hours / lunch / overlap）归到该任务 placement 的 `dayKey`，日级风险（day-overload / today-budget）直接归当天，unplaced 不归天而进 `unplaced[]`（`{taskId, title, reason, estMin(remainingOf), level, message}`）。`bar = {start, end}` 为迷你时间条范围：默认取工作时段并扩展到覆盖所有早于工作开始 / 晚于工作结束的安排（按 30 分钟取整、至少 60 分钟）。
3. 界面（`app.js` 新增 `overviewModel / overviewDayOpen / overviewBarHTML / ovRowHTML / overviewHTML / gotoOverviewDay`）：
   - 顶部汇总卡：待办 / 还需（`fmtDurChip(总剩余)`） / 已排入 / 未排入 四个数字块 + 范围天数与风险数；有 `state.pendingPlan` 时顶部加「当前预览的是待确认方案（尚未生效）· 去对话确认」提示。
   - 未能排入的待办单独列出原因，可点「调整」直接打开任务编辑。
   - 「整体行程」按周分组（周一为周首；标签「本周 / 下周 / 那一周」+ 日期范围），每天一行：日期（今天 / 明天 / 后天 / 周几 + `M/D`）、**迷你时间条**（工作时段淡绿底 + 午休浅色 + 各安排色块：任务按重要度 / 超期、固定日程灰、专注淡紫、空出浅灰、延长可用青绿；`title` 悬停显示标题与时间）、右侧「N 项 · 时长 / 空闲 / 仅固定安排 / 周末不排程」与风险 `!`、展开箭头；点整天行切换展开（`overview-toggle`）。默认只展开今天（`state.ui.ovOpen` 手动覆盖、`state.ui.ovOpenAll` 全部展开/收起；从「全部」状态再单独切一天时先把统一状态落成每天布尔再切换，避免其它天跳变）。
   - 展开后列出当天全部安排（`.ov-row`）：任务行可整行点击 `edit-task` 打开任务编辑弹窗，带重要度色条、⚠ 风险 / 截止 / 固定 / 剩 X 标签；下方列出当天风险文案；底部「在「排程」时间轴中查看 今天/明天 →」（`goto-day`）切回「排程」页并滚动到该天 `.day-group[data-date]`、给 `.day-head` 加 `.flash` 1.9 秒。
   - 无任何数据时显示空状态引导。
4. `render()` 增加 `overview` 分支与 `scrollMem.overview`；`__seedForTest / loadDemo / clearData` 重置 `ovOpen / ovOpenAll`；调试钩子 `window.__overviewState()`。
5. 只读：总览不改任何数据；编辑仍走任务编辑弹窗；拖拽改期仍只在「排程」页。

**测试**
- `test/run-tests.js` 新增 **[21] 整体行程总览 7 项**（共 **167 项全过**）：按天分组（任务 / 固定日程 / 空出 / 延长可用 / 每周重复日程各归当天、rows 按时间排序、周起止）、未排入区分 deadline / capacity 且带文案（horizonDays:1 + 整天固定日程）、风险归到当天与任务行（overdue）且完成进度按剩余时长（120 计划 / 90 已完成只排 30 分钟、sumMin 与 remainMin 都是 30）、展示范围延伸（+10 天 → 11 天）与 21 天上限 + beyond、只有每周重复日程也能展示 / 完全空数据 days 为空、周末不排程标记（空白周末 skipped；有固定日程的周末非空）、迷你时间条范围自动扩展（07:00 活动 → bar.start 420）与周一起始（周三→周一、周日→上周一）。
- `test/smoke.js` 新增 **ae 组**（共 **31 组：a–z + aa / ab / ac / ad / ae**）：用 `__seedForTest` 造 3 个任务（1 个今日固定、1 个自动排入、1 个 10 分钟后截止 120 分钟注定排不下）+ 今日健身 + 后天每周英语课 + 明天空出 / 延长可用；切换「总览」后断言：4 个标签、7 天、2 个周分组、今天默认展开且其它天无 body、待办 3 / 已排入 2 / 未排入 1、未排入原因 deadline、明天含 task/block/extra、后天含每周、7 条时间条、4 个 KPI、无横向溢出与行溢出；点开明天出现 3 行且不超卡片、有跳转按钮；点任务行打开编辑弹窗（标题「写周报」）并取消关闭；全部展开 → 全部收起 → 按钮文案切换；展开明天点「在排程时间轴查看」→ 切到排程页、对应 `.day-group` 存在且 `.day-head.flash` 命中；回到总览。
- 结果：`npm test` **167 项全过**；`npm run smoke` **31 组全过**；`node test/llm-smoke.js` 34/34 `LLM_SMOKE_OK`。

**打包**：`npx electron-builder --win nsis --x64 --config.directories.output=dist-821` → 覆盖 `dist/FloatScheduler-Setup-0.1.0.exe`（183.3MB，已含 8.21 `overview.js`）→ 核对 asar 内含 `src/renderer/overview.js` 与 `resources/ocr/chi_sim.traineddata.gz`，打包版 `win-unpacked/FloatScheduler.exe` 以 `FLOAT_SMOKE=1` 跑 ae 组通过（输出与开发版一致）→ 删除 `dist-821` 与本次临时文件。

**改动文件**：`src/renderer/overview.js`（新增）、`src/renderer/app.js`、`src/renderer/index.html`、`src/renderer/styles.css`、`test/run-tests.js`、`test/smoke.js`、`README.md`（3.17、计数与结构）、本文件、`.workbuddy/memory/2026-12-30.md`；安装包重新构建。

**交接（2026-12-30 · 8.21 收尾）**
- 无半成品：`npm test` 167 项全过、`npm run smoke` 31 组 exit 0（含 ae）、打包版 ae 通过、安装包已用 8.21 代码重建。
- 总览逻辑看 `overview.js`（纯函数、Node 可测）与 `app.js` 的 `overviewModel / overviewHTML / overviewDayOpen / gotoOverviewDay`（`state.ui.ovOpen / ovOpenAll`）；回归看 `run-tests.js` `[21]` 与 `smoke.js` ae 组。改总览展示范围 / 新增行类型时同步 `overview.js`、`ovRowHTML`、`.ov-row` 样式与 `[21]`/ae。若以后需要「月度 / 区间自定义 / 拖动改期」可继续在总览上扩展，但拖拽仍建议留在排程页（避免两套几何）。

### 8.22 2026-12-30 新增：对话栏多截图 + 图注 + 文字补充综合识别与智能排程

**背景（用户新想法）**：AI 对话栏要能添加**多个截图**并手动说明情况；典型场景「上传一张课程表但没说明具体时间，再补上课程时间表并说明」，综合识别多张截图、智能提取关键信息并排程；不足处帮忙补充并整体优化。

**问题**：8.16 的对话带图只有「单张附件 + 一句说明」，不理解节次时间表，多图要分多次发送、彼此不去重，也没有「这张图是什么」的图注；图里没写上课时间只能按内置 `PERIOD_STARTS` 估算，用户补的时间无法覆盖估算。

**方案（事件级综合识别，全程先给待确认方案、确认后才改数据）**

1. **纯逻辑 `image-schedule.js`**（UMD / 无 DOM / Node 可直测）：
   - `extractPeriodLegend(text)` / `legendBrief(legend)`：从说明或图注抽「节次时间表」，支持 `第1-2节 8:00-9:40` 与 `8:00-9:40 第1-2节` 两种写法；按子句切，跳过含星期 / 日期 / 「今天明天」的句子，剩余文字去掉口语填充词后为空才采纳，返回 `{ ranges:[{a,b,startMin,endMin}], starts, ends }`。`extractPeriod(text, legend)`、`extractSlot(text, opts)` 支持第二参 `opts.periodLegend`，命中时间表标 `legend:true, estimated:false`，否则沿用估算。
   - `hasDateLike(text)`（只认 4 位年 / `X月X日` / `X/X`，避免把「1-2节」当日期）、`softenClauseBreaks(text)`（单行说明里「…14:00-15:40周一 8:15-9:50 高数」在时间/节次与「周X」间补断句）。
   - `stripInstructionClauses(text)`：只留可能是日程的子句，剔除「空出/别排/留空/休息/提醒/帮我/排程/说明/上传/截图」等指令句。
   - `analyzeTextSchedule(text, opts)`：按有无日期分 `dateLines`(`parseSingle`) / `weekLines`(`parseList`)，`forceSingle` 转单次，条目标 `source:'text'`，并清掉标题句首「是/为/有/还有/然后」。
   - `mergeLabeled(rawItems)`：按 `similarTitle`(LCS≥0.5)+同类型合并；`sourceKind:'image'|'text'` 与 `from`（图1/图2/说明/图1+说明）。时间相同合并来源星期；多星期条目只校正其中一天时拆出该天；文字说明覆盖截图估算并写 note「已按你的说明换算/校正为 HH:MM–HH:MM（原识别 …）」；两来源都是明确时间却不一致时两条都留 + 冲突 warning；同来源同时间多列/多天合并；最后 `itemKey` 去重、截断 `MAX_ITEMS`。
   - `dropCoveredSingles(items)`（`analyze` 内应用，避免同条目 weekly+single 重复）、`parseList` 支持「周一、周三」带分隔符的多天分组（纯空格 `周一 周二 周三` 仍视为表头跳过）。
   - `analyzeMany(sources, opts)`：`sources=[{key:'图N',ocr,caption?,textOnly?}]`；汇总 hint+全部 caption 抽 legend；`forceSingle` 与全局每周信号（≥2 星期 / 含「每周|课程表|课表」/ 有节次且含「课」）；逐图 `analyze` 打 `from/sourceKind`，文字说明走 `analyzeTextSchedule`；`mergeLabeled→sortItems(dedupeItems)`，返回 `{kind,items,notes,warnings,source:'rules',legendUsed,legend,textItems}`。`summaryText` 支持混合（weekly 文案 + 「；另 K 项一次性日程」）。
2. **大模型 `ai.js`**：`buildMultiImageMessages(images,hint,ctx)` system 说明「多截图理解」、按【图1】【图2】编号、可混合每周与一次性、跨图重复只输出一次、说明(含图注)优先、指令句不当条目；user 逐图 `【图N】OCR 文字：…` + `图N 的补充说明：…` + 末尾 `用户整体说明：…`。`multiImageScheduleRequest` → `{task:'image_parse',json:true,temperature:0.1,maxTokens:2400,timeoutMs:45000}`。`normalizeImageScheduleResult` 改为逐项判型（字段冲突以字段为准），返回 `kind` 由 `items.some(repeat)` 决定可混合；`normalizeDateLocal` 增加 `M/D`。
3. **对话引擎 `chat.js`**：`addScheduleItems` 支持 `meta.origin`（「2 张截图和文字说明」）→ 首行「已从 … 识别出 N 个每周固定时段、M 项一次性日程」，全重复时「从 … 识别到的日程已经在固定日程里了」；`plan.addedEvents` 每项带 `from`，方案卡显示来源小标签。
4. **渲染层 `app.js`**（`chatAttach`→`chatAttaches:[]`，最多 `CHAT_MAX_IMAGES=6`）：
   - `attachChatImages(files)`/`attachChatImage`/`removeChatAttach(idx)`/`clearChatAttaches()`；`#imageFileInput` 对话页设 `multiple`；窗口 drop 对话页一次加多张（其他页取第一张走复核卡）。
   - 附件区每行：缩略图 +「图N」角标 + `.chat-attach-cap` 图注输入框（`onInput` 写 `caption`，回车跳 `#chatInput`）+ 移除 ×；底部 `.chat-attach-foot` 提示 +「清空」。图注超 90 字截断。
   - `sendChatWithImages(attaches,text)`：user 消息 `images:[thumbs]`（单张兼容旧 `m.image`）；逐张 `ocrImageData` 显示「正在本地识别截图 i/N…」→「正在理解 N 张截图和文字说明…」；部分失败跳过并写 note，全部失败保留附件与草稿；无结果提示补图注/补时间/换清晰图；有结果走 `Chat.addScheduleItems(...,{note,origin,from})`，来源 `'llm'` 或 `'rules'`。
   - `analyzeImagesText(sources,hint,opts)`：先 `ImageSchedule.analyzeMany`（规则），开启大模型且「多图 / 有图注 / 说明含日程或时间表」时走 `AI.multiImageScheduleRequest`，规则结果按 `title/startMin/endMin` 相同回填 `from`；模型无结果/不可用/判无可排（本地有结果保留并注明）自动回退规则；`analyzeImageText` 改为调用它的薄封装（主界面单图仍走原单图请求格式）。
   - `renderChatHTML` / `messageHTML` / `planCardHTML` / `sendChat` / actions / `pickImageFor` / drop / `onInput` / `__imageState` 相应扩展（多附件渲染、多缩略图历史气泡、`.chg-src` 来源标签、`chat-image-remove/clear` 动作、多选、`chatAttaches` 快照、`window.__imageAttachChatMany` 钩子）；主界面 `#imageHint` placeholder 改为「补上截图里没有的时间（第1-2节 8:00–9:40 / 周一 8:50–10:25 高数）」。
5. **样式 `styles.css`**：`.chat-attach` 纵向多行、`.chat-attach-item/.chat-attach-thumb-wrap/.chat-attach-idx/.chat-attach-cap/.chat-attach-foot/.chat-attach-clear`、`.msg-imgs`（多缩略图，`.msg-imgs.one` 单张大图）、`.chg-src` 来源小标签；480px 面板内不溢出、可滚动。

**测试与验证**：`run-tests.js` 新增 [22] 组（节次时间表解析/换算、说明图注提取与指令不误判、`analyzeMany` 多图合并去重、`from` 来源、同名时间校正、冲突提醒、混合 `summaryText`、单行说明断句、`dropCoveredSingles`、`AI.multiImageScheduleRequest` 结构、`normalizeImageScheduleResult` 混合/逐项判型、`Chat.addScheduleItems` 带 origin/from），**181 项全过**；`smoke.js` 新增 af 组（连续加两张课表图并写图注→移除重加→输入作息时间表+校正时间→等方案→校验来源标签 图1+说明/图1/图2 与换算时间→应用写每周日程→撤销→清空附件），全量 32 组；`llm-smoke.js` 新增第 9 段（多图【图N】+图注+整体说明发大模型、混合方案应用/撤销、失败回退本地规则），**40 项检查 → LLM_SMOKE_OK**。

### 8.23 2026-12-30 修复：录入明确起止时间自动算时长并固定时段 + 自定义时长/完成时间

**背景（用户反馈）**：一句话明明写明了时间段（如「明天下午14点-17点参加志愿者活动」），生成排程却还要选「做多久」和「完成时间」；而且「确认加入并排程」里的时间只能点选项按钮，不能自定义输入任意时间。

**问题**：`parseTaskLine` 里 `parseTimeRange` 已正确识别出「14点-17点」区间（`startMin:840, endMin:1020`），但 4.5 步只把 `endMin` 用作 `deadline`，**没有把差值写成 `estMin`**（仍是默认 30 分钟），也没保留开始时刻 → 于是确认卡还要问「做多久」（显示错误的 30 分钟）、高优还要问「完成时间」；任务按普通任务智能安排（可能被排到 09:00），而不是固定在 14:00。

**方案**
1. `parser.js`：`parseTaskLine` 在识别到明确起止数字时刻（`useRange` 且 `rangeTok.raw` 含数字、非「下午/晚上」这类纯时段词）时，`estMin = rangeTok.endMin - rangeTok.startMin`，并把 `startMin` 一并返回（新增字段）；纯时段词（「下午」「晚上」）不算明确起止，`startMin` 保持 null、`estMin` 保持默认。
2. `app.js` `confirmParse`：当 `p.startMin != null` 且有 `p.deadline` 时，写 `task.lock = { date, startMin, endMin: startMin + estMin }`，让任务**固定在该时段**（时间轴显示「手动固定时段」、`locked:true`、理由「手动固定时段，优先于 AI 排程」），不被智能挪动。
3. `app.js` 确认卡自定义输入：
   - 「做多久」快捷 chip 后加 `<input class="parse-dur-custom" type="number">`（5–480 分钟，任意值），`onChange` 写 `estMin` 并重渲染后聚焦选中。
   - 「完成时间」高 / 中 / 低优只要带 deadline，快捷 chip 后都加 `<input class="parse-ddl-time" type="time">`（保留日期只改时分），`onChange` 更新 `deadline`。
4. 样式 `styles.css`：`.parse-custom`（inline-flex 小输入框，聚焦紫框）。
5. `__parseState().parsed` 增加 `startMin` 字段（供冒烟断言）。

**测试与验证**：`run-tests.js` 新增 2 项（明确起止自动算时长 180 分钟 + 保留 startMin；纯时段词不算明确起止仍默认 30 分钟），**183 项全过**；`smoke.js` 新增 ag 组（录入「明天下午14点-17点参加志愿者活动」→ 确认卡 est=180/startMin=840/ddl=17:00 + 自定义时长/完成时间输入框 → 改时长 200 → 确认后 `lock={date:2026-12-31,startMin:840,endMin:1040}`），全量 **33 组 exit 0**；`llm-smoke.js` 40/40 不变。

### 8.24 2026-12-30 新增：开始前提前提醒 + 提醒附带「下一项」距离提示

**背景（用户新想法）**：待办希望「开始时间前几分钟就提醒，且提醒时顺带说距离下一项还有多久」，而不是只有到点才提醒；手动在中间插入新待办也要提醒，并自动更新相邻任务的「下一项」距离。

**方案**
1. `reminders.js`：
   - 新增设置 `remindStartLeadMin`（默认 `DEFAULT_START_LEAD_MIN = 5` 分钟，0 = 关闭），并导出常量。
   - `collect` 里预构建 `nextByTask`：把所有「已排入、未完成」任务按开始时间排序，为每个任务记下紧随其后的下一项（`title / startMs / startMin`）；`nextTail(taskId)` 生成「下一项 X 点开始，还有约 N 分钟 / N 小时」片段。
   - 新增 **开始前提醒**：任务与固定日程在「进入开始前 N 分钟」区间（`nowMs >= startMs - N*60000 && nowMs < startMs`）触发一次，kind 为 `task-start-lead` / `event-start-lead`，标题「即将开始」，正文「还有 X 开始（时段）」并附带 `nextTail`。
   - 到点提醒（`task-start`）正文也追加 `nextTail`；固定日程到点提醒不变。
   - 去重 key 分别用 `task-start-lead:<id>:<start>` / `event-start-lead:<id>:<occKey>:<startMin>`。
2. `app.js`：
   - `normalizeSettings` 新增 `remindStartLeadMin`（默认 `Reminders.DEFAULT_START_LEAD_MIN`，0–120 分钟）。
   - 设置页「提醒与专注」卡新增「开始前提醒」下拉（关闭 / 5 / 10 / 15 / 30 分钟），`handleSettingChange` 加 `remindStartLeadMin` 分支。
   - 任务行时间显示维持「开始–到几点」（`14:00–17:00`），无需改动。
3. `README.md` 与本文档：提醒规则、测试计数同步更新。

**测试与验证**：`run-tests.js` 新增 2 项（开始前 5 分钟触发 + 附带下一项距离提示 + 已提醒不重复 + 到点后不触发；下一项为空时不带「下一项」+ 关闭（0 分钟）不提醒），**185 项全过**；`smoke.js` 全量 **33 组 exit 0**（本轮不改 UI 交互，无需新增组）。

### 8.25 2026-12-30 新增：提到时间就按时间排（单时刻固定）

**背景（用户新想法）**：录入「周三下午3点客户回访」这类写明了「日期 + 时刻」的句子时，应该直接排到周三下午 3 点开始，而不是只当作截止时间后被系统智能挪到别的时段。另提出「每天/每周固定重复」——本轮先做单次固定，重复作为下一步。

**方案**
1. `parser.js` `parseTaskLine`：
   - 把原先只在「明确起止（14点-17点）」才返回的 `startMin` 字段扩展为通用 `fixedStartMin`：
     - 起止范围分支（`useRange` 且 `isExplicitRange`）：`fixedStartMin = rangeTok.startMin`（原逻辑不变）。
     - 单时刻分支（`dayDate && timeMin != null`）：新增 `fixedStartMin = timeMin`。
     - 纯时刻分支（`timeMin != null` 且无日期）：新增 `fixedStartMin = timeMin`。
   - 返回 `startMin: fixedStartMin`（null 表示未写开始时刻）。
2. `app.js`：
   - `tempTaskFromParsed`：与 `confirmParse` 保持一致——`p.startMin != null && p.deadline` 时也写 `task.lock`，让确认卡的**排程预演**与实际确认结果一致（否则预览显示智能安排的时段、确认后却被固定到另一时间）。
   - `confirmParse` 注释更新（明确两种带 startMin 的场景）。
   - `parseCardHTML` 预览：`hasFixedStart` 时文案改为「🔒 → 某天 timeRange · 已按你写的时间固定」，不再显示「系统智能安排」。

**测试与验证**：`run-tests.js` 新增 2 项（「周三下午3点」返回 startMin=900 用于固定；只有时刻无日期也返回 startMin、纯标题返回 null），**187 项全过**；`smoke.js` 全量 **33 组 exit 0**（无需新增组）。

**下一步（未做）**：每天/每周重复固定——任务级 `repeat`（daily/weekly + weekdays），scheduler 在 horizon 内逐日展开、时间轴逐日显示、编辑弹窗可选重复方式并改固定时间；涉及 `placements` 从「一任务一落位」扩展为「一任务多落位」的架构变更，波及渲染/健康检查/提醒/续排/拖拽/总览。（已于 8.26 完成，见下）

### 8.26 2026-12-30 新增：每天 / 每周重复固定（任务级 repeat）

**背景（用户新想法第二步）**：录入带明确时间的任务（如「写周报」「每天 9 点写周报」）时，生成排程要有「固定」选项，可每天 / 每周某天固定下来；提到时间就按时间排。8.25 已完成单次固定，本轮补齐「每天 / 每周重复」。

**方案**
1. `scheduler.js`：
   - 新增 `normalizeRepeat(repeat, nowMs)`：校验 `task.repeat = { freq:'daily'|'weekly', weekdays:[0..6](仅 weekly), startMin, endMin }`，无效返回 null；导出。
   - `schedule()` 预处理时把带有效 `repeat` 的任务单独收集到 `repeatItems`（优先于 `lock`？不——lock 与 repeat 互斥，实际 confirmParse / saveEditTask 只写其一；若同时存在，lock 优先、repeat 忽略，见 `if (lock) … else if (rep)`）。
   - 在 `lockedItems` 处理后、自动排程前，新增「重复任务展开」块：逐日遍历排程窗口，`weekly` 只命中 `weekdays`、`daily` 每天都展开；跳过 `d.skipped`（周末不排程）；今天若开始时刻已过则跳过当天；该时段被固定日程占用（`d.free` 无法容纳）则跳过当天；每次展开都 `subtractRange` 扣除该时段并计入今日额度。展开结果写入 `sch.expansions[taskId]`（数组），同时 `placements[taskId]` = 展开第一条（**主落位**，供提醒/健康检查/续排/拖拽/总览等现有逻辑使用，它们只读 `placements[taskId]` 不受影响）。一条都展开不出时 `unplaced`（capacity）。
   - 返回值新增 `expansions`；`scheduleWithProtection` 里把带 `repeat` 的任务排除出「进行中保护」（repeat 每次重排重新展开，不被旧 placement 锁死）。
2. `app.js`：
   - `buildTimelineModel`：遍历 `sch.placements` 时跳过有 `expansions[id]` 的任务（避免重复 add），再单独遍历 `sch.expansions` 把每一天都 `add` 成 task 行（`repeat` 字段透传给渲染，`locked:true`）。
   - `trowHTML`：task 行新增 repeat 标签（「每天」或「每周一、三…」，复用 `.tag-weekly` 样式）。
   - `confirmParse`：`p.repeat`（`freq:'daily'` 或 `weekly` 且 weekdays 非空）时写 `task.repeat`（startMin/endMin 由 estMin 推），否则写 `task.lock`（单次）。
   - `parseCardHTML`：`hasFixedStart` 时新增「固定方式」chips（仅一次 / 每天 / 每周），选「每周」再出星期多选 chips；`data-action="parse-repeat"` / `parse-repeat-wd`。
   - 编辑弹窗 `editModalHTML`：固定时段区新增「重复方式」下拉（仅这一次 / 每天 / 每周）+ 每周星期多选；`openEditTask` 从 `t.repeat` 初始化 `repeatFreq` / `repeatWeekdays`；`saveEditTask` 按 `repeatFreq` 写 `task.repeat` 或 `task.lock`（并清空另一个）；`onChange` 加 `editRepeatFreq`（change）、`edit-repeat-wd`（action）处理；`editWarnMessages` 对 repeat 只做时段合理性检查（跳过日期相关）。
3. `styles.css`：新增 `.pchip.sm`（小号星期 chip）、`.pchips.wd`、`.edit-field-label`、`.edit-wd-row`、`.edit-field select`。

**关键设计**：`placements` 仍是「一任务一主落位」字典（不破坏现有十余处消费方）；重复任务的多天用独立的 `sch.expansions` 承载，**只有 `buildTimelineModel` 额外消费它来逐日渲染**。重复任务点完成 = 完成整个任务（所有天消失），取消该重复需在编辑弹窗改回「仅这一次」或删除。

**测试与验证**：`run-tests.js` 新增 4 项（每天逐日展开 + 主落位=第一条 + reason 含「每天固定」；每周只命中星期 + reason 含「每周固定」；无效 repeat 回退普通排程；重复任务占用的时段让其他任务避让），**191 项全过**；`smoke.js` 全量 **33 组 exit 0**（本轮不改 UI 交互，无需新增组）。

### 8.27 2026-12-30 修复：日期 + 动作就安排到那天（区分执行日与截止日）

**问题**：录入「明天看电影」时，任务被排到了**今天**（只把「明天」当成了 deadline「明天 23:59」，今天有空档就提前排了）。用户直觉里「明天看电影」是"明天才做"，不是"截止到明天"。

**根因**：`parser.js` 的 `parseTaskLine` 在「只有日期、无具体时刻」分支（`dayDate && timeMin == null`）只把 `dayDate` 转成了 `deadline`（当天 23:59），丢弃了「应安排在那天」的语义；排程引擎看到一个宽松 deadline，就按重要度在今天提前排。

**方案（区分执行日 / 截止日）**：
- **执行日**：只写了日期、无具体时刻、且**没有截止词**（`前/之前/以前/截止/截至/以内/之内/deadline/due/ddl`，注意用 `(?<!提)前` 排除「提前」）→ 返回新字段 `onDate`（目标日期 ISO），任务安排在那天做（只锁日期、不锁时刻）。
- **截止日**：带截止词（「明晚前交周报」「周五前准备答辩」）→ 仍只当 deadline，行为不变。

**改动**：
- `parser.js`：`parseTaskLine` 第 5 步「无时刻」分支判断 `isDeadlineWord`，非截止时 `onDate = dayTok.date.toISOString()`，**且不再设「当天 23:59」的伪 deadline**（`else` 分支才设 `deadline = d2`）；返回新增 `onDate` 字段。**8.27 追加修复**：此前非截止语义下仍无条件 `deadline = d2`，给「今天看电影」这类执行日任务附加了「当天 23:59」伪截止，导致当天排不下时被硬截止拦截成 `unplaced(deadline)` 而非顺延——现已改为「执行日不设 deadline」。
- `scheduler.js`：`tryPlace` 新增 `opts.notBeforeDay`（最早可排 dayIndex，`notBeforeDay >= 0 && day.dayIndex < notBeforeDay` 时 `continue`）；`schedule` 预处理把 `t.onDate`（无 lock/repeat 时）算成 `item.onDateDay`（`dateKey` 还原目标日期，窗口外按边界），传给 `tryPlace`；`reasonFor` 在 `info.onDateDay >= 0` 时优先返回「按你指定的日期安排到 X」（落位 == 目标日）或「指定日期当天排不下，顺延至 X」。
- `app.js`：`confirmParse` 与 `tempTaskFromParsed` 在 `p.startMin` 命中走 lock、否则 `p.onDate` 写 `task.onDate`（两处保持一致，预演才对得上）；`parseCardHTML` 预览 `hasOnDate`（`!hasFixedStart && p.onDate`）时显示「📅 … 按你指定的日期安排（不排到之前）」。
- `parser.js`（代码清理）：`parseSingleTime` 内重复声明 `var before`（一次用于 `isRangeTail`、一次用于截止判断，靠变量提升才不报错）改为 `prevChar` / `before` 两个独立变量，消除隐患。
- `ai.js`（**8.27 追加：AI 路径同样区分执行日/截止日**）：此前大模型解析路径只输出 `deadline`，prompt 规则写死「只提日期 → 当天 23:59」，导致「明天出去看电影」走 AI 时仍被当 deadline 排到今天。现改为：prompt 输出格式增加 `onDate` 字段，规则 5 明确「执行日（只提日期、无时刻、无截止词）→ 填 onDate、deadline 置 null；截止语义或写了时刻 → 填 deadline、onDate 置 null」；新增 `parseOnDateLocal(v,now)`（`YYYY-MM-DD` → 本地当天 00:00 的 ISO，导出）；`normalizeParseResult` 里 `onDate` 优先（有 onDate 时 deadline 强制 null），且 `deadline` 字段恒存在（无值时为 null，保持旧 API 兼容）。

**测试与验证**：`run-tests.js` 共 **199 项全过**（8.26 的 5 项基础上，本轮修正 1 项旧断言「周五无时刻 → deadline 23:59」为新语义「周五无时刻 → onDate」，并新增 4 项回归：parser「今天看电影」onDate 且 deadline 为 null；scheduler 执行日当天排不下顺延到明天而非被伪截止拦截；AI normalizeParseResult 解析 onDate（执行日 vs 截止）+ 两者冲突时 onDate 优先）；`smoke.js` 全量 **33 组 exit 0**；`llm-smoke.js` **40/40**（本轮 prompt 增加 onDate 字段，但 mock 只返回 deadline，行为兼容无需改 llm-smoke）。

**遗留说明**：「明晚前交周报」中的「晚」仍未被时段前缀识别（既有边缘 bug，与本轮无关），该句「明晚」整体没解析出日期，会退化为默认智能安排，暂不处理。

### 8.1 代码地图与数据流（接手先看这里）

| 文件 | 职责 |
|---|---|
| `src/main.cjs` | 主进程：透明置顶无边框窗、四态（展开 / 卡片 / 吸附细条 / 锁定）、屏幕边缘吸附、拖动定位、`Ctrl+Alt+T` 全局召回、失焦收起、JSON 读写 IPC、语音识别 IPC（`voice:status/start/chunk/feed/stop/cancel`，`voice:feed` 为音频文件批量同步识别；`will-quit` 释放识别器）、Windows `setAppUserModelId`（系统通知身份）、冒烟脚本入口（`FLOAT_SMOKE*` 环境变量）、**大模型 IPC（`llm:config:get / llm:config:set / llm:chat / llm:test`，`whenReady` 时 `llm.configure({ userDataDir, projectRoot })`）**、**桌面快捷方式（8.14：`createDesktopShortcut` 用 `shell.writeShortcutLink` 写桌面 `.lnk`，`IS_SMOKE` 时写 userData 临时目录；IPC `app:createShortcut / app:info`）**、**8.15 稳定性：`getStore()`（`data-store` 原子读写，`data:saveSync` 供退出前同步落盘）、`app:quit`、`render-process-gone` 自动重载（5 分钟 >3 次退出）、`did-fail-load / unresponsive` 记日志、`ensureWindowVisible` + `screen` 显示器事件回位、`logError`（`userData/logs/error.log` 限容）、`uncaughtException / unhandledRejection` 只记录、`before-quit` 置 `isQuitting`、`voice:status` 默认 `peekStatus`、传 `{load:true}` 才加载模型**、**8.16 截图识别：`ipcMain.handle('ocr:status' / 'ocr:image')`（`image-ocr.cjs`，base64 > 18MB 返回 `bad-request`）、`will-quit` 调 `imageOcr.release()`**、**8.19 开发模式数据目录：环境变量 `FLOAT_USERDATA`（非冒烟时 `app.setPath('userData', path.resolve(...))`），供 `启动最新版.bat` 与安装版共用真实数据**、**8.20 `win:move` 改 `setBounds` 显式带 `SIZES[winMode]` 固定宽高（修 Windows 150% 缩放下拖动每次 +1px 变大的问题）** |
| `src/image-ocr.cjs` | **离线 OCR（8.16 新增，纯 Node）**：`tesseract.js` 识别 `chi_sim`（`models/ocr/chi_sim.traineddata.gz`，打包经 `extraResources` 到 `resources/ocr`）；导出 `{ LANG, MAX_IMAGE_BYTES, status, recognizeBuffer, recognizeBase64, release }`；惰性 worker、串行队列、45s 超时、空闲 120s 释放、单图 12MB 上限、不落盘；`snapshotLines()` 输出带 `words[].bbox` 的行（最多 240 行）供课表网格归列；worker 打包路径优先 `resources/app.asar.unpacked/node_modules/tesseract.js/src/worker-script/node/index.js` |
| `src/renderer/image-schedule.js` | **截图理解纯函数（8.16 新增，UMD `window.ImageSchedule`）**：`analyze(ocr,{hint,now})`（本地规则：课表网格按词坐标归列 / 列表式 / 单次日程 / 说明优先 / 节次估时 / `cleanTitle`）、`toEvents(items,{now,uid})`（生成固定日程，每周带 `repeat:'weekly', weekdays, date, source:'image'`）、`filterNewItems(existing, items,{now})`（按星期逐天去重）、`describeItem` / `summaryText`、`WEEK_CN / PERIOD_STARTS / keyToDate / dateKey / fmtHM / weekday 工具`；`run-tests.js` `[19]` 覆盖；**8.22 对话栏多截图综合识别：`extractPeriodLegend / legendBrief`（节次时间表）、`hasDateLike / softenClauseBreaks / stripInstructionClauses`（日期与指令过滤 / 单行断句）、`analyzeTextSchedule`（文字说明→条目，`source:'text'`）、`mergeLabeled`（事件级合并去重 + `from` 来源 + 同名时间校正与冲突提醒）、`dropCoveredSingles`、`analyzeMany(sources,opts)`（多图 + 图注 + 说明综合，返回 `{kind,items,notes,warnings,legendUsed,legend,textItems}`）、`summaryText` 支持每周 + 一次性混合；`run-tests.js` `[22]` 覆盖** |
| `src/data-store.cjs` | **本地数据原子存储（8.15 新增，纯 Node）**：`createStore(dir, name?, {maxBytes?})` → `{ file, backup, tmp, save, load, hasBackup }`。`save` = 写 `.tmp` → 主文件可读时备份 `.bak` → `rename` 覆盖主文件，超 8MB / 失败返回 false 且保留旧数据、清理 `.tmp`；`load` = 主文件损坏时回退 `.bak` 并把坏文件隔离为 `*.corrupt-<时间>`（最多 2 份），主文件不存在返回 null（不复活备份）；`run-tests.js` `[16]` 覆盖 |
| `src/window-geom.cjs` | **窗口回位计算（8.15 新增，纯 Node）**：`ensureVisible(bounds, workAreas)` → 仍足够可见（与任一工作区重叠宽 ≥ min(宽,100) 且高 ≥ min(高,60)）返回 null，否则拉回重叠最大（全不重叠回主屏）的工作区并夹紧坐标返回 `{x,y}`；`run-tests.js` `[17]` 覆盖 |
| `src/llm-client.cjs` | **主进程 DeepSeek 客户端（8.11 新增）**：`configure`、`getConfig / getPublicConfig`（掩码，绝不含明文 key）、`setConfig`（写 `userData/llm-config.json`；空 apiKey 保留原 key）、`chat / test`（`POST {baseUrl}/chat/completions`、JSON 模式、超时中止、消息裁剪、`max_tokens` 限制、`truncated` 识别）、`maskKey`、`mapHttpError`（401/402/429/5xx 中文提示） |
| `src/preload.cjs` | `contextBridge` 暴露 `window.api`（getState/saveState/hide/collapse/expand/rail/pin/move/mode 等 + `isSmoke` + `voiceStatus/voiceStart/voiceChunk/voiceFeed/voiceStop/voiceCancel/onVoiceResult` + **`llmGetConfig/llmSaveConfig/llmChat/llmTest`** + **`createDesktopShortcut/getAppInfo`（8.14）** + **`saveDataSync(data)`（`sendSync`，退出/关闭前同步落盘）、`quit()`、`voiceStatus(opts)`（8.15：默认轻量探测，`{load:true}` 才加载模型）**、**`ocrStatus()` / `ocrImage(dataUrl)`（8.16 截图 OCR）**） |
| `src/voice-recognizer.cjs` | 主进程离线语音识别（Vosk + `vosk-koffi`）：模型路径解析 + 自动复制到纯 ASCII 目录；`init/pushChunk/stopSession/cancel/dispose`；16k PCM16 小端、每块 ≥100ms；`acceptWaveform` 返回 partial/final。**8.14 打包兼容：`RES_MODEL_DIR = process.resourcesPath/models/vosk-model-small-cn-0.22` 加入候选与源目录；`unpackedVoskDir()` 在打包后从 `resources/app.asar.unpacked/node_modules/vosk-koffi` require 并把 `bin-win32-x64` 加入 `PATH`（否则 `libvosk.dll` 加载失败）**；**8.15：`peekStatus()` 轻量探测（只看模型文件，不加载不复制，返回 `deferred:true / loaded:false`）；`startSession` 才 `init` 加载模型；`stopSession / cancelSession` 后按 `IDLE_RELEASE_MS`（默认 120000，可用 `FLOAT_VOSK_IDLE_MS` 调整，最小 1000ms，`unref()` 不阻塞退出）自动释放模型并在下次自动重载；`release()` 同时清空闲计时器** |
| `src/renderer/scheduler.js` | **纯函数**排程引擎：`schedule` / `scheduleWithProtection` / `diffSchedules` / `buildDays`；含 `skipWeekends` 周末不排程、`task.lock` 手动固定时段（`normalizeLock`，优先于 AI 排程与进行中保护）、**今日可投入上限 `settings.todayBudget`（8.13：仅当 `date === 今天` 生效，固定/进行中任务计入额度但不被拦截，自动任务先到先得超出顺延 `skipToday`，`todayBudgetOffsetMin` 传入进行中任务今日已占分钟，reason 追加「今日可投入 X 已排满，顺延至…」）**；**8.16 每周重复日程：`weekdayOfKey(key)`、`unitOccursOn(u, key)`（`repeat:'weekly'` 且 `key >= date`、命中 `weekdays`、不超 `until`）、`unitsOnDay(units, key)`；`buildDays` 每天扣占用按 `unitOccursOn` 过滤**；**8.17 未完成续排：`remainingOf(task)`（`estMin - doneMin`，至少 5 分钟；`schedule` 任务占用改用它）、`normalizeDayExtras(list)`（校验某天额外可用时段 `{date,startMin,endMin}`，时长 ≥5 分钟、不越界）、`mergeIntervals(list)`；`normalizeSettings` 归一化 `dayExtras`，`buildDays` 把当天 extras 并入基础可用时段后再扣固定日程 / 空出时段（今天从 `ceil5(now)` 起）**；**8.26 任务级重复：`normalizeRepeat(repeat, nowMs)`（校验 `task.repeat = {freq:'daily'|'weekly', weekdays, startMin, endMin}`）、`schedule` 里 `repeatItems` 在排程窗口逐日展开（weekly 命中星期 / daily 每天、跳过周末与今天已过时刻、时段被占则跳过当天），展开写入 `sch.expansions[taskId]`，`placements[taskId]` = 展开第一条（主落位，其余消费方只读它不受影响）；`scheduleWithProtection` 把带 repeat 任务排除出「进行中保护」**；**8.27 只锁日期：`task.onDate`（目标日期，只锁日期不锁时刻），`schedule` 预处理把 `t.onDate`（无 lock/repeat 时）算成 `item.onDateDay`，`tryPlace` 新增 `opts.notBeforeDay`（早于该 dayIndex 的日期不排），`reasonFor` 对 onDate 任务返回「按你指定的日期安排到 X / 指定日期当天排不下顺延至 X」**；无 DOM 依赖，可在 Node 直测 |
| `src/renderer/parser.js` | **纯函数**输入解析：任务行（标题 / 时长 / 重要度 / 截止）+ 日期词 / 时段范围 / 单个时刻工具（范围优先于单时刻）；日期词含 今天/明天/后天/周X/下周X/本周X（`WEEKDAY_RE`，周一为周首）与绝对日期 `M月D日`、`YYYY-MM-DD`（已过则次年）；供 chat 复用；**8.25 `startMin`（返回字段）改为通用 `fixedStartMin`：起止范围（14点-17点）与单时刻（周三下午3点）/纯时刻都返回开始分钟，供 confirmParse / tempTaskFromParsed 写 `task.lock` 固定开始时间**；**8.27 `onDate`（返回字段）：只写了日期、无具体时刻、且无「前/截止/之前」等截止词时（`isDeadlineWord`，用 `(?<!提)前` 排除「提前」），返回目标日期（执行日，只锁日期不锁时刻），供 confirmParse / tempTaskFromParsed 写 `task.onDate`；带截止词时仍只当 deadline** |
| `src/renderer/ai.js` | **纯函数大模型适配层（8.11 新增，UMD）**：`extractJson`、`parseDeadlineLocal`、`looseImportance`、`dateTable`；`parseRequest / normalizeParseResult`（录入 → 待办 JSON）、`chatRequest / normalizeChatResult`（对话 → `commands(≤4)` 或 `reply`，系统提示带日期表 / 任务清单 / 排期 / 日程 / 空出与专注时段 / `pendingAsk`）、`polishRequest / normalizePolishResult`（语音核对文本整理）；**8.16 截图理解：`buildImageScheduleMessages / imageScheduleRequest / normalizeImageScheduleResult`（`task:'image_parse'`，`weekly|single|none`；weekdays 7→0、date 换算、无 kind 且无 items 按格式异常）**；**8.17 对话上下文任务行带完成进度（`doneMin > 0` 时写「已完成 X 分钟，剩余 Y 分钟（原计划 Z 分钟）」）**；负责提示词与返回校验，不做排程；**8.22 多截图理解：`buildMultiImageMessages(images,hint,ctx)`（【图N】编号 + 图注 + 整体说明 + 可混合每周/一次性 + 说明优先 + 指令句不当条目）、`multiImageScheduleRequest(images,hint,ctx)`（`task:'image_parse'`，`maxTokens:2400 / timeoutMs:45000`）、`normalizeImageScheduleResult` 改为逐项判型（`kind` 由 `items.some(repeat)` 决定、字段冲突以字段为准，可混合）、`normalizeDateLocal` 增加 `M/D`** |
| `src/renderer/health.js` | **纯函数**排程风险检查：`analyze(schedule, tasks, settings, events, blocks, nowMs)`（未排入 deadline/capacity、超期、固定/排入时段晚于截止、与固定日程/空出时段冲突、占用午休、非工作时段、任务重叠、当天过满、**今日可投入超额 `today-budget`（8.13，仅手动固定/进行中任务致今日总时长超过 `todayBudget.maxMin` 时提醒）**）/ `newIssues(before, after)`；**8.16 按 `p.dayKey` 用 `Scheduler.unitsOnDay` 过滤每周重复日程 / 空出时段（`isBlock` 判定区分）**；**8.17 额外可用时段：`coveredByExtras(extras, dayKey, s, e)`——安排被当天 `dayExtras` 完整覆盖时豁免 `outside-hours / lunch`；unplaced 文案按 `Scheduler.remainingOf(t)` 显示剩余时长**；被 `chat.js` 与 `app.js`（时间轴风险面板、延后预览、编辑弹窗提醒、拖拽预览）复用 |
| `src/renderer/unfinished.js` | **未完成续排纯逻辑（8.17 新增，UMD `window.Unfinished`，依赖 `scheduler.js` 与 `health.js`）**：`progressPatch(task, remainingMin)`（剩余分钟 ↔ `doneMin`，至少留 5 分钟）、`previewSmart(opts)`（智能安排预览：`ok / status:'ok'|'deadline'|'capacity'|'late'|'overdue' / placement / gap:{freeMin,maxGapMin} / suggestions / relax / message / headline`；`deadline`、`capacity` 时 `buildSuggestions` 给某天多出时间方案：午休也排 / 提前到 HH:MM 开始 / 延后下班到 HH:MM，仅保留截止前能排完的，按预计完成时间取前 4）、`previewManual(opts)`（固定到指定时间预览；结束晚于截止 → `ok:false + canRelax + relaxIso + relaxLabel`；早于当前 / 超 24:00 报错；成功时复用 `Health.analyze` 输出该任务自身及新增风险 `warnings`）、`parseStart`、`dayLabelOf`、`deadlineLabel`、`fmtPlacement`、`stripTaskSchedule`；`run-tests.js` `[20]` 覆盖 |
| `src/renderer/overview.js` | **整体行程总览纯逻辑（8.21 新增，UMD `window.Overview`，依赖 `scheduler.js` 与 `health.js`）**：`build({schedule, tasks, events, blocks, dayExtras, settings, nowMs})` → `{ days, unplaced, stats, bar, hours, beyond, todayKey, weekStartKey }`；`days[] = { key, dow, dowLabel, short, rel, heading, isToday, isWeekend, skipped, weekStartKey, weekEndKey, rows(task/event/focus/block/extra), taskCount, sumMin, isEmpty, risks, riskLevel }`；`stats = { totalTasks, activeTasks, doneTasks, remainMin, plannedCount, unplacedCount, riskTotal, riskDanger, riskWarn, dayCount, rangeStart, rangeEnd }`；`unplaced[] = { taskId, title, reason, estMin(remainingOf), level, message }`；`bar = { start, end }` 取工作时段并扩展覆盖所有安排（30 分钟取整、至少 60 分钟）；展示范围至少 7 天、可延伸到最远安排且最多 21 天（`HARD_DAYS`），超出进 `beyond = { count, lastKey }`；每周日程按 `Scheduler.unitOccursOn` 展开；风险按天归属并按任务去重；`weekStartKeyOf(key)` 周一为周首；`run-tests.js` `[21]` 覆盖 |
| `src/renderer/drag.js` | **纯函数拖拽改期时间映射（8.12 新增，UMD，`window.DragReschedule`）**：`STEP=15`、`PX_PER_HOUR=48`、`snapMin(min, step)`、`resolveTarget({pointerY, dayTop, rows, workStart, duration, step, pxPerHour})`（命中行上半→行起点/下半→行终点、行间插值、仅相邻行按像素推算、空日期从工作开始时间换算、吸附 15 分钟、结束不超过 24:00） |
| `src/renderer/chat.js` | **纯函数**对话引擎：`buildPlan(message, state, now)` → `{intent, reply, plan?, ask?}`；七类意图 + 多轮澄清；不改外部 state，只返回 `plan.state`；`makePlan(..., now, prev)` 附带 `plan.risks / plan.risk / reply` 新风险提醒；**`composeCommands(commands, state, now)` 把大模型给出的多条指令顺序应用到累积状态并合并成一个方案**；**`eventTitle` 抽取自定义事项标题**（`EVENT_WORDS` 中 体检/复诊/手术 优先于 医院）；**8.16 每周日程：`handleCancel` 取消多天每周日程只去掉目标星期（唯一星期整条移除，reply 说明保留的星期）、`answerQuery` 用 `unitsOnDay` 并标 `（每周）`；`addScheduleItems(state, items, meta, now)` 生成待确认方案（`plan.addedEvents` 含 `{title,repeat,weekdays,date,startMin,endMin}`，去重跳过给 `skipped`）并导出**；**8.22 `meta.origin`（如「2 张截图和文字说明」）→ 首行「已从 … 识别出 N 个每周固定时段、M 项一次性日程」、全重复时「从 … 识别到的日程已经在固定日程里了」，`plan.addedEvents` 每项带 `from`（来源标签）** |
| `src/renderer/reminders.js` | **纯函数**到点提醒与专注计时：`collect(nowMs, ctx)`（任务/日程到点、截止前 N 分钟、到截止时刻；key 去重）/ `pruneFired` / `focusElapsedMs` / `focusRemainingMs` / `normalizeFocus`；**8.16 固定日程到点提醒支持 `repeat:'weekly'`（按当天是否命中 `weekdays`、不早于 `date`、不超 `until`；key 含当天或 `ev.date`，每天各提醒一次，正文前缀「每周固定 ·」）**；**8.24 开始前提前提醒：`remindStartLeadMin`（默认 5，`DEFAULT_START_LEAD_MIN`）、`collect` 预构建 `nextByTask`（下一项）、`nextTail`（「下一项 X 点开始，还有约 N」）、`task-start-lead` / `event-start-lead`（进入开始前 N 分钟触发一次，标题「即将开始」）、到点提醒正文追加 `nextTail`** |
| `src/renderer/voice.js` | **纯函数**语音文本纠错：`normalize(raw)` = 清口头禅（保留数字间小数点）→ 词间空格缝合（`GLUE_WORDS`）→ 日期词 → 时长 → 时刻 → 清空格；对已整理文本幂等 |
| `src/renderer/voice-ui.js` | 渲染层录音控制 `VoiceCtl`（UMD）：`start/stop/cancel`、`_getMic`（错误分类 NotFound/NotAllowed/NotReadable）、`_toPcm16` 线性重采样、`_flushChunks` 按 100ms 拷贝分块、partial/final 回调；**静音端点自动结束**：`autoStopSilenceMs` + `_vad()` + 纯函数 `VoiceCtl.vadStep`（`autostop` 事件）；离线引擎不可用时回退 `webkitSpeechRecognition`（音频文件识别也复用其文本累积与回调） |
| `src/renderer/app.js` | 渲染层：全局 `state`、时间轴模型/渲染（**截止标签 `.ddl-chip`、统一风险面板与「编辑/延后」操作、今日分组 meta 显示 `今日上限 X`**）、解析确认（toast 带风险提示；**`handleGenerate` 优先走大模型，解析卡标注「AI 大模型解析 / 本地规则解析」**；**8.13 确认卡：`parsePreview / parsePreviewSettings / tempTaskFromParsed` 内存预演排程与风险、`parseCardHTML` 渲染「今天最多做多久」预算 chips、每项快捷时长 chips（`DUR_PRESETS`）、按重要度的完成时间引导（高优：截止快捷 / 采用系统建议完成时间 `suggestDeadline` / 清除；中低优：只读截止 + 智能安排提示）、逐项预演文案与汇总；`confirmParse` 写入 `settings.todayBudget = { date: 今天, maxMin }` 并提示高优未设完成时间项数**）、对话消息与方案卡（含输入栏语音按钮、**截止标注、风险提醒区块**；**`sendChat` 优先走大模型、`正在思考…` 占位、`.msg-src` 来源标签、`ruleChatState / commitChatResult`**）、设置（含默认重要度、提醒与专注、**「AI 大模型（DeepSeek）」卡：`llmCardStatusText / saveLlmSettings / testLlmConnection / refreshLlmConfig`**、**8.13「今天最多做多久」chips（`set-today-budget`，写 `settings.todayBudget`）**、**8.14 设置页「窗口与召回」卡「创建桌面快捷方式」按钮（`data-action="create-shortcut"` → `api.createDesktopShortcut()` + toast）**、**8.15 稳定性：`saveNowSync` + `beforeunload` 同步落盘、`trimMessages`（消息上限 300 条）、`quit-app` 退出按钮（先 `saveData` 再 `api.quit()`）、全局 `error` / `unhandledrejection` 只 `console.error`、`window.__stability()` 钩子**）、任务编辑弹窗（`openEditTask/saveEditTask/deleteEditTask` + **`editWarnMessages/updateEditWarn` 即时提醒**）、**手动延后弹窗**（`openDelayModal/delayPreview/defaultDelayStart/nextReasonableStart/confirmDelay/unlockDelayTask/shiftDelayStart/setDelayTomorrow/renderDelayModal`）、**时间轴拖拽改期**（`captureDragGeometry/findDayGeometry/updateDragPreview/dragCleanup/cancelDrag/applyDragLock/finishDrag/onDragPointerMove/onDragPointerDown/bindDragReschedule`，行渲染 `task-drag` 把手与 `data-start-min/end-min`，`Esc` 取消，调试钩子 `__dragState / __dragPreview`）、**到点提醒**（`notifyUser / runReminderCheck`，每 10 秒检查）、**专注计时**（`startFocus / focusViewHTML / updateFocusTick / toggleFocusPause / completeFocusTask / exitFocus / finishFocusTimeUp`，**8.15 起 `syncFocusTicker` 按需启停 1 秒定时器（仅专注中且未暂停时运行，保存与初始化同步）**）、卡片/吸附条、**语音浮层与音频导入**（`openVoiceOverlayAndStart / focusVoicePanel / stopVoiceRecording / enterVoiceReview / refreshVoiceReviewState / confirmVoiceReview / rerecordVoice / restoreVoiceBaseline / applyVoiceText / cancelVoice / checkVoice / startVoiceFromFile / voicePickFile / resampleToPcm16k / decodeAudioArrayBuffer` + `autostop` 回调 + **`polishVoiceText` AI 整理**）、**大模型调用**（`callLLM / isQuietAiError / aiConfigured / aiEnabledForUse / parseAiCtx / chatAiCtx`，失败回退本地规则）、拖入文件监听、事件绑定；**8.16 截图识别：`prepareImageFile / ocrImageData / analyzeImageText`（本地规则 + 可选大模型，失败回退）、`editableImageItems / applyImageResult / imagePreview`（影响预演：`filterNewItems → toEvents → scheduleWithProtection → Health.newIssues`）、`imageCardHTML / imageHeadlineHTML`（复核确认卡：改标题 / 改时间 / 切每周↔仅一次 / 勾选 / 移除 / 手改 OCR 与说明重新识别 / 预演 / 确认）、`pickImageFor / toggleImageKind / removeImageItem / cancelImage / confirmImage / startImageFromFile / linesForEditedOcr / imageReparse`；对话附件：`attachChatImage / clearChatAttach / sendChatWithImage`（`commitChatResult` 存 `addedEvents`，`planCardHTML` 渲染固定日程明细与「现有任务时段不变」）、对话消息带图 `.msg-img`、输入栏附件条 `.chat-attach`；`buildTimelineModel` 按 `unitOccursOn` 7 天窗口展开 weekly 行（`.trow.event.weekly` + `tag-weekly`）、`slotDelHTML / removeSlot` 支持每周日程；`drop` 处理优先识别截图（对话页作附件、其它页起确认卡）；调试钩子 `__image*`**、**8.17 未完成续排：`unfinishedPresetList / unfinishedModalHTML / renderUnfinishedModal / unfinishedAskBannerHTML / unfinishedOpts / unfinishedPreview / openUnfinishedDialog / closeUnfinishedDialog / setUnfinishedRemaining / setUnfinishedMode / setUnfinishedManualStart / toggleUnfinishedSuggestion / applyUnfinishedRelax / clearUnfinishedPending / confirmUnfinished / markTaskDone / ignoreUnfinishedAsk / checkUnfinishedSlots / scheduleWithoutTask`（弹窗 `#unfinishedModal`、主界面 `.card.unf-ask` 卡片、10 秒轮询 + 启动检查、`reminderLog['unfinished:'+id+':'+end]` 去重）；时间轴 `extra` 行（延长可用）+ 任务行 `.prog-chip`（剩 X，点开续排）+ `slotDelHTML / removeSlot` 支持 `kind:'extra'`；设置页 `remindUnfinished` 开关；编辑弹窗「没做完？续排」（`edit-unfinished`）；`startFocus / delayDurationOf / renderCard` 等时长口径改用 `Scheduler.remainingOf`；`loadDemo / clearData` / `__seedForTest` 重置弹窗与 `dayExtras`；调试钩子 `__unfinished* / __checkUnfinished / __seedForTest`**、**8.18 `cardTopHTML` 状态标签改可点按钮（进行中/空闲→`card-expand`，下一项→`card-open-next`）、`case 'card-open-next'`（切回排程页 → 展开 → 定位）、`locateTaskRow`（滚动到可视区并加 `.flash` 1.9 秒）**、**8.21 整体行程总览：`overviewModel / overviewDayOpen / overviewBarHTML / ovRowHTML / overviewHTML / gotoOverviewDay`，`state.ui.ovOpen / ovOpenAll`，`onClick` 的 `overview-toggle / overview-all / goto-day`，`__overviewState` 钩子；`__seedForTest / loadDemo / clearData` 重置 `ovOpen / ovOpenAll`** |
| `src/renderer/index.html` / `styles.css` | 页面骨架（`#voiceOverlay` 含 `live`/`review` 两态、`#voicePanel`（可聚焦）、`#voiceEdit`、**`#voicePolishBtn`**、`#voiceFileInput`、`#dropHint`、`#editModal`、`#delayModal`、**`#dragGhost`**；脚本顺序 scheduler→parser→health→**unfinished**→**ai**→**drag**→chat→reminders→voice→voice-ui→app）与轻盈通透毛玻璃样式（含专注卡片 `.focus-row / .focus-clock / .fbtn`、设置页 `.set-select`、任务行 `.task-focus / .task-delay / .ddl-chip`、风险面板 `.overload / .risk-act`、方案风险 `.plan-risks`、延后弹窗 `.delay-*`、编辑提醒 `.edit-warn`、**大模型 UI：`.pill-ai / .msg-src / .msg-src-pill(.rule) / .bubble.thinking / .thinking-dots / .btn-primary.busy / .ai-status(.ok/.warn) / .ai-form / .ai-field / .ai-test(.ok/.err) / .voice-link.ai`**、**拖拽改期：`.task-drag / .trow.draggable-task .trow-time / .trow.dragging / .drag-slot(.warn/.danger/.invalid) / .drag-ghost / body.is-dragging-task`**、**8.13 确认卡：`.pd-label / .pchips / .pchip(.on/.ro/.suggest) / .parse-budget / .parse-meta / .parse-imp-hint / .parse-durs / .parse-ddl / .pd-link / .parse-prev(.ok/.bad) / .parse-summary(.bad)`**、**8.16 截图识别：`#imageFileInput`、`<script src="image-schedule.js">`、`.img-card / .img-top / .img-thumb / .img-summary / .img-headline / .img-busy / .img-privacy / .img-error / .img-note(.warn) / .img-item(.off) / .img-check / .img-title / .img-est(.bad) / .img-time / .img-ocr-wrap / .img-ocr / .img-hint / .img-ocr-tip / .img-prev(.ok/.bad) / .img-prev-row / .img-prev-risk(.danger)`、`.trow.event.weekly / .tag-weekly`、`.chat-img-pick / .chat-attach(-thumb/-info/-del) / .msg.user .msg-img`**、**8.22 对话多图：`.chat-attach`（纵向多行）/ `.chat-attach-item / .chat-attach-thumb-wrap / .chat-attach-idx / .chat-attach-cap / .chat-attach-foot / .chat-attach-clear / .msg-imgs(.one) / .chg-src`**、**8.17 未完成续排：`#unfinishedModal`、`<script src="unfinished.js">`（health.js 之后）、`.trow.extra / .tag-extra / .prog-chip / .unf-ask(-head/-dot/-body/-task/-meta/-desc/-actions/-more) / .unf-panel / .unf-sec(-title) / .unf-chips / .pchip.unf-chip(.on) / .unf-custom / .unf-modes / .unf-mode(.on) / .unf-pending(-row) / .unf-link / .unf-prev(.ok/.bad) / .unf-askq / .unf-sugs / .unf-sug / .unf-note / .unf-relaxrow / .unf-relaxhint / .unf-panel .delay-quick`**、**8.18 录入区不重叠：`.input-row`（可换行 + `gap:6px 8px`）/ `.seg-group / .seg / .seg-label`（不收缩、26px 高）/ `.input-actions`（`flex:1 1 auto; justify-content:flex-end; flex-wrap:wrap` + 紧凑内边距）；卡片状态按钮 `button.card-state`（可点、hover/active）/ `.trow.flash / @keyframes rowFlash`**、**8.21 总览：底栏新增标签 `data-tab="overview"`、`<script src="overview.js">`（health.js 之后）、`.view-overview / .ov-sum / .ov-pending / .ov-kpis / .ov-kpi(.bad) / .ov-sum-sub / .ov-risk(.ok/.warn/.danger) / .ov-unplaced(-head) / .ov-unp(.danger) / .ov-head / .ov-link / .ov-week(-head) / .ov-day(.is-today/.is-empty/.risk-danger) / .ov-day-head / .ov-date / .ov-bar / .ov-band(.work/.lunch) / .ov-blk(.task.high/.medium/.low/.over/.event/.focus/.block/.extra) / .ov-meta / .ov-flag(.danger) / .ov-chev(.on) / .ov-day-body / .ov-none / .ov-row(.task/.deep/.regular/.frag/.urgent/.event/.block/.focus/.extra) / .ov-row-time / .ov-dot / .ov-row-title / .ov-tag(.warn/.danger/.ddl/.over/.prog) / .ov-day-risk(.danger) / .ov-goto / .ov-beyond / .day-head.flash / @keyframes dayFlash`**） |
| `test/run-tests.js` | **196** 项纯逻辑测试（分组：[1] 输入解析、[2] 排程引擎、[3] AI 对话改排程、[4] 对话增强、[5] 周末不排程、[6] 语音文本纠错（含小数保留/幂等）、[7] 手动固定时段、[8] 到点提醒与专注计时、[9] 语音静音端点 VAD、[10] 截止日期与排程风险检查、[11] 临时有事 / 手动延后风险提醒、**[12] 大模型适配（提示词 / 返回校验 / 多指令合并）10 项、[13] 大模型配置与密钥安全（主进程 llm-client）1 项、[14] 拖拽改期时间映射（吸附 / 命中行 / 插值 / 空日期 / 24:00 钳制）5 项、[15] 今日可投入上限 todayBudget（预算 60 高优占今天·中低顺延 / 预算 30 小于任务时长顺延 / 固定时段计入但不拦截 / 隔天自动失效 / 进行中任务计入额度 / 预算致截止来不及 unplaced / health today-budget 提醒且有上限才提醒）7 项、**[16] 数据持久化与崩溃恢复 data-store 6 项（保存读回无 `.tmp` / 备份 + 损坏回退与隔离 / 损坏无备份返回 null / 删除不复活备份 / 超限拒绝保存 / 非对象 JSON 无效）、[17] 多屏窗口回位 window-geom 4 项（正常不调整 / 副屏拔掉回主屏 / 负坐标与超底拉回 / 只露一小部分拉回且细条不误拉）、[18] 语音模型按需加载 2 项（`peekStatus` 不加载不常驻 / 未加载时 stop·cancel·release 安全）、[19] 截图识别与每周固定日程 18 项（`weekdayOfKey / unitOccursOn` 起始日与 until、排程空档只扣当天生效的每周时段、排程不重叠、列表式 / 网格归列含「周 三」拆片 / 节次标签碎片 / 单次日程 / 强制单次 / none 提示、`toEvents`、`filterNewItems` 逐天去重、`describeItem / summaryText`、`Chat.addScheduleItems` 方案含 `addedEvents`、重复跳过、取消每周某天、查询 `（每周）`、AI 请求与归一化含格式异常、提醒每周命中当天去重）**、**[20] 未完成续排 11 项（剩余时长 `remainingOf / doneMin` 只排剩余分钟、`dayExtras` 延长下班可排入与 `normalizeDayExtras` 过滤、额外时段豁免 `outside-hours / lunch`、`progressPatch` 进度换算、智能可排、截止前排不下先告知并给提前开始方案可放宽、容量不足给延后下班、截止已过可放宽、自选晚于截止硬拦截与放宽 / 早于当前 / 超 24:00、自选休息与冲突提醒且被额外时段覆盖后不提示非工作时段、风险文案按剩余时长）**、**[21] 整体行程总览 7 项（按天分组任务/日程/空出/延长/每周、未排入 deadline 与 capacity、风险归属当天与任务行 + 完成进度按剩余时长、展示范围延伸到更远且最多 21 天、只有每周日程也能展示与空数据、周末不排程标记、迷你时间条范围与周一起始）**、**[22] 对话栏多截图 + 图注 + 文字补充综合识别 14 项（`extractPeriodLegend` 两种写法与倒装、`analyzeTextSchedule` 日期/星期分流与指令不误判与句首判断词清理、`analyzeMany` 多图合并去重与 `from` 来源、同名时间以说明校正并写 note、多星期只校正一天拆分、两来源明确时间不一致冲突提醒、混合 `summaryText`、单行说明断句、`dropCoveredSingles`、`similarTitle`、`AI.multiImageScheduleRequest` 结构、`normalizeImageScheduleResult` 混合与逐项判型与 M/D 日期、`Chat.addScheduleItems` 带 origin/from）**、**[26] 日期+动作安排到那天 5 项（「明天看电影」返回 onDate /「明天前交周报」不返回 /「后天」返回 /「提前」不误判 / 写明了时刻起止不返回 onDate / onDate 不排到今天 + reason 含「按你指定的日期安排」/ 无 onDate 不误伤 / 指定日期排不下顺延到之后）**） |
| `test/smoke.js` | Electron 界面冒烟：**33** 组流程 a–z + aa / ab / ac / ad / ae / af / ag（含 k 周末开关、l 语音卡检测、m 无麦克风提示、n 默认重要度、o 任务编辑弹窗/固定时段/删除、p 对话语音按钮、q 音频导入入口/非音频拖入提示、r 提醒与专注设置 + 到点/截止提醒触发与去重、s 专注计时（开始/暂停/继续/结束/完成）、**t 截止标签/风险面板/手动延后提醒与落盘/AI 方案风险卡**、**u 拖拽改期（把手 / 实时预览 / 无风险直接落盘 / 有风险确认弹窗并落盘 / Esc 取消）**、**v 8.13 确认卡时长与完成时间引导（预算 chips / 逐项快捷时长 / 高优建议完成时间采用 / 三类提示与汇总 / 确认写入 todayBudget 与今日上限 meta / 设置页清除上限 / 高优不设时间直接确认的 toast 提示）**、**w 8.14 创建桌面快捷方式（设置页按钮与说明 / 点击 toast / `api.createDesktopShortcut()` 返回 ok 与临时目录 `.lnk` 路径 / `getAppInfo().packaged`）**、**x 8.15 稳定性与资源占用（退出应用按钮与「不会写入开机自启」说明 / `saveDataSync` 同步落盘往返 / `voiceStatus()` 返回 `deferred:true, loaded:false` / 无专注时 `focusTicker:false` / 开始专注变 `true`、结束专注变 `false`）**、**y 8.16 截图识别（canvas 课表 → 真实离线 OCR → 复核确认卡 4 项与预演 / 切仅一次再切回每周 / 取消勾选 / 确认落盘 3 条 weekly `source:'image'` / 时间轴 `weekly` 行与标签与移除 title）、z 8.16 对话带图（拖入截图成附件 → 填说明发送 → 方案卡日程明细 + 任务改动行 → 应用落盘 2 条 weekly → 撤销回滚）**、**aa 8.17 未完成续排（`__seedForTest` + `__checkUnfinished(未来时间)` 触发「完成了吗」卡片 → 打开弹窗 → 进度 chip「做了一半」→ 确认落盘 `doneMin=30` / 行 30 分钟 / 「剩 30 分钟」角标 / toast；自选模式选晚于截止的时间 → 拦截禁用 + 放宽按钮 → 放宽后确认落盘截止与 `lock` / 固定标签；卡片「已完成」/「先忽略」；设置页 `remindUnfinished` 开关落盘）、ab 8.17 截止前按空档排不下（今天全天 + 次日 09:00–12:00 固定日程占满，任务 60 分钟截止次日 09:30）→ 先显示原因与空档 / 1 个「提前到 08:00」方案 / 放宽按钮 / 确认禁用 → 点方案变截止前 08:00–09:00 → 确认写 `dayExtras`（`source:'unfinished'`）+ 任务行 480–540 + `.trow.extra`「延长可用」→ 点 × 移除恢复 → 再走放宽截止 13:00–14:00 确认更新截止与落位**、**ac 8.18 录入区排版（3 个重要程度 + 5 个按钮两两不重叠 / 全在卡片内 / 点击命中各自控件 / 默认同一行）与悬浮卡片「下一项」按钮（`BUTTON` + `card-open-next` → 点击后展开、切到排程页、定位并 `.flash` 高亮任务行）**、**ad 8.20 拖动窗口尺寸稳定（标题栏按下 → 4 次移动 → 抬起：每步宽高一致 480×780、不随移动次数增长、窗口跟手（±3px）、未误吸附）**、**ae 8.21 整体行程总览（4 个标签 / 7 天按周分组 / 迷你时间条 / 今天默认展开 / 未排入与风险 / 点明天展开出现 task·block·extra 且不溢出 / 点任务打开编辑取消 / 全部展开与收起 / 跳到排程对应天并 flash 高亮 / 回总览）**）**，截图写系统临时目录；启动参数带 `--no-sandbox --disable-gpu --in-process-gpu`；**af 8.22 对话栏多截图（`__imageFromBase64` 连发两张课表图 + 各写图注 → 校验图注回填与「图1/图2」角标 → 移除再重加 → 输入「作息时间表 + 校正时间」发送 → 等方案卡 → 校验来源标签 图1+说明 / 图1 / 图2 与换算后的时间（高数 495–590、大英 480–580、线代 840–940）与「已从 2 张截图和文字说明 识别出」→ 应用写 3 条 weekly → 撤销清空 → 清空附件）**，支持 `SMOKE_ONLY=aa,ab,ac,ad,ae,af` 只跑指定组 |
| `test/voice-e2e.js` | 语音端到端：SAPI TTS → 重采样 → `voice-recognizer` → `Voice.normalize` → `Chat.buildPlan`（无中文 TTS 则 SKIP） |
| `test/voice-mock-smoke.js` | 模拟麦克风语音冒烟：假 `getUserMedia` + `FakeAC` 驱动真实界面点击 → 浮层实时字幕 → 核对态（修改/还原/重新录音）→ 确认后对话方案；断言 `MOCK_OK`（同样带 Electron 兼容启动参数） |
| `test/voice-file-smoke.js` | 音频文件导入冒烟：TTS 样例 WAV → `DataTransfer + DragEvent` 拖入窗口 → 实时识别 → 核对态（修改/还原/确认）→ 解析确认卡；断言 `FILE_OK`（同样带兼容启动参数；无中文 TTS 则 SKIP） |
| `test/voice-autostop-smoke.js` | 静音端点自动结束冒烟：假麦克风播完语音后持续喂静音块 → 不点「完成」，约 3 秒自动进入可修改核对态（`AUTOSTOP_OK`；同样依赖样例 WAV） |
| `test/voice-review-smoke.js` | 核对态健壮性冒烟：假麦克风 + 静音 PCM（无需 TTS）验证：开始录音后焦点到浮层、Enter 结束录音、手输后被标「已手动修改」、重录失败保留内容、文本框内 `Ctrl+Enter` 确认生成解析卡、损坏音频留在核对态可重选（`REVIEW_OK`；同样带兼容启动参数） |
| `test/llm-smoke.js` | **大模型全链路冒烟（8.11 新增，不联网）**：用 `window.__llmMock` 注入假模型响应驱动真实界面，**40** 项检查（设置卡 / 掩码、检测连接、解析忙碌与回退、对话多指令 / 纯回复 / 回退 / 多轮追问、关闭开关不调用、语音 AI 整理成功与失败保留原文、**第 8 段截图识别：`task:'image_parse'` 模拟（`window.__imgMode`）→ `source:'llm'` 与「AI 识别截图」、改说明后重新识别按说明变 single、模型判无日程保留本地结果、请求失败与格式异常回退本地规则、"本地识别截图"**、**第 9 段对话栏多图（`__imgMode='multi'` → `【图1】【图2】+ 图注 + 整体说明` 请求 / 混合 weekly+single 方案与 `.chg-src` 来源 / 应用落盘校验 startMin·endMin / 撤销 / 请求失败回退本地规则多图综合）**），输出 `LLM_SMOKE_OK`（同样带兼容启动参数）；8.18 起语音整理段启动后改为等 `#voicePanel` 获得焦点再按 Enter（去除固定 700ms 造成的偶发失败） |
| `test/llm-live.js` | **真实联网自检（8.11 新增，可选）**：经 `window.api.llmGetConfig / llmTest / llmChat` 直连 DeepSeek，输出 `LIVE_CFG / LIVE_TEST / LIVE_CHAT` → `LLM_LIVE_OK`；耗时取决于网络，不纳入默认回归 |
| `README.md` | 面向使用者的功能说明、启动方式、模型说明、限制与 V2 方向 |
| `package.json` / `build/icon.*` / `scripts/make-icon.js` | **打包与图标（8.14）**：`package.json` 的 `build` 字段（electron-builder NSIS 配置、`files` 只含 `src/**/*` 与 `package.json`、`extraResources` 带 Vosk 模型、`asarUnpack` 解包 koffi/vosk-koffi、`electronDist` 指向本地 Electron、`nsis` 桌面/开始菜单快捷方式「悬浮 AI 排程助手」）与 scripts `icon / pack / dist`；`build/icon.ico`（16–256 多尺寸）+ `icon.png` 由 `scripts/make-icon.js`（Electron 离屏渲染 SVG + capturePage + nativeImage.resize + 手写 ICO）生成；产物输出到 `dist/`（已 gitignore）；**8.19 新增 scripts `launch-latest.cjs`（启动最新源码版：用 `tasklist` 检测 `FloatScheduler.exe` → 询问 / `--yes` 关闭 → spawn `electron.exe .`，可被 `FLOAT_USERDATA` 覆盖数据目录）与根目录 `启动最新版.bat`（纯 ASCII 转发），`package.json` 新增 `app` script** |

**数据模型**（`state` / 持久化 JSON 字段）：

- `tasks[]`：`{ id, title, importance: 'high'|'medium'|'low', estMin, deadline: ISO|null, done, createdAt, lock?: { date:'YYYY-MM-DD', startMin, endMin }, doneMin?: number }`（**8.17**：`doneMin` 为累计已完成分钟数，有效范围 0..estMin-5，排程只按 `Scheduler.remainingOf(task)` 占用，`>0` 时时间轴显示「剩 X」角标）
- `settings`：`{ workStart, workEnd, lunchStart, lunchEnd, peakStart, peakEnd, skipWeekends, autoCollapse, pinned, defaultImportance, remindStart, remindDeadlineMin, voiceAutoStop, useLLM, todayBudget: { date: 'YYYY-MM-DD', maxMin: 0 }, remindUnfinished: true }`（`useLLM` 默认 true；`todayBudget` 8.13 新增，`maxMin` 为今日可投入分钟上限，默认 0 不限，仅在 `date` 等于当天时生效、隔天自动失效；由确认卡预算或设置页写入；**8.17 `remindUnfinished` 默认 true**：计划时段结束仍未完成时是否提醒）
- `dayExtras[]`（**8.17**，持久化，`state.dayExtras`）：`{ id, date:'YYYY-MM-DD', startMin, endMin, title?, reason?, source:'unfinished' }`——某天额外增加的可用时段（续排时用户确认的午休也排 / 提前开始 / 延后下班），只对那一天生效，排程把当天基础可用时段与之合并后照常扣固定日程 / 空出时段；时间轴显示「延长可用」行，可移除；经 `Scheduler.normalizeDayExtras` 归一化（时长 ≥5 分钟、不越界）
- `events[]`：`{ id, title, kind: 'event'|'focus', date: 'YYYY-MM-DD', startMin, endMin }`；**8.16 每周固定日程**追加 `repeat: 'weekly'`、`weekdays: [0..6]`（0=周日，`date` 为起始锚点，`key < date` 不生效）、可选 `until: 'YYYY-MM-DD'`、`source: 'image'`（截图识别加入）；排程 / 健康检查 / 提醒 / 对话 / 时间轴统一用 `Scheduler.unitOccursOn(u, key)` 判断某天是否生效
- `blocks[]`：`{ id, label, date: 'YYYY-MM-DD', startMin, endMin }`
- `messages[]`：`{ id, role: 'user'|'ai', text, planId?, applied?, undone?, source?: 'llm'|'rules', llmCommands?: string[], ... }`（`source` 用于显示来源标签；`pending` 消息仅内存占位不持久化）
- `llm-config.json`（`userData/`，不随业务数据保存）与种子 `llm.local.json`（项目根，已 gitignore）：`{ enabled, provider, baseUrl, model, apiKey }`；渲染层只持有掩码后的 `{ hasKey, keyMasked, baseUrl, model, enabled, keySource }`
- `pendingAsk`：`{ kind: 'event-time'|'block-time', title?, dayRaw }`（多轮澄清上下文，持久化）
- `focus`（持久化）：`{ taskId, startedAt, durationSec, pausedAt: ms|null, pausedTotalMs }`；专注计时状态，载入时经 `normalizeFocus` 校验
- `reminderLog`（持久化）：`{ [key]: triggeredAtMs }`，已触发的到点/截止提醒，保留 7 天，避免重启后重复提醒
- 存储文件（8.15）：`userData/float-scheduler-data.json`（主）+ `.bak`（上一版备份）+ `.corrupt-<时间>`（损坏隔离，最多 2 份）+ `logs/error.log` / `error.log.old`（异常日志，单文件 256KB 轮转），由 `src/data-store.cjs` 原子读写；单份数据上限 8MB。
- `schedule`（不持久化，每次重算）：`{ placements: {taskId: {start, end, dayKey, timeRange, reason, ...}}, orderedIds, unplaced[] }`
- `pendingPlan`（不持久化，内存态）：当前待确认的 AI 方案 `{ state, schedule, changes, summary, ... }`

**核心约定（改动时务必保持）**：

1. 排程是**全量重算**的纯函数：任何状态变化（增删任务、改重要度、改设置、加日程/空出）都重新 `schedule`；「正在执行中的任务不挪动」由 `scheduleWithProtection(input, oldSch)` 负责，传旧排程即可。
2. 对话**只提议不直接改**：`chat.buildPlan` 不修改传入的 state，返回 `plan`（含 `plan.state` 与 `plan.schedule` 和 `changes` 差异）；界面点「确认应用」才把 `plan.state` 写入全局 state，撤销恢复上一轮快照。
3. 多轮澄清靠 `state.pendingAsk`：渲染层调用 `Chat.buildPlan` 时必须把 `pendingAsk` 传进去，并保存返回值里的 `ask`；任何完整新意图命中后 `ask` 会被清掉。
4. 重要度驱动规则：高优占黄金时段（默认 09:00–11:00，当天高峰放不下再看当天其他空档）→ 中按序 → 低顺延；36h 内截止或已超期任务插队；截止为硬上限，排不下进 `unplaced`（`deadline` / `capacity`）。
5. `app.js` 里时间轴行类型：`task / event / focus / block / extra`（`extra` 为 8.17 某天额外可用时段，`refId` 为 `state.dayExtras[].id`；开启周末不排程时还有 `rest` 周末休息行）；`×` 移除按钮仅在非待确认状态下渲染（有 `pendingPlan` 时不显示，避免改到未生效的数据）。
6. 语音链路：`app.js` 录音浮层（`live` 实时字幕 → `review` 核对态）→ `voice-ui.js` 采集与分块（每块 3200 字节 = 100ms@16k PCM16）→ 主进程 `voice:chunk` → `voice-recognizer.cjs` 推 Vosk；主进程拿到的 `ArrayBuffer` 必须拷贝成独立 Buffer 再给 koffi；识别结束后**先进入核对态**（可编辑 / 还原 / 重新录音 / 重新选择音频），点「确认使用」才走 `Voice.normalize` 并按内容分流：`context==='chat'` 直接 `sendChat`，命中 `Chat.buildPlan` 进对话差异方案，其他回填录入框进解析确认卡。
7. 手动固定时段（`task.lock`）：`scheduler.normalizeLock` 负责校验与过期失效；有效锁的任务先于自动排程落位，并从 `days[].free` 扣除；`scheduleWithProtection` 中带有效锁的任务不被旧排程「进行中保护」扣住；编辑弹窗保存前若有 `pendingPlan` 会作废待确认方案。
8. 音频文件识别：`startVoiceFromFile(file)` 解码后按 16k PCM 分**每批 1 秒** `await api.voiceFeed(batch)` 让主进程同步喂 Vosk 并聚合 `{final,partial}` 返回，**不要改回异步 `voice:chunk` 后立刻 `voice:stop`**（stop 会抢跑导致结果为空）；`voiceStop()` 返回空时需回退合并 `voiceCtl.finalText/partialText`（`result()` 已消费的分段 final）。核对态界面由 `state.ui.voice.phase` 驱动，`resetVoiceSession()` 统一复位。
9. 到点提醒：触发判断全在 `reminders.js` 的纯函数 `collect`；`app.js` 的 `runReminderCheck` 负责写 `reminderLog`、发通知、`save()`，每 10 秒由定时器调用一次；**同一事项靠 key 去重**（任务开始 key 含 `p.start` ISO，截止 key 含 `task.deadline` ISO，开始前提醒 key 为 `task-start-lead:<id>:<start>` / `event-start-lead:<id>:<occKey>:<startMin>`，改期/改截止后会形成新 key 重新提醒）。冒烟环境 `api.isSmoke` 为真时**不弹真实系统通知**（只写入 `window.__notifications` 并 toast），避免测试弹窗。
10. 专注计时：状态只有一份 `state.focus`；`startFocus` 会 `api.setMode('card')` 收起为悬浮卡片；`updateFocusTick` 每秒只改 `#focusTime/#focusBar/#focusPct` 文本；`render()` 顶部 `pruneFocus()` 在任务被删除/标记完成时清掉专注；`Reminders.focusElapsedMs/RemainingMs` 统一计算（暂停期间不走表）；`renderCard` 里若 `state.focus` 有效则优先渲染专注视图。
11. 静音端点自动结束：`voiceAutoStop`（默认 true）只是开关，真正的毫秒数由 `openVoiceOverlayAndStart` 每次开录时写入 `ctl.autoStopSilenceMs`（3000 或 0）；判定用 `VoiceCtl.vadStep`（RMS 阈值 0.012，先检测到说话、再连续静音 ≥ 阈值、总时长 ≥ 1 秒）；`autostop` 回调里只处理 `phase==='live' && source==='mic'`，随后走原来的 `stopVoiceRecording()` 进入核对态，**不自动确认**。
12. 核对态交互约定（8.9）：开始录音 / 识别音频后焦点在 `#voicePanel`（避免 Enter 误触原按钮）；`onKeydown` 只对浮层内按钮放行 Enter，其余位置 Enter = 结束录音或确认核对，`Esc` 一律取消/放弃；`rerecordVoice` 必须带 `keepReview` 快照调用 `openVoiceOverlayAndStart`，失败要还原（含 `editValue`）；`startVoiceFromFile` 失败也走 `enterVoiceReview({ source:'file', error })`；核对文本为空时 `confirmVoiceReview` 只提示不关闭浮层。`test/voice-review-smoke.js` 覆盖这些约束，改动时同步维护。
13. 截止与风险提醒约定（8.10）：**所有**「超期 / 截止前排不下 / 固定或排入时段晚于截止 / 冲突 / 非工作时段 / 午休 / 任务重叠 / 当天过满」判断只在 `health.js` 写一份，界面与 `chat.js` 都调用 `Health.analyze`，不要在别处重复实现规则；`Chat.makePlan(..., now, prev)` 用 `newIssues(prevHealth, health)` 只对**新出现**的风险追加回复提醒，`plan.risks` 始终带全量风险供方案卡展示；手动延后**不改任务时长**，确认后写 `task.lock`（固定到新时段），预览通过「复制任务加 lock → `scheduleWithProtection` 模拟 → `Health.analyze` 对比原风险」计算，任何「该任务自身问题或新引入问题」都要在弹窗中列出；`onChange` 里 `#delayStart` 必须更新 `state.ui.delaying.startLocal` 并 `renderDelayModal()`；提醒是建议不是拦截（仍要延后 / 手动固定可强行保存），但确认按钮文案要随风险切换为「仍要延后」。`test/run-tests.js` 的 `[10][11]` 与 `smoke.js` 组 `t` 覆盖约束。
14. 大模型接入约定（8.11）：**密钥只在主进程**（`llm-client.cjs` 读 `userData/llm-config.json` > 环境变量 > `llm.local.json`），渲染层只拿 `getPublicConfig()` 的掩码结果，任何日志 / 测试输出 / 文档 / 记忆都不得出现明文 key；`callLLM()` 是渲染层唯一调用入口（`isQuietAiError` 的 `disabled / unavailable / smoke-skip / no-config` 回退时不 toast，其他失败 toast 并回退本地规则）；大模型只负责「理解」并输出 JSON / 指令，**不能直接改 state**——录入结果走原有解析确认卡，对话指令必须经 `Chat.composeCommands`（每条指令仍由 `buildPlan` 在累积 state 上执行、`makePlan` 出差异与风险）后再确认应用，语音整理只替换核对框文本；`ai.js` 负责所有提示词与返回校验（`normalize*`），不要把大模型原始返回直接交给引擎；冒烟默认 `smoke-skip` 走本地规则（`llm-smoke.js` 用 `window.__llmMock`，要真联网才设 `window.__llmLive = true`，见 `llm-live.js`）；改提示词时保持「临时事务只输出事件一句、不再输出空出来」「保留原话数字时间」「超过后天用 M月D日」这些约束，并同步 `run-tests.js` `[12]` 与 `llm-smoke.js`。
15. 拖拽改期约定（8.12）：拖拽只是「手动固定时段」的交互入口，**不改任务时长、不新增排程规则**——目标时段只由纯函数 `Drag.resolveTarget` 换算，风险判断只走 `delayPreview`（复制任务加 lock → `scheduleWithProtection` 模拟 → `Health.analyze` 对比原风险，复用 8.10 同一套）；无风险松手直接 `applyDragLock` 写 `task.lock`，有风险必须打开 `#delayModal` 二次确认（按钮「仍要延后」走 `confirmDelay`），无效时段（早于当前时间 / 结束超 24:00）只 toast 不落盘；**拖拽期间不要整页 `render()` / 重建 DOM**，几何在开始时一次缓存（`captureDragGeometry`），预览条绝对定位不挤压行，只有 `date:startMin` 变化才重算预览；`Esc` / `pointercancel` / 拖出日期分组均不修改数据。改时间映射先看 `drag.js` 与 `run-tests.js` `[14]`，改交互先看 `smoke.js` `u` 组。
16. 生成排程时长控制与完成时间引导约定（8.13）：用户想法拆成三层——每项「做多久」快捷时长（`estMin`，`DUR_PRESETS=[15,30,45,60,90,120]`，非预设值显示在最前）、总量「今天最多做多久」（`settings.todayBudget = { date, maxMin }`，`BUDGET_PRESETS=[0,60,120,180,240]`，0 为不限）、按重要度的完成时间引导（**高优**给截止快捷 + 「改用建议 …」`suggestDeadline` 一键采用 + 排不下预警；**中/低优**系统智能安排、原文截止只读保留可清除）。**预算只在今天生效**（`scheduler.schedule` 里 `todayBudget.date === dateKey(now)` 才启用，隔天自动失效），固定时段与进行中任务只计入已用额度、不被拦截（超额由 `health.js` `today-budget` 提醒），自动任务按原优先级先到先得、超出 `skipToday` 顺延并写进理由；**高优未设完成时间不阻断确认**（只在 toast 提示项数），因为「系统建议」只是建议、采用后以即时预演为准；确认卡预演 `parsePreview` 只在内存中建临时任务（id 前缀 `__pv_`）调 `scheduleWithProtection + Health.analyze`，**不改 state**，`suggestDeadline` 取「临时去掉该项截止后重排得到的 completion」；预算写入 `settings.todayBudget` 只发生在 `confirmParse` 或设置页 `set-today-budget`，且都要 `invalidatePending` + 重算 + 保存。改预算先看 8.13、`run-tests.js` `[15]` 与 `smoke.js` `v` 组；改确认卡 DOM 同步 `llm-smoke.js` 的 `parse_llm_card`。
17. 打包与桌面快捷方式约定（8.14）：打包只用 `package.json` 的 `build` 配置（electron-builder 26，NSIS `oneClick:false / perMachine:false` 按用户安装不弹 UAC，`createDesktopShortcut:"always"`、`shortcutName:"悬浮 AI 排程助手"`）；**`files` 必须保持只含 `src/**/*` 与 `package.json`**——绝不能把 `llm.local.json`（明文密钥）或 `.workbuddy/` 打进包；`models/` 只通过 `extraResources` 进 `resources/models`；`koffi` 与 `vosk-koffi` 必须在 `asarUnpack` 里，且 `voice-recognizer.cjs` 的 `loadVosk()` 在打包后必须从 `process.resourcesPath/app.asar.unpacked/node_modules/vosk-koffi` require（从 asar 内 require 会找不到 `libvosk.dll`），模型候选含 `process.resourcesPath/models/...`；**快捷方式只由 `main.cjs` 的 `createDesktopShortcut()` 统一实现**（`shell.writeShortcutLink`，已存在则 `replace`；打包版指向 `process.execPath`，开发版指向 electron.exe + 项目目录参数；`IS_SMOKE` 时写 `userData/shortcut-test` 不碰真实桌面）；`electronDist` 指向 `node_modules/electron/dist` 避免重复下载；改图标用 `npm run icon` 重新生成 `build/icon.ico` 后重新 `npm run dist`；重新出包若旧 `dist/` 存在清空被拦截，换输出目录或先移走旧目录；打包版验证至少跑一次 `dist/win-unpacked/FloatScheduler.exe` 的 smoke 脚本确认 `voiceAvail=true / llmHasKey=false / shortcutOk=true`，改动同步 `smoke.js` `w` 组与 8.14。
18. 系统稳定性与资源占用约定（8.15）：**项目不得影响原有系统稳定性**——不写开机自启 / 计划任务 / 服务 / 驱动 / 系统注册表项（安装包仅写自身安装目录、桌面与开始菜单快捷方式、卸载项，`perMachine:false` 不提权），不调用 `powerSaveBlocker`（不阻止系统休眠），不修改系统电源 / 网络 / 防火墙 / 环境变量；单实例运行（`requestSingleInstanceLock`，重复启动只召回已有窗口）；退出必须走 `app.quit()` 并注销快捷键、释放语音模型，不在后台残留进程。**数据持久化只能走 `src/data-store.cjs` 的 `createStore()`**（原子写 `.tmp` → `.bak` → `rename`，损坏回退 `.bak` 并隔离 `.corrupt-*`，不直接 `fs.writeFileSync` 覆盖主数据文件）；`data:save` 异步 / `data:saveSync` 退出同步，渲染层 `save()` 防抖后置空 `saveTimer`、`beforeunload` 调 `saveNowSync()`、退出按钮必须 `await saveData` 后再 `api.quit()`；单份数据上限 8MB，`messages` 超过 300 条由 `trimMessages()` 截断。**错误处理**：主进程 `uncaughtException / unhandledRejection` 只经 `logError()` 写 `userData/logs/error.log`（>256KB 轮转 `.old`），`render-process-gone` 自动 `reload()` 但 5 分钟内 >3 次即退出避免崩溃循环；`unresponsive` 不杀进程；渲染层 `error / unhandledrejection` 只 `console.error`。**窗口位置**：显示器事件统一走 `scheduleEnsureVisible()`（250ms 防抖）+ 纯函数 `WindowGeom.ensureVisible()`，不要直接依赖旧坐标；`expandedPos` 需同步修正。**语音**：`voice:status` 默认 `peekStatus()` 不加载模型（`deferred:true, loaded:false`），只有 `startSession()` 或显式 `{load:true}` 才 `init()`；录音结束按 `IDLE_RELEASE_MS`（默认 120s）空闲释放模型，改阈值用 `FLOAT_VOSK_IDLE_MS`（≥1000ms）；判断「能否用」看 `available`，判断「是否常驻」看 `loaded`。**定时器**：专注 1 秒定时器只能由 `syncFocusTicker()` 按需启停，不常驻 `setInterval`；保留的只有 10 秒提醒检查与 20 秒卡片刷新。**测试隔离**：`FLOAT_SMOKE=1` 时数据目录为系统临时目录、快捷方式写 `userData/shortcut-test`，任何测试脚本不得写入真实桌面 / 用户数据 / 系统目录。改这些逻辑先看 8.15、`run-tests.js` `[16][17][18]` 与 `smoke.js` `x` 组。
19. 截图识别与每周日程约定（8.16）：**截图 → OCR → 判断 → 用户确认** 四步不能省——OCR 只在主进程 `src/image-ocr.cjs` 做（离线 `tesseract.js`，不落盘不上传；`ocr:image` 入参 dataURL，>18MB 直接拒；`will-quit` 释放），理解先算本地规则 `ImageSchedule.analyze`，开启大模型且 `aiEnabledForUse()` 时才调 `AI.imageScheduleRequest`（`task:'image_parse'`），模型有效条目才用、模型判 `none` 而本地有条目时保留本地并说明、失败 / 格式异常回退本地并写 `fallbackNote`（`ai.js` 的 `normalizeImageScheduleResult` 必须校验，不要把原始返回直接给引擎）；**确认卡 / 对话附件都不直接改 state**：确认卡 `confirmImage` 才 `invalidatePending() → state.events.concat(toEvents(...)) → recomputeSchedule → save`，对话带图走 `Chat.addScheduleItems` 生成 `pendingPlan`（`plan.addedEvents` + `changes`）再由用户应用 / 撤销；确认前必须显示影响预演（`imagePreview` = `filterNewItems → toEvents → scheduleWithProtection → Health.newIssues`）与去重跳过数；**每周日程唯一判断入口是 `Scheduler.unitOccursOn(u, key)`**（`repeat:'weekly'`、`weekdays`、`key >= date`、`until`），任何新代码判断「某天的固定占用 / 提醒 / 冲突 / 查询」都用它或 `unitsOnDay`，不要自己比 `ev.date === key`；`Chat.addScheduleItems` 与 `filterNewItems` 是同一套逐天去重规则；每周日程的取消（对话 / 时间轴移除按钮）语义是「所有重复日期」除非对话明确指定某天（`handleCancel` 只去目标星期）；改 OCR 解析 / 版式先看 `image-schedule.js`、`run-tests.js` `[19]`、`smoke.js` y / z 组；改 AI 截图提示词或归一化先看 `llm-smoke.js` 第 8 段与 `run-tests.js` `[19]` AI 用例；OCR 模型文件路径只通过 `image-ocr.cjs` 的候选列表（打包后 `resources/ocr`），打包时 `models/ocr → ocr` 必须留在 `extraResources`、tesseract 相关包必须在 `asarUnpack`。
20. 未完成续排约定（8.17）：**「没做完 → 记录进度 → 选下次时间 → 预览 → 确认」流程不能省，任何续排都不能超过截止时间**——剩多少只由 `Scheduler.remainingOf(task)` 决定（`estMin - doneMin`，至少 5 分钟；`estMin` 保持原计划总量不变，不要用 `remainingOf` 去改 `estMin`）；排程占用、风险文案、专注、延后、AI 上下文一律用 `remainingOf`，不要再直接读 `task.estMin` 当剩余。**提醒**：`checkUnfinishedSlots(nowMs)` 只处理「已落位、未完成、结束时间在 `[now-12h, now]`、未忽略、不在弹窗中、且 `reminderLog['unfinished:'+taskId+':'+p.end]` 未记录」的任务，`remindUnfinished === false` 直接返回；提醒只弹卡片 / 通知，**不自动改任何任务**。**续排计算只在 `unfinished.js`**：智能 `previewSmart` 与自选 `previewManual` 都走 `Scheduler.scheduleWithProtection` + `Health.analyze`（`oldSchedule` 先 `stripTaskSchedule` 去掉该任务旧落位；`pendingExtras` / `relaxDeadlineIso` 只是预览用的临时叠加，不写 state）；智能排不下（`deadline` / `capacity` / `late` / `overdue`）必须返回 `message` 说明原因（空档统计），`suggestions` 只保留「加进 `dayExtras` 后真的能在截止前排完」的方案；`relax` 来自去掉截止后的预计完成时间，**只有用户点「放宽截止」(`applyUnfinishedRelax`) 并确认才写 `task.deadline`**；自选时间结束晚于截止必须 `ok:false`（`canRelax:true` 给放宽按钮），不能只警告仍允许确认。**确认落盘（`confirmUnfinished`）**才写 `task.doneMin`、`task.lock`（仅自选）/ 删除 `lock`（智能）、放宽后的 `task.deadline`、把 `pendingExtras` 经 `Scheduler.normalizeDayExtras` 写入 `state.dayExtras`（保留 `source:'unfinished'` 与 `reason`、去重）；智能模式必须 `recomputeSchedule(scheduleWithoutTask(prev, task.id))`；`dayExtras` 只对确认的那一天生效，`health.js` 的 `coveredByExtras` 仅豁免被完整覆盖的 `outside-hours / lunch`，其余风险照常提示；时间轴 `extra` 行可点 × 移除并恢复原作息。`doneMin` 在编辑弹窗保存时夹到 `estMin - 5`，`<=0` 删除。改这些逻辑先看 8.17、`unfinished.js`、`run-tests.js` `[20]`、`smoke.js` aa / ab 组。
23. 录入「明确起止时间」约定（8.23）：**写明了起止钟点（如「14点-17点」「下午2点到5点」「14:00-17:00」）的句子，时长取差值、任务固定在起止时段（task.lock），不要再让用户选「做多久 / 完成时间」**；判断依据是 rangeTok.raw 含数字且不是纯时段词（「下午」「晚上」仍按默认 30 分钟 + 智能安排）。parseTaskLine 只负责产出 estMin 与 startMin，写 lock 在 confirmParse（startMin != null 且有 deadline 时），不要在别处另算；确认卡「做多久」「完成时间」的自定义输入（.parse-dur-custom / .parse-ddl-time）走 onChange 直接改 state.ui.parsed[idx] 并重渲染，__parseState().parsed 已带 startMin。改这些先看 8.23、parser.js 的 parseTaskLine、app.js 的 confirmParse / parseCardHTML / onChange、run-tests.js 新增用例、smoke.js ag 组。

24. 开始前提前提醒约定（8.24）：**「开始前 N 分钟」与「下一项距离」判断全在 `reminders.js` 的 `collect` 里**，不要在 app.js 另算——`remindStartLeadMin`（默认 `DEFAULT_START_LEAD_MIN=5`，0 关闭，设置页 5/10/15/30 分钟）由 `normalizeSettings` 归一化（0–120）；`collect` 先按开始时间排序所有「已排入未完成」任务构建 `nextByTask`（每项记紧随其后的下一项 `title/startMs/startMin`），`nextTail(taskId)` 产出「下一项 X 点开始，还有约 N 分钟 / N 小时」；开始前提醒 kind=`task-start-lead` / `event-start-lead`（进入 `startMs - N*60000 <= nowMs < startMs` 区间触发一次，标题「即将开始」），到点提醒 `task-start` 正文也追加 `nextTail`，固定日程到点提醒不变。**去重 key**：`task-start-lead:<id>:<start>` / `event-start-lead:<id>:<occKey>:<startMin>`，同一事项只提醒一次（改期后 start 变化形成新 key 重新提醒）；手动在中间新增待办会自动重排、`nextByTask` 随之更新，相邻任务的「下一项」距离提示也自动刷新。改这些先看 8.24、reminders.js 的 collect、app.js 的 normalizeSettings / handleSettingChange、run-tests.js `[8]` 新增用例。

25. 单时刻固定约定（8.25）：**写明了开始时刻（起止「14点-17点」或单时刻「周三下午3点」/纯时刻「下午3点」）的任务要固定到该时刻开始**——判断只在 `parser.js` 的 `parseTaskLine`（`fixedStartMin`，返回字段 `startMin`；起止分支 `rangeTok.startMin`、单时刻分支 `timeMin`、纯时刻分支 `timeMin`，其余 null），写 `task.lock` 只在两处且必须一致：`confirmParse`（真实加入）与 `tempTaskFromParsed`（排程预演），都是 `p.startMin != null && p.deadline` 时 `lock = { date: dateKey(deadline), startMin: p.startMin, endMin: p.startMin + estMin }`；不要在别处另算固定。确认卡预览 `parseCardHTML` 里 `hasFixedStart`（`p.startMin != null && p.deadline`）时显示「🔒 … 已按你写的时间固定」。重复固定见约定 26（8.26）。改这些先看 8.25、parser.js 的 parseTaskLine、app.js 的 tempTaskFromParsed / confirmParse / parseCardHTML、run-tests.js `[1]` 新增用例。

26. 每天 / 每周重复固定约定（8.26）：**任务级重复用 `task.repeat = { freq:'daily'|'weekly', weekdays:[0..6](仅 weekly), startMin, endMin }`，随 `state.tasks` 直接持久化（serialize 存原始对象，不要另写 normalize）**；与 `task.lock` 互斥（confirmParse / saveEditTask 只写其一，写 repeat 时 delete lock，反之亦然）。**展开只发生在 `scheduler.js` 的 `schedule()` 里**（`normalizeRepeat` 校验 + `repeatItems` 逐日展开块）：在排程窗口内 daily 每天 / weekly 命中 `weekdays` 展开，跳过 `d.skipped` 与「今天开始时刻已过」与「时段被固定日程占用」，展开写入 `sch.expansions[taskId]`（数组），`placements[taskId]` = 展开第一条（**主落位**，其余所有消费方——提醒 / 健康检查 / 续排 / 拖拽 / 总览——仍只读 `placements[taskId]`，不要改成读 expansions）；`scheduleWithProtection` 把带 repeat 任务排除出「进行中保护」。**渲染**：只有 `buildTimelineModel` 额外消费 `expansions` 逐日 add task 行（`placements` 遍历里跳过有 `expansions[id]` 的任务避免重复），`trowHTML` 给 repeat 行加「每天 / 每周X」标签。**UI 入口两处**：确认卡 `parseCardHTML`（`hasFixedStart` 时出「仅一次/每天/每周」chips + 每周星期多选，`data-action="parse-repeat" / parse-repeat-wd"`）与编辑弹窗（「重复方式」下拉 + 星期多选，`editRepeatFreq` / `edit-repeat-wd`，`openEditTask` 从 `t.repeat` 初始化、`saveEditTask` 按 freq 写 repeat/lock 并清空另一个、`editWarnMessages` 对 repeat 只做时段合理性检查）。重复任务点完成 = 完成整个任务（所有天消失）。改这些先看 8.26、scheduler.js 的 normalizeRepeat / repeatItems、app.js 的 buildTimelineModel / confirmParse / parseCardHTML / editModalHTML / saveEditTask、run-tests.js `[7]` 新增用例。

27. 日期 + 动作就安排到那天（只锁日期）约定（8.27）：**「明天看电影」这类只有日期、无具体时刻、且无「前/之前/以前/截止/截至/以内/之内/deadline/due/ddl」截止词的句子，要当成「安排在那天做」，而不是 deadline 后可能排到今天**——判断只在 `parser.js` 的 `parseTaskLine` 第 5 步「无时刻」分支（`isDeadlineWord`，用 `(?<!提)前` 排除「提前」，避免「提前看电影」误判），返回字段 `onDate`（目标日期 ISO）；带截止词（「明晚前交周报」「周五前准备答辩」）或写明了时刻/起止的仍走原逻辑（`onDate=null`）。写 `task.onDate` 只在两处且必须一致：`confirmParse` 与 `tempTaskFromParsed`（`p.startMin` 命中走 lock、否则 `p.onDate` 时写 `t.onDate`），不要在别处另算。**排程约束只在 `scheduler.js`**：`tryPlace` 新增 `opts.notBeforeDay`（`notBeforeDay >= 0 && day.dayIndex < notBeforeDay` 时 `continue`，早于该天不排），`schedule` 预处理把 `t.onDate`（无 lock/repeat 时）用 `dateKey(new Date(onDate))` 还原目标日算出 `item.onDateDay`（窗口外按边界），传给 `tryPlace`；`reasonFor` 在 `info.onDateDay >= 0` 时**优先返回**「按你指定的日期安排到 X」（落位==目标日）或「指定日期当天排不下，顺延至 X」，别再往下走周末/预算/顺延文案。确认卡预览 `parseCardHTML` 里 `hasOnDate`（`!hasFixedStart && p.onDate`）时显示「📅 … 按你指定的日期安排（不排到之前）」。改这些先看 8.27、parser.js 的 parseTaskLine、scheduler.js 的 tryPlace / schedule / reasonFor、app.js 的 tempTaskFromParsed / confirmParse / parseCardHTML、run-tests.js `[1]`/`[7]` 新增用例。

22. 对话栏多截图 + 文字补充综合识别约定（8.22）：**多图 + 图注 + 整体说明只是「输入」，识别后同样只生成待确认方案、确认才写数据**——识别纯逻辑统一走 `ImageSchedule.analyzeMany`（不要在多图场景单独拼一套解析），大模型多图走 `AI.multiImageScheduleRequest` / `normalizeImageScheduleResult`（只在「多图 / 有图注 / 说明含日程或时间表」时启用，单图无图注无日程说明仍走原 `imageScheduleRequest`）；`from` 来源（图1 / 图2 / 说明 / 图1+说明）与「以说明优先、冲突时两条都留 + 提醒」只由 `mergeLabeled` 决定，渲染层不要另算；`Chat.addScheduleItems` 的 `meta.origin` / 每项 `from` 负责方案首行文案与来源标签；**节次时间表（`extractPeriodLegend`）只从「整体说明 + 全部图注」抽取**，命中才标 `legend:true`（非估算），否则保持 `periodEstimated` 估算；`stripInstructionClauses` 必须把「空出/别排/留空/提醒/说明」等指令句剔除、不当作日程；跨图去重与「同标题同时间合并为每周一、三」在 `mergeLabeled` 里做，`dropCoveredSingles` 在 `analyze` 内去掉 weekly 覆盖的 single 重复。**附件状态**只在 `state.ui.chatAttaches`（最多 `CHAT_MAX_IMAGES=6`，`{dataUrl,thumbUrl,fileName,width,height,caption,ocr}`），发送即清空、全部 OCR 失败保留附件与草稿；图注 `onInput` 直接写 `caption`、超 90 字截断；历史消息 `m.images[]`（单张兼容 `m.image`）只读、不能从历史重新提交。改这些先看 8.22、`image-schedule.js`、`ai.js`、`chat.js`、`app.js` 的 `attachChatImages / analyzeImagesText / sendChatWithImages`、`run-tests.js` `[22]`、`smoke.js` af 组、`llm-smoke.js` 第 9 段。

21. 整体行程总览约定（8.21）：**总览是只读视图**，只从现有 `schedule / tasks / events / blocks / dayExtras / settings` 派生，不改任何数据、不新增排程规则；组装只用 `overview.js` 的 `Overview.build()`，不要在 `app.js` 里另写一套按天聚合。展示范围：今天起至少 `horizonDays` 天（默认 7），有更远安排延伸到最远那天，最多 `HARD_DAYS = 21`，超出只进 `beyond` 提示；每周重复日程必须用 `Scheduler.unitOccursOn` 展开且不撑大范围；风险只用 `Health.analyze` 并按 placement 的 `dayKey`（或 issue 的 `dayKey`）归天，未排入只进 `unplaced`。任务时长口径仍是 `remainingOf`（`sumMin` 只算当天排入的剩余分钟）。展开状态只放 `state.ui.ovOpen / ovOpenAll`（默认只展开今天；从全部展开/收起切单天时先落成每天布尔再切换）。任务行点击只允许 `edit-task`；跳回排程页用 `goto-day` → `gotoOverviewDay(key)`（切到 `view=main` → 滚动 `.day-group[data-date]` → `.day-head.flash`）。改总览先看 8.21、`overview.js`、`run-tests.js` `[21]`、`smoke.js` ae 组。

### 8.2 已知不足 / 风险（交付时向用户如实说明）

- **大模型（8.11）**：录入解析、AI 对话、语音核对「AI 整理」默认优先调用 DeepSeek（`settings.useLLM` 默认开，设置页可关）；**大模型只做语言理解**，对话中生成的指令仍由本地规则引擎（`chat.js` 的 `buildPlan`）执行排程、差异预览、风险检查与确认，模型不会直接改数据。不可用 / 未配置 / 返回异常 / 被关闭时自动回退本地规则（非「按设计不走大模型」的错误会 toast）；回退后能力等同 8.10 的本地规则版（说法超出词表会兜底并给能力说明，规则式反问只覆盖「临时事务缺时间」「空出缺时段」）。**联网与隐私**：开启大模型时，录入文本、对话消息、语音识别文本以及当前任务清单 / 排程 / 日程 / 设置（时间格式如工作时段、周末不排程）会发送到 DeepSeek 接口（`https://api.deepseek.com`）；关闭开关后完全本地、不联网。**密钥**：以明文保存在本机 `llm.local.json`（项目根，已 gitignore）或 `userData/llm-config.json`（权限 0600），不是系统级加密；只在主进程读取，界面只显示掩码（`sk-••••cb2b`）。**模型与耗时**：当前模型 `deepseek-flash` 会把思考 token 计入输出额度，因此各请求 `max_tokens` 给得较宽（parse 1600 / chat 1200 / polish 900），给太小会出现空内容（客户端报 `truncated`）；一次请求通常 0.5–3 秒（受网络影响），期间界面显示「AI 解析中… / 思考中… / 整理中…」并禁用按钮防重入。**费用**：走用户自己的 DeepSeek 账户，余额不足时接口 402，界面 toast 提示并回退本地规则。模型可能理解偏差（如把临时事务既安排又空出、标题抽错），已用提示词约束 + 本地校验 + 兜底缓解，但不能保证 100% 准确。
- **安装包 / 桌面快捷方式（8.14）**：仅提供 **Windows x64** 安装包（`dist/FloatScheduler-Setup-0.1.0.exe`，约 183MB，内含 Electron 运行时、42MB Vosk 模型与 2MB 离线 OCR 模型，见 8.16）；**未配置代码签名证书**，其他电脑首次运行/下载后可能被 SmartScreen 或杀软提示「未知发布者」，需「更多信息 → 仍要运行」（正式分发前建议购买签名证书）；安装包默认按当前用户安装到 `%LOCALAPPDATA%\Programs\FloatScheduler`（不弹 UAC；可在向导中改目录，若选到含中文/无写权限目录可能影响原生模块或快捷方式创建）；卸载默认保留 `%APPDATA%\float-scheduler` 中的任务/设置（需在应用内清空数据）；`llm.local.json` 不会随包分发，安装后需在设置页填写 DeepSeek 密钥（存 `userData/llm-config.json`）或设 `DEEPSEEK_API_KEY`，否则自动走本地规则；应用内「创建桌面快捷方式」仅 Windows 可用、写入当前用户桌面（桌面目录不可写时只 toast 报错）；`npm run dist` 首次需联网下载 NSIS / 7zip 工具（失败可设 `ELECTRON_BUILDER_BINARIES_MIRROR` 或清缓存重试）；Electron 应用体积较大，安装与首次解压需几十秒。
- **今日可投入上限是启发式软约束（8.13）**：只在生成排程的确认卡或设置页主动设置后才生效，且只约束「今天」（`settings.todayBudget.date` 等于当天，隔天自动失效、不会自动延续到明天）；固定时段与进行中的任务不会被挪动、只计入已用额度，因此它们本身就可能让今日总量超过上限（此时由风险面板 `today-budget` 提醒，可调整固定时段或放宽上限）；自动任务按原优先级先到先得顺延到之后日期，不会在任务之间做最优分配；确认卡的「建议完成时间」是「若不加截止，当前空档最早何时能做完」的估算，采用后若变成 36 小时内紧急任务会插队更早排入，以采用后的即时预演为准；高优任务未设完成时间不会阻止确认（仅 toast 提示项数）。
- **系统影响与稳定性边界（8.15）**：应用只写自身用户数据目录（`%APPDATA%\float-scheduler`：数据 / 备份 / 语音模型副本 / 错误日志 / 大模型配置）与（用户主动点击或安装时创建的）桌面 / 开始菜单快捷方式；**不写开机自启、不装服务或驱动、不改系统设置、不阻止系统休眠**；卸载默认保留用户数据，需在应用内「清空任务与对话」或手动删除用户数据目录；关闭窗口或「退出应用」后进程完全结束，隐藏到后台时仍保留两个轻量定时器（每 10 秒提醒检查、每 20 秒卡片刷新）；Electron 应用常驻内存通常在数百 MB 量级，语音模型仅首次录音 / 手动检测时加载（约几十 MB），停止使用约 2 分钟后自动释放；未配置代码签名，部分安全软件可能对未签名 Electron 安装包给出「未知发布者」或误报提示；错误日志上限约 512KB，数据文件上限 8MB（超出时拒绝保存并提示，不会损坏旧数据）；渲染进程 5 分钟内崩溃超过 3 次会停止自动重载并退出，避免反复重启；系统性故障（如系统级内存不足 / 磁盘写满 / 权限被安全软件拦截）无法完全避免，错误详情见 `userData/logs/error.log`。
- **截图识别与每周日程（8.16）**：OCR 是离线小模型（`tesseract.js` 中文 `chi_sim`），**清晰、字体规整的课表 / 日程截图效果好，手写、艺术字、花哨配色、倾斜 / 低分辨率截图识别率会明显下降**；表格版式按词横坐标归列，表头 / 合并单元格 / 多列错位复杂时可能串列，**所有结果都要在复核确认卡里核对、可手改 OCR 文字后重新识别**。只看节次（如第3-4节）时按常见高校作息估算并标「节次估时」，可改时间；一次只处理一张截图；单图 >12MB 会被拒（>5MB 或过大自动缩图）；OCR 首次加载中文模型需 1–3 秒、空闲 2 分钟自动释放。每周日程的 `date` 是起始锚点（录入当天起一直生效），**没有结束日期界面**（`until` 仅数据结构预留），要停用某门课用时间轴移除按钮（整天/全部）或对话「取消周三 08:00-09:40 的高等数学」；只有「同一星期集合 + 同一开始/结束时间」的重复条目会被自动跳过，**时间交叠但不同的日程不会自动合并**（会同时存在，需自行核对移除）；截图识别只在主界面（确认卡）和对话页（附件）两个入口生效，拖入非图片 / 音频文件只提示不处理。开启大模型时 OCR 文字与补充说明会发到 DeepSeek（图片本身不发送），关闭开关后完全本地、不联网。
- **对话栏多截图 + 文字补充（8.22）**：一次最多 6 张截图、每张图注最多 90 字、单次综合最多 40 条（超出截断）；截图仍只在本机离线 OCR（图片不落盘不上传），开启大模型时只发 OCR 文字 + 图注 + 说明；**说明优先于截图**，但两个来源都给了明确时间且不一致时不会自动取舍（两条都保留并提醒确认）；节次时间表以外的复杂表头 / 合并单元格 / 手写 / 低清截图仍可能认错字，可先在图注或说明里写清楚；每周日程只按「每周重复」处理，不支持单双周 / 多周轮换；对话输入框是单行，多条说明用「；」「，」分隔（时间 / 节次后紧跟「周X」会自动断句）；发送后附件即清空，全部识别失败时保留截图与草稿、部分失败只跳过失败的那几张；历史消息里的多张缩略图仅用于回看，不能从历史消息重新提交。
- **整体行程总览（8.21）**：按周分组展示从今天起的排程，连续最多 21 天（空白天也显示为「空闲」便于看可用时间；超出 21 天只提示更晚另有 N 天，需去「排程」或对话查看）；默认展示排程窗口（7 天），有更远固定日程 / 空出 / 延长可用时会延伸到最远那天。汇总「还需」按未完成任务的剩余时长累加；迷你时间条按工作时段自适应缩放，超出工作时段（早于上班 / 晚于下班）会把范围放宽到覆盖它，时间条仅用于一眼看疏密，精确时间看每行文字；点击任务只会打开编辑弹窗（拖拽改期仍在「排程」时间轴）；总览为只读展示，不会改任何数据；「未排入」按健康检查的原因（deadline / capacity）列出，点「调整」打开编辑。有 pendingPlan（待确认 AI 方案）时总览展示的是待确认方案的预演，并在顶部提示尚未生效。
- **未完成续排（8.17）**：提醒与进度记录不是自动的——应用只在计划时段结束后检查并弹「完成了吗」卡片，不会自己知道用户做了多少，需要用户点「没做完，继续安排」并在弹窗里选择 / 填写已完成进度（`doneMin`），或直接点「已完成」；应用未运行期间结束的时段不会补发提醒（与到点提醒同规则，且只处理 12 小时内结束的任务）；`remindUnfinished` 关闭后不再自动提醒，只能从任务编辑弹窗「没做完？续排」或时间轴「剩 X」角标手动进入。**完成的判定以用户操作为准**：点了「已完成」就是全部完成；记录进度后任务仍按剩余分钟参与排程，不会自动从实际耗时回填。**「让某天多出时间」只针对确认的那一天**（写入 `state.dayExtras`），不做全局作息修改；方案只给 3 类预设（午休也排 / 提前 60 分钟开始 / 延后下班，延后上限 `ceil30(workEnd+剩余)` 且不越过 24:00），加完仍排不进截止前的方案不会列出来，若所有日期都排不下则只给「放宽截止」或「自己选时间 / 缩短剩余时长」；方案列表最多 4 条，且只考虑排程窗口（未来 7 天）内的日期；额外时段只在当天基础时段之外并入、仍会被固定日程 / 空出时段占用，所以把某天占满的固定日程不会被它挤开。**放宽截止是修改任务的截止时间**，只会在用户点对应按钮并确认后才写入（不可误触），放宽后 `deadline` 变为预计完成时间，可再在任务编辑弹窗改回。**自选时间**晚于截止直接禁止确认（只会提示先放宽截止），结束超过 24:00、早于当前时间也会被拦截；自选时间只给风险提醒（非工作时段 / 午休 / 与固定日程冲突等），不阻止确认。续排弹窗里的智能 / 自选预览与「增加可用时间」「放宽截止」在点确认前都只是预览，不会改排程。**跨天 / 多天**：今天剩余时间不足时，智能安排会顺延到之后的工作日，时间轴按天展示；跨周 / 超过 7 天仍排不下的任务会留在未排入并在风险面板提示。余量最小 5 分钟（`remainingOf`），因此把剩余填成 0 会自动按 5 分钟计、`doneMin` 最多到 `estMin-5`。
- **周末默认仍排任务**（`skipWeekends` 默认关，需在设置页开启）；没有节假日/请假；单任务不跨空档拆分（大任务可能因找不到连续空档而顺延或排不下）。
- **语音识别是离线小模型**（Vosk 中文小模型）：安静环境 + 常用排程句式效果好，嘈杂环境 / 方言 / 生僻词 / 小数时长的口语说法（如「一点五小时」）识别可能出错。已支持**静音端点自动结束**（默认开，设置页可关）：检测到说话后连续约 3 秒静音自动结束并进核对态；纯噪音不触发、不足 1 秒不触发、静音中途又说话会重新计时；阈值基于音量，环境嘈杂或气声小声说话可能不触发或提前触发，此时可手动点「完成」/ `Enter`。识别结束（手动或自动）都会进入**可编辑核对态**，可手动修改、还原识别结果、重新录音（音频文件为重新选择音频）；空结果 / 识别失败也留在核对态可改可重录。AI 对话输入栏与录入区都支持语音。
- **音频文件导入限制**：支持 wav / mp3 / m4a / ogg / flac / webm 等 Chromium 可解码格式，单个文件最长 **5 分钟**（超出会提示裁剪），识别期间浮层显示进度与实时字幕；过短或纯静音音频会得到空文本（可在核对态手输或重新选择）。超长/大文件建议先裁剪。
- 录入默认重要度已改为「中」并记住上次选择（`settings.defaultImportance`）。
- 已实现任务编辑弹窗、手动固定时段与**时间轴拖拽改期（8.12）**；拖拽改期按 15 分钟吸附、只改变起止时间（时长不变）、跨天需拖到对应日期分组（日期分组未显示的日子不能直接拖到）；不支持键盘拖拽。已完成任务不上时间轴、暂不支持编辑已完成任务；固定时段之间若手动设成互相重叠不会拦截（以用户手动设置为准）。设置页只做了工作时段 / 午休 / 专注高峰 / 默认重要度 / 周末不排程 / 失焦收起 / 窗口操作 / 语音检测 / 数据重置 / **提醒与专注（到点提醒、截止提醒、语音停顿自动结束）** / **AI 大模型（DeepSeek）开关、密钥与模型 / 接口地址、保存、检测连接**，设计画板 F 里的「AI 上传每次询问」式逐次授权弹窗尚未实现（目前是总开关 `useLLM` 一次性授权，关闭即完全本地不联网）；也还没有多模型 / 多厂商切换（配置里的 `provider` 字段预留但只适配了 DeepSeek 的 chat/completions 协议，换兼容接口可改 `baseUrl` 与 `model` 试）。
- **截止与风险判断为启发式**：截止是硬上限（来不及排会列入风险面板）；「当天过满」按任务时长达到标准工作时长（扣除午休）的 85% 且不少于 4 小时判定；固定时段 / 手动延后允许落在工作时段外、占用午休或与固定日程重叠，但会提醒不禁止；风险面板与延后预览只按当前数据计算，不预测未来新增任务；风险提醒只作建议，不会自动改动用户选择。
- **到点提醒 / 专注计时**：提醒依赖系统通知权限与勿扰设置，勿扰开启时可能只看到应用内提示；开始前提醒与到点提醒都只作用在当前排程，开始前提醒在进入「开始前 N 分钟」区间触发一次、到点提醒仅在到点后 3 分钟内触发一次（应用未运行期间均不补发、重新打开也不补发已过窗口的提醒）；「下一项距离」基于当前排程的相邻任务，中途新增/改期任务后会按新排程重算；截止提醒仅针对有截止时间的未完成任务，改截止后会按新时间重新提醒。专注计时只做单个任务的倒计时（无统计报表、无番茄多轮循环），时长取预计时长 / 进行中任务剩余计划时长；状态随数据持久化、重启后任务仍存在且未超时会恢复；`window.api.isSmoke` 下不弹真实系统通知。
- 高 DPI 缩放下拖动定位用 CSS 像素换算屏幕坐标，理论可用但未在 125%/150% 缩放下实机验证。
- 本地规则的反问只覆盖「临时事务缺时间」「空出缺时段」两类（大模型路径下由模型在 `commands` 里给出追问式指令，或返回 `reply` 请用户补充；其他模糊说法会兜底而非追问）。
- 受限/无头会话中 Electron 可能因 GPU 进程崩溃无法启动（见第七节环境坑 2）；正式桌面环境正常使用 `npm start` 即可。

### 8.3 如何继续（新会话接手步骤）

1. 读本文件第四、八节 + `README.md` + `.workbuddy/memory/`（最近一份日期文件），即可掌握全部背景与现状。
2. 跑 `npm test`（应 **183 项全过**）确认环境；`npm run smoke`（应 **a–z + aa / ab / ac / ad / ae / af / ag 共 33 组 exit 0**；脚本已带 `--no-sandbox --disable-gpu --in-process-gpu`；调试可 `SMOKE_ONLY=ag`）；`node test/llm-smoke.js`（应 **40/40 `LLM_SMOKE_OK`**，不联网；含真实离线 OCR 的截图识别段，耗时略长）；可选 `node test/llm-live.js`（需联网 + 有效 key，输出 `LLM_LIVE_OK`，失败先看是不是 key 过期 / 余额不足 / 网络代理）；`npm start` 看当前效果（记得清 `ELECTRON_RUN_AS_NODE`）。语音相关再跑 `node test/voice-e2e.js`、`node test/voice-mock-smoke.js`、`node test/voice-file-smoke.js`、`node test/voice-autostop-smoke.js`（都依赖系统中文 TTS 生成样例；没有会自动 SKIP）与 `node test/voice-review-smoke.js`（假麦克风，无需 TTS，适合快速回归核对态交互）。需要安装包时运行 `npm run dist`（产物在 `dist/FloatScheduler-Setup-0.1.0.exe`；若旧 `dist/` 存在导致清空被拦，换 `--config.directories.output=新目录` 或先移走旧目录），也可 `npm run pack` 出免安装目录版。改图标用 `npm run icon`。
3. 按第六节优先级挑下一项：目前剩 V2 的「系统日历接入」（图片 OCR 已于 8.16 完成）。若要改语音链路，先看 8.4 的三个坑（模型 ASCII 路径、ArrayBuffer 拷贝、`_toPcm16` 用 `byteLength`）、8.7 的 `voice:feed` 顺序说明、核对态状态机（`state.ui.voice.phase`）、8.8 的静音端点判定（`VoiceCtl.vadStep` / `autoStopSilenceMs`）与 8.9 的核对态交互约定（焦点在 `#voicePanel`、重录失败经 `keepReview` 保留、文件失败也进核对态、`applyVoiceText` 的 ask 分流）；改动 `task.lock` 相关逻辑时先看 8.6 与 `run-tests.js` 的 `[7] 手动固定时段`；改动截止/风险/手动延后时先看 8.10、`health.js`、`run-tests.js` 的 `[10][11]` 与 `smoke.js` 的 `t`；**改动拖拽改期**先看 8.12、`drag.js`、约定 15、`run-tests.js` `[14]` 与 `smoke.js` `u`；**改动生成排程的时长控制 / 今日预算 / 完成时间引导**先看 8.13、约定 16、`run-tests.js` `[15]`、`smoke.js` `v`；**改动打包 / 图标 / 桌面快捷方式**先看 8.14、约定 17、`package.json` `build` 与 `smoke.js` `w`；**改动数据存储 / 崩溃恢复 / 窗口回位 / 语音按需加载 / 退出流程 / 定时器**先看 8.15、约定 18、`src/data-store.cjs`、`src/window-geom.cjs`、`run-tests.js` `[16][17][18]` 与 `smoke.js` `x` 组；**改动截图识别 / 每周日程**先看 8.16、约定 19、`src/image-ocr.cjs`、`src/renderer/image-schedule.js`、`run-tests.js` `[19]`、`smoke.js` y / z 组、`llm-smoke.js` 第 8 段；**改动未完成续排 / 完成进度 / 额外可用时段 / 放宽截止**先看 8.17、约定 20、`src/renderer/unfinished.js`（`scheduler.js` 的 `remainingOf / normalizeDayExtras / mergeIntervals`、`health.js` 的 `coveredByExtras`）、`run-tests.js` `[20]`、`smoke.js` aa / ab 组；**改动整体行程总览**先看 8.21、约定 21、`src/renderer/overview.js`、`app.js` 的 `overviewHTML / overviewModel`、`run-tests.js` `[21]`、`smoke.js` ae 组；**改动录入「明确起止时间自动算时长并固定时段 / 自定义时长与完成时间」**先看 8.23、约定 23、parser.js 的 parseTaskLine（estMin = endMin - startMin + startMin 返回）、app.js 的 confirmParse（写 task.lock）与 parseCardHTML / onChange（.parse-dur-custom / .parse-ddl-time）、run-tests.js 新增用例、smoke.js ag 组；**改动对话栏多截图 / 图注 / 文字补充综合识别**先看 8.22、约定 22、`src/renderer/image-schedule.js` 的 `extractPeriodLegend / analyzeTextSchedule / mergeLabeled / analyzeMany`、`ai.js` 的 `buildMultiImageMessages / multiImageScheduleRequest`、`chat.js` 的 `addScheduleItems(meta.origin/from)`、`app.js` 的 `attachChatImages / analyzeImagesText / sendChatWithImages`、`run-tests.js` `[22]`、`smoke.js` af 组、`llm-smoke.js` 第 9 段；改动提醒/专注时先看 8.8 与 `run-tests.js` 的 `[8]`、`smoke.js` 的 `r`/`s`；**改动大模型相关**先看 8.11、第七节「大模型密钥与配置」、约定 14，以及 `run-tests.js` 的 `[12][13]`、`llm-smoke.js`、`llm-live.js`。改完记得同步受影响的冒烟脚本与文档。
4. 若继续扩展大模型能力：**不要绕过「确认卡 / 差异预览」直接改 state**。新增一类「理解」需求（如 OCR 文本 / 日历抽取）按 `ai.js` 的 `xxxRequest / normalizeXxxResult` 模式加纯函数 + 单测；新增对话可输出的指令，先在 `Chat.buildPlan` 支持该句式，再把新句式写进 `ai.js` 的 `chatRequest` 系统提示词，并在 `chat.js` `composeCommands` 里验证多指令组合；换模型 / 厂商优先走设置页（`baseUrl` + `model`，DeepSeek 兼容 `/chat/completions` 协议即可），若协议不同改 `llm-client.cjs` 的 `requestChat`，保持对外 `{ok, content, ...}` 与错误码不变；注意新模型是否把思考 token 计入 `max_tokens`（否则又会空内容）。
5. 每轮改动后同步：`test/run-tests.js` 用例数、本文件第八节、`README.md`、工作记忆；**永远不要把真实 API key 写进这些文档或记忆**。
