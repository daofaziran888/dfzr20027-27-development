/**
 * 录音续交流程（按通报接收的短录音材料）
 *
 * 业务背景：手机现场核查按「通报号」送出文字风险结论后，可能补交一段短复核录音；
 * 现场锁屏、换班、同一段录音再次续交都会让回执状态变得不确定。本模块把以下
 * 规则集中为纯函数，不依赖 localStorage / Vue，便于单元测试与两端（Vue 值班台、
 * public/desk 手机页）共用同一套口径：
 *
 * 1. 文字核查结论按原通报号（如 208）回读，音频补件不改原文字结论；
 * 2. 文字观察与音频回执在持久层分开存放（见 data/recording-store.ts）；
 * 3. 同一段真录音（同一音频指纹）重传仍沿用原「接收编号」，不新增回执；
 * 4. 未录完的片段（锁屏中断等）complete=false，不能参与正式复勘签字；
 * 5. 值班台核对回执后二选一提交确认：
 *    - supplement-current：完整音频作为当前复核补证（原文字结论不变）；
 *    - forward-next-resurvey：转下一轮单独复勘，须等待该工作的实际经办人签收。
 */

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

export const NOTICE_208 = '208'

/** 回执生命周期状态（中文值直接落库、直接展示）。 */
export const RECEIPT_STATUS = {
  RECEIVED: '已接收',
  PENDING_CHECK: '待值班核对',
  SUPPLEMENTED: '当前复核已补证',
  FORWARDED: '已转下一轮复勘',
  SIGNED: '复勘已签收',
  REJECTED: '已拒收',
  FRAGMENT: '未录完片段',
} as const

/** 值班台可提交的两种确认。 */
export const DECISION = {
  SUPPLEMENT_CURRENT: 'supplement-current',
  FORWARD_NEXT_RESURVEY: 'forward-next-resurvey',
} as const

export type DecisionKind =
  | typeof DECISION.SUPPLEMENT_CURRENT
  | typeof DECISION.FORWARD_NEXT_RESURVEY

export const DECISION_LABEL: Record<DecisionKind, string> = {
  [DECISION.SUPPLEMENT_CURRENT]: '确认作为当前复核补证',
  [DECISION.FORWARD_NEXT_RESURVEY]: '确认转下一轮单独复勘',
}

/** 已由值班办理给出终态结论的回执。 */
export const CLOSED_RECEIPT_STATUSES = new Set<string>([
  RECEIPT_STATUS.SUPPLEMENTED,
  RECEIPT_STATUS.SIGNED,
  RECEIPT_STATUS.REJECTED,
])

/** 仍在值班流转中、现场侧属于「未交回/未办结」的状态。 */
export const ACTIVE_RECEIPT_STATUSES = new Set<string>([
  RECEIPT_STATUS.RECEIVED,
  RECEIPT_STATUS.PENDING_CHECK,
  RECEIPT_STATUS.FORWARDED,
])

const INCOMPLETE_TOKENS = ['未录完', '没录完', '中断', '片段', '不完整', 'incomplete', 'partial', 'interrupted', 'failed']
const COMPLETE_TOKENS = ['已录完', '完整', '录完', 'complete', 'completed', 'finished', 'done', 'ok']

// ---------------------------------------------------------------------------
// 数据结构（同时兼容中文键的夹具数据）
// ---------------------------------------------------------------------------

export type AnyRecord = Record<string, unknown>

export interface ReceiptEvent {
  at: string
  type: string
  actor?: string
  note?: string
  [key: string]: unknown
}

export interface TextObservation extends AnyRecord {
  noticeNo: string
  conclusion: string
  sentAt?: string
  inspector?: string
  scheduler?: string
  conclusionStatus?: string
}

export interface DutyWork extends AnyRecord {
  workNo: string
  noticeNo: string
  kind: string
  status: string
  handler?: string
  claimedBy?: string
  claimedAt?: string
  authorizer?: string
  authorizedDecisions?: string[]
  events?: ReceiptEvent[]
}

export interface AudioReceipt extends AnyRecord {
  receiptNo: string
  noticeNo: string
  fingerprint: string
  durationSec: number
  complete: boolean
  status: string
  title?: string
  source?: string
  audioType?: string
  fileSize?: number
  audioUrl?: string
  actor?: string
  createdAt: string
  updatedAt: string
  reuploadCount: number
  events: ReceiptEvent[]
  workNo?: string
  decision?: DecisionKind
  confirmationNo?: string
}

export interface HandoverConfirmation extends AnyRecord {
  confirmationNo: string
  kind: string
  receiptNo: string
  noticeNo: string
  actor: string
  authorizer?: string
  at: string
  result: string
  message: string
  textConclusionUnchanged: boolean
  workNo?: string
  handler?: string
}

export interface HandoverBundle {
  texts: TextObservation[]
  receipts: AudioReceipt[]
  works: DutyWork[]
  confirmations: HandoverConfirmation[]
}

export interface ActionOutcome<T = undefined> {
  ok: boolean
  message: string
  bundle?: HandoverBundle
  receipt?: AudioReceipt
  confirmation?: HandoverConfirmation
  work?: DutyWork
  reused?: boolean
  duplicated?: boolean
  data?: T
}

export interface DecisionOption {
  decision: DecisionKind
  label: string
  allowed: boolean
  completesCurrentReview: boolean
  requiresHandler: boolean
  handler?: string
  workNo?: string
  reason?: string
  note: string
}

export interface ReceiptVerdict {
  ok: boolean
  noticeNo: string
  receiptNo: string
  title?: string
  durationSec: number
  complete: boolean
  status: string
  fingerprint: string
  formalUsable: boolean
  /** 能否完成 208 当前复核的补件（完整 + 文字结论已回读送出 + 尚未补证）。 */
  supplementEligible: boolean
  alreadySupplemented: boolean
  alreadyForwarded: boolean
  alreadySigned: boolean
  currentReview: {
    found: boolean
    conclusion?: string
    conclusionStatus?: string
    inspector?: string
    sentAt?: string
    conclusionLocked: boolean
    unchanged: boolean
  }
  conflict: boolean
  conflictReason?: string
  nextResurvey: {
    found: boolean
    workNo?: string
    status?: string
    handler?: string
    claimed: boolean
    canSignNow: boolean
  }
  authorization?: { authorizer?: string; note?: string; decisions: DecisionKind[] }
  options: DecisionOption[]
  blocking: string[]
  pendingHandler?: string
}

// ---------------------------------------------------------------------------
// 基础取值工具（容忍中英文键名与字符串形式）
// ---------------------------------------------------------------------------

export function asRecord(value: unknown): AnyRecord {
  return value && typeof value === 'object' ? (value as AnyRecord) : {}
}

function pick(record: AnyRecord, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && record[key] !== '') {
      return record[key]
    }
  }
  return undefined
}

function textOf(value: unknown): string {
  if (value === undefined || value === null) return ''
  return String(value).trim()
}

function boolFromToken(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    const token = value.trim().toLowerCase()
    if (!token) return null
    if (['true', '1', 'yes', 'y', '是', '完整', '已录完', '录完', 'complete', 'completed', 'finished', 'done'].includes(token)) {
      return true
    }
    if (['false', '0', 'no', 'n', '否', '未录完', '没录完', '中断', '片段', '不完整', 'incomplete', 'partial', 'interrupted'].includes(token)) {
      return false
    }
    if (COMPLETE_TOKENS.some((t) => token.includes(t))) return true
    if (INCOMPLETE_TOKENS.some((t) => token.includes(t))) return false
  }
  return null
}

/** 把「208 / 通报208 / 通报编号：TB-208 / 208号」等写法归一为原通报号「208」。 */
export function normalizeNoticeNo(value: unknown): string {
  if (value === null || value === undefined) return ''
  let s = String(value).trim()
  if (!s) return ''
  // 先剥掉开头的 # / 空白，再识别「通报208 / 通报编号：TB-208 / NO.208」等前缀。
  s = s.replace(/^[\s#]+/, '')
  s = s.replace(
    /^((通报编号|通报号|通报|通告|通知|公告|现场核查|bulletin|notice|notification|no|num|tb|db)\s*[:：\-_．.]?\s*)+/i,
    '',
  )
  s = s.replace(/\s*(通报编号|通报号|通报|通告|通知|号)$/u, '')
  s = s.replace(/[\s:：\-_．.#]/g, '')
  return s
}

/** 解析时长：16、"16"、"16秒"、"16s"、"0:16"、"1分05秒" → 秒数。 */
export function parseDurationSeconds(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value * 1000) / 1000
  const raw = textOf(value)
  if (!raw) return 0
  const cnMinute = raw.match(/(\d+(?:\.\d+)?)\s*分(?:钟)?/)
  const cnSecond = raw.match(/(\d+(?:\.\d+)?)\s*秒/)
  if (cnMinute || cnSecond) {
    const minutes = cnMinute ? Number(cnMinute[1]) : 0
    const seconds = cnSecond ? Number(cnSecond[1]) : 0
    return Math.round((minutes * 60 + seconds) * 1000) / 1000
  }
  const clock = raw.match(/^(\d+):([0-5]?\d)(?:\.(\d+))?$/)
  if (clock) return Number(clock[1]) * 60 + Number(clock[2])
  const match = raw.match(/(\d+(?:\.\d+)?)/)
  return match ? Math.round(Number(match[1]) * 1000) / 1000 : 0
}

/**
 * 判断一段录音是否录完整。显式完整标记优先；其次看状态文案里的
 * 「未录完/中断/片段」；再用应有时长兜底；没有任何负面信号时视为完整。
 */
export function completenessOf(input: unknown): boolean {
  const record = asRecord(input)
  const explicitKeys = [
    '完整', '是否完整', '录音完整', '已录完', '录完',
    'complete', 'completed', 'isComplete', 'recordingComplete', 'finished', 'isFinished',
  ]
  for (const key of explicitKeys) {
    if (record[key] !== undefined && record[key] !== null && record[key] !== '') {
      const parsed = boolFromToken(record[key])
      if (parsed !== null) return parsed
    }
  }
  const statusLike = pick(record, ['状态', 'status', '录音状态', 'state'])
  const statusFlag = boolFromToken(statusLike)
  if (statusFlag !== null) return statusFlag
  const expected = parseDurationSeconds(pick(record, ['应有时长', '目标时长', 'expectedDurationSec', 'expectedDuration', 'durationExpected']))
  const actual = parseDurationSeconds(pick(record, ['时长秒', '时长', 'durationSec', 'durationSeconds', 'duration', 'seconds']))
  if (expected > 0 && actual > 0 && actual < expected) return false
  return true
}

export function durationOf(input: unknown): number {
  const record = asRecord(input)
  return parseDurationSeconds(pick(record, ['时长秒', '时长(秒)', '时长', 'durationSec', 'durationSeconds', 'duration', 'seconds']))
}

/** 取录音内容指纹（同一真录音重传必须一致）；缺指纹时用可识别元数据组合。 */
export function audioFingerprintOf(input: unknown): string {
  const record = asRecord(input)
  const explicit = pick(record, [
    '音频指纹', '录音指纹', '指纹', '内容指纹',
    'audioFingerprint', 'fingerprint', 'hash', 'checksum', 'contentHash', 'fileHash', 'sha256',
    'audioId', 'recordingId', 'contentId', 'mediaId',
  ])
  if (explicit !== undefined && textOf(explicit)) return textOf(explicit)
  const notice = normalizeNoticeNo(pick(record, ['通报编号', '通报号', 'noticeNo', 'notice']))
  const name = textOf(pick(record, ['录音名称', '音频名称', '名称', '标题', '录音标题', 'title', 'audioName', 'fileName', '文件名']))
  const size = pick(record, ['文件大小', '文件大小字节', 'fileSize', 'size', 'bytes'])
  const duration = durationOf(record)
  const composite = [notice, name, duration, size === undefined ? '' : String(size)].join('|')
  return composite.includes('|') && composite.replace(/\|/g, '') ? `composite:${composite}` : ''
}

/** 两段材料是否为同一段真录音。 */
export function sameRecording(a: unknown, b: unknown): boolean {
  const ra = asRecord(a)
  const rb = asRecord(b)
  const fa = audioFingerprintOf(ra)
  const fb = audioFingerprintOf(rb)
  if (fa && fb && fa !== 'composite:||' && fb !== 'composite:||') {
    // 组合指纹只在双方都没有显式指纹时才有意义；显式指纹直接相等判定。
    const explicitA = pick(ra, ['音频指纹', '录音指纹', '指纹', 'audioFingerprint', 'fingerprint', 'hash', 'checksum', 'contentHash', 'audioId', 'recordingId'])
    const explicitB = pick(rb, ['音频指纹', '录音指纹', '指纹', 'audioFingerprint', 'fingerprint', 'hash', 'checksum', 'contentHash', 'audioId', 'recordingId'])
    if (explicitA && explicitB) return textOf(explicitA) === textOf(explicitB)
    if (fa === fb) return true
  }
  const noA = textOf(pick(ra, ['接收编号', 'receiptNo']))
  const noB = textOf(pick(rb, ['接收编号', 'receiptNo']))
  if (noA && noA === noB && normalizeNoticeNo(pick(ra, ['通报编号', 'noticeNo'])) === normalizeNoticeNo(pick(rb, ['通报编号', 'noticeNo']))) {
    return true
  }
  return false
}

// ---------------------------------------------------------------------------
// 种子场景：208 通报 + 16 秒完整复核录音 + 旧手机未录完片段 + 已领取的下一轮复勘
// ---------------------------------------------------------------------------

export function createScenarioBundle(): HandoverBundle {
  const at = '2026-12-08T10:15:00+08:00'
  return {
    texts: [
      {
        id: 'TXT-208',
        通报编号: NOTICE_208,
        通报号: '通报208',
        noticeNo: NOTICE_208,
        标题: '208号通报手机现场核查文字结论',
        title: '208号通报手机现场核查文字结论',
        点位: '北江大桥下游左岸（PT-BJ-01）',
        风险结论:
          '按208号通报赴北江大桥下游左岸现场核查：水位较昨日上涨0.6米，左岸沙袋垛未见冲损，水泵试运行正常；风险结论为「风险成立·高风险」，需加密巡堤并待命复核。文字结论已于 2026-12-08 09:42 按通报号208送出。',
        conclusion:
          '按208号通报赴北江大桥下游左岸现场核查：水位较昨日上涨0.6米，左岸沙袋垛未见冲损，水泵试运行正常；风险结论为「风险成立·高风险」，需加密巡堤并待命复核。文字结论已于 2026-12-08 09:42 按通报号208送出。',
        结论状态: '已送出',
        conclusionStatus: '已送出',
        status: '已送出',
        核查人: '何涛',
        inspector: '何涛',
        现场核查人: '何涛',
        原复核调度人: '何涛',
        scheduler: '何涛',
        送出时间: '2026-12-08 09:42',
        sentAt: '2026-12-08T09:42:00+08:00',
        immutable: true,
      },
    ],
    works: [
      {
        id: 'DW-208-01',
        工作编号: 'ZB-208-FK-01',
        workNo: 'ZB-208-FK-01',
        通报编号: NOTICE_208,
        noticeNo: NOTICE_208,
        工作类型: '事后证据再查（下一轮单独复勘）',
        kind: 'next-resurvey',
        类型: '下一轮单独复勘',
        状态: '已领取',
        status: '已领取',
        接班岗位: '接班值班岗（夜班）',
        领取人: '周凯',
        经办人: '周凯',
        handler: '周凯',
        claimedBy: '周凯',
        领取时间: '2026-12-08 11:20',
        claimedAt: '2026-12-08T11:20:00+08:00',
        调度授权:
          '接班方可将完整音频作为208当前复核的补证，原文字结论不用改；也可从现场续交回执把它送下一轮单独复勘。未录完片段不得用于复勘签字。',
        authorizer: '何涛',
        授权人: '何涛',
        authorizedDecisions: [DECISION.SUPPLEMENT_CURRENT, DECISION.FORWARD_NEXT_RESURVEY],
        events: [
          { at: '2026-12-08T11:20:00+08:00', type: '领取', actor: '周凯', note: '接班值班岗领取「按事后证据再查」工作 ZB-208-FK-01' },
        ],
      },
    ],
    receipts: [
      {
        id: 'AR-208-01',
        接收编号: 'LY-208-01',
        receiptNo: 'LY-208-01',
        通报编号: NOTICE_208,
        noticeNo: NOTICE_208,
        录音名称: '208复核录音（16秒完整复核段）',
        title: '208复核录音（16秒）',
        音频指纹: 'fp-208-review-16s-true-recording',
        fingerprint: 'fp-208-review-16s-true-recording',
        时长秒: 16,
        durationSec: 16,
        完整: true,
        complete: true,
        录音类型: '复核录音',
        audioType: '复核录音',
        来源: '手机现场核查 · 复核录音补交',
        source: '手机现场',
        文件大小: 245760,
        fileSize: 245760,
        状态: RECEIPT_STATUS.PENDING_CHECK,
        status: RECEIPT_STATUS.PENDING_CHECK,
        actor: '何涛',
        createdAt: at,
        updatedAt: '2026-12-08T11:02:00+08:00',
        reuploadCount: 0,
        events: [
          { at, type: '接收', actor: '何涛', note: '16秒复核录音随208核查补交，生成原接收编号 LY-208-01' },
          {
            at: '2026-12-08T11:02:00+08:00',
            type: '续交',
            actor: '现场手机',
            note: '打开旧复核接收时被系统锁屏；解锁恢复后从录音续交回执再次续交同一段录音',
          },
        ],
      },
      {
        id: 'AR-208-02',
        接收编号: 'LY-208-02',
        receiptNo: 'LY-208-02',
        通报编号: NOTICE_208,
        noticeNo: NOTICE_208,
        录音名称: '旧手机锁屏中断片段（未录完）',
        title: '旧手机中断片段',
        音频指纹: 'fp-208-oldphone-interrupted-fragment',
        fingerprint: 'fp-208-oldphone-interrupted-fragment',
        时长秒: 6,
        durationSec: 6,
        完整: false,
        complete: false,
        录音类型: '现场片段',
        audioType: '现场片段',
        来源: '旧手机 · 锁屏中断',
        source: '旧手机',
        文件大小: 92160,
        fileSize: 92160,
        状态: RECEIPT_STATUS.FRAGMENT,
        status: RECEIPT_STATUS.FRAGMENT,
        actor: '现场核查员',
        createdAt: '2026-12-08T10:58:00+08:00',
        updatedAt: '2026-12-08T10:58:00+08:00',
        reuploadCount: 0,
        events: [
          {
            at: '2026-12-08T10:58:00+08:00',
            type: '中断',
            actor: '旧手机',
            note: '录音过程中系统锁屏，录音未正常收尾，仅留下6秒未录完片段',
          },
        ],
      },
    ],
    confirmations: [],
  }
}

// ---------------------------------------------------------------------------
// 查询 / 回读
// ---------------------------------------------------------------------------

export function cloneBundle(bundle: HandoverBundle): HandoverBundle {
  return JSON.parse(JSON.stringify(bundle)) as HandoverBundle
}

/** 按原通报号回读文字核查结论（兼容「通报208」「TB-208」等写法）。 */
export function findTextByNotice(texts: TextObservation[] | HandoverBundle, noticeNo: unknown): TextObservation | undefined {
  const list = Array.isArray(texts) ? texts : texts.texts
  const target = normalizeNoticeNo(noticeNo)
  if (!target) return undefined
  return list.find((item) => normalizeNoticeNo(pick(asRecord(item), ['通报编号', '通报号', 'noticeNo', 'notice'])) === target)
}

/** 兼容别名：按 208 原通报号回读原文字核查。 */
export const readTextByNoticeNo = findTextByNotice
export const readTextConclusion = findTextByNotice
export const findTextConclusionByNotice = findTextByNotice

export function findReceipt(bundle: HandoverBundle, receiptRef: unknown): AudioReceipt | undefined {
  if (receiptRef && typeof receiptRef === 'object') {
    const record = asRecord(receiptRef)
    const no = textOf(pick(record, ['receiptNo', '接收编号']))
    if (no) return bundle.receipts.find((r) => r.receiptNo === no) ?? (record as AudioReceipt)
    return record as AudioReceipt
  }
  const no = textOf(receiptRef)
  if (!no) return undefined
  return bundle.receipts.find((r) => r.receiptNo === no || String(r.id ?? '') === no)
}

export function findReceiptByNo(bundle: HandoverBundle, receiptNo: string): AudioReceipt | undefined {
  return bundle.receipts.find((r) => r.receiptNo === receiptNo)
}

/** 找该通报下「事后证据再查 / 下一轮单独复勘」且尚未办结的值班工作。 */
export function findNextResurveyWork(bundle: HandoverBundle, noticeNo: unknown): DutyWork | undefined {
  const target = normalizeNoticeNo(noticeNo)
  return bundle.works.find((work) => {
    if (normalizeNoticeNo(pick(asRecord(work), ['通报编号', 'noticeNo', 'notice'])) !== target) return false
    const kind = `${textOf(pick(work, ['工作类型', 'kind', '类型']))} ${textOf(pick(work, ['工作名称', 'title']))}`
    const isResurvey = kind.includes('复勘') || kind.includes('再查') || work.kind === 'next-resurvey'
    const done = ['已完成', '已办结', '已关闭'].includes(textOf(pick(work, ['状态', 'status'])))
    return isResurvey && !done
  })
}

export function isTextConclusionSent(text: TextObservation | undefined): boolean {
  if (!text) return false
  const status = `${textOf(pick(text, ['结论状态', 'status']))} ${textOf(pick(text, ['状态']))}`
  return status.includes('已送出') || status.includes('已发送') || status.includes('已确认') || !!text.conclusion
}

function workKindLabel(work: DutyWork): string {
  return textOf(pick(work, ['工作类型', '类型', '工作名称'])) || work.kind
}

/** 现场侧仍未被值班终态接收的材料（恢复前台/重进后要能查到）。 */
export function pendingReceipts(receipts: AudioReceipt[]): AudioReceipt[] {
  return receipts.filter((r) => !CLOSED_RECEIPT_STATUSES.has(r.status))
}

export const listPendingHandover = pendingReceipts

export function awaitingDutyReceipts(receipts: AudioReceipt[]): AudioReceipt[] {
  return receipts.filter((r) => r.status === RECEIPT_STATUS.RECEIVED || r.status === RECEIPT_STATUS.PENDING_CHECK)
}

// ---------------------------------------------------------------------------
// 核对评估：能不能完成当前复核补件，还是要等下一轮复勘经办人
// ---------------------------------------------------------------------------

function normalizeDecision(value: unknown): DecisionKind | undefined {
  const raw = textOf(value)
  if (!raw) return undefined
  if (raw === DECISION.SUPPLEMENT_CURRENT || raw === 'supplement' || raw === 'supplement-current') {
    return DECISION.SUPPLEMENT_CURRENT
  }
  if (raw === DECISION.FORWARD_NEXT_RESURVEY || raw === 'forward' || raw === 'forward-next-resurvey') {
    return DECISION.FORWARD_NEXT_RESURVEY
  }
  if (raw.includes('当前复核') || raw.includes('补证') || raw.includes('补件')) return DECISION.SUPPLEMENT_CURRENT
  if (raw.includes('下一轮') || raw.includes('复勘') || raw.includes('转送') || raw.includes('转交')) {
    return DECISION.FORWARD_NEXT_RESURVEY
  }
  return undefined
}

export { normalizeDecision }

export function evaluateReceipt(bundle: HandoverBundle, receiptRef: unknown): ReceiptVerdict {
  const receipt = findReceipt(bundle, receiptRef)
  const fallbackNotice = receipt ? receipt.noticeNo : normalizeNoticeNo(receiptRef)
  const noticeNo = receipt ? normalizeNoticeNo(receipt.noticeNo) : fallbackNotice
  const text = findTextByNotice(bundle.texts, noticeNo)
  const work = findNextResurveyWork(bundle, noticeNo)

  const durationSec = receipt ? durationOf(receipt) : 0
  const complete = receipt ? completenessOf(receipt) : false
  const status = receipt ? receipt.status : ''
  const alreadySupplemented =
    status === RECEIPT_STATUS.SUPPLEMENTED ||
    !!bundle.confirmations.some((c) => c.receiptNo === receipt?.receiptNo && c.kind === DECISION.SUPPLEMENT_CURRENT)
  const alreadyForwarded =
    status === RECEIPT_STATUS.FORWARDED ||
    !!bundle.confirmations.some((c) => c.receiptNo === receipt?.receiptNo && c.kind === DECISION.FORWARD_NEXT_RESURVEY)
  const alreadySigned = status === RECEIPT_STATUS.SIGNED || !!bundle.confirmations.some((c) => c.receiptNo === receipt?.receiptNo && c.kind === 'resurvey-signoff')

  const blocking: string[] = []
  if (!receipt) blocking.push('没有找到对应的录音续交回执')
  if (receipt && !complete) {
    blocking.push(`录音未录完（时长约 ${durationSec || '?'} 秒，完整标记为否），属于锁屏中断片段，不能作为正式补证或复勘签字材料`)
  }
  if (!text) blocking.push(`未按通报号 ${noticeNo || '?'} 回读到已送出的原文字核查结论`)
  if (text && !isTextConclusionSent(text)) blocking.push('原文字风险结论尚未送出，不能挂接补证')
  if (alreadySigned) blocking.push('该回执已完成下一轮复勘签收')

  const supplementEligible = !!receipt && complete && !!text && isTextConclusionSent(text) && !alreadySupplemented && !alreadySigned
  const forwardEligible = !!receipt && complete && !!work && !alreadySigned

  const workHandler = work ? textOf(pick(work, ['经办人', 'handler', '实际经办人', 'claimedBy', '领取人'])) : ''
  const authorizer = work ? textOf(pick(work, ['authorizer', '授权人', '调度人', '原复核调度人'])) : text?.scheduler ?? ''
  const authorizedRaw = work?.authorizedDecisions ?? pick(asRecord(work ?? {}), ['授权决策'])
  const authorized: DecisionKind[] = Array.isArray(authorizedRaw)
    ? (authorizedRaw.map(normalizeDecision).filter(Boolean) as DecisionKind[])
    : [DECISION.SUPPLEMENT_CURRENT, DECISION.FORWARD_NEXT_RESURVEY]

  // 同一通报下已有被领取且未办结的下一轮复勘工作时，该通报录音的续交即构成去向冲突，
  // 需由值班台按调度授权在「当前补证」与「转下一轮复勘」之间确认。
  const conflict = !!work && !alreadySigned
  const conflictReason = work
    ? `接班值班岗已领取关联通报 ${noticeNo} 的「${workKindLabel(work)}」工作 ${work.workNo}（实际经办人：${workHandler || '未定'}）；同一段录音的再次续交与该事后证据再查工作发生重叠，需按调度授权选择去向`
    : undefined

  const options: DecisionOption[] = [
    {
      decision: DECISION.SUPPLEMENT_CURRENT,
      label: DECISION_LABEL[DECISION.SUPPLEMENT_CURRENT],
      allowed: supplementEligible && authorized.includes(DECISION.SUPPLEMENT_CURRENT),
      completesCurrentReview: true,
      requiresHandler: false,
      reason: !complete ? '未录完片段不得补件' : !text ? '缺少208原文字结论' : alreadySupplemented ? '已完成补证' : undefined,
      note: complete
        ? `完整 ${durationSec} 秒录音可作为通报 ${noticeNo} 当前复核的补证；只挂接回执，不改动已送出的文字风险结论`
        : '只有完整录音才能作为当前复核补证',
    },
    {
      decision: DECISION.FORWARD_NEXT_RESURVEY,
      label: DECISION_LABEL[DECISION.FORWARD_NEXT_RESURVEY],
      allowed: forwardEligible && authorized.includes(DECISION.FORWARD_NEXT_RESURVEY),
      completesCurrentReview: false,
      requiresHandler: true,
      handler: workHandler || undefined,
      workNo: work?.workNo,
      reason: !complete ? '未录完片段不得进入正式复勘' : !work ? '下一轮复勘工作不存在' : alreadyForwarded ? '已转交' : undefined,
      note: work
        ? `从现场续交回执转入工作 ${work.workNo}（${workKindLabel(work)}）；提交后仍须等待实际经办人 ${workHandler || '未定'} 用完整音频核验并签收`
        : '转下一轮单独复勘需要已领取的复勘工作与实际经办人',
    },
  ]

  return {
    ok: blocking.length === 0 || (complete && !!text),
    noticeNo,
    receiptNo: receipt?.receiptNo ?? '',
    title: receipt?.title,
    durationSec,
    complete,
    status: status || RECEIPT_STATUS.RECEIVED,
    fingerprint: receipt?.fingerprint ?? '',
    formalUsable: complete,
    supplementEligible,
    alreadySupplemented,
    alreadyForwarded,
    alreadySigned,
    currentReview: {
      found: !!text,
      conclusion: text?.conclusion,
      conclusionStatus: text ? textOf(pick(text, ['结论状态', 'status'])) : undefined,
      inspector: text?.inspector,
      sentAt: text?.sentAt,
      conclusionLocked: !!text?.immutable || isTextConclusionSent(text),
      unchanged: true,
    },
    conflict,
    conflictReason,
    nextResurvey: {
      found: !!work,
      workNo: work?.workNo,
      status: work ? textOf(pick(work, ['状态', 'status'])) : undefined,
      handler: workHandler || undefined,
      claimed: !!work,
      canSignNow: !!work && complete && workHandler.length > 0,
    },
    authorization: authorizer
      ? { authorizer, note: work ? textOf(pick(work, ['调度授权', '授权说明'])) : undefined, decisions: authorized }
      : undefined,
    options,
    blocking,
    pendingHandler: options[1].allowed ? workHandler || undefined : undefined,
  }
}

/** 按通报号评估其主回执（默认取该通报下第一条完整录音，否则第一条回执）。 */
export function evaluateNotice(bundle: HandoverBundle, noticeNo: unknown): ReceiptVerdict {
  const target = normalizeNoticeNo(noticeNo)
  const list = bundle.receipts.filter((r) => normalizeNoticeNo(r.noticeNo) === target)
  const primary = list.find((r) => completenessOf(r)) ?? list[0]
  if (!primary) {
    return evaluateReceipt(bundle, { receiptNo: '', noticeNo: target })
  }
  return evaluateReceipt(bundle, primary)
}

// ---------------------------------------------------------------------------
// 写入：接收 / 重传（同录音复用原编号）
// ---------------------------------------------------------------------------

function nowIso(now?: string): string {
  return now ?? new Date().toISOString()
}

function nextReceiptNo(notice: string, receipts: AudioReceipt[]): string {
  const prefix = `LY-${notice}-`
  let max = 0
  for (const r of receipts) {
    const m = r.receiptNo.match(new RegExp(`^LY-${escapeRegExp(notice)}-(\\d+)$`))
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `${prefix}${String(max + 1).padStart(2, '0')}`
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeReceiptInput(input: unknown, fallbackAt: string): AudioReceipt {
  const record = asRecord(input)
  const noticeNo = normalizeNoticeNo(pick(record, ['通报编号', '通报号', 'noticeNo', 'notice']))
  const durationSec = durationOf(record)
  const complete = completenessOf(record)
  const receiptNo = textOf(pick(record, ['接收编号', 'receiptNo'])) || ''
  const fingerprint = audioFingerprintOf(record) || `manual:${noticeNo}:${Date.now()}`
  const eventsRaw = Array.isArray(record.events) ? (record.events as ReceiptEvent[]) : []
  const events: ReceiptEvent[] = eventsRaw.length
    ? eventsRaw.map((event) => ({
        ...event,
        at: textOf(event.at) || fallbackAt,
        type: textOf(event.type) || '接收',
      }))
    : [{ at: fallbackAt, type: '接收', actor: textOf(pick(record, ['actor', '提交人', '记录人'])), note: '短录音材料按通报接收' }]
  return {
    ...record,
    receiptNo,
    noticeNo,
    fingerprint,
    durationSec,
    complete,
    status: textOf(pick(record, ['状态', 'status'])) || (complete ? RECEIPT_STATUS.PENDING_CHECK : RECEIPT_STATUS.FRAGMENT),
    title: textOf(pick(record, ['录音名称', '音频名称', '标题', 'title'])) || `${noticeNo} 通报录音`,
    source: textOf(pick(record, ['来源', 'source'])) || '手机现场',
    audioType: textOf(pick(record, ['录音类型', 'audioType'])) || '复核录音',
    fileSize: Number(pick(record, ['文件大小', 'fileSize', 'size']) ?? 0) || undefined,
    actor: textOf(pick(record, ['actor', '提交人', '记录人', '核查人'])) || undefined,
    createdAt: textOf(pick(record, ['createdAt', '接收时间', '创建时间'])) || fallbackAt,
    updatedAt: textOf(pick(record, ['updatedAt', '更新时间'])) || fallbackAt,
    reuploadCount: Number(record.reuploadCount ?? record.reupload_count ?? 0) || 0,
    events,
  } as AudioReceipt
}

export interface SubmitRecordingInput extends AnyRecord {
  通报编号?: string
  noticeNo?: string
  接收编号?: string
  receiptNo?: string
}

/**
 * 接收一段短录音。若与已有回执是同一段真录音（指纹/原编号相同），
 * 则沿用原接收编号，只追加「再次续交」事件与重传次数。
 */
export function submitAudioReceipt(
  bundle: HandoverBundle,
  input: SubmitRecordingInput | unknown,
  options: { at?: string } = {},
): ActionOutcome<{ receiptNo: string; reused: boolean }> {
  const next = cloneBundle(bundle)
  const at = nowIso(options.at)
  const candidate = normalizeReceiptInput(input, at)
  if (!candidate.noticeNo) {
    return { ok: false, message: '缺少通报号：短录音必须按通报编号接收（如 208）' }
  }

  const existing = next.receipts.find((r) => normalizeNoticeNo(r.noticeNo) === candidate.noticeNo && sameRecording(r, candidate))
  if (existing) {
    existing.reuploadCount = (existing.reuploadCount ?? 0) + 1
    existing.updatedAt = at
    if (!existing.events) existing.events = []
    existing.events.push({
      at,
      type: '再次续交',
      actor: candidate.actor ?? existing.actor,
      note: textOf(asRecord(input).note) || `同一段真录音重传，沿用原接收编号 ${existing.receiptNo}`,
    })
    return {
      ok: true,
      reused: true,
      bundle: next,
      receipt: existing,
      data: { receiptNo: existing.receiptNo, reused: true },
      message: `同一段录音重传，仍使用原接收编号 ${existing.receiptNo}（第 ${existing.reuploadCount} 次续交）`,
    }
  }

  if (!candidate.receiptNo) {
    candidate.receiptNo = nextReceiptNo(candidate.noticeNo, next.receipts)
  }
  if (next.receipts.some((r) => r.receiptNo === candidate.receiptNo)) {
    candidate.receiptNo = nextReceiptNo(candidate.noticeNo, next.receipts)
  }
  candidate.updatedAt = at
  next.receipts.push(candidate)
  const fragmentHint = candidate.complete ? '' : '（未录完片段，不得参与正式复勘签字）'
  return {
    ok: true,
    reused: false,
    bundle: next,
    receipt: candidate,
    data: { receiptNo: candidate.receiptNo, reused: false },
    message: `短录音材料已按通报 ${candidate.noticeNo} 分别入音频回执，接收编号 ${candidate.receiptNo}${fragmentHint}`,
  }
}

/** 便捷别名：模拟/执行「同一段录音再次续交」。 */
export function reuploadSameRecording(
  bundle: HandoverBundle,
  receiptNoOrReceipt: string | AudioReceipt,
  options: { at?: string; actor?: string; note?: string } = {},
): ActionOutcome<{ receiptNo: string; reused: boolean }> {
  const current = cloneBundle(bundle)
  const receipt = typeof receiptNoOrReceipt === 'string' ? findReceiptByNo(current, receiptNoOrReceipt) : receiptNoOrReceipt
  if (!receipt) return { ok: false, message: '没有找到要续交的原录音回执' }
  return submitAudioReceipt(
    current,
    {
      通报编号: receipt.noticeNo,
      接收编号: receipt.receiptNo,
      音频指纹: receipt.fingerprint,
      录音名称: receipt.title,
      时长秒: receipt.durationSec,
      完整: receipt.complete,
      文件大小: receipt.fileSize,
      actor: options.actor ?? receipt.actor,
      note: options.note,
    },
    { at: options.at },
  )
}

// ---------------------------------------------------------------------------
// 值班台确认：两条合法去向
// ---------------------------------------------------------------------------

function nextConfirmationNo(bundle: HandoverBundle): string {
  const seq = bundle.confirmations.length + 1
  return `QR-${String(seq).padStart(3, '0')}`
}

function requireCompleteForFormal(receipt: AudioReceipt): string | undefined {
  if (!completenessOf(receipt)) {
    return `回执 ${receipt.receiptNo} 是旧手机未录完的片段（时长约 ${receipt.durationSec || '?'} 秒），不能拿未录完的片段给本次复勘签字，也不能作为当前复核补证`
  }
  return undefined
}

export interface DecisionParams {
  receiptNo?: string
  noticeNo?: string
  decision: DecisionKind | string
  actor?: string
  authorizer?: string
  at?: string
  note?: string
}

/**
 * 值班台打开录音续交回执后提交对应确认。
 * 路径 A 完成当前复核补件（文字结论原样保留）；路径 B 转下一轮单独复勘并等待经办人。
 */
export function confirmDecision(bundle: HandoverBundle, params: DecisionParams): ActionOutcome<HandoverConfirmation> {
  const next = cloneBundle(bundle)
  const at = nowIso(params.at)
  const decision = normalizeDecision(params.decision)
  if (!decision) {
    return { ok: false, message: '确认类型无效：应为「当前复核补证」或「转下一轮单独复勘」' }
  }
  let receipt = params.receiptNo ? findReceiptByNo(next, params.receiptNo) : undefined
  if (!receipt && params.noticeNo) {
    const verdict = evaluateNotice(next, params.noticeNo)
    receipt = findReceiptByNo(next, verdict.receiptNo)
  }
  if (!receipt) return { ok: false, message: '没有找到对应的录音续交回执' }

  const incompleteError = requireCompleteForFormal(receipt)
  if (incompleteError) return { ok: false, message: incompleteError }

  const noticeNo = normalizeNoticeNo(receipt.noticeNo)
  const text = findTextByNotice(next.texts, noticeNo)
  const work = findNextResurveyWork(next, noticeNo)
  const actor = textOf(params.actor) || '值班岗'
  const authorizer = textOf(params.authorizer) || textOf(pick(asRecord(work ?? {}), ['authorizer', '授权人', '调度人'])) || text?.scheduler || '原复核调度人'

  if (decision === DECISION.SUPPLEMENT_CURRENT) {
    if (receipt.status === RECEIPT_STATUS.SUPPLEMENTED) {
      return { ok: true, duplicated: true, bundle: next, receipt, message: `回执 ${receipt.receiptNo} 已确认为通报 ${noticeNo} 当前复核补证，无需重复提交` }
    }
    if (!text) {
      return { ok: false, message: `未能按 ${noticeNo} 原通报号回读文字核查结论，当前复核补件缺少挂接对象` }
    }
    receipt.status = RECEIPT_STATUS.SUPPLEMENTED
    receipt.decision = DECISION.SUPPLEMENT_CURRENT
    receipt.confirmationNo = nextConfirmationNo(next)
    receipt.updatedAt = at
    receipt.events.push({
      at,
      type: '值班确认·当前复核补证',
      actor,
      note: `经原复核调度人${authorizer}授权，完整 ${receipt.durationSec} 秒录音作为通报 ${noticeNo} 当前复核补证；原文字风险结论不变`,
    })
    const confirmation: HandoverConfirmation = {
      confirmationNo: receipt.confirmationNo,
      kind: DECISION.SUPPLEMENT_CURRENT,
      decision: DECISION.SUPPLEMENT_CURRENT,
      receiptNo: receipt.receiptNo,
      noticeNo,
      actor,
      authorizer,
      at,
      result: '当前复核补件已完成',
      message: `已核对：${receipt.receiptNo}（${receipt.durationSec}秒完整录音）可完成通报 ${noticeNo} 当前复核的补件；原208文字风险结论保持不变`,
      textConclusionUnchanged: true,
    }
    next.confirmations.push(confirmation)
    return {
      ok: true,
      bundle: next,
      receipt,
      confirmation,
      message: `已提交确认：${receipt.receiptNo} 作为通报 ${noticeNo} 当前复核补证，原文字结论未改动`,
    }
  }

  // 路径 B：送下一轮单独复勘
  if (receipt.status === RECEIPT_STATUS.FORWARDED || receipt.status === RECEIPT_STATUS.SIGNED) {
    return { ok: true, duplicated: true, bundle: next, receipt, message: `回执 ${receipt.receiptNo} 已转送下一轮复勘，等待实际经办人签收` }
  }
  if (!work) {
    return { ok: false, message: `通报 ${noticeNo} 没有已领取的下一轮单独复勘工作，无法从续交回执转送` }
  }
  const handler = textOf(pick(work, ['经办人', 'handler', '实际经办人', 'claimedBy', '领取人'])) || '实际经办人'
  receipt.status = RECEIPT_STATUS.FORWARDED
  receipt.decision = DECISION.FORWARD_NEXT_RESURVEY
  receipt.workNo = work.workNo
  receipt.confirmationNo = nextConfirmationNo(next)
  receipt.updatedAt = at
  receipt.events.push({
    at,
    type: '值班确认·转下一轮复勘',
    actor,
    note: `经原复核调度人${authorizer}授权，从现场续交回执转入 ${work.workNo}，等待实际经办人 ${handler} 核验签收`,
  })
  work.evidenceReceiptNo = receipt.receiptNo
  if (textOf(pick(work, ['状态', 'status'])) === '已领取') {
    work.status = '办理中'
    work['状态'] = '办理中'
  }
  if (!Array.isArray(work.events)) work.events = []
  work.events.push({ at, type: '接收补证', actor, note: `录音续交回执 ${receipt.receiptNo}（完整${receipt.durationSec}秒）转入本复勘工作` })
  const confirmation: HandoverConfirmation = {
    confirmationNo: receipt.confirmationNo,
    kind: DECISION.FORWARD_NEXT_RESURVEY,
    decision: DECISION.FORWARD_NEXT_RESURVEY,
    receiptNo: receipt.receiptNo,
    noticeNo,
    actor,
    authorizer,
    at,
    result: '已转下一轮单独复勘，等待实际经办人签收',
    message: `已提交确认：${receipt.receiptNo} 送工作 ${work.workNo}（下一轮单独复勘）；须由实际经办人 ${handler} 用完整录音核验后签字`,
    textConclusionUnchanged: true,
    workNo: work.workNo,
    handler,
  }
  next.confirmations.push(confirmation)
  return {
    ok: true,
    bundle: next,
    receipt,
    confirmation,
    work,
    message: `已提交确认：${receipt.receiptNo} 转下一轮复勘工作 ${work.workNo}，等待实际经办人 ${handler} 签收`,
  }
}

/** 别名：值班台提交核对确认。 */
export const submitHandoverConfirmation = confirmDecision
export const decideHandover = confirmDecision
export const confirmSupplementCurrent = (bundle: HandoverBundle, params: Omit<DecisionParams, 'decision'> = {}) =>
  confirmDecision(bundle, { ...params, decision: DECISION.SUPPLEMENT_CURRENT })
export const forwardToNextResurvey = (bundle: HandoverBundle, params: Omit<DecisionParams, 'decision'> = {}) =>
  confirmDecision(bundle, { ...params, decision: DECISION.FORWARD_NEXT_RESURVEY })
export const acceptAsCurrentSupplement = confirmSupplementCurrent

// ---------------------------------------------------------------------------
// 下一轮复勘经办人签收（完整性 + 经办人身份双校验）
// ---------------------------------------------------------------------------

export interface SignOffParams {
  receiptNo: string
  actor: string
  at?: string
  note?: string
}

export function signResurvey(bundle: HandoverBundle, params: SignOffParams): ActionOutcome<HandoverConfirmation> {
  const next = cloneBundle(bundle)
  const at = nowIso(params.at)
  const receipt = findReceiptByNo(next, params.receiptNo)
  if (!receipt) return { ok: false, message: `没有找到接收编号为 ${params.receiptNo} 的录音回执` }

  // 第一道闸：未录完片段一律不得参与正式复勘签字（优先于身份/状态判断）。
  const incompleteError = requireCompleteForFormal(receipt)
  if (incompleteError) return { ok: false, message: incompleteError }

  const noticeNo = normalizeNoticeNo(receipt.noticeNo)
  const work =
    (receipt.workNo ? next.works.find((w) => w.workNo === receipt.workNo) : undefined) ??
    findNextResurveyWork(next, noticeNo)
  if (!work) return { ok: false, message: '该回执没有关联的下一轮复勘工作，无法签收' }

  const handler = textOf(pick(work, ['经办人', 'handler', '实际经办人', 'claimedBy', '领取人']))
  const actor = textOf(params.actor)
  if (!actor) return { ok: false, message: '请填写复勘签收人（实际经办人）' }
  if (handler && actor !== handler) {
    return {
      ok: false,
      message: `正式复勘须由下一轮复勘实际经办人「${handler}」签收，当前操作人「${actor}」无权签字`,
    }
  }
  if (receipt.status !== RECEIPT_STATUS.FORWARDED && receipt.status !== RECEIPT_STATUS.SIGNED) {
    return { ok: false, message: `回执 ${receipt.receiptNo} 尚未经值班确认转下一轮复勘，不能直接签收` }
  }
  if (receipt.status === RECEIPT_STATUS.SIGNED) {
    return { ok: true, duplicated: true, bundle: next, receipt, message: `回执 ${receipt.receiptNo} 已由 ${handler} 签收，无需重复签字` }
  }

  receipt.status = RECEIPT_STATUS.SIGNED
  receipt.updatedAt = at
  receipt.events.push({ at, type: '复勘签收', actor, note: params.note ?? `实际经办人 ${actor} 凭完整 ${receipt.durationSec} 秒录音完成正式复勘签字` })
  work.status = '已完成'
  work['状态'] = '已完成'
  work.completedAt = at
  if (!Array.isArray(work.events)) work.events = []
  work.events.push({ at, type: '复勘完成', actor, note: `凭录音 ${receipt.receiptNo} 签收` })

  const confirmation: HandoverConfirmation = {
    confirmationNo: receipt.confirmationNo ? `${receipt.confirmationNo}-SIGN` : nextConfirmationNo(next),
    kind: 'resurvey-signoff',
    receiptNo: receipt.receiptNo,
    noticeNo,
    actor,
    at,
    result: '下一轮单独复勘已签收',
    message: `实际经办人 ${actor} 已凭完整录音 ${receipt.receiptNo}（${receipt.durationSec}秒）完成工作 ${work.workNo} 的正式复勘`,
    textConclusionUnchanged: true,
    workNo: work.workNo,
    handler,
  }
  next.confirmations.push(confirmation)
  return { ok: true, bundle: next, receipt, confirmation, work, message: confirmation.message }
}

export const signNextResurvey = signResurvey
export const signFormalResurvey = signResurvey
export const completeResurveySignoff = signResurvey

/** 正式复勘是否允许该材料签字：完整且已转交流程。 */
export function canSignResurvey(receipt: unknown, actor?: string, work?: DutyWork): boolean {
  const record = asRecord(receipt)
  if (!completenessOf(record)) return false
  if (actor && work) {
    const handler = textOf(pick(work, ['经办人', 'handler', '实际经办人', 'claimedBy', '领取人']))
    if (handler && textOf(actor) !== handler) return false
  }
  return true
}

// ---------------------------------------------------------------------------
// 与值班办理的实际接收对账 / 快照
// ---------------------------------------------------------------------------

export interface ReconcileResult {
  aligned: boolean
  textCount: number
  receiptCount: number
  awaitingDuty: AudioReceipt[]
  inNextRound: AudioReceipt[]
  supplemented: AudioReceipt[]
  signed: AudioReceipt[]
  fragments: AudioReceipt[]
  confirmations: HandoverConfirmation[]
  matches: { receiptNo: string; state: string; confirmationNo?: string; aligned: boolean; detail: string }[]
  mismatches: string[]
  pendingMaterials: AudioReceipt[]
}

export function reconcileHandover(bundle: HandoverBundle): ReconcileResult {
  const mismatches: string[] = []
  const matches = bundle.receipts.map((receipt) => {
    const confs = bundle.confirmations.filter((c) => c.receiptNo === receipt.receiptNo)
    const latest = confs[confs.length - 1]
    let aligned = true
    let detail = '状态与值班确认一致'
    if (receipt.status === RECEIPT_STATUS.SUPPLEMENTED) {
      const conf = confs.find((c) => c.kind === DECISION.SUPPLEMENT_CURRENT)
      if (!conf) {
        aligned = false
        detail = '回执标记已补证但缺少值班补证确认'
        mismatches.push(`${receipt.receiptNo}：已补证但无确认记录`)
      } else {
        detail = `已与值班补证确认 ${conf.confirmationNo} 对得上`
      }
    } else if (receipt.status === RECEIPT_STATUS.FORWARDED) {
      const conf = confs.find((c) => c.kind === DECISION.FORWARD_NEXT_RESURVEY)
      const work = bundle.works.find((w) => w.workNo === receipt.workNo)
      if (!conf || !work) {
        aligned = false
        detail = '回执已转复勘但缺少转送确认或值班工作'
        mismatches.push(`${receipt.receiptNo}：转复勘链路不完整`)
      } else {
        detail = `已转工作 ${work.workNo}，等待经办人 ${textOf(pick(work, ['经办人', 'handler']))} 签收（确认 ${conf.confirmationNo}）`
      }
    } else if (receipt.status === RECEIPT_STATUS.SIGNED) {
      const sign = confs.find((c) => c.kind === 'resurvey-signoff')
      if (!sign) {
        aligned = false
        detail = '回执已签收但缺少签收记录'
        mismatches.push(`${receipt.receiptNo}：已签收但无签收确认`)
      } else {
        detail = `复勘签收与值班办理记录对得上（${sign.confirmationNo}）`
      }
    } else if (!receipt.complete) {
      detail = '未录完片段，隔离在正式流程之外'
    } else {
      detail = '现场已续交，等待值班台核对确认'
    }
    return { receiptNo: receipt.receiptNo, state: receipt.status, confirmationNo: latest?.confirmationNo, aligned, detail }
  })

  const pendingMaterials = pendingReceipts(bundle.receipts)
  return {
    aligned: mismatches.length === 0,
    textCount: bundle.texts.length,
    receiptCount: bundle.receipts.length,
    awaitingDuty: awaitingDutyReceipts(bundle.receipts),
    inNextRound: bundle.receipts.filter((r) => r.status === RECEIPT_STATUS.FORWARDED),
    supplemented: bundle.receipts.filter((r) => r.status === RECEIPT_STATUS.SUPPLEMENTED),
    signed: bundle.receipts.filter((r) => r.status === RECEIPT_STATUS.SIGNED),
    fragments: bundle.receipts.filter((r) => !r.complete),
    confirmations: bundle.confirmations,
    matches,
    mismatches,
    pendingMaterials,
  }
}

export function domainSnapshot(bundle: HandoverBundle) {
  const reconcile = reconcileHandover(bundle)
  return {
    module: 'recording',
    entity: '录音续交回执',
    noticeCount: new Set(bundle.texts.map((t) => normalizeNoticeNo(t.noticeNo))).size,
    textObservations: bundle.texts.length,
    receipts: bundle.receipts.length,
    completeReceipts: bundle.receipts.filter((r) => r.complete).length,
    incompleteFragments: reconcile.fragments.length,
    awaitingDuty: reconcile.awaitingDuty.length,
    supplemented: reconcile.supplemented.length,
    forwarded: reconcile.inNextRound.length,
    signed: reconcile.signed.length,
    conflicts: bundle.works.filter((w) => !['已完成', '已办结'].includes(textOf(pick(w, ['状态', 'status'])))).length,
    confirmations: bundle.confirmations.length,
    aligned: reconcile.aligned,
  }
}

// ---------------------------------------------------------------------------
// 模块约定（与 src/domain 下其他领域模块一致：validate / actionTarget）
// ---------------------------------------------------------------------------

export const MODULE = 'recording'
export const ENTITY = '录音续交回执'
export const FIELDS = ['通报编号', '接收编号', '录音名称', '时长秒', '完整', '来源', '状态']
export const REQUIRED_FIELDS = ['通报编号']
export const ACTION_RULES: Record<string, string> = {
  确认当前复核补证: RECEIPT_STATUS.SUPPLEMENTED,
  确认转下一轮复勘: RECEIPT_STATUS.FORWARDED,
  复勘签收: RECEIPT_STATUS.SIGNED,
}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim() && !values.noticeNo?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}
