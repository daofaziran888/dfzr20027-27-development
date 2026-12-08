/**
 * 录音续交流程（通报 208 / 16 秒复核录音 / 锁屏片段 / 值班确认）业务规则测试。
 * 直接测试 domain 纯函数、可注入存储与 service 门面。
 */
import { describe, expect, it, beforeEach } from 'vitest'
import * as rec from '../src/domain/recording'
import * as audioAlias from '../src/domain/audio'
import * as handoverAlias from '../src/domain/handover'
import {
  createRecordingStore,
  TEXT_STORE_KEY,
  AUDIO_STORE_KEY,
  DUTY_WORK_STORE_KEY,
  CONFIRMATION_STORE_KEY,
  type StorageLike,
} from '../src/data/recording-store'
import * as service from '../src/api/recording-service'

function fakeStorage(initial: Record<string, string> = {}): StorageLike & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  }
}

describe('通报号回读', () => {
  it.each([
    ['208', '208'],
    [208, '208'],
    ['通报208', '208'],
    ['通报编号：208', '208'],
    ['TB-208', '208'],
    ['NO.208', '208'],
    ['208号', '208'],
    ['#208', '208'],
  ])('归一化 %j → %s', (input, expected) => {
    expect(rec.normalizeNoticeNo(input)).toBe(expected)
  })

  it('原文字核查按 208 原通报号回读，且兼容各种写法', () => {
    const bundle = rec.createScenarioBundle()
    for (const key of ['208', '通报208', 'TB-208', 208]) {
      const text = rec.findTextByNotice(bundle.texts, key)
      expect(text).toBeTruthy()
      expect(text?.noticeNo).toBe('208')
      expect(text?.conclusion).toContain('风险结论')
    }
  })

  it('时长解析支持秒、时钟与中文分秒', () => {
    expect(rec.parseDurationSeconds(16)).toBe(16)
    expect(rec.parseDurationSeconds('16秒')).toBe(16)
    expect(rec.parseDurationSeconds('0:16')).toBe(16)
    expect(rec.parseDurationSeconds('1分05秒')).toBe(65)
  })

  it('未录完片段可被中文/布尔/状态多种夹具识别', () => {
    expect(rec.completenessOf({ 完整: false })).toBe(false)
    expect(rec.completenessOf({ complete: false })).toBe(false)
    expect(rec.completenessOf({ 状态: '录音中断' })).toBe(false)
    expect(rec.completenessOf({ 时长秒: 6, 完整: '未录完' })).toBe(false)
    expect(rec.completenessOf({ 时长秒: 16, 完整: true })).toBe(true)
    expect(rec.completenessOf({ durationSec: 16, completed: '是' })).toBe(true)
    expect(rec.completenessOf({ 时长秒: 3, 应有时长: 16 })).toBe(false)
  })
})

describe('208 场景种子与核对结论', () => {
  const bundle = rec.createScenarioBundle()
  const complete = bundle.receipts.find((r) => r.receiptNo === 'LY-208-01')!
  const fragment = bundle.receipts.find((r) => r.receiptNo === 'LY-208-02')!

  it('包含一段 16 秒完整复核录音与一段旧手机未录完片段', () => {
    expect(complete.durationSec).toBe(16)
    expect(complete.complete).toBe(true)
    expect(fragment.durationSec).toBe(6)
    expect(fragment.complete).toBe(false)
  })

  it('完整录音核对结果：可完成当前复核补件，且存在与已领取复勘工作的冲突', () => {
    const verdict = rec.evaluateReceipt(bundle, 'LY-208-01')
    expect(verdict.supplementEligible).toBe(true)
    expect(verdict.formalUsable).toBe(true)
    expect(verdict.conflict).toBe(true)
    expect(verdict.conflictReason).toContain('ZB-208-FK-01')
    expect(verdict.nextResurvey.found).toBe(true)
    expect(verdict.nextResurvey.handler).toBe('周凯')
    expect(verdict.currentReview.found).toBe(true)
    expect(verdict.currentReview.conclusionLocked).toBe(true)
    expect(verdict.options[0]).toMatchObject({
      decision: 'supplement-current',
      allowed: true,
      completesCurrentReview: true,
      requiresHandler: false,
    })
    expect(verdict.options[1]).toMatchObject({
      decision: 'forward-next-resurvey',
      allowed: true,
      completesCurrentReview: false,
      requiresHandler: true,
      handler: '周凯',
      workNo: 'ZB-208-FK-01',
    })
  })

  it('未录完片段核对结果：不得用于补件或正式复勘', () => {
    const verdict = rec.evaluateReceipt(bundle, 'LY-208-02')
    expect(verdict.complete).toBe(false)
    expect(verdict.supplementEligible).toBe(false)
    expect(verdict.formalUsable).toBe(false)
    expect(verdict.options[0].allowed).toBe(false)
    expect(verdict.options[1].allowed).toBe(false)
    expect(verdict.blocking.join('')).toContain('未录完')
  })
})

describe('值班确认路径 A：作为当前复核补证', () => {
  it('确认后回执进入已补证状态，原 208 文字结论一字不改', () => {
    const bundle = rec.createScenarioBundle()
    const originalConclusion = bundle.texts[0].conclusion
    const result = rec.confirmDecision(bundle, {
      receiptNo: 'LY-208-01',
      decision: 'supplement-current',
      actor: '周凯',
      authorizer: '何涛',
      at: '2026-12-08T14:00:00+08:00',
    })
    expect(result.ok).toBe(true)
    expect(result.message).toContain('LY-208-01')
    expect(result.message).toContain('原文字结论未改动')
    expect(result.bundle).toBeDefined()
    const updated = result.bundle!
    expect(updated.receipts[0].status).toBe(rec.RECEIPT_STATUS.SUPPLEMENTED)
    expect(updated.receipts[0].decision).toBe(rec.DECISION.SUPPLEMENT_CURRENT)
    expect(updated.texts[0].conclusion).toBe(originalConclusion)
    expect(updated.confirmations).toHaveLength(1)
    expect(updated.confirmations[0]).toMatchObject({
      kind: 'supplement-current',
      receiptNo: 'LY-208-01',
      noticeNo: '208',
      actor: '周凯',
      authorizer: '何涛',
      textConclusionUnchanged: true,
    })
    // 原 bundle 不被就地改写（纯函数式 reducer）
    expect(bundle.receipts[0].status).toBe(rec.RECEIPT_STATUS.PENDING_CHECK)
    // 再次核对显示已补证
    expect(rec.evaluateReceipt(updated, 'LY-208-01').alreadySupplemented).toBe(true)
    // 重复提交幂等
    const again = rec.confirmDecision(updated, { receiptNo: 'LY-208-01', decision: 'supplement-current' })
    expect(again.ok).toBe(true)
    expect(again.duplicated).toBe(true)
    expect(again.bundle!.confirmations).toHaveLength(1)
  })

  it('未录完片段即使选择补证也必须被拒绝', () => {
    const bundle = rec.createScenarioBundle()
    const result = rec.confirmDecision(bundle, { receiptNo: 'LY-208-02', decision: 'supplement-current' })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('未录完')
    expect(result.message).toContain('LY-208-02')
  })
})

describe('值班确认路径 B：转下一轮单独复勘并等待实际经办人', () => {
  it('转送后等待经办人；非经办人签字被拒；片段签字被拒；经办人完整录音签收成功', () => {
    const bundle = rec.createScenarioBundle()
    const forward = rec.confirmDecision(bundle, {
      receiptNo: 'LY-208-01',
      decision: 'forward-next-resurvey',
      actor: '周凯',
    })
    expect(forward.ok).toBe(true)
    expect(forward.message).toContain('等待实际经办人 周凯')
    const routed = forward.bundle!
    const receipt = routed.receipts.find((r) => r.receiptNo === 'LY-208-01')!
    expect(receipt.status).toBe(rec.RECEIPT_STATUS.FORWARDED)
    expect(receipt.workNo).toBe('ZB-208-FK-01')
    const work = routed.works[0]
    expect(work.status).toBe('办理中')
    expect(work.handler).toBe('周凯')

    // 非实际经办人不能签字
    const wrongActor = rec.signResurvey(routed, { receiptNo: 'LY-208-01', actor: '外人张三' })
    expect(wrongActor.ok).toBe(false)
    expect(wrongActor.message).toContain('周凯')

    // 旧手机未录完片段不能给这次复勘签字（即便用经办人身份）
    const fragmentSign = rec.signResurvey(routed, { receiptNo: 'LY-208-02', actor: '周凯' })
    expect(fragmentSign.ok).toBe(false)
    expect(fragmentSign.message).toContain('未录完')

    // 完整 16 秒录音 + 实际经办人 → 签收完成
    const sign = rec.signResurvey(routed, { receiptNo: 'LY-208-01', actor: '周凯', at: '2026-12-08T15:30:00+08:00' })
    expect(sign.ok).toBe(true)
    expect(sign.message).toContain('周凯')
    const done = sign.bundle!
    expect(done.receipts[0].status).toBe(rec.RECEIPT_STATUS.SIGNED)
    expect(done.works[0].status).toBe('已完成')
    expect(done.confirmations.some((c) => c.kind === 'resurvey-signoff')).toBe(true)

    const reconcile = rec.reconcileHandover(done)
    expect(reconcile.aligned).toBe(true)
    expect(reconcile.signed.map((r) => r.receiptNo)).toContain('LY-208-01')
  })

  it('未经值班转送的回执不能直接签收', () => {
    const bundle = rec.createScenarioBundle()
    const result = rec.signResurvey(bundle, { receiptNo: 'LY-208-01', actor: '周凯' })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('尚未经值班确认转下一轮复勘')
  })
})

describe('同一段真录音重传沿用原接收编号', () => {
  it('相同指纹重传不新增回执、编号不变并累计续交事件', () => {
    const bundle = rec.createScenarioBundle()
    const first = rec.submitAudioReceipt(bundle, {
      通报编号: '208',
      接收编号: 'LY-208-01',
      音频指纹: 'fp-208-review-16s-true-recording',
      时长秒: 16,
      完整: true,
    })
    expect(first.ok).toBe(true)
    expect(first.reused).toBe(true)
    expect(first.data?.receiptNo).toBe('LY-208-01')
    expect(first.bundle!.receipts).toHaveLength(2)
    const updated = first.bundle!
    expect(updated.receipts[0].reuploadCount).toBe(1)
    expect(updated.receipts[0].events.at(-1)?.type).toBe('再次续交')

    const second = rec.submitAudioReceipt(updated, {
      通报编号: '通报208',
      音频指纹: 'fp-208-review-16s-true-recording',
      时长秒: 16,
      完整: true,
    })
    expect(second.ok).toBe(true)
    expect(second.reused).toBe(true)
    expect(second.data?.receiptNo).toBe('LY-208-01')
    expect(second.bundle!.receipts).toHaveLength(2)
    expect(second.bundle!.receipts[0].reuploadCount).toBe(2)
  })

  it('通过原编号便捷续交也是同一条回执', () => {
    const bundle = rec.createScenarioBundle()
    const result = rec.reuploadSameRecording(bundle, 'LY-208-01', { actor: '现场手机' })
    expect(result.ok).toBe(true)
    expect(result.reused).toBe(true)
    expect(result.bundle!.receipts.find((r) => r.receiptNo === 'LY-208-01')?.reuploadCount).toBe(1)
  })

  it('不同录音生成新的接收编号（208 下一个为 LY-208-03）', () => {
    const bundle = rec.createScenarioBundle()
    const result = rec.submitAudioReceipt(bundle, {
      通报编号: 208,
      录音名称: '另一段完整录音',
      时长秒: 12,
      完整: true,
      音频指纹: 'fp-new-distinct-recording',
    })
    expect(result.ok).toBe(true)
    expect(result.reused).toBe(false)
    expect(result.data?.receiptNo).toBe('LY-208-03')
    expect(result.bundle!.receipts).toHaveLength(3)
  })

  it('缺少通报号拒绝接收', () => {
    const result = rec.submitAudioReceipt(rec.createScenarioBundle(), { 时长秒: 10, 完整: true })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('通报号')
  })
})

describe('持久化分离与恢复', () => {
  it('文字与音频写到不同存储键，重进后仍能查到未交回材料', () => {
    const storage = fakeStorage()
    const store = createRecordingStore(storage)
    const bundle = store.load()
    expect(bundle.texts).toHaveLength(1)
    expect(bundle.receipts).toHaveLength(2)

    const decision = rec.confirmDecision(bundle, { receiptNo: 'LY-208-01', decision: 'supplement-current', actor: '周凯' })
    expect(decision.ok).toBe(true)
    store.save(decision.bundle!)

    // 四个切片使用互不相同的键；文字键里是结论，音频键里是回执
    expect(storage.map.has(TEXT_STORE_KEY)).toBe(true)
    expect(storage.map.has(AUDIO_STORE_KEY)).toBe(true)
    expect(storage.map.has(DUTY_WORK_STORE_KEY)).toBe(true)
    expect(storage.map.has(CONFIRMATION_STORE_KEY)).toBe(true)
    expect(TEXT_STORE_KEY).not.toBe(AUDIO_STORE_KEY)
    const textRaw = JSON.parse(storage.getItem(TEXT_STORE_KEY)!) as rec.TextObservation[]
    const audioRaw = JSON.parse(storage.getItem(AUDIO_STORE_KEY)!) as rec.AudioReceipt[]
    expect(textRaw[0].conclusion).toContain('风险成立')
    expect(audioRaw.find((r) => r.receiptNo === 'LY-208-01')?.status).toBe(rec.RECEIPT_STATUS.SUPPLEMENTED)
    expect(audioRaw.find((r) => r.receiptNo === 'LY-208-02')?.complete).toBe(false)

    // 模拟恢复前台 / 重新进入：新建 store 读同一存储
    const reopened = createRecordingStore(storage).load()
    expect(reopened.confirmations).toHaveLength(1)
    const pending = rec.pendingReceipts(reopened.receipts)
    expect(pending.map((r) => r.receiptNo)).toContain('LY-208-02')
    expect(pending.map((r) => r.receiptNo)).not.toContain('LY-208-01')
  })

  it('存储损坏时回退种子而不是崩溃', () => {
    const storage = fakeStorage({ [AUDIO_STORE_KEY]: '{not json' })
    const store = createRecordingStore(storage)
    const bundle = store.load()
    expect(bundle.receipts).toHaveLength(2)
  })
})

describe('service 门面端到端', () => {
  beforeEach(() => {
    service.resetRecordingScenarioData()
  })

  it('reset → 回读 208 → 补证确认 → 对账一致', () => {
    const text = service.readTextConclusion('208')
    expect(text?.conclusion).toContain('风险结论')
    const verdict = service.evaluateNotice('208')
    expect(verdict.receiptNo).toBe('LY-208-01')
    expect(verdict.supplementEligible).toBe(true)

    const result = service.submitHandoverDecision({
      receiptNo: 'LY-208-01',
      decision: 'supplement-current',
      actor: '周凯',
      authorizer: '何涛',
    })
    expect(result.ok).toBe(true)
    expect(service.readTextConclusion('208')?.conclusion).toBe(text?.conclusion)

    const reconcile = service.reconcileHandover()
    expect(reconcile.aligned).toBe(true)
    expect(service.recordingSnapshot().supplemented).toBe(1)
  })

  it('转复勘 → 错误经办人拒签 → 周凯签收', () => {
    const forward = service.submitHandoverDecision({ receiptNo: 'LY-208-01', decision: 'forward-next-resurvey' })
    expect(forward.ok).toBe(true)
    expect(service.signNextResurvey({ receiptNo: 'LY-208-01', actor: '别人' }).ok).toBe(false)
    const sign = service.signNextResurvey({ receiptNo: 'LY-208-01', actor: '周凯' })
    expect(sign.ok).toBe(true)
    expect(service.reconcileHandover().aligned).toBe(true)
  })

  it('别名模块导出同一套规则', () => {
    expect(typeof audioAlias.evaluateReceipt).toBe('function')
    expect(typeof handoverAlias.confirmDecision).toBe('function')
    expect(audioAlias.RECEIPT_STATUS.SIGNED).toBe(rec.RECEIPT_STATUS.SIGNED)
  })
})
