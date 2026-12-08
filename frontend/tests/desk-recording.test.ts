/**
 * 手机静态页 /desk/recording.js 的同口径规则冒烟测试。
 * 该文件是 public 下的无构建 ES 模块，与 Vue 领域层保持同一业务规则。
 */
import { describe, expect, it } from 'vitest'
import * as desk from '../public/desk/recording.js'

describe('手机端录音续交模块（public/desk）', () => {
  it('种子场景与 Vue 端同编号、同指纹', () => {
    const bundle = desk.createSeedBundle()
    expect(bundle.texts[0].noticeNo).toBe('208')
    expect(bundle.receipts.map((r) => r.receiptNo)).toEqual(['LY-208-01', 'LY-208-02'])
    expect(bundle.receipts[0].durationSec).toBe(16)
    expect(bundle.receipts[0].complete).toBe(true)
    expect(bundle.receipts[1].complete).toBe(false)
  })

  it('归一化通报号并回读文字结论', () => {
    expect(desk.normalizeNoticeNo('通报208')).toBe('208')
    expect(desk.normalizeNoticeNo('#208')).toBe('208')
    const text = desk.findTextByNotice(desk.createSeedBundle().texts, 'TB-208')
    expect(text?.conclusion).toContain('风险结论')
  })

  it('同指纹重传复用原接收编号，新录音取 LY-208-03', () => {
    const bundle = desk.createSeedBundle()
    const reup = desk.submitAudioReceipt(bundle, {
      通报编号: '208',
      音频指纹: 'fp-208-review-16s-true-recording',
      时长秒: 16,
      完整: true,
    })
    expect(reup.ok).toBe(true)
    expect(reup.reused).toBe(true)
    expect(reup.receiptNo).toBe('LY-208-01')
    expect(reup.bundle.receipts).toHaveLength(2)

    const fresh = desk.submitAudioReceipt(bundle, {
      通报编号: '208',
      录音名称: '手机新录音',
      时长秒: 11,
      完整: true,
      音频指纹: 'fp-desk-new',
    })
    expect(fresh.receiptNo).toBe('LY-208-03')
  })

  it('未录完片段被识别且留在待办列表', () => {
    const bundle = desk.createSeedBundle()
    expect(desk.completenessOf({ 完整: false, 时长秒: 2 })).toBe(false)
    const pending = desk.pendingReceipts(bundle.receipts).map((r) => r.receiptNo)
    expect(pending).toContain('LY-208-01')
    expect(pending).toContain('LY-208-02')
  })
})
