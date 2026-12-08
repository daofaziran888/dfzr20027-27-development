# 防汛装备检查记录助手

检查员在现场记录防汛装备存储状态、缺损情况与调用记录，支持离线数据恢复。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 装备仓库 | `warehouse` | 仓库 | 仓库名称、所在地址、负责人 |
| 沙袋登记 | `sandbag` | 沙袋 | 仓库编号、规格、总数 |
| 水泵管理 | `pump` | 水泵 | 设备编号、型号、功率 |
| 救生衣管理 | `lifejacket` | 救生衣 | 仓库编号、规格型号、现有数量 |
| 发电机组 | `generator` | 发电机组 | 设备编号、功率、存放位置 |
| 照明设备 | `light` | 照明设备 | 设备编号、类型、存放位置 |
| 帐篷物资 | `tent` | 帐篷 | 仓库编号、帐篷类型、现有数量 |
| 检查点位 | `point` | 检查点 | 点位编号、点位名称、所属河段 |
| 巡检记录 | `patrol` | 巡检日志 | 点位编号、检查日期、检查员 |
| 缺损登记 | `damage` | 缺损记录 | 装备类型、缺损数量、缺损原因 |
| 装备调用 | `apply` | 调用申请 | 调用装备、调用数量、调用目的 |
| 归还登记 | `giveback` | 归还记录 | 调用编号、归还数量、损耗数量 |
| 气象预警 | `warn` | 预警信息 | 预警类型、预警等级、发布时间 |
| 演练记录 | `drill` | 演练记录 | 演练日期、演练地点、参与人员 |
| 应急通讯 | `contact` | 通讯录 | 姓名、单位、职务 |
| 车辆管理 | `vehicle` | 应急车辆 | 车牌号、车辆类型、载重 |
| 医疗装备 | `medicine` | 医疗装备 | 装备名称、规格、现有数量 |
| 值班安排 | `duty` | 值班表 | 值班日期、班次、值班人员 |
| 离线草稿 | `draft` | 草稿记录 | 点位编号、创建时间、数据内容 |
| 导出报告 | `export` | 巡检报告 | 报告名称、报告周期、生成日期 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `flood-control-patrol:entries` 这一项，或调用 `resetModule(模块)`。

## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。

## 通报录音续交流程（208 场景）

手机现场按「通报号」送出文字风险结论后，可补交短复核录音；锁屏、换班与同一段录音再次续交都有明确的找回与交接链路：

- 值班台入口：左侧导航「录音续交」（`/recording`），或在「值班安排」页顶部点击「打开录音续交回执（208）」（自动带 `notice=208&receipt=LY-208-01`）。
- 手机端入口：`/desk/index.html` 的「通报录音续交」区段，支持选择音频文件、麦克风录音、按通报号回读文字结论、续交同一段录音；录音二进制存 IndexedDB（`field-audio-v1` / `audioReceipts`），文字观察仍存 `field-notebook-v1` / `observations`。
- 文字观察与音频回执**分别持久化**在 localStorage 的不同键：
  - `flood-control-patrol:text-observations`（按通报号的文字核查结论）
  - `flood-control-patrol:audio-receipts`（录音续交回执元数据）
  - `flood-control-patrol:duty-works`（值班领取的复勘工作与实际经办人）
  - `flood-control-patrol:handover-confirmations`（值班确认台账）
  页面 `visibilitychange` / `pageshow` / 重新进入时重新读取，仍未交回的材料在「与值班办理实际接收对账」面板列出。
- 业务规则集中在纯函数领域层 `frontend/src/domain/recording.ts`（兼容入口 `audio.ts`、`handover.ts`、`continuation.ts`、`bulletin.ts`），服务门面为 `frontend/src/api/recording-service.ts`，存储工厂为 `frontend/src/data/recording-store.ts`；手机静态页同口径镜像在 `frontend/public/desk/recording.js`。
- 关键口径：
  - 原文字核查始终按原通报号（`208` / `通报208` / `TB-208` 均归一为 `208`）回读；音频补证只挂接回执，**不改写原文字结论**。
  - 同一段真录音（相同音频指纹，或相同原接收编号）重传**沿用原接收编号** `LY-208-01`，只追加「再次续交」事件与次数，不新增回执。
  - 种子含一段 16 秒完整复核录音 `LY-208-01` 与旧手机锁屏中断的 6 秒未录完片段 `LY-208-02`；未录完片段不能作为当前补证，也不能参与下一轮正式复勘签字。
  - 值班核对后二选一提交确认：① `supplement-current` 完整音频作为 208 当前复核补证；② `forward-next-resurvey` 转工作 `ZB-208-FK-01`（下一轮单独复勘，实际经办人周凯），提交后须由该经办人用完整录音签收；非经办人或片段签收均被拒绝。
- 回归测试：`cd frontend && npm test`（vitest，含 `tests/recording.test.ts`、`tests/desk-recording.test.ts`、`tests/ssr-render.test.ts` 与原有 `business.test.ts`）。页面上「重置 208 场景」可把四份存储恢复为题目种子。

