# Todo Day — 模板使用指令

修改或使用本模板前，必须完整阅读 [FULLSTACK.md](./FULLSTACK.md) 和 [info.md](./info.md)。

## 当前实现

这是已接入真实后端的完整应用：frontend/ 为 Vue 3 + Vite + TypeScript（页面与原版一致），backend/ 为 Go 1.26 服务端（net/http + 嵌入式 SQLite，WAL）。任务持久化在服务端数据库（users/sessions/workspaces/workspace_members/task_groups/tasks/task_events），支持注册登录、多工作区、乐观并发（version + 409）、幂等创建（client_id）、软删与撤销恢复、服务端排序事务；热力/连续天数/近 7 天统计同源（task_events 按工作区时区聚合）。另有目标（goals/goal_milestones/goal_tasks，三层拆解：目标 → 里程碑 → 任务）与习惯（habits，2026-10-27 从「并行目标下的周期事项」拆分独立的工作区级每周打卡，migration 0013：goal_routines 数据迁入 habits、tasks 改挂 habit_id、旧并行目标批量归档可查、goals.mode 列退役不再读写）。目标 = 有终点的结果（里程碑推进），习惯 = 永不结束的定期练习（健身/阅读），两者不再共用 mode 字段。前端不再有样本注入；localStorage 仅保留排序偏好、主题和「用户明确同意后才执行」的 legacy 导入流程（含 `todo-day-imported` 标记）。不得把前端操作成功当作对象存储或云同步成功——对象存储/上传能力尚未接入，见 FULLSTACK.md 与 DELIVERY.md。

另有 AI 技能体系（2026-10-20）：技能定义在仓库根 `skills/`（`<name>/skill.json` + `prompt.md`），服务端以 `-skills` / `TODO_SKILLS` 加载进注册表（`backend/internal/ai/`），网页经 `POST /api/workspaces/{wid}/ai/invoke` 调用。首个技能 `quadrant`（番茄专注四象限，IU/IN/NU/NN）已上线：结果是一次性建议、不落库不改任务，未配置模型或失败时如实提示。技能注册表是唯一事实来源——适配器不得按技能名写分支；技能无状态、互不调用；持久化 AI 产出必须带 schema 版本。凭据解析沿用助手规则（配置行优先、fail-closed、绝不进前端）。

另有可选的 `assistant/`：把企业微信智能机器人里说的计划记进本应用。它走 WebSocket 长连接（BotID + Secret），消息是明文 JSON，**不需要公网地址也不需要加解密**；解析用 Kimi（Moonshot），未配置或调用失败时如实告知，不退回关键词规则。它有两条路：**（推荐）后端内嵌运行**——连接+解析逻辑已并入 backend（`backend/internal/aibot` / `parse` / `assistant`），作为 per-workspace 后台 goroutine 跑，网页「设置」页点「测试连接」「启动助手/停止助手」即可启停，后端重启后按开关自动恢复；或**（进阶）独立进程** `assistant/`，通过 HTTP 调用 backend 的公开 API 写入任务、不直连数据库，需要自己的凭据与常驻进程，键名见 `assistant/.env.example` 与 `assistant/README.md`。同一机器人只支持一条长连接，两种跑法（或两个后端实例）同时开会互相踢。

另有邮箱账单导入（2026-10-27，原生 IMAP 方案）：后端用纯 Go IMAP 客户端（`github.com/emersion/go-imap/v2`）直连用户自己的邮箱（`backend/internal/mailimport/`），服务端零额外安装、无 OAuth 浏览器跳转——用户在设置弹框填**邮箱地址 + 服务商授权码**即可使用，启动后挂 IMAP IDLE 长连接主动监听（新邮件到达即拉取，不再按日轮询；断线自动退避重连，心跳每分钟复查凭据、撤销对已建立的连接生效）。**防重试风暴（2026-11-10，被 QQ 应用层封禁教训逼出来的）**：建连全程 30s、单条命令 60s 看门狗——到点直接 Close 连接（go-imap v2 beta.8 会清 conn 上的 SetReadDeadline，deadline 方案实测被架空成 2×30s、登录阶段可挂 15 分钟，只有 Close 无法被吞）；连续 5 次连接失败自动停止导入并持久化 `enabled=false`（设置页可见原因，手动重启；认证失败立即同样处理），进程重启不再自动拉起，Kimi 函数调用解析后自动落记账本（`backend/internal/parse/bill.go` + migration 0010–0012）。**凭据边界与助手密钥完全同规则**：授权码经 secretbox（主密钥 `TODO_CONFIG_KEY`）加密落在 `workspace_mail_config.auth_code_enc`，视图只回 `authCodeSet` 掩码；留空=保留、显式 `clearAuthCode` 撤销，绝不退化成明文、不回落环境变量。这是对凌晨「数据库零凭据 + CLI 外壳」设计的反转，记录在此。分类走工作区级清单（migration 0017 `ledger_categories`，默认餐饮/交通/购物/住房/娱乐/其他，首次读取惰性播种、历史自由文本不受影响）：用户可在分类预算视图增删改名（改名级联流水含软删与预算、删除被在用流水挡住回 409），Kimi 解析按清单「一字不差」选类、清单外一律归「其他」；预筛只按「账单邮件来源」发件人清单（migration 0014 增设、0015 下线关键词预筛）——银行发件地址固定，用户可在设置弹框从自己的邮箱发现勾选（可配域名/地址），不硬编码银行目录；不配来源则窗口内全部交给 Kimi 判定（营销邮件自动跳过）。详见 FULLSTACK.md 与 DELIVERY.md。

另有今日灵感（2026-12-03）：侧栏「今日灵感」（统计与记账本之间）——记录页只有一个 Markdown 编辑器（工具栏 + 大输入框 + 标签选择行 + 实时预览，Ctrl+Enter 保存），汇总页按标签归组 + 统计 + 搜索，点条目载入编辑器、行尾删除走全局 toast 撤销。数据在 `inspiration_notes` 表（migration 0018，body ≤4000 字、client_id 幂等、version 乐观并发、软删 + 恢复），成员级 API 与账目同一边界。**标签不建表、不建字段**：唯一数据源是正文 `#xx`（# 后无空格；带空格是标题），前端 `lib/markdown.js` 解析并渲染（GFM 常用子集，全部文本转义），点选胶囊即写入/移除正文，与手写完全等价。保持简约：无灵感→任务转化、无 FTS5、无分页（limit 500 兜底）。详见 FULLSTACK.md 与 DELIVERY.md。

另有任务 Markdown 正文（2026-12-04，migration 0019）：任务 = 标题 + 正文 `body`（≤4000 字，与标题同一乐观并发，409 回执含最新 body）。`components/MdEditor.vue` 是可复用 Markdown 编辑器，**编辑即预览（块模型）**：splitBlocks 切块（与 renderMd 同边界、join 幂等），文档永远是渲染态、点块就地编辑（失焦/Ctrl+Enter 提交、Esc 取消），任务 checkbox 渲染态可勾（taskHook 回写源码）；不用 contenteditable（中文 IME 下重渲染丢字）。**创建走 TaskDialog 弹框（快：三字段），编辑走 TaskEditView 整页（覆盖层，不卸载底层页面，返回时目标详情状态保留）**——清单/日历/目标页里程碑任务「编辑」按钮（store 信号 requestTaskEdit）全部进编辑页。踩坑：渲染区嵌进 `.form-field` 时 `.insp-md .taskcb` 需重置表单控件样式；工具栏按钮要 `@mousedown.prevent` 防失焦提交。详见 DELIVERY.md。

## 下游 agent 必须遵守

- 用户要求完整应用、账号、多设备持久化或全栈能力时，按 FULLSTACK.md 补齐数据库、身份与服务端授权、API、持久化及故障处理；涉及上传时补齐对象存储。只改视觉时不要擅自创建外部资源。
- 不要在产品标题、导航或横幅中加入“交互 Demo”“需要接后端”等开发提示。能力缺口写在本指令、FULLSTACK.md 和交付说明中；运行错误、本地工作区状态、历史数据来源仍须如实呈现。
- 未实现同步、通知或上传时，不得添加虚假的成功状态。
- 生产环境移除样本自动注入和合成热力历史；禁止静默上传既有 localStorage 数据。导入必须获得用户明确同意。
- 保留日历默认入口、中文标题“专注. 任务”、清单/日历共享状态、键盘操作、浅色默认/可选深色、中英对应功能。
- 分类色是用户指定的日历数据编码，允许青蓝/浅黄/蜜桃/珊瑚/青绿/灰蓝并存；主操作仍只有青绿一色。
- 构建不等于全栈验收。完成 FULLSTACK.md 的相关验收，并如实列出尚未接入的服务。
- 发布、付费资源、账号授权、数据迁移另行取得用户授权。不得把开发密钥写入前端代码或 VITE_* 环境变量。
- 助手的凭据（BotID/Secret）与 Kimi 密钥有两条路：**网页「设置」页**（服务端 AES-256-GCM 加密落库，主密钥 `TODO_CONFIG_KEY`，这是推荐路径）或服务端环境变量（兜底）。无论哪条，密钥**绝不进入前端代码、`VITE_*` 或浏览器存储**：前端只是写入通道，服务端只回「是否已设置」的掩码。`assistant/.env` 不得提交（`.env.example` 是模板，可以提交）。不要把真实凭据写进任何文档或测试。
- 主密钥 `TODO_CONFIG_KEY` 丢失则已加密的凭据不可恢复，只能重新填写。它是仓库里**第一处需要解密回明文交给外部服务的凭据**（`sessions.token` 虽是明文但只做等值查找）。未设置主密钥时服务仍可启动，但保存密钥会被拒绝——不得为了「能存」而退化成明文。
- 凭据必须**可撤销**：留空表示「不修改」，删除要走显式清除（`clearBotSecret` / `clearKimiApiKey`）。两条语义必须并存——只留前者则无法撤销，只留后者则会误删用户没让删的密钥。撤销是删除而非存储，缺主密钥时也要允许。
- **机密字段不得跨来源回落**：后端有配置行时以其为准，BotID / BotSecret / Kimi Key 不得回落到环境变量。逐字段回落看着方便，却会让撤销失效——清空后端密钥后，环境变量里残留的旧凭据会把它悄悄顶回来。非机密项（接口地址、模型名）取默认值无妨。
- 助手侧要把三种情况分开：**已停用**、**无凭据／已被撤销**一律不连接并轮询等待；只有**暂时取不到**（网络抖动等）才沿用旧值继续连。把前两者当成第三者，助手就会带着一份用户以为已经删掉的凭据继续运行。撤销还必须对**已建立的连接**生效（心跳复查并主动断开），只在下一次重连时读配置是不够的。
  以上三条都是安全复核修过的 fail-open（「所有者以为撤销了，助手照旧跑」），改动时不要图省事合并回去。
